# Laporan W6 — Checkpoint dan Navigasi

Milestone W6 dari `docs/world/open-world-tour-plan.md` (§7.1, §8.2, §11).

## Yang diimplementasikan

**Gate sadar-dek** (§8.2)
- `CheckpointGate` diperluas: `z` (elevasi permukaan gate), `layer`
  (−1 underpass / 0 tanah / 1 dek), `timeBonusSec`, `optional`.
- Adapter (`eventAdapter.ts`) mengisi layer dari posisi arc checkpoint
  pada rute: di dalam span kepingan dek → `z = zDeckWu` dari
  `decks.json` (preferensi span dek di batas arc, mis. checkpoint D6
  di ujung kepingan); checkpoint `kind:'gate'` memakai `headingDeg`
  authored sebagai orientasi gate, bukan tangen sampel.
  Checkpoint D1 (node di tengah kepingan dek yang tidak displit graf)
  dideteksi via jarak ke polyline edge dek ≤3 px — tanpa ini gate
  ter-resolve ke tanah dan mobil di atas dek tidak pernah memicunya
  (ditemukan lewat regresi AI touge-utara, diperbaiki di sesi yang sama).
- `VoxelWorldQuery` menyelesaikan `z` yang belum terisi dari grid
  (dek → tinggi slab di kolom gate, lainnya → heightfield).
- `isPassingGate(gate, x, y, prevX, prevY, z?)`: bila gate punya
  layer+z dan elevasi mobil berbeda >2 wu → tidak terpicu. Gate lama
  (tanpa layer) perilakunya identik seperti sebelumnya — determinisme
  track lama tidak berubah.

**Progresi berurutan + bonus** (`advanceProgress`)
- Sprint tetap hanya memeriksa gate target berikutnya: melewati
  checkpoint yang lebih jauh tidak maju (acceptance “menolak
  checkpoint tidak berurutan” — teruji).
- Gate `optional` boleh dilewati: melewati gate wajib berikutnya
  melompati yang opsional tanpa bonus.
- `timeBonusSec` mengurangi `lapStartTime` saat gate dilewati
  (sprint & circuit; satuan detik). Gate authored saat ini belum ada
  yang opsional — mesinnya teruji via event modifikasi di test.

**Navigasi**
- `navigationPathPoints(pkg, fromWu, targetWu)` di adapter: jalur
  graf terpendek (wu) dari node terdekat ke node checkpoint — dipakai
  HUD/minimap dan (W9) routing free-roam. Di dalam race, tulang punggung
  spline event sudah mengikuti rute yang sama sehingga racing-line mesh
  lama (`racingLineMesh`) menggambar garis navigasi event apa adanya.
- Snapshot RaceSim kini membawa `nextGateX/Y/S`, bearing relatif
  (`nextGateBearingRad`), dan jarak — RaceHud menampilkan panah arah
  berputar + jarak “123m” di plate checkpoint dan flash sesaat saat
  gate berganti; engine membunyikan chime 880 Hz saat gate terlewati.
- TrackMinimap menggambar marker emas di posisi gate berikutnya
  (transform radar yang sama dengan track ribbon).

## Hasil teruji (`tests/world-gate.test.ts`, 10 test)

- `isPassingGate`: terpicu di elevasi dek, tidak dari jalan bawah /
  terlalu tinggi; gate legacy tanpa layer tidak terpengaruh elevasi.
- Adapter: gate D6 touge-utara ter-tag `layer=1, z=6`; orientasi
  `headingDeg` bekerja; bonus/optional tersalin ke gate.
- Query asli highway-dash: crossing gate-2 sebelum gate-1 ditolak;
  crossing berurutan maju; bonus 5 s diterapkan (`lapStartTime`
  10→5); skip opsional menyelesaikan tanpa bonus.
- Query asli touge-utara: crossing gate D6 pada z=0 (di bawah dek)
  tidak memicu; pada z=6 memicu dan maju.
- `navigationPathPoints` west-gate → pitcheckpoint menghasilkan jalur
  graf valid dari titik asal ke titik tujuan persis.

## Checklist acceptance W6

- [x] `WorldCheckpoint` → `CheckpointGate`; deteksi dek-aware
- [x] Garis navigasi: jalur graf tersedia (`navigationPathPoints`) +
      racing-line event mengikuti rute; panah HUD; jarak HUD;
      marker minimap
- [x] Efek lewat checkpoint: chime engine + flash plate HUD; bonus waktu
- [x] Event berurutan menolak checkpoint tidak berurutan
- [x] Checkpoint di jalan bawah tidak terpicu dari dek di atasnya
      (dan sebaliknya)

## Catatan / utang

- Skipping opsional hanya diimplementasikan untuk sprint (jalur
  circuit dibaca apa adanya); authored circuit events saat ini tidak
  punya checkpoint opsional.
- Resolusi `z` gate di query bergantung grid yang sama dengan gate
  dibuatnya; gate dari editor (tanpa layer) tidak terkena cek elevasi.
- Rendering 3D gate/dan efek partikel di dunia: W7.
- Routing navigasi free-roam antar-event (tour): W9 memakai helper yang
  sama.
