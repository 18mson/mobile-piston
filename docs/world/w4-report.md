# Laporan W4 — DeckLayer

Milestone W4 dari `docs/world/open-world-tour-plan.md` (§6, §11).
Jembatan/overpass/underpass D1–D10 sekarang menjadi lintasan bertingkat:
mobil di dek dan mobil di jalan bawahnya memiliki ketinggian berbeda di
`(x, y)` yang sama (test di `tests/world-deck.test.ts`).

## Yang diimplementasikan

**`VoxelGrid.deckLevels`** (`src/game/voxel/grid.ts`)
- Array `Uint8Array` per kolom, skala level sama dengan `heights`;
  0 = tidak ada dek. Kolom di bawah dek tetap menyimpan tinggi tanah.
- `groundHeightForWorld(wx, wy, zHint)`: permukaan tertinggi
  (tanah/dek) yang ≤ `zHint + MAX_CLIMB_STEP_WU`. Mobil di tanah bawah
  overpass tetap di tanah (dek terlalu jauh di atas `zHint`); mobil di
  dek atau jatuh ke dek menetap di slab. Fallback ke heightfield.
- `getTopHeightWu` untuk pemanggil lama tanpa konteks z.

**Builder** (`src/game/world/deckLayer.ts`, dipanggil
`voxelizeWorldPackage`): untuk tiap `DeckSegment`, profil sepanjang
rampIn → kepingan dek (`zDeckWu` konstan) → rampOut memakai smoothstep
dari tinggi heightfield di ujung ramp; distempel dengan assignment
sampel-terdekat (bukan max-wins, agar profil ramp akurat). Grade tiap
ramp divalidasi ≤8% — pelanggaran dilaporkan sebagai warning.
Ramp yang quest-nya mentok di dead-end graf diperpanjang lurus sampai
panjang authored; kurasi kini meminta panjang minimal untuk grade 8%
(dengan asumsi kaki ramp bisa di dasar sungai terukir).

**Antarmuka & migrasi** (plan §6 — "fisika, proyektil, raycast, respawn
beralih ke `groundHeightFor` dengan `racer.z`"):
- `WorldQuery.groundHeightFor(x, y, zHint)` baru; `SplineWorldQuery`
  pass-through ke `groundHeight` (perilaku lama identik).
- `VoxelWorldQuery.groundHeight` kini mengembalikan permukaan tertinggi
  (aman: grid tanpa dek identik dengan heightfield).
- Migrasi: `physics.ts` (groundAfter memakai `prevZ`),
  `VoxelWorldQuery.isColumnBlocked` (boundary), `isProjectileBlocked`,
  `raycast` (h & prevH), `getRespawnPose` (hint = `racer.z`).
  Tidak dimigrasi (disengaja): `nav.ts` (graf navigasi AI masih
  heightfield — adaptasi event W5/W6), visual render3d (W7).

**Serialisasi v2**: blok RLE `deckLevels` ditambahkan (header 36 byte,
5 panjang). Buffer v1 lama tetap terbaca (deckLevels kosong) — ada
test fixture v1 manual. Grid tanpa dek ter-encode sebagai satu run RLE.

**Koreksi kurasi D3**: pusat plan (2370,600) ternyata menempel pada
fragmen asphalt vertikal di selatan highway; crossing aktual dirt di
bawah highway E–W ada di (2400,530). Spesifikasi D3 di
`tools/world/curateGraph.ts` dikoreksi (center + arah atas/bawah) sesuai
instruksi plan §6, `graph.json`/`decks.json` diregenerasi.

## Hasil terukur (paket alpine asli)

- 101.814 kolom berdek; di tengah tiap D1–D10: tinggi dek = `zDeckWu`
  persis, `groundHeightFor(ground) = ground`, `groundHeightFor(deck) = deck`.
- Tidak ada warning grade (semua ramp ≤8% setelah perbaikan authored ramp).
- `voxelizeWorldPackage` total ±0,4 s; memori grid 14,24 MB (naik dari
  10,68 MB karena `deckLevels`) — tetap <20 MB.
- Determinisme W0: suite penuh hijau (spline pass-through dan grid
  tanpa dek berperilaku identik dengan sebelumnya).

## Checklist acceptance W4

- [x] Array `deckLevel`, builder dari `decks.json` (profil tanjakan +
      validasi kemiringan ≤8%)
- [x] `WorldQuery.groundHeightFor` di `VoxelWorldQuery`/`SplineWorldQuery`
- [x] Migrasi physics, proyektil (`isProjectileBlocked`), raycast, respawn
- [x] Test: mobil di dek D2 vs mobil di jalan bawah beda `z` di (x,y) sama
      (sintetis + semua dek asli D1–D10)
- [x] Test: underpass D3/D4 tidak mengangkat mobil ke dek
- [x] Determinisme track lama tetap hijau (suite penuh)

## Utang tercatat

- Visual slab/pilar/pagar dek: W7 (mesher). Saat ini dek tak terlihat
  khusus di render — mobil melayang mengikuti `groundHeightFor` saja
  bila dilihat dari samping di area W3/W5 awal.
- Kepingan dek D7 hanya 14 px (walk kurasi berhenti di junction truss);
  sisanya masih causeway heightfield W3. Perbaiki di kurasi W6/W7.
- Gate checkpoint di atas dek belum punya field `z` (kerja W6):
  respawn memakai hint `racer.z` mobil saat ini.
- `nav.ts` ( lane height AI) masih heightfield; event di atas dek
  butuh adaptasi di W5/W6 (adapter membaca `groundHeightFor`).
