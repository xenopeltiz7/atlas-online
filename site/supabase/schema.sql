-- =====================================================================
--  LippoLand ATLAS Online — skema Supabase (jalankan sekali di SQL Editor)
--  Aman dijalankan ulang (idempotent).
-- =====================================================================

-- ---------- 1. Profil pengguna & peran ----------
-- role: 'admin'   = semua hak + kelola pengguna + Reset
--       'editor'  = upload / edit / hapus data
--       'viewer'  = hanya melihat
--       'pending' = baru mendaftar, menunggu persetujuan admin (tidak bisa membaca data)
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  name        text,
  role        text not null default 'pending' check (role in ('admin','editor','viewer','pending')),
  created_at  timestamptz not null default now()
);

-- otomatis membuat baris profil saat ada akun baru (peran awal: pending → disetujui admin)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'name', split_part(new.email,'@',1)), 'pending')
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- peran pengguna yang sedang login (dipakai di semua policy)
create or replace function public.atlas_role()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'none');
$$;

create or replace function public.atlas_approved()
returns boolean language sql stable as $$
  select public.atlas_role() in ('admin','editor','viewer');
$$;

create or replace function public.atlas_can_edit()
returns boolean language sql stable as $$
  select public.atlas_role() in ('admin','editor');
$$;

-- ---------- 2. Data ATLAS ----------
-- Nilai-nilai "localStorage" bersama (edit terjual, potongan landbank, jalan rencana,
-- status lahan, dokumen, perizinan, area, tombstone hapus, dll)
create table if not exists public.atlas_kv (
  key         text primary key,
  value       jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

-- Rekaman per store (dulu IndexedDB): geo (geometri siteplan), st (status unit),
-- lac (bidang akuisisi), kad (meta gambar kadaster), upar (boundary upload)
create table if not exists public.atlas_records (
  store       text not null,
  id          text not null,
  data        jsonb not null,
  rev         bigint not null default 0,
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  primary key (store, id)
);
create index if not exists atlas_records_store_idx on public.atlas_records(store);

-- ---------- 3. Row Level Security ----------
alter table public.profiles      enable row level security;
alter table public.atlas_kv      enable row level security;
alter table public.atlas_records enable row level security;

-- profiles: pending hanya melihat barisnya sendiri; yang disetujui melihat semua (badge & panel admin);
-- hanya admin yang boleh mengubah peran / menghapus; pengguna boleh mengubah namanya sendiri
drop policy if exists "profiles read"        on public.profiles;
drop policy if exists "profiles admin write" on public.profiles;
drop policy if exists "profiles admin delete" on public.profiles;
drop policy if exists "profiles self insert" on public.profiles;
drop policy if exists "profiles self name"   on public.profiles;
create policy "profiles read"        on public.profiles for select to authenticated using (id = auth.uid() or public.atlas_approved());
create policy "profiles admin delete" on public.profiles for delete to authenticated using (public.atlas_role() = 'admin');
create policy "profiles self insert" on public.profiles for insert to authenticated with check (id = auth.uid() and role = 'pending');
create policy "profiles admin write" on public.profiles for update to authenticated
  using (public.atlas_role() = 'admin') with check (public.atlas_role() = 'admin');
create policy "profiles self name"   on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and role = public.atlas_role());

-- atlas_kv & atlas_records: baca = yang sudah disetujui; tulis = editor/admin
drop policy if exists "kv read"  on public.atlas_kv;
drop policy if exists "kv write" on public.atlas_kv;
create policy "kv read"  on public.atlas_kv for select to authenticated using (public.atlas_approved());
create policy "kv write" on public.atlas_kv for all    to authenticated
  using (public.atlas_can_edit()) with check (public.atlas_can_edit());

drop policy if exists "rec read"  on public.atlas_records;
drop policy if exists "rec write" on public.atlas_records;
create policy "rec read"  on public.atlas_records for select to authenticated using (public.atlas_approved());
create policy "rec write" on public.atlas_records for all    to authenticated
  using (public.atlas_can_edit()) with check (public.atlas_can_edit());

-- ---------- 4. Storage (bucket) ----------
-- basemap     : tile orthophoto (publik, dibaca tanpa login)
-- atlas-files : PDF/SVG kadaster & lampiran perizinan (hanya akun yang disetujui)
insert into storage.buckets (id, name, public, file_size_limit)
values ('basemap', 'basemap', true, 5242880)
on conflict (id) do update set public = true;

insert into storage.buckets (id, name, public, file_size_limit)
values ('atlas-files', 'atlas-files', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "basemap public read"   on storage.objects;
drop policy if exists "basemap admin write"   on storage.objects;
drop policy if exists "files auth read"       on storage.objects;
drop policy if exists "files editor write"    on storage.objects;
drop policy if exists "files editor update"   on storage.objects;
drop policy if exists "files editor delete"   on storage.objects;

create policy "basemap public read" on storage.objects for select to public
  using (bucket_id = 'basemap');
create policy "basemap admin write" on storage.objects for all to authenticated
  using (bucket_id = 'basemap' and public.atlas_role() = 'admin')
  with check (bucket_id = 'basemap' and public.atlas_role() = 'admin');

create policy "files auth read" on storage.objects for select to authenticated
  using (bucket_id = 'atlas-files' and public.atlas_approved());
create policy "files editor write" on storage.objects for insert to authenticated
  with check (bucket_id = 'atlas-files' and public.atlas_can_edit());
create policy "files editor update" on storage.objects for update to authenticated
  using (bucket_id = 'atlas-files' and public.atlas_can_edit());
create policy "files editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'atlas-files' and public.atlas_can_edit());

-- ---------- 5. Realtime (notifikasi perubahan ke pengguna lain) ----------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='atlas_records') then
    alter publication supabase_realtime add table public.atlas_records;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='atlas_kv') then
    alter publication supabase_realtime add table public.atlas_kv;
  end if;
end $$;

-- ---------- 6. Pengaturan umum ----------
-- ekstensi: pengaturan basemap bisa disimpan di sini bila ingin diubah tanpa deploy ulang
insert into public.atlas_kv (key, value) values ('atlas_online_meta', '{"schema":1}'::jsonb)
on conflict (key) do nothing;

-- =====================================================================
--  SETELAH mendaftar akun pertama lewat halaman ATLAS, jadikan admin:
--    update public.profiles set role = 'admin' where email = 'email@anda.com';
-- =====================================================================
