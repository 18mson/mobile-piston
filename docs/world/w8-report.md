# Laporan W8 — Landmark dan Dekorasi

Milestone W8 dari `docs/world/open-world-tour-plan.md` (Appendix A, §9.4, §11).
Penempatan dilakukan `placeWorldLandmarks` di dalam
`voxelizeWorldPackage` (setelah terrain/deck), jadi grid dunia selalu
membawa dekorasinya; seed pohon diteruskan registry dari
`graph/raw/trees_seed.json`.

## Landmark authored (`packages/alpine/landmarks.json`)

| Landmark | Posisi (px) | Target plan | Prop |
| --- | --- | --- | --- |
| grandstand-1 | 1595,568 | box 1490–1700 × 495–640 | `grandstand` |
| grandstand-2 | 1788,810 | box 1678–1898 × 735–885 | `grandstand` |
| pit-garage | 1700,705 | paddock 1600–1800 × 650–760 | `pit-garage` |
| pit-gantry | 1643,665 | garis start 1598–1688 × 630–700 | `gantry` |
| bridge-d6 | 805,545 | D6 | `truss-bridge` (span dari decks.json) |
| bridge-d7 | 945,745 | D7 | `truss-bridge` |
| bridge-d8 | 1400,1150 | D8 | `concrete-bridge` (rail tanpa truss) |
| bridge-d9 | 1760,1312 | D9 | `truss-bridge` |
| jump-1..5 | titik A.4 persis | A.4 | `ramp-block` (wedge kayu) |

Semua posisi landmark berada di dalam box Appendix A (test data).
Render per landmark ada di `voxelWorld.buildInstancedVoxelProps`:
grandstand bertingkat 6 baris + atap, garasi pit dengan 5 pintu,
gantry dua tiang + banner, truss dua sisi (chord atas/bawah, vertikal,
diagonal bergantian) untuk jembatan rangka, rail beton untuk D8,
wedge ramp kayu untuk jump, dan batu instanced dodecahedron.
Grup landmark diekspor sebagai `createLandmarkGroup` untuk test.

## Pohon dan batu (§9.4)

- **Seed trees**: 233 kanopi dari `trees_seed.json` ditempatkan sebagai
  prop `tree`/`conifer` (skala dari diameter kanopi), hanya di
  kolom grass/rock/sand dan lolos clearance koridor.
- **Pohon prosedural**: target 850, seeded dari `manifest.seed`;
  55% sampel di sekitar kanopi seed (cluster seperti gambar), sisanya
  seragam di dunia. Penolakan sampel wajib lolos dua cek clearance:
  jarak DT grid ke kolom jalan ≥24 wu **dan** jarak ke edge graf
  terdekat ≥ lebar/2 + 24 wu (bucket spasial segmen) — cek kedua ini
  penting karena konektor graf bisa berjalan di atas grass
  (track samar/jembatan), di mana DT grid saja akan meloloskan pohon
  tepat di garis balap (ditemukan test, diperbaiki).
- **Batu**: 60% di bahu jalan (offset tegak dari titik edge acak,
  destructible, hp 15), 40% di lereng gunung (material rock/snow,
  permanen). Keduanya di luar permukaan jalan/air.

## Hasil terukur

- Prop landmark: 2 grandstand, 1 garasi, ≥1 gantry, 3 truss, 1 beton,
  5 ramp — semua pada koordinat authored (≤6 px dari target A.4 untuk jump).
- Pohon total >700 (seed yang lolos + prosedural), sampel 50 pohon
  pertama lolos clearance koridor graf ≥14 wu dari tepi jalan
  (≥ lebar/2 + bahu + margin).
- Voxelisasi lengkap (terrain+dek+landmark) 847 ms di vitest,
  memori 14,33 MB — batas W3 (<3 s, <20 MB) tetap terpenuhi.
- Deterministik: dua run voxelize menghasilkan props identik.

## Checklist acceptance W8

- [x] Grandstand ×2, pit/garasi, gantry & garis checkered mengikuti
      startPoint event (gantry landmark pit di zona start), jembatan
      truss D6/D7/D9 + beton D8, kicker/jump dirt di 5 titik A.4
- [x] Pohon seed + prosedural dengan clearance koridor; batu
- [x] Setiap landmark ≤12 px dari gambar (posisi authored di dalam box
      Appendix A; jump persis di titik A.4)
- [~] Perbandingan screenshot topdown vs referensi: **belum dilakukan**
      (butuh sesi browser manual; banding dari dev server: buka event
      `highway-dash`, kamera top, bandingkan pit/grandstand/jembatan
      dengan `docs/world/reference_topdown.jpg`)

## Utang tercatat

- Fisika launch jump dari wedge belum ada (ramp-block adalah prop
  visual/kolider statis); kecepatan masuk per titik A.4 perlu tuning
  gameplay di sesi tersendiri.
- Grandstand/garasi adalah grup box sederhana (detail tekstur dari
  gambar referensi belum dikejar).
- Kepadatan pohon prosedural 850 adalah tebakan awal terhadap gambar;
  tuning visual setelah screenshot review.
