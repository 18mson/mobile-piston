# Laporan W14 — Performa, QA, Rilis

Milestone penutup dari `docs/world/open-world-tour-plan.md` (§11):
profil perangkat rendah, adaptif kualitas (radius chunk, kepadatan prop),
soak test, semua test hijau, dokumentasi + changelog.

## Yang diimplementasikan

**Adaptif kualitas (prop density)**
- `QualityProfile.propDensity`: desktop-high 1,0 / mobile-low 0,45.
  Radius chunk & budget remesh memang sudah bertingkat (16 vs 10 chunk,
  8 vs 4 remesh/frame); density melengkapinya di sisi grid.
- Registry (`eventRegistry`): cache grid **per bucket density** (kuantisasi
  0,05); runtime event dikunci per `(trackId, bucket)`. Density hanya
  mengubah scatter prosedural (trees/rocks) — heights/materials/deckLevels
  bit-identik antar-bucket (teruji).
- Engine: prime offline memakai density profil renderer aktif
  (`renderer.currentQualityProfile.propDensity`); preload di GameApp &
  TrackSelect memakai `detectQualityProfile().propDensity`. Prime
  **online selalu bucket 1** — server mem-prime tanpa density (default 1,
  `server/room.ts`), dan bucket lain akan menggeser collider trees/rocks
  lalu mendesynchronisasi balapan. Konsekuensi jujur: perangkat low-end
  di sesi multiplayer memainkan grid penuh (sesuai server), penghematan
  density hanya berlaku offline. Sesi yang mencampur offline-sparse lalu
  online-dense memegang dua grid (~15 MB/buah) — utang memori tercatat.
- Perbaikan semantik di `placeLandmarks`: seed trees yang ditolak
  penempatannya (60 dari 233 ditolak: non-grass / terlalu dekat jalan)
  dulu "di-backfill" pohon prosedural; kini target prosedural dihitung
  dari seed yang benar-benar terpasang (173). Efek: trees density-1
  berubah 1083 → 1023 (173 seed terpasang + 850 prosedural), rocks tetap
  140, terrain/decks/materials tidak berubah sama sekali.

**Sweep hardcode** — semua perbandingan `'alpine-crossroads'` kini lewat
konstanta tunggal `ALPINE_CROSSROADS_ID` (`types.ts`); highlight gate
visual di renderer digeneralisasi untuk semua track bergate.

**QA soak (proxy headless)** — `tests/world-soak.test.ts`:
- Profil: mobile-low radius chunk & density lebih kecil dari desktop;
  bucket density terkuantisasi benar (0,44/0,46 → 0,45; NaN → 1).
- Density 0: 0 rocks prosedural, seed trees terpasang tetap ada;
  density 0,45 berskala proporsional; terrain bit-identik.
- Kedelapan event dijalankan 1800 langkah @120Hz di atas **satu grid
  bersama** tanpa NaN/stall (displacement >100 wu), checksum
  heights/materials grid tidak berubah sesudahnya, pertumbuhan heap
  selama loop panas di bawah batas sanity longgar 512 MB.
- Free-roam: grand-tour backbone 4200 langkah (35 dtk-sim) stabil & maju.

Temuan probe per-event (s `@900` langkah): pit-grand-prix start lambat
(s=97 @7,5 dtk, 4432 @15 dtk) dan event sirkuit membungkus `s` per lap —
bukan stall; assertion soak memakai displacement + 1800 langkah.

## Checklist acceptance W14

- [x] Profil perangkat rendah, adaptif kualitas (radius chunk lama +
      kepadatan prop baru; bucket cache per density)
- [~] Soak test: **proxy headless selesai** (8 event + free-roam panjang,
      grid immutable, tanpa NaN). Soak real-time 30 menit + 10 event di
      perangkat low-end dengan heap trace **belum dilakukan** — tidak
      bisa dari environment ini; tetap utang rilis (lihat bawah).
- [x] Semua test hijau (257 test), dokumentasi `docs/world/`, `CHANGELOG.md`

## Yang BELUM terverifikasi (utang rilis, jujur)

1. **60 FPS & heap soak 30 menit di perangkat low-end asli** (klaim W7
   tetap belum terbukti di device). Proxy headless membuktikan
   stabilitas sim & imutabilitas grid, bukan frame-time WebGL.
2. **Sesi multiplayer dua browser sungguhan** (jalur room+sim sama sudah
   teruji headless di W13; handshake hash + determinisme teruji).
3. Jalur browser `maskLoader` (`<img>`+canvas) end-to-end, audibilitas
   ambient audio W11, dan screenshot topdown — semua butuh browser/device.

## Verifikasi

`npm run typecheck` ✅ · `npm test` ✅ (257) · `npm run build` ✅
Voxelize alpine terukur 882 ms / 14,33 MB di vitest.
