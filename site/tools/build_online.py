#!/usr/bin/env python3
"""Bangun LippoLand ATLAS Online (index.html) dari ATLAS v2.4 offline.
Perubahan: penyimpanan → Supabase (cloud.js), login & peran, basemap orthophoto,
data bawaan dikosongkan, 💾 Simpan HTML disembunyikan."""
import re, sys, json, pathlib

SRC = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/home/claude/atlas24.html')
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else '/home/claude/online/index.html')
s = SRC.read_text(encoding='utf-8')
n0 = len(s)

def must(old, new, count=1, where=None):
    """ganti teks; wajib ketemu tepat `count` kali (bila count>0)."""
    global s
    c = s.count(old)
    if count and c != count:
        raise SystemExit(f'PATCH GAGAL ({where or old[:60]!r}): ditemukan {c}x, diharapkan {count}x')
    s = s.replace(old, new)

# ---------- 0. pisahkan blok __hubApp agar penggantian hanya di dalamnya ----------
m = re.search(r'<script id="__hubApp">', s)
assert m, '__hubApp tidak ditemukan'
app_start = m.end(); app_end = s.find('</script>', app_start)
# cari </script> penutup yang benar: blok ini berisi string "<\/script>" (di-escape), jadi yang pertama tanpa escape adalah penutup
app = s[app_start:app_end]
head_part, tail_part = s[:m.start()], s[app_end:]

def papp(old, new, count=1, where=None):
    global app
    c = app.count(old)
    if count and c != count:
        raise SystemExit(f'PATCH APP GAGAL ({where or old[:70]!r}): ditemukan {c}x, diharapkan {count}x')
    app = app.replace(old, new)

# ---------- 1. snapshot pristine (untuk Simpan HTML) dimatikan ----------
app = re.sub(r'window\.__HUB_PRISTINE=\(function\(\)\{.*?\}\)\(\);', 'window.__HUB_PRISTINE=null; /* [online] Simpan HTML tidak dipakai */', app, count=1, flags=re.S)

# ---------- 2. localStorage → CLS (cloud) ----------
papp("Object.keys(localStorage).filter(x=>x.indexOf('gmtd_pf_')===0).forEach(x=>localStorage.removeItem(x));",
     "CLS.keys().filter(x=>x.indexOf('gmtd_pf_')===0).forEach(x=>CLS.removeItem(x)); CLOUD.permWipe();", 1, 'permWipe')
app = app.replace('localStorage', 'CLS')

# ---------- 3. IndexedDB siteplan → CLOUD.rec* ----------
i = app.index("/* ---------- IndexedDB: store 'geo'")
j = app.index("function spdbDel(store, id)"); j = app.index('\n', j) + 1
app = app[:i] + """/* ---------- [online] penyimpanan rekaman di Supabase (lihat cloud.js) ---------- */
let _spdb = null, _spdbBad = false;
function spdbOpen(){ return Promise.resolve(null); }
function spdbAll(store){ return CLOUD.recAll(store); }
function spdbPut(store, obj){ return CLOUD.recPut(store, obj); }
function spdbDel(store, id){ return CLOUD.recDel(store, id); }
""" + app[j:]
papp("async function kadGetFile(k){ try{ const db=await spdbOpen(); return await new Promise((res,rej)=>{ const r=db.transaction('kadpdf','readonly').objectStore('kadpdf').get(k); r.onsuccess=()=>res(r.result||null); r.onerror=()=>rej(r.error); }); }catch(e){ return null; } }",
     "async function kadGetFile(k){ return CLOUD.kadGet(k); }", 1, 'kadGetFile')

# ---------- 4. file perizinan → Storage ----------
i = app.index('/* ---------- penyimpanan file: IndexedDB + fallback CLS ---------- */')
j = app.index('window.permOpenFile = async function')
app = app[:i] + """/* ---------- [online] file lampiran perizinan di Supabase Storage (bucket atlas-files/permit) ---------- */
const LS_FILE_MAX = 50*1024*1024;
async function permFilePut(fid, file){ if(file.size>LS_FILE_MAX) return {ok:false, msg:'File > 50 MB — kecilkan dulu.'}; return CLOUD.permPut(fid, file); }
function dataUrlToBlob(d){ const i=d.indexOf(','); const mime=(d.slice(0,i).match(/:(.*?);/)||[null,'application/octet-stream'])[1]; const bin=atob(d.slice(i+1)); const arr=new Uint8Array(bin.length); for(let j=0;j<bin.length;j++) arr[j]=bin.charCodeAt(j); return new Blob([arr],{type:mime}); }
async function permFileBlob(rec){ if(rec.store==='ls'){ const d=CLS.getItem('gmtd_pf_'+rec.fid); return d?dataUrlToBlob(d):null; } return CLOUD.permGet(rec); }
async function permFileDel(rec){ if(rec.store==='ls'){ try{ CLS.removeItem('gmtd_pf_'+rec.fid); }catch(e){} return; } return CLOUD.permDel(rec); }
""" + app[j:]

# ---------- 5. basemap orthophoto ----------
papp("sat.addTo(map);\n", "const ortho = CLOUD.orthoLayer();   // [online] orthophoto (tile di Supabase Storage) di atas Esri\n(ortho||sat).addTo(map);\n", 1, 'basemap add')
papp("{'Satelit (Esri)':sat, 'OpenStreetMap':osm},", "Object.assign(ortho?{[CLOUD.orthoName()]:ortho}:{}, {'Satelit (Esri)':sat, 'OpenStreetMap':osm}),", 1, 'basemap ctl')
papp("map.fitBounds(INDO_BOUNDS);", "map.fitBounds(CLOUD.homeBounds());", 2, 'home bounds')

# ---------- 6. teks: Simpan HTML → tersimpan di server ----------
app = app.replace("Klik <b>💾 Simpan HTML</b> agar tertanam permanen di file ini.", "Tersimpan otomatis di server.")
app = app.replace("Klik <b>💾 Simpan HTML</b> agar tertanam di file.", "Tersimpan otomatis di server.")
app = app.replace("klik <b>💾 Simpan HTML</b> agar tertanam di file.", "tersimpan otomatis di server.")
app = app.replace("Klik <b>💾 Simpan HTML</b> agar PDF ikut tertanam di file.", "PDF tersimpan di server.")
app = app.replace("💾 Simpan HTML menyertakan PDF-nya agar ikut ke laptop lain.", "PDF tersimpan di server dan bisa dibuka dari perangkat mana pun.")
app = app.replace("setBar('⚠ Penyimpanan browser (IndexedDB) tidak tersedia — perubahan siteplan hanya bertahan di sesi ini. Gunakan <b>💾 Simpan HTML</b> agar permanen.');",
                  "setBar('⚠ Gagal menyimpan ke server — periksa koneksi internet, lalu ulangi perubahan.');")
app = app.replace("File PDF tidak ditemukan di penyimpanan browser ini — buat ulang di mode Kadaster atau buka file HTML yang menyertakan PDF.", "File PDF tidak ditemukan di server — buat ulang di Cadastre Builder.")
assert 'Simpan HTML</b>' not in app, [l for l in app.split('\n') if 'Simpan HTML</b>' in l][:3]

app = app.replace("gambar kadaster/unit tersimpan di file/browser ini", "gambar kadaster/unit tersimpan di server")
# nama file ekspor
app = app.replace("LippoLand_ATLAS_v2.4_", "LippoLand_ATLAS_Online_")

s = head_part + '<script id="__hubApp" type="text/plain">' + app + tail_part

# ---------- 7. data bawaan dikosongkan (parcel GMTD); RTRW & OSM tetap sebagai referensi ----------
i = s.index('const DATA={"parcels":['); j = s.index('\nconst RTRW=', i)
s = s[:i] + 'const DATA={"parcels":[]};   /* [online] mulai dari nol — parcel masuk lewat ⬆ Upload boundary */' + s[j:]

# ---------- 8. head: config + supabase + cloud; judul & pil versi ----------
must('<title>LippoLand ATLAS — Asset Tracking &amp; Land Analytics System</title>',
     '<title>LippoLand ATLAS Online — Asset Tracking &amp; Land Analytics System</title>', 1, 'title')
must('<span class="ver">v2.4</span>', '<span class="ver">v2.4 · ONLINE</span>', 1, 'ver')
must('<div class="gcredit">LippoLand ATLAS v2.4 · Divisi Masterplanning</div>', '<div class="gcredit">LippoLand ATLAS v2.4 Online · Divisi Masterplanning · data tersimpan di server</div>', 1, 'gcredit')
hi = s.index('</head>')   # yang pertama = head asli
s = s[:hi] + '<script src="config.js"></script>\n<script src="vendor/supabase.js"></script>\n' + s[hi:]
# cloud.js dimuat paling akhir (setelah gubEngine & __hubApp text/plain), menjalankan __hubApp setelah login
last_body = s.rfind('</body>')
s = s[:last_body] + '<script src="cloud.js"></script>\n' + s[last_body:]

OUT.write_text(s, encoding='utf-8')
print(f'OK  {SRC.name} {n0:,} → {OUT} {len(s):,} byte')
