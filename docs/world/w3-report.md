# Laporan W3 — Voksel Dunia dari Mask

Milestone W3 dari `docs/world/open-world-tour-plan.md` (§9.3, §11).
Implementasi: `src/game/world/voxelizeWorld.ts`
(`voxelizeWorldPackage(pkg, masks): VoxelGrid`, di-re-export dari
`src/game/voxel/gen.ts`).

```ts
const grid = voxelizeWorldPackage(worldPackage, {
  width, height,          // raster referensi (px)
  asphalt, dirt, water,   // Uint8Array 0/1 hasil decode PNG oleh caller
  waterUpper, mountain,   // opsional
});
```

1 px = 1 kolom voxel (`pxToWu = 2 = VOXEL_XY_SIZE`); bila
`manifest.pxToWu` berbeda, mask di-resample nearest-neighbor ke pitch grid.

## Pipeline heightmap (§9.3)

1. **Dasar**: value-noise dua oktaf dari `manifest.seed` (hash2d bilinear),
   amplitudo ±1,75 wu — deterministik antar-run (test).
2. **Gunung barat laut**: dari `mountain.png` — DT chamfer di dalam mask,
   tinggi = 90 wu × smoothstep(DT/200px), dikuantisasi terasering 3 wu.
   Material `MAT_SNOW` pada ≥55 wu, `MAT_ROCK` di bawahnya.
3. **Terasering bukit hijau (§9.3.3): belum dikerjakan** — butuh poligon
   `terrain_hint` manual yang belum ada datanya. Dicatat sebagai utang W3.
4. **Sungai**: ukir −3 wu berbobot DT (tepi landai 3 px). Pixel air:
   `MAT_POND` (DT≥3) / `MAT_RIVERBED` (tepi dangkal); ring pasir
   `MAT_SAND` selebar 5 px di luar air (kalah prioritas dari bahu jalan).
5. **Koridor jalan**: tinggi node graf = tinggi terrain, dilaplasikan
   48 iterasi pada graf jalan, lalu grade-clamp per edge (aspal 4%,
   tanah 6%); sampel tiap ≤4 px dipropagasi (Voronoi chamfer) menjadi
   field tinggi jalan; di dalam mask jalan tinggi = field koridor, di luar
   di-blend ke terrain sejauh 18 px. **Dek jembatan bukan heightfield di
   W3** — koridor di atas sungai mengikuti profil mulus (causeway padat);
   DeckLayer menyusul di W4.
6. `height_hint.png`: tidak ada, dilewati.

Material & flag: jalan dari mask (`FLAG_ROAD|FLAG_PROTECTED`, aspal
menang atas tanah di irisan 7 px), bahu `MAT_SHOULDER`+`FLAG_SHOULDER`
ring 5 px, prioritas asphalt > dirt > water > shoulder > sand > snow/rock
> grass. Material baru (§11 W3): `MAT_SNOW` (id 17), `MAT_RIVERBED` (18),
`MAT_DECK` (19, definisi grip/drag lengkap — dipakai mulai W4).

## Hasil terukur (paket alpine asli)

| Ukuran | Hasil | Acceptance |
| --- | --- | --- |
| Diff material asphalt vs mask | **0,000%** (424.502 px persis) | ≤1% ✅ |
| Diff material dirt vs mask | **0,000%** (selisih 7 px irisan aspal) | ≤1% ✅ |
| Waktu voxelisasi | **359 ms** smoke / 635 ms di vitest | <3 s ✅ |
| Memori grid (`memoryBytes`) | **10,68 MB** | <20 MB ✅ |
| Rentang tinggi | −4,5 … **90,0 wu** (ter-clamp Uint8) | ≤111,5 ✅ |
| Snow / rock / pond / riverbed | 45.384 / 412.410 / 85.543 / 15.652 px | — |

Catatan performa: array kerja transient (DT chamfer + propagasi koridor)
±75 MB di heap saat voxelisasi; grid final 10,7 MB. Chunking/streaming
adalah urusan W7.

## Checklist acceptance W3

- [x] `voxelizeWorldPackage(pkg, masks)` material dari mask + heightmap §9.3
- [x] `MAT_SNOW`, `MAT_RIVERBED`, `MAT_DECK` + grip/drag
- [x] Jalan `FLAG_ROAD|FLAG_PROTECTED`; bahu `FLAG_SHOULDER`
- [x] Test piksel-per-piksel vs mask ≤1%; waktu <3 s; memori <20 MB;
      tinggi ter-clamp (test di `tests/world-voxelize.test.ts`)
- [ ] Terasering bukit hijau §9.3.3 (butuh poligon `terrain_hint` manual)
- [ ] DeckLayer (W4) — di W3 koridor di atas air masih causeway padat

Berikutnya: W4 — DeckLayer (jembatan/overpass/underpass D1–D10 menjadi
lintasan bertingkat, `groundHeightFor`), atau wiring loader mask
(browser decode) bila W5 didahulukan.
