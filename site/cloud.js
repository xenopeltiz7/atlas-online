/* =====================================================================
   LippoLand ATLAS Online — lapisan cloud (Supabase)
   ---------------------------------------------------------------------
   Menggantikan penyimpanan browser ATLAS (localStorage + IndexedDB +
   💾 Simpan HTML) dengan Supabase:
     • atlas_kv        ← kunci "localStorage" data bersama
     • atlas_records   ← store IndexedDB: geo, st, lac, kad, upar
     • bucket atlas-files ← PDF/SVG kadaster (kad/…) & lampiran izin (permit/…)
     • bucket basemap  ← tile orthophoto {z}/{x}/{y}.webp
   Login wajib (Supabase Auth, email + kata sandi). Peran dari tabel
   profiles: admin · editor · viewer. RLS di server menolak tulisan dari
   viewer; di sini tombol edit ikut disembunyikan.
   ===================================================================== */
(function(){
'use strict';
const CFG = Object.assign({url:'', anonKey:'', tiles:{}}, window.ATLAS_CLOUD||{});
const T = Object.assign({url:'', minZoom:12, maxNativeZoom:19, bounds:null, name:'Orthophoto', attribution:'Orthophoto © LippoLand / ATR'}, CFG.tiles||{});

/* kunci yang tetap per-perangkat (preferensi tampilan), bukan data bersama */
const UI_KEYS = new Set(['gmtd_mode_v1','gmtd_mode_remember_v1','gmtd_opacity_v1','gmtd_lorder_v1','gmtd_legshow_v1','gmtd_legend_min_v1',
  'gmtd_sp_on_v1','gmtd_sp_symb_v2','gmtd_sp_show_v1','gmtd_sp_dim_v1','gmtd_sp_face_v1','gmtd_lac_symb_v1','gmtd_kad_target_v1',
  'atlas_area_last_v1','gmtd_idmig_v1','gmtd_osm_cache_v1','gmtd_plan_seen_v1']);
const isUi = k => UI_KEYS.has(k) || /^gmtd_osm/.test(k);
const enc = s => String(s).replace(/[^A-Za-z0-9_.-]/g, c=>'~'+c.charCodeAt(0).toString(16)+'~');

const CLOUD = window.CLOUD = {
  cfg:CFG, sb:null, user:null, profile:null, role:'none', ready:false,
  kv:new Map(),            // key → string (seperti localStorage)
  rec:{},                  // store → Map(id → obj)
  pending:0, failed:0,
  _kvTimers:new Map(), _myDel:new Map(), _fileCache:new Map(),
  canEdit(){ return this.role==='admin'||this.role==='editor'; },
  isApproved(){ return ['admin','editor','viewer'].includes(this.role); },
  isAdmin(){ return this.role==='admin'; },
};

/* ---------------- UI kecil: toast, indikator, overlay login ---------------- */
const css = document.createElement('style'); css.textContent = `
#cloudGate{position:fixed;inset:0;z-index:30000;background:radial-gradient(1200px 600px at 20% 0%,#7E2A2E,#4A1518 60%);display:flex;align-items:center;justify-content:center;font-family:'Plus Jakarta Sans','TT Norms','Segoe UI',system-ui,sans-serif;color:#FEF8ED}
#cloudGate .card{background:#fff;color:#2b2b2b;border-radius:16px;padding:28px 30px;width:360px;max-width:92vw;box-shadow:0 20px 60px rgba(0,0,0,.45)}
#cloudGate h1{margin:0 0 2px;font-size:20px;color:#671F22;letter-spacing:.2px}
#cloudGate .tag{font-size:11px;color:#91764A;font-weight:700;letter-spacing:1px;text-transform:uppercase;margin-bottom:16px}
#cloudGate label{display:block;font-size:11.5px;color:#666;margin:10px 0 4px;font-weight:600}
#cloudGate input{width:100%;box-sizing:border-box;border:1px solid #d7cfc0;border-radius:8px;padding:9px 10px;font-size:13.5px;font-family:inherit}
#cloudGate input:focus{outline:2px solid #91764A;border-color:#91764A}
#cloudGate .btn{width:100%;margin-top:14px;background:#671F22;color:#fff;border:none;border-radius:9px;padding:10px;font-size:13.5px;font-weight:700;cursor:pointer;font-family:inherit}
#cloudGate .btn:disabled{opacity:.6;cursor:wait}
#cloudGate .alt{margin-top:10px;font-size:12px;color:#666;text-align:center}
#cloudGate .alt a{color:#671F22;font-weight:700;cursor:pointer;text-decoration:underline}
#cloudGate .msg{margin-top:10px;font-size:12px;min-height:16px;color:#B71C1C}
#cloudGate .msg.ok{color:#1b7f3b}
#cloudGate .cfgwarn{background:#FFF3CD;border:1px solid #E8C468;color:#5a4300;border-radius:8px;padding:9px 11px;font-size:12px;line-height:1.45}
#cloudGate .foot{margin-top:16px;font-size:10.5px;color:#999;text-align:center}
#cloudGate .wait{background:#FFF8E7;border:1px solid #E8C468;border-radius:10px;padding:14px;font-size:13px;line-height:1.55;color:#4a3b00}
#cloudGate .wait b{color:#671F22}
#cloudGate .btn.sec{background:#fff;color:#671F22;border:1.5px solid #671F22}
#cloudAdmin tr.pend td{background:#FFF8E7}
#cloudAdmin .act{background:#1b7f3b;color:#fff;border:none;border-radius:6px;padding:4px 9px;font-size:11.5px;font-weight:700;cursor:pointer;margin-right:4px;font-family:inherit}
#cloudAdmin .act.rej{background:#B71C1C}
#cloudAdminBtn .n{display:inline-block;min-width:14px;padding:0 4px;border-radius:999px;background:#FE463B;color:#fff;font-size:9.5px;font-weight:800;margin-left:3px;line-height:14px}
#cloudUser{display:flex;align-items:center;gap:6px;margin-left:auto;font-size:11.5px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:3px 6px 3px 10px}
#cloudUser .who{max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#cloudUser .role{font-size:9.5px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;border-radius:999px;padding:2px 7px;background:#91764A;color:#fff}
#cloudUser .role.admin{background:#FE463B}#cloudUser .role.viewer{background:#5c6b73}
#cloudUser button{padding:3px 8px;font-size:11px;border-radius:999px}
#cloudSave{font-size:11px;padding:3px 9px;border-radius:999px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.2);white-space:nowrap}
#cloudSave.busy{background:#C9A227;color:#2b2b2b}#cloudSave.fail{background:#B71C1C}
#cloudToast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:29000;background:#2b2b2b;color:#fff;padding:10px 16px;border-radius:10px;font-size:12.5px;box-shadow:0 8px 30px rgba(0,0,0,.35);display:none;max-width:80vw;font-family:'Plus Jakarta Sans','Segoe UI',system-ui,sans-serif}
#cloudToast.warn{background:#B71C1C}#cloudToast.ok{background:#1b7f3b}
#cloudReload{position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:29000;background:#1C4E80;color:#fff;padding:9px 14px;border-radius:10px;font-size:12.5px;box-shadow:0 8px 30px rgba(0,0,0,.35);display:none;font-family:'Plus Jakarta Sans','Segoe UI',system-ui,sans-serif}
#cloudReload button{margin-left:10px;background:#fff;color:#1C4E80;border:none;border-radius:7px;padding:4px 10px;font-weight:700;cursor:pointer}
#cloudAdmin{position:fixed;inset:0;z-index:29500;background:rgba(0,0,0,.45);display:none;align-items:center;justify-content:center;font-family:'Plus Jakarta Sans','Segoe UI',system-ui,sans-serif}
#cloudAdmin .box{background:#fff;color:#2b2b2b;border-radius:14px;width:640px;max-width:94vw;max-height:84vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.45)}
#cloudAdmin .hd{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid #eee;background:#671F22;color:#fff;border-radius:14px 14px 0 0}
#cloudAdmin .hd b{font-size:14px}#cloudAdmin .hd span{cursor:pointer;font-size:18px}
#cloudAdmin table{width:100%;border-collapse:collapse;font-size:12.5px}
#cloudAdmin th,#cloudAdmin td{padding:8px 12px;border-bottom:1px solid #f0ebe0;text-align:left}
#cloudAdmin th{background:#faf6ee;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#91764A}
#cloudAdmin select{font-family:inherit;font-size:12px;padding:3px 6px;border-radius:6px;border:1px solid #d7cfc0}
#cloudAdmin .note{padding:10px 18px 16px;font-size:11.5px;color:#777;line-height:1.5}
body.mob #cloudUser{margin-left:0;padding:2px 4px 2px 6px;gap:4px}
body.mob #cloudUser .who{display:none}
body.mob #cloudSave{font-size:10px;padding:2px 6px}
body.cloud-viewer .cloud-edit{display:none!important}
body:not(.cloud-admin) #resetAll{display:none!important}
#spSaveHtml{display:none!important}
`; document.head.appendChild(css);

let _toastT=null;
function toast(msg, kind, ms){ let el=document.getElementById('cloudToast'); if(!el){ el=document.createElement('div'); el.id='cloudToast'; document.body.appendChild(el); }
  el.className=kind||''; el.innerHTML=msg; el.style.display='block'; clearTimeout(_toastT); _toastT=setTimeout(()=>{ el.style.display='none'; }, ms||4000); }
CLOUD.toast=toast;
let _deniedT=0;
CLOUD.denied=function(){ const n=Date.now(); if(n-_deniedT<2500) return; _deniedT=n; toast('🔒 Akun Anda hanya bisa <b>melihat</b> — perubahan tidak disimpan. Minta admin menaikkan peran menjadi editor.','warn',5000); };

function saveChip(){ const el=document.getElementById('cloudSave'); if(!el) return;
  if(CLOUD.failed){ el.className='fail'; el.textContent='⚠ gagal menyimpan — periksa koneksi'; el.title='Klik untuk mencoba lagi (muat ulang halaman)'; }
  else if(CLOUD.pending>0){ el.className='busy'; el.textContent='☁ menyimpan…'; }
  else { el.className=''; el.textContent='☁ tersimpan di server'; } }
function busy(p){ CLOUD.pending++; saveChip(); return p.then(r=>{ CLOUD.pending--; saveChip(); return r; }, e=>{ CLOUD.pending--; CLOUD.failed++; saveChip(); console.error('[cloud]',e); toast('⚠ Gagal menyimpan ke server: '+(e&&e.message||e),'warn',6000); throw e; }); }
window.addEventListener('beforeunload', e=>{ if(CLOUD.pending>0){ e.preventDefault(); e.returnValue='Masih ada perubahan yang sedang disimpan ke server.'; } });

/* ---------------- kunci-nilai (pengganti localStorage) ---------------- */
function kvDecode(v){ if(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===1&&typeof v.__s==='string') return v.__s; return JSON.stringify(v); }
function kvEncode(s){ try{ const v=JSON.parse(s); if(v!==null&&typeof v==='object'&&!Array.isArray(v)&&typeof v.__s==='string'&&Object.keys(v).length===1) return {__s:s}; return v; }catch(e){ return {__s:s}; } }
function kvFlush(k){ CLOUD._kvTimers.delete(k); CLOUD.pending--; const has=CLOUD.kv.has(k);
  const q = has ? CLOUD.sb.from('atlas_kv').upsert({key:k, value:kvEncode(CLOUD.kv.get(k)), updated_at:new Date().toISOString(), updated_by:CLOUD.user.id})
                : CLOUD.sb.from('atlas_kv').delete().eq('key',k);
  return busy(q.then(r=>{ if(r.error) throw r.error; return r; })); }
function kvQueue(k){ if(CLOUD._kvTimers.has(k)) clearTimeout(CLOUD._kvTimers.get(k)); else { CLOUD.pending++; saveChip(); } CLOUD._kvTimers.set(k, setTimeout(()=>kvFlush(k), 400)); }
window.CLS = {
  getItem(k){ if(isUi(k)) { try{ return localStorage.getItem(k); }catch(e){ return null; } } const v=CLOUD.kv.get(k); return v===undefined?null:v; },
  setItem(k,v){ v=String(v); if(isUi(k)){ try{ localStorage.setItem(k,v); }catch(e){} return; } if(!CLOUD.canEdit()){ CLOUD.denied(); return; } if(CLOUD.kv.get(k)===v) return; CLOUD.kv.set(k,v); kvQueue(k); },
  removeItem(k){ if(isUi(k)){ try{ localStorage.removeItem(k); }catch(e){} return; } if(!CLOUD.canEdit()){ CLOUD.denied(); return; } if(!CLOUD.kv.has(k)) return; CLOUD.kv.delete(k); kvQueue(k); },
  keys(){ return [...CLOUD.kv.keys()]; },
  get length(){ return CLOUD.kv.size; }, key(i){ return [...CLOUD.kv.keys()][i]||null; }, clear(){ for(const k of [...CLOUD.kv.keys()]) this.removeItem(k); }
};

/* ---------------- rekaman (pengganti IndexedDB gmtd_siteplans) ---------------- */
const ID_OF = {geo:'id', st:'id', lac:'id', upar:'id', kad:'k'};
function revOf(o){ return o.rev||o.grev||o.at||o.added||Date.now(); }
CLOUD.recAll = async function(store){ return [...(CLOUD.rec[store]||new Map()).values()].map(o=>JSON.parse(JSON.stringify(o))); };
CLOUD.recPut = async function(store,obj){
  if(store==='kadpdf') return CLOUD.kadPut(obj);
  if(!CLOUD.canEdit()){ CLOUD.denied(); throw new Error('hanya melihat'); }
  const id=String(obj[ID_OF[store]||'id']); const data=JSON.parse(JSON.stringify(obj));
  (CLOUD.rec[store]||(CLOUD.rec[store]=new Map())).set(id,data);
  return busy(CLOUD.sb.from('atlas_records').upsert({store,id,data,rev:revOf(obj),updated_at:new Date().toISOString(),updated_by:CLOUD.user.id}).then(r=>{ if(r.error) throw r.error; }));
};
CLOUD.recDel = async function(store,id){
  if(store==='kadpdf') return CLOUD.kadDel(id);
  if(!CLOUD.canEdit()){ CLOUD.denied(); return; }
  id=String(id); if(CLOUD.rec[store]) CLOUD.rec[store].delete(id); CLOUD._myDel.set(store+'#'+id, Date.now());
  return busy(CLOUD.sb.from('atlas_records').delete().eq('store',store).eq('id',id).then(r=>{ if(r.error) throw r.error; }));
};
async function fetchAll(table, cols, order){ const out=[]; const page=1000; for(let from=0;;from+=page){ const r=await CLOUD.sb.from(table).select(cols).order(order).range(from,from+page-1); if(r.error) throw r.error; out.push(...r.data); if(r.data.length<page) break; } return out; }
CLOUD.preload = async function(){
  const kv=await fetchAll('atlas_kv','key,value','key'); CLOUD.kv=new Map(kv.map(r=>[r.key, kvDecode(r.value)]));
  const rec=await fetchAll('atlas_records','store,id,data','id'); CLOUD.rec={};
  rec.forEach(r=>{ (CLOUD.rec[r.store]||(CLOUD.rec[r.store]=new Map())).set(r.id, r.data); });
};

/* ---------------- file: PDF/SVG kadaster & lampiran perizinan ---------------- */
const BUCKET='atlas-files';
async function upload(path, body, type){ if(!CLOUD.canEdit()){ CLOUD.denied(); throw new Error('hanya melihat'); }
  const r=await CLOUD.sb.storage.from(BUCKET).upload(path, body, {upsert:true, contentType:type||'application/octet-stream', cacheControl:'60'}); if(r.error) throw r.error; return r.data; }
async function download(path){ const r=await CLOUD.sb.storage.from(BUCKET).download(path); if(r.error){ if(/not found|404|Object not found/i.test(r.error.message||'')) return null; throw r.error; } return r.data; }
async function remove(paths){ const r=await CLOUD.sb.storage.from(BUCKET).remove(paths); if(r.error) throw r.error; }
CLOUD.kadPut = async function(o){ const base='kad/'+enc(o.k); CLOUD._fileCache.set(o.k,{k:o.k,pdf:o.pdf,svg:o.svg||''});
  return busy((async()=>{ await upload(base+'.pdf', new Blob([o.pdf],{type:'application/pdf'}), 'application/pdf'); if(o.svg) await upload(base+'.svg', new Blob([o.svg],{type:'image/svg+xml'}), 'image/svg+xml'); })()); };
CLOUD.kadDel = async function(k){ CLOUD._fileCache.delete(k); const base='kad/'+enc(k); return busy(remove([base+'.pdf', base+'.svg']).catch(()=>{})); };
CLOUD.kadGet = async function(k){ const c=CLOUD._fileCache.get(k); if(c) return c;
  try{ const base='kad/'+enc(k); const pdfB=await download(base+'.pdf'); if(!pdfB) return null; const svgB=await download(base+'.svg').catch(()=>null);
    const o={k, pdf:await pdfB.arrayBuffer(), svg:svgB?await svgB.text():''};
    if(CLOUD._fileCache.size>60) CLOUD._fileCache.delete(CLOUD._fileCache.keys().next().value); CLOUD._fileCache.set(k,o); return o; }catch(e){ console.warn('[cloud] kadGet',e); return null; } };
CLOUD.permPut = async function(fid, file){ try{ await busy(upload('permit/'+enc(fid), file, file.type||'application/octet-stream')); return {ok:true, store:'cloud'}; }catch(e){ return {ok:false, msg:'Gagal mengunggah ke server: '+(e.message||e)}; } };
CLOUD.permGet = async function(rec){ try{ return await download('permit/'+enc(rec.fid)); }catch(e){ return null; } };
CLOUD.permDel = async function(rec){ try{ await busy(remove(['permit/'+enc(rec.fid)])); }catch(e){} };
CLOUD.permWipe = async function(){ try{ const r=await CLOUD.sb.storage.from(BUCKET).list('permit',{limit:1000}); if(r.data&&r.data.length) await remove(r.data.map(f=>'permit/'+f.name)); }catch(e){} };

/* ---------------- basemap orthophoto ---------------- */
CLOUD.tileUrl = function(){ if(T.url) return T.url; if(!CFG.url) return ''; return CFG.url.replace(/\/$/,'')+'/storage/v1/object/public/basemap/{z}/{x}/{y}.webp'; };
CLOUD.homeBounds = function(){ return T.bounds || [[-11.2,94.7],[6.3,141.1]]; };
CLOUD.orthoLayer = function(){ const u=CLOUD.tileUrl(); if(!u||typeof L==='undefined') return null;
  const under=L.tileLayer('https://server.arcgisonline.com/ArcGis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {maxZoom:22, maxNativeZoom:19, attribution:'Esri World Imagery', crossOrigin:'anonymous'});
  const tiles=L.tileLayer(u, {maxZoom:22, maxNativeZoom:T.maxNativeZoom, minNativeZoom:T.minZoom, bounds:T.bounds||undefined, attribution:T.attribution, crossOrigin:'anonymous', errorTileUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'});
  const g=L.layerGroup([under,tiles]); g._atlasOrtho=tiles; return g; };
CLOUD.orthoName = function(){ return T.name||'Orthophoto'; };

/* ---------------- realtime: perubahan oleh pengguna lain ---------------- */
let _rlT=null;
function showReload(who){ let el=document.getElementById('cloudReload'); if(!el){ el=document.createElement('div'); el.id='cloudReload'; el.innerHTML='🔄 Data di server diubah oleh pengguna lain. <button onclick="location.reload()">Muat ulang</button>'; document.body.appendChild(el); } el.style.display='block'; }
function onChange(p){ const n=p.new||{}, o=p.old||{}; const by=n.updated_by; if(by&&CLOUD.user&&by===CLOUD.user.id) return;
  if(p.eventType==='DELETE'){ const key=(o.store? o.store+'#'+o.id : o.key); const t=CLOUD._myDel.get(key); if(t&&Date.now()-t<60000) return; }
  clearTimeout(_rlT); _rlT=setTimeout(showReload, 800); }
CLOUD.realtime = function(){ try{ CLOUD.sb.channel('atlas-changes')
  .on('postgres_changes',{event:'*',schema:'public',table:'atlas_records'},onChange)
  .on('postgres_changes',{event:'*',schema:'public',table:'atlas_kv'},onChange).subscribe(); }catch(e){ console.warn('[cloud] realtime',e); } };

/* ---------------- login ---------------- */
function gateHtml(){ const bad=!CFG.url||!CFG.anonKey||/xxxx|ISI_/.test(CFG.url+CFG.anonKey);
  return `<div class="card"><h1>LippoLand ATLAS</h1><div class="tag">Online · prototype</div>
  ${bad?`<div class="cfgwarn"><b>config.js belum diisi.</b> Masukkan <code>url</code> dan <code>anonKey</code> proyek Supabase Anda di file <code>config.js</code>, lalu deploy ulang. Lihat TUTORIAL.md langkah 4.</div>`:''}
  <div id="cgLogin"><label>Email</label><input id="cgEmail" type="email" autocomplete="username" placeholder="nama@lippoland.id">
  <label>Kata sandi</label><input id="cgPass" type="password" autocomplete="current-password" placeholder="••••••••">
  <button class="btn" id="cgBtn" ${bad?'disabled':''}>Masuk</button>
  <div class="alt">Belum punya akun? <a id="cgToReg">Daftar</a> · <a id="cgForgot">Lupa sandi</a></div></div>
  <div id="cgReg" style="display:none"><label>Nama</label><input id="cgName" placeholder="Nama lengkap">
  <label>Email</label><input id="cgEmail2" type="email" autocomplete="username"><label>Kata sandi (min. 6 karakter)</label><input id="cgPass2" type="password" autocomplete="new-password">
  <button class="btn" id="cgRegBtn" ${bad?'disabled':''}>Buat akun</button>
  <div class="alt">Akun baru <b>menunggu persetujuan admin</b> sebelum bisa mengakses. <a id="cgToLogin">Kembali ke masuk</a></div></div>
  <div class="msg" id="cgMsg"></div><div class="foot">Data tersimpan di server (Supabase). Peran: admin · editor · viewer.</div></div>`; }
function showGate(){ let g=document.getElementById('cloudGate'); if(!g){ g=document.createElement('div'); g.id='cloudGate'; document.body.appendChild(g); } g.innerHTML=gateHtml(); g.style.display='flex';
  const $=id=>document.getElementById(id); const msg=(t,ok)=>{ $('cgMsg').textContent=t; $('cgMsg').className='msg'+(ok?' ok':''); };
  $('cgToReg').onclick=()=>{ $('cgLogin').style.display='none'; $('cgReg').style.display='block'; msg(''); };
  $('cgToLogin').onclick=()=>{ $('cgReg').style.display='none'; $('cgLogin').style.display='block'; msg(''); };
  $('cgForgot').onclick=async()=>{ const email=$('cgEmail').value.trim(); if(!email) return msg('Isi email dulu.'); const r=await CLOUD.sb.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname}); msg(r.error?r.error.message:'Tautan atur-ulang sandi dikirim ke email Anda.',!r.error); };
  const login=async()=>{ const b=$('cgBtn'); b.disabled=true; msg('Memeriksa…',true); const r=await CLOUD.sb.auth.signInWithPassword({email:$('cgEmail').value.trim(), password:$('cgPass').value}); b.disabled=false; if(r.error){ msg(/invalid/i.test(r.error.message)?'Email atau kata sandi salah.':r.error.message); return; } msg(''); };
  $('cgBtn').onclick=login; $('cgPass').onkeydown=e=>{ if(e.key==='Enter') login(); };
  $('cgRegBtn').onclick=async()=>{ const b=$('cgRegBtn'); b.disabled=true; msg('Mendaftar…',true);
    const r=await CLOUD.sb.auth.signUp({email:$('cgEmail2').value.trim(), password:$('cgPass2').value, options:{data:{name:$('cgName').value.trim()}}}); b.disabled=false;
    if(r.error){ msg(r.error.message); return; }
    if(r.data.session){ msg('Akun dibuat — menunggu persetujuan admin.',true); } else { msg('Akun dibuat. Periksa email untuk konfirmasi, lalu masuk.',true); $('cgReg').style.display='none'; $('cgLogin').style.display='block'; $('cgEmail').value=$('cgEmail2').value; } }; }
function hideGate(){ const g=document.getElementById('cloudGate'); if(g) g.style.display='none'; }
let _waitT=null;
function showWaiting(){ let g=document.getElementById('cloudGate'); if(!g){ g=document.createElement('div'); g.id='cloudGate'; document.body.appendChild(g); } g.style.display='flex';
  const who=CLOUD.profile&&(CLOUD.profile.name||CLOUD.profile.email)||CLOUD.user.email;
  g.innerHTML=`<div class="card"><h1>LippoLand ATLAS</h1><div class="tag">Online · prototype</div>
  <div class="wait">⏳ Akun <b>${who}</b> sudah terdaftar dan <b>menunggu persetujuan admin</b>.<br>Setelah admin menyetujui, halaman ini otomatis masuk (dicek tiap 20 detik). Hubungi admin ATLAS bila lama.</div>
  <button class="btn" id="cgRecheck">Cek lagi sekarang</button><button class="btn sec" id="cgOut">Keluar</button>
  <div class="msg ok" id="cgWaitMsg"></div><div class="foot">${CLOUD.user.email}</div></div>`;
  const check=async()=>{ const m=document.getElementById('cgWaitMsg'); if(m) m.textContent='Memeriksa…'; try{ await loadProfile(); }catch(e){}
    if(CLOUD.isApproved()){ clearInterval(_waitT); _waitT=null; if(m) m.textContent='Disetujui sebagai '+CLOUD.role+' — memuat…'; await CLOUD.enter(); }
    else if(m) m.textContent='Belum disetujui ('+new Date().toLocaleTimeString('id-ID')+').'; };
  document.getElementById('cgRecheck').onclick=check;
  document.getElementById('cgOut').onclick=async()=>{ clearInterval(_waitT); await CLOUD.sb.auth.signOut(); location.reload(); };
  clearInterval(_waitT); _waitT=setInterval(check, 20000); }

/* ---------------- header: pengguna, peran, panel admin ---------------- */
function headerChip(){ const h=document.querySelector('header'); if(!h||document.getElementById('cloudUser')) return;
  const d=document.createElement('div'); d.id='cloudUser';
  d.innerHTML=`<span id="cloudSave">☁ tersimpan di server</span><span class="who" title="${CLOUD.user.email}">${CLOUD.profile.name||CLOUD.user.email}</span><span class="role ${CLOUD.role}">${CLOUD.role}</span>${CLOUD.isAdmin()?'<button id="cloudAdminBtn" title="kelola pengguna & peran">👥</button>':''}<button id="cloudOut" title="keluar">⎋</button>`;
  const mb=document.getElementById('mobMenuBtn'), reset=document.getElementById('resetAll');
  if(mb&&mb.parentNode===h) h.insertBefore(d, mb); else if(reset&&reset.parentNode===h) h.insertBefore(d, reset); else h.appendChild(d);   // v2.5: di HP tombol header dipindah ke ☰ menu
  document.getElementById('cloudOut').onclick=async()=>{ if(CLOUD.pending>0&&!confirm('Masih ada perubahan yang sedang disimpan. Tetap keluar?')) return; await CLOUD.sb.auth.signOut(); location.reload(); };
  const ab=document.getElementById('cloudAdminBtn'); if(ab) ab.onclick=openAdmin;
  ['spAdd','spPaint','lacUpload','pgUpload','modeSlice','modeRoad','modeLine','uparBtn','kadBtn','stokBtn','lacHandBtn'].forEach(id=>{ const el=document.getElementById(id); if(el) el.classList.add('cloud-edit'); });
  document.body.classList.toggle('cloud-viewer', !CLOUD.canEdit()); document.body.classList.toggle('cloud-admin', CLOUD.isAdmin());
  if(!CLOUD.canEdit()) setTimeout(()=>toast('👁 Anda masuk sebagai <b>viewer</b> — hanya bisa melihat.','',4500), 800); }
async function openAdmin(){ let m=document.getElementById('cloudAdmin'); if(!m){ m=document.createElement('div'); m.id='cloudAdmin'; document.body.appendChild(m); }
  m.style.display='flex'; m.innerHTML='<div class="box"><div class="hd"><b>👥 Pengguna & peran</b><span id="cloudAdminX">✕</span></div><div class="note">Memuat…</div></div>';
  document.getElementById('cloudAdminX').onclick=()=>{ m.style.display='none'; }; m.onclick=e=>{ if(e.target===m) m.style.display='none'; };
  const r=await CLOUD.sb.from('profiles').select('id,email,name,role,created_at').order('created_at'); if(r.error){ m.querySelector('.note').textContent='Gagal: '+r.error.message; return; }
  const esc=s=>String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const pend=r.data.filter(p=>p.role==='pending'), appr=r.data.filter(p=>p.role!=='pending');
  const prow=p=>`<tr class="pend"><td>${esc(p.name)||'—'}</td><td>${esc(p.email)}</td><td>${new Date(p.created_at).toLocaleDateString('id-ID')}</td><td><button class="act" data-ok="viewer" data-id="${p.id}">✔ Setujui (viewer)</button><button class="act" data-ok="editor" data-id="${p.id}">✔ Editor</button><button class="act rej" data-rej="${p.id}" data-email="${esc(p.email)}">✖ Tolak</button></td></tr>`;
  const rows=appr.map(p=>`<tr><td>${esc(p.name)||'—'}</td><td>${esc(p.email)}</td><td>${new Date(p.created_at).toLocaleDateString('id-ID')}</td><td><select data-id="${p.id}" ${p.id===CLOUD.user.id?'disabled title="peran sendiri tidak bisa diubah"':''}>${['admin','editor','viewer','pending'].map(x=>`<option ${x===p.role?'selected':''}>${x}</option>`).join('')}</select></td></tr>`).join('');
  m.querySelector('.box').innerHTML=`<div class="hd"><b>👥 Pengguna & peran</b><span id="cloudAdminX">✕</span></div>
    ${pend.length?`<div class="note" style="padding-bottom:4px"><b>⏳ Menunggu persetujuan (${pend.length})</b> — pilih peran untuk menyetujui, atau tolak.</div><table><tr><th>Nama</th><th>Email</th><th>Daftar</th><th>Tindakan</th></tr>${pend.map(prow).join('')}</table>`:'<div class="note" style="padding-bottom:4px">Tidak ada pendaftar yang menunggu.</div>'}
    <div class="note" style="padding-bottom:4px"><b>Pengguna aktif (${appr.length})</b></div><table><tr><th>Nama</th><th>Email</th><th>Daftar</th><th>Peran</th></tr>${rows}</table>
    <div class="note"><b>admin</b> = semua hak + kelola pengguna + Reset · <b>editor</b> = upload/edit/hapus data · <b>viewer</b> = hanya melihat · <b>pending</b> = akses dicabut sementara.<br>Pendaftar baru selalu masuk daftar tunggu dulu. Tolak = profil dihapus; kalau orang itu masuk lagi, ia kembali ke daftar tunggu. Akun login-nya sendiri dihapus admin lewat Supabase → Authentication → Users.</div>`;
  document.getElementById('cloudAdminX').onclick=()=>{ m.style.display='none'; };
  const refresh=()=>{ openAdmin(); updatePendingBadge(); };
  m.querySelectorAll('button[data-ok]').forEach(b=>{ b.onclick=async()=>{ b.disabled=true; const r=await CLOUD.sb.from('profiles').update({role:b.dataset.ok}).eq('id',b.dataset.id); if(r.error){ toast('Gagal: '+r.error.message,'warn'); b.disabled=false; } else { toast('Disetujui sebagai '+b.dataset.ok+'. Halaman pengguna itu masuk otomatis dalam ≤ 20 detik.','ok'); refresh(); } }; });
  m.querySelectorAll('button[data-rej]').forEach(b=>{ b.onclick=async()=>{ if(!confirm('Tolak dan hapus '+b.dataset.email+' dari daftar?')) return; const r=await CLOUD.sb.from('profiles').delete().eq('id',b.dataset.rej); if(r.error) toast('Gagal: '+r.error.message,'warn'); else { toast('Ditolak.','ok'); refresh(); } }; });
  m.querySelectorAll('select').forEach(s=>{ s.onchange=async()=>{ const r=await CLOUD.sb.from('profiles').update({role:s.value}).eq('id',s.dataset.id); if(r.error){ toast('Gagal: '+r.error.message,'warn'); } else toast('Peran diperbarui — berlaku saat pengguna itu memuat ulang halaman.','ok'); }; }); }
async function updatePendingBadge(){ const b=document.getElementById('cloudAdminBtn'); if(!b) return; try{ const r=await CLOUD.sb.from('profiles').select('id',{count:'exact',head:true}).eq('role','pending'); const n=r.count||0; b.innerHTML='👥'+(n?`<span class="n">${n}</span>`:''); b.title=n?n+' pendaftar menunggu persetujuan':'kelola pengguna & peran'; }catch(e){} }

/* ---------------- boot ---------------- */
async function loadProfile(){ const r=await CLOUD.sb.from('profiles').select('id,email,name,role').eq('id',CLOUD.user.id).maybeSingle();
  if(r.error) throw r.error;
  if(!r.data){ const nm=(CLOUD.user.user_metadata&&CLOUD.user.user_metadata.name)||CLOUD.user.email.split('@')[0]; await CLOUD.sb.from('profiles').insert({id:CLOUD.user.id,email:CLOUD.user.email,name:nm,role:'pending'}).then(()=>{}); CLOUD.profile={id:CLOUD.user.id,email:CLOUD.user.email,name:nm,role:'pending'}; }
  else CLOUD.profile=r.data; CLOUD.role=CLOUD.profile.role||'pending'; }
CLOUD.enter = async function(){ await CLOUD.preload(); hideGate(); runApp(); headerChip(); CLOUD.realtime(); if(CLOUD.isAdmin()){ updatePendingBadge(); setInterval(updatePendingBadge, 60000); } };
function runApp(){ const src=document.getElementById('__hubApp'); if(!src||src.dataset.ran) return; src.dataset.ran='1';
  const s=document.createElement('script'); s.id='__hubAppRun'; s.textContent=src.textContent; document.body.appendChild(s); }
CLOUD.boot = async function(){
  if(!window.supabase||!CFG.url||!CFG.anonKey){ showGate(); return; }
  CLOUD.sb = window.supabase.createClient(CFG.url, CFG.anonKey, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:true}});
  const start=async(session)=>{ if(CLOUD.ready) return; CLOUD.ready=true; CLOUD.user=session.user;
    try{ const g=document.getElementById('cloudGate'); if(g){ const m=g.querySelector('#cgMsg'); if(m){ m.textContent='Memuat data dari server…'; m.className='msg ok'; } }
      await loadProfile();
      if(!CLOUD.isApproved()){ showWaiting(); return; }
      await CLOUD.enter();
    }catch(e){ console.error(e); CLOUD.ready=false; showGate(); const m=document.getElementById('cgMsg');
      let hint=''; try{ const r=await fetch(CFG.url.replace(/\/$/,'')+'/auth/v1/health',{headers:{apikey:CFG.anonKey}}); hint=r.ok?' Server Supabase bisa dihubungi — ini kesalahan di halaman; kirim pesan ini ke pengembang.':' Server Supabase membalas '+r.status+'.'; }catch(x){ hint=' Server Supabase tidak bisa dihubungi dari jaringan ini — coba ganti WiFi/data seluler.'; }
      if(/relation .* does not exist/i.test(e.message||'')) hint=' Tabel belum ada — jalankan supabase/schema.sql.';
      if(m) m.textContent='Gagal memuat: '+(e.message||e)+'.'+hint; } };
  const {data:{session}} = await CLOUD.sb.auth.getSession();
  if(session) start(session); else showGate();
  CLOUD.sb.auth.onAuthStateChange((ev,s)=>{ if(ev==='SIGNED_IN'&&s) start(s); if(ev==='SIGNED_OUT'){ location.reload(); } if(ev==='PASSWORD_RECOVERY'){ const np=prompt('Masukkan kata sandi baru (min. 6 karakter):'); if(np) CLOUD.sb.auth.updateUser({password:np}).then(r=>toast(r.error?r.error.message:'Kata sandi diperbarui.', r.error?'warn':'ok')); } });
};
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', ()=>CLOUD.boot()); else CLOUD.boot();
})();
