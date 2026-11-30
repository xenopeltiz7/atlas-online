-- =====================================================================
--  ATLAS Online — migrasi v2: akun baru harus DISETUJUI admin dulu
--  Peran baru 'pending' (default untuk pendaftar baru). Pending = belum
--  bisa membaca data apa pun; admin mengubahnya ke viewer/editor di panel 👥.
--  Aman dijalankan ulang.
-- =====================================================================

-- 1. peran 'pending' + default baru
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin','editor','viewer','pending'));
alter table public.profiles alter column role set default 'pending';

-- 2. fungsi bantu: sudah disetujui?
create or replace function public.atlas_approved()
returns boolean language sql stable as $$
  select public.atlas_role() in ('admin','editor','viewer');
$$;

-- 3. profiles: pending hanya melihat barisnya sendiri; yang disetujui melihat semua
drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.atlas_approved());

-- 4. data: hanya yang disetujui yang boleh membaca
drop policy if exists "kv read"  on public.atlas_kv;
create policy "kv read"  on public.atlas_kv for select to authenticated using (public.atlas_approved());
drop policy if exists "rec read" on public.atlas_records;
create policy "rec read" on public.atlas_records for select to authenticated using (public.atlas_approved());
drop policy if exists "files auth read" on storage.objects;
create policy "files auth read" on storage.objects for select to authenticated
  using (bucket_id = 'atlas-files' and public.atlas_approved());

-- 5. trigger akun baru → 'pending' (profil dibuat dengan default kolom)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'name', split_part(new.email,'@',1)), 'pending')
  on conflict (id) do nothing;
  return new;
end $$;

-- 6. admin boleh menghapus akun yang ditolak (baris profil; akun auth dihapus admin lewat dashboard)
drop policy if exists "profiles admin delete" on public.profiles;
create policy "profiles admin delete" on public.profiles for delete to authenticated
  using (public.atlas_role() = 'admin');

-- cek: select email, role from public.profiles order by created_at;

-- 7. akun yang profilnya terhapus boleh membuat profil baru untuk dirinya (sebagai pending)
drop policy if exists "profiles self insert" on public.profiles;
create policy "profiles self insert" on public.profiles for insert to authenticated
  with check (id = auth.uid() and role = 'pending');
