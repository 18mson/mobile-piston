# alpine world package

Data statis untuk dunia Alpine dari gambar topdown 2576x1449
(`docs/world/reference_topdown.jpg`). Semua koordinat di paket ini piksel
gambar (x kanan, y bawah) kecuali disebut `Wu`.

| File paket | Asal di `world-seed.zip` |
| --- | --- |
| `masks/asphalt.png` | `masks/clean_asphalt.png` |
| `masks/dirt.png` | `masks/clean_dirt.png` |
| `masks/water.png` | `masks/clean_water.png` |
| `masks/water_upper.png` | `masks/clean_water_upper.png` |
| `masks/mountain.png` | `masks/clean_mountain.png` |
| `graph/raw/asphalt_skeleton_RAW.json` | `graph/asphalt_skeleton_RAW.json` (232 edge mentah) |
| `graph/raw/dirt_skeleton_RAW.json` | `graph/dirt_skeleton_RAW.json` (151 edge mentah) |
| `graph/raw/trees_seed.json` | `graph/trees_seed.json` (233 kanopi, parsial) |
| `graph.json` | Hasil kurasi W2/W2.1 (`npm run world:curate`): skeleton dari mask final, kepingan ≤8 px, konektor bertanda `connector` |
| `graph/raw-final/skeleton-*.png` | Raster skeleton mask final (sumber metrik jarak verify) |
| (runtime) | `voxelizeWorldPackage` di `src/game/world/voxelizeWorld.ts` mengubah paket ini menjadi `VoxelGrid` (W3, lihat `docs/world/w3-report.md`) |
| `decks.json` | Draf deck D1–D10 hasil W2 (z/ramp provisional, dimatangkan di W4) |

Mask di direktori ini adalah mask **final**: `npm run world:extract` me-regenerasi
asphalt/dirt/water/water_upper dari `reference_topdown.jpg` (porting
`extract_masks.py` seed, diff ≤0,14% terhadap seed di `tools/world/seed-masks/`)
dan memotong asphalt dengan exclusion area gunung `-33.307 px` (§9.1).
`mountain.png` tetap aset seed. Skeleton RAW **tidak** dipakai mentah —
kurasi W2 membersihkan/merger/menyambungkannya menjadi `graph.json`
(lihat `docs/world/open-world-tour-plan.md` §9.2).
