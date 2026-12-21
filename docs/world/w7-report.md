# Laporan W7 — Render Dunia Besar

Milestone W7 dari `docs/world/open-world-tour-plan.md` (§10, §11).
Streaming chunk, LOD, dan far-terrain ternyata **sudah ada** untuk track
biasa (`ChunkMeshManager`, `farTerrain`, `mesherWorker`); W7 membuat
ketiganya benar untuk grid dunia 2576×1449 dan menambahkan render dek,
air terjun, dan visual gate event.

## Yang diimplementasikan

**Mesher dek** (`src/game/voxel/mesher.ts`)
- `ChunkInput.deckLevels` opsional (window padded seperti heights;
  absen = perilaku lama persis, test membuktikan chunk identik).
- Pass per-kolom: top face `MAT_DECK` di level dek + rail lip +2 level
  (1 wu) pada kolom tepi slab, skirt ke permukaan tetangga (ground/dek),
  dan box pilar 1 kolom pada kolom bertanda `FLAG_DECK_PILLAR`.
- Builder (`deckLayer.ts`) menandai kolom pilar tiap ~24 px ref di zona
  dek bila `pillars: true` dan slab ≥2 wu di atas tanah.
- Worker: `deckLevels` ikut ter-transfer; chunk tanpa dek tidak berubah.

**Streaming untuk dunia besar** (sudah ada, diverifikasi & disesuaikan)
- Radius pandang per profil (desktop 16 chunk ≈1024 wu, mobile-low 10),
  LOD1 di luar `lodDistanceChunks`, anggaran meshing per frame
  (8 desktop / 4 mobile-low job), antrian prioritas jarak, unload +
  dispose geometri di luar radius+2 → memori tertutup oleh radius,
  bukan ukuran dunia (3.726 chunk).
- Pre-warm sinkron 25 chunk di sekitar startPoint (frame pertama tidak
  kosong).
- Far terrain berbasis grid yang sama (`createFarTerrain`): satu mesh
  kasar di bawah chunk streamed, warna per material (termasuk snow/
  pond/riverbed), tenggelam 2 wu untuk menghindari z-fighting; dek
  tidak digambar di LOD jauh (ditutupi fog).
- Sky dome kini **mengikuti fokus kamera** — sebelumnya sphere r=900 di
  origin membuat langit hilang di sudut jauh dunia (±988 scene unit).
- Chunk streaming budget diuji headless (`ChunkMeshManager` sinkron):
  ≤ budget per update, unload saat fokus berpindah jauh.

**Air & air terjun**
- Ripple shader yang ada memeriksa flag water (pond/sea/puddle);
  riverbed/snow/deck dirender dari definisi material (warna/grip).
- Foam air terjun: disc putih semi-transparan berdenyut di 3 titik
  plan (690,420), (1330,1090), (1690,1250) ref-px pada grid ukuran
  dunia (`createWaterfallFoam`, hanya cols ≥2000).

**Visual gate event**
- `createVoxelWorld` menerima gates opsional; `createCheckpointGateGroup`
  memakai gate yang diberikan (sebelumnya hanya alpine builtin) dengan
  baseY dari permukaan tertinggi (dek-aware). Plumbing:
  engine → `Renderer3D(..., gates)` → `createVoxelWorld`. Aktivasi
  gate aktif sudah terhubung ke `nextGate` snapshot yang ada.

## Checklist acceptance W7

- [x] Streaming chunk + worker, LOD jauh dari grid, anggaran mesh/frame
      (sudah ada untuk track; kini terverifikasi untuk grid 2576×1449
      lewat test manager)
- [x] Render dek (slab+skirt+rail lip) / pilar / pagar (lip tepi)
- [x] Air (ripple shader + pond/riverbed), salju (material def + mesher),
      air terjun (foam beranimasi)
- [~] 60 FPS / heap datar 10 menit: **belum terverifikasi headless**
      (tidak ada GPU di environment test). Anggaran dirancang diam:
      radius pandang membatasi chunk aktif (±π·16²≈800 chunk desktop
      maksimum, jauh lebih sedikit yang bergeometri padat), unload +
      dispose di luar radius. Perlu sesi manual di perangkat target:
      berkendara highway & dirt sambil memantau FPS dan heap
      (task W14 soak test akan menutupnya secara formal).
- [~] Pop-in: far-terrain menutup horizon di luar radius streaming dan
      fog menyamarkan sambungan; radius dekat 640–1024 wu ≫ 150 wu.
      Verifikasi visual tetap manual.

## Utang tercatat

- Bangunan (grandstand/pit/gantry/truss) → W8.
- Pagar jembatan masih lip tepi 1 wu, bukan railing posts penuh.
- Foam air terjun statis berdenyut opacity, bukan partikel sprite.
- Bayangan baked dari gambar referensi → W11.
