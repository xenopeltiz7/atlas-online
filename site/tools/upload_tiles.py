#!/usr/bin/env python3
"""
Unggah tile orthophoto (folder {z}/{x}/{y}.webp) ke bucket "basemap" Supabase Storage.

Pakai:
  python upload_tiles.py --url https://XXXX.supabase.co --key SERVICE_ROLE_KEY --dir tiles

  --key   : service_role key (Project Settings → API → service_role). JANGAN dipakai di browser/config.js.
  --dir   : folder tile hasil gdal2tiles / QGIS (berisi subfolder 12, 13, … 19)
  --bucket: nama bucket (default basemap)
  --workers: jumlah unggahan paralel (default 8)

Bisa dijalankan ulang: file yang sudah terunggah dicatat di <dir>/.uploaded.txt dan dilewati.
Hanya butuh Python 3.8+ (tanpa pustaka tambahan).
"""
import argparse, os, sys, time, threading, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

ap = argparse.ArgumentParser()
ap.add_argument('--url', required=True); ap.add_argument('--key', required=True)
ap.add_argument('--dir', required=True); ap.add_argument('--bucket', default='basemap')
ap.add_argument('--workers', type=int, default=8); ap.add_argument('--ext', default='.webp')
a = ap.parse_args()
base = a.url.rstrip('/') + '/storage/v1/object/' + a.bucket + '/'
mime = {'.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'}[a.ext]

done_path = os.path.join(a.dir, '.uploaded.txt')
done = set()
if os.path.exists(done_path):
    done = set(l.strip() for l in open(done_path, encoding='utf-8') if l.strip())
files = []
for z in sorted(os.listdir(a.dir)):
    if not z.isdigit(): continue
    for x in os.listdir(os.path.join(a.dir, z)):
        if not x.isdigit(): continue
        for y in os.listdir(os.path.join(a.dir, z, x)):
            if y.endswith(a.ext): files.append(f'{z}/{x}/{y}')
todo = [f for f in files if f not in done]
print(f'{len(files)} tile ditemukan, {len(done)} sudah terunggah, {len(todo)} akan diunggah → {base}')
if not todo: sys.exit(0)

lock = threading.Lock(); log = open(done_path, 'a', encoding='utf-8'); n_ok = 0; n_err = 0; t0 = time.time()

def put(rel):
    data = open(os.path.join(a.dir, rel), 'rb').read()
    req = urllib.request.Request(base + rel, data=data, method='POST', headers={
        'Authorization': 'Bearer ' + a.key, 'apikey': a.key, 'Content-Type': mime,
        'x-upsert': 'true', 'cache-control': '31536000'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                r.read(); return rel, None
        except urllib.error.HTTPError as e:
            body = e.read().decode('utf-8', 'ignore')[:200]
            if e.code in (429, 500, 502, 503, 504) and attempt < 3: time.sleep(1.5 * (attempt + 1)); continue
            return rel, f'HTTP {e.code}: {body}'
        except Exception as e:
            if attempt < 3: time.sleep(1.5 * (attempt + 1)); continue
            return rel, str(e)

with ThreadPoolExecutor(max_workers=a.workers) as ex:
    futs = [ex.submit(put, f) for f in todo]
    for i, fu in enumerate(as_completed(futs), 1):
        rel, err = fu.result()
        with lock:
            if err: n_err += 1; print(f'\n  GAGAL {rel}: {err}')
            else: n_ok += 1; log.write(rel + '\n'); log.flush()
            if i % 100 == 0 or i == len(todo):
                el = time.time() - t0; rate = i / el if el else 0
                print(f'\r  {i}/{len(todo)}  ok={n_ok} gagal={n_err}  {rate:.1f} tile/s  sisa ≈ {int((len(todo)-i)/rate) if rate else 0}s   ', end='', flush=True)
print(f'\nSelesai: {n_ok} terunggah, {n_err} gagal, {time.time()-t0:.0f} s. Jalankan ulang perintah yang sama bila ada yang gagal.')
