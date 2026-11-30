/* =====================================================================
   LippoLand ATLAS Online — konfigurasi
   Isi dua nilai di bawah dari Supabase → Project Settings → API
   (lihat TUTORIAL.md langkah 4). Deploy ulang setiap kali file ini diubah.
   ===================================================================== */
window.ATLAS_CLOUD = {
  url:     "https://wjojogrwhqchrggzlrpn.supabase.co",   // Project URL
  anonKey: "sb_publishable_YYKT-2uWgCBzqU8ki97Pcg_yNXFJSlv",                   // publishable (anon) key — aman di browser

  /* basemap orthophoto — tile ada di bucket "basemap" (folder {z}/{x}/{y}.webp) */
  tiles: {
    url: "",                       // kosong = otomatis: <url>/storage/v1/object/public/basemap/{z}/{x}/{y}.webp
    name: "Orthophoto ATR Makassar (30 cm)",
    attribution: "Orthophoto © ATR/BPN · LippoLand",
    minZoom: 12,                   // zoom terkecil yang ada tile-nya
    maxNativeZoom: 19,             // zoom terbesar yang ada tile-nya (30 cm/px)
    bounds: [[-5.2328, 119.3671], [-5.1358, 119.4421]]   // [[lat selatan, lon barat], [lat utara, lon timur]] = cakupan orthophoto
  }
};
