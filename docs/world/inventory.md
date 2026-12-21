# Inventory W0 — baseline sebelum Open World dari gambar

Dihasilkan untuk milestone **W0 + W1** dari `docs/world/open-world-tour-plan.md`
(sesi pertama §12 plan). Semua daftar di bawah digenerate dari `rg` pada
working tree saat W0 dikerjakan, supaya tidak ada yang terlewat manual.

## Baseline (sebelum perubahan W0/W1)

- `npm run typecheck` — hijau.
- `npm test` — 32 file, 148 test, semua hijau.
- Visual baseline: screenshot lama di `artifacts/` (gitignored, mis.
  `desktop-race.png`, `desktop-tracks.png`) tetap jadi referensi; frame-time
  belum diukur ulang di sesi ini (tidak ada perubahan perilaku di W0/W1).

## 1. `groundHeight(` — 4 kemunculan (definisi + interface + pemanggil)

```text
src/game/physics.ts:344:  const groundAfter = world.groundHeight(racer.x, racer.y);
src/game/voxel/voxelWorldQuery.ts:97:  groundHeight(x: number, y: number): number {
src/game/world/worldQuery.ts:114:  groundHeight(x: number, y: number): number;
src/game/world/splineWorldQuery.ts:51:  groundHeight(_x: number, _y: number): number {
```

Migrasi W4: pemanggil fisika/proyektil/respawn pindah ke `groundHeightFor(x,y,zHint)`;
definisi di `voxelWorldQuery`/`splineWorldQuery` + interface `worldQuery` ditambah method baru.

## 2. `nearestRoadPoint(` — 15 kemunculan

```text
src/game/arcade.ts:236:        const hit = world.nearestRoadPoint(r.x, r.y);
src/game/physics.ts:134:  const hitBefore = world.nearestRoadPoint(racer.x, racer.y);
src/game/race.ts:265:        const hit = this.world.nearestRoadPoint(racer.x, racer.y);
src/game/race.ts:320:          const hit = this.world.nearestRoadPoint(racer.x, racer.y);
src/game/race.ts:343:      const hit = this.world.nearestRoadPoint(racer.x, racer.y);
src/game/race.ts:365:      racer.s = this.world.nearestRoadPoint(racer.x, racer.y).s;
src/game/race.ts:409:    const hit = this.world.nearestRoadPoint(racer.x, racer.y);
src/game/voxel/voxelWorldQuery.ts:101:  nearestRoadPoint(x: number, y: number): WorldHit {
src/game/voxel/voxelWorldQuery.ts:102:    return this.backbone.nearestRoadPoint(x, y);
src/game/voxel/voxelWorldQuery.ts:238:          const road = this.backbone.nearestRoadPoint(cx, cy);
src/game/voxel/voxelWorldQuery.ts:268:    const hit = this.backbone.nearestRoadPoint(cx, cy);
src/game/net/sync.ts:190:      player.s = this.sim.world.nearestRoadPoint(player.x, player.y).s;
src/game/net/sync.ts:276:        player.s = this.sim.world.nearestRoadPoint(player.x, player.y).s;
src/game/world/worldQuery.ts:115:  nearestRoadPoint(x: number, y: number): WorldHit;
src/game/world/splineWorldQuery.ts:55:  nearestRoadPoint(x: number, y: number): WorldHit {
```

## 3. `'alpine-crossroads'` — 14 kemunculan

```text
src/components/hud/RaceHud.tsx:114:  const isOpenWorld = track.id === 'alpine-crossroads';
src/components/screens/multiplayer/LobbyRoomView.tsx:207:            {TRACK_ORDER.filter((tid) => tid !== 'alpine-crossroads').map((tid) => (
src/components/screens/TrackSelectScreen.tsx:22:  'alpine-crossroads': 'rute terbuka',
src/components/screens/TrackSelectScreen.tsx:202:                      : shownId === 'alpine-crossroads'
src/game/race.ts:264:      if (this.track.id === 'alpine-crossroads') {
src/game/render3d/renderer3d.ts:1017:    if (this.track.id === 'alpine-crossroads') {
src/game/render3d/voxelWorld.ts:230:  const checkpointVisuals = track.id === 'alpine-crossroads' ? createCheckpointGateGroup(grid) : null;
src/game/types.ts:17:export type TrackId = 'lereng-kopi' | 'pelabuhan' | 'rimba-lumpur' | 'touge-haruna' | 'alpine-crossroads';
src/game/world/openWorldMap.ts:49:  id: 'alpine-crossroads',
src/game/voxel/gen.ts:169:  if (track.id === 'alpine-crossroads') {
src/game/track/tracks.ts:13:  'alpine-crossroads': ALPINE_CROSSROADS,
src/game/track/tracks.ts:21:  'alpine-crossroads',
src/game/track/alpineCrossroads.ts:8:  id: 'alpine-crossroads',
src/game/voxel/voxelWorldQuery.ts:79:      (track.id === 'alpine-crossroads' ? buildAlpineCrossroadsGates() : buildGatesFromTrack(track));
```

Plan §2 menyebut 6 hardcode `track.id === 'alpine-crossroads'`; sisanya adalah
definisi id (`types`, `tracks`, `alpineCrossroads`, `openWorldMap`) dan label UI.
Semua dihapus/diganti lookup `WorldPackage` di W5.

## 4. `TrackId` — 120 baris di 24 file

Per file:

- `src/components/GameApp.tsx` — 11x
- `src/components/GameScreenLayer.tsx` — 9x
- `src/components/hooks/useMultiplayerController.ts` — 9x
- `src/game/voxel/customTrack.ts` — 9x
- `src/game/save.ts` — 8x
- `src/components/screens/TrackSelectScreen.tsx` — 8x
- `src/game/records.ts` — 8x
- `src/game/voxel/editorController.ts` — 7x
- `src/game/types.ts` — 7x
- `server/room.ts` — 5x
- `tests/save.test.ts` — 5x
- `src/components/hooks/useGarageLoadout.ts` — 4x
- `src/components/screens/MultiplayerLobbyScreen.tsx` — 4x
- `src/game/track/tracks.ts` — 4x
- `src/game/progression.ts` — 3x
- `src/game/racingLine.ts` — 3x
- `src/game/net/client.ts` — 3x
- `src/game/net/roomDirectory.ts` — 3x
- `src/game/net/peerClient.ts` — 3x
- `src/components/screens/multiplayer/LobbyRoomView.tsx` — 2x
- `src/game/track/geometry.ts` — 2x
- `tests/garage.test.ts` — 1x
- `src/components/hooks/useAuthAndCloudSave.ts` — 1x
- `src/game/engine.ts` — 1x

Pemakaian `Record<...TrackId...>` yang harus diaudit saat `TrackId` jadi dinamis (W5):

```text
src/game/track/tracks.ts:8:export const TRACKS: Record<TrackId, Track> = {
src/game/records.ts:21:export type TrackRecordsMap = Partial<Record<TrackId, TrackRecordEntry[]>>;
```

## 5. Skala: panjang mobil vs lebar jalan (keputusan W1 — plan §4)

Footprint gameplay dari `collision` di `src/game/data/cars.ts`
(dua lingkaran di ±`axleOffset`, radius `circleRadius`):
panjang = 2 × (`axleOffset` + `circleRadius`), lebar = 2 × `circleRadius`.

| Mobil | Panjang (wu) | Lebar (wu) |
| --- | --- | --- |
| Mater (terbesar) | 25.4 | 14.0 |
| Doc / King | 25.0 | 13.6 |
| Chick | 24.8 | 13.6 |
| Terkecil (Guido) | 17.2 | 10.2 |

Lebar jalan terukur (plan §4, dari distance transform mask; RAW skeleton
edge panjang >80 px memberi median seorde yang sama: dirt 32 px, aspal 30 px):

| Jenis | px | wu @ PX_TO_WU=2 | vs lebar Mater (14 wu) |
| --- | --- | --- | --- |
| Jalan tanah | ±37 | ±74 | ±5.3 mobil |
| Satu carriageway highway | ±52 | ±104 | ±7.4 mobil |
| Trunk barat dua arah | ±108 | ±216 | ±15 mobil |

**Keputusan: `PX_TO_WU = 2`** (= `VOXEL_XY_SIZE`). Alasan: 1 px = 1 kolom
voxel tanpa resampling (presisi piksel-per-piksel §9.5 tetap mungkin),
lebar dirt 74 wu cocok dengan blockout lama 72–76 wu, dan mobil terbesar
muat ±5 mobil sejajar di jalan tanah. Konsekuensi: dunia 5152 × 2898 wu,
2576 × 1449 = 3.732.624 kolom.

## 6. Seed yang disalin di W1

Dari `files.zip` → `world-seed.zip` (isi terverifikasi: 5 mask PNG 8-bit
2576×1449, skeleton RAW, 233 trees seed, referensi JPG):

- `src/game/world/packages/alpine/world.json` — manifest baru (schemaVersion 1, seed 42).
- `src/game/world/packages/alpine/masks/` — `asphalt|dirt|water|water_upper|mountain.png`
  (dari `clean_*.png` seed; mapping di `packages/alpine/README.md`).
- `src/game/world/packages/alpine/graph/raw/` — `asphalt_skeleton_RAW.json` (232 edge),
  `dirt_skeleton_RAW.json` (151 edge), `trees_seed.json` (233). Mentah, **bukan** RoadGraph.
- `docs/world/reference_topdown.jpg` — gambar referensi asli.
- `docs/world/open-world-tour-plan.md` — plan ini, disimpan di repo.

## 7. Acceptance W0 + W1

- [x] Test determinisme sim: `tests/determinism.test.ts` (snapshot `RacerState` persis sama, 2 skenario).
- [x] Daftar inventaris ini (`docs/world/inventory.md`).
- [x] `src/game/world/worldScale.ts` — satu-satunya tempat konversi px↔wu.
- [x] Tipe §5 + validator tulisan sendiri + `loadWorldPackage` di `src/game/world/worldPackage.ts`.
- [x] Seed disalin (atas), loader memuat paket kosong valid, test skala round-trip di `tests/world-package.test.ts`.
- [x] Keputusan `PX_TO_WU` terukur (§5 di atas): **2**.

Berikutnya (bukan sesi ini): W2 kurasi graf dari mask (§9.2 plan).

## 8. Status W2 (Mask → Graf Terkurasi)

Selesai sebagian — detail di `docs/world/w2-report.md`:

- `npm run world:extract` — porting TS `extract_masks.py`, diff vs seed
  0,022–0,138% (target ≤0,5%); asphalt final terpotong exclusion gunung.
- `npm run world:curate` — `graph.json` (220 node, 272 edge) + `decks.json`
  draf D1–D10 di `src/game/world/packages/alpine/`.
- `npm run world:verify` — IoU asphalt 0,810 / dirt 0,809 (ambang plan
  0,90 **belum** tercapai, penyebab terkuantifikasi di laporan W2);
  jarak rata-rata axis→skeleton 2,13 px (lolos ≤3 px). Test topologi
  di `tests/world-graph.test.ts` hijau; determinisme W0 tetap hijau.
- Dev page overlay `/world-graph` (viewer; editing interaktif belum).

## 9. Status W2.1 (sebelum W3)

- Skeleton derivasi dari mask final (`tools/world/skeletonize.ts`:
  Zhang–Suen + trace per-pixel); sumber RAW lama via `WORLD_GRAPH_SOURCE=raw`.
- Lebar area/length dicoba & ditolak (inflasi junction); lebar final
  median DT interior per kepingan ≤8 px. Konektor ditandai `connector`
  dan di-grooming ter-skor (rute skeleton/mask, tidak lebih buruk dari lurus).
- Metrik terbaru: IoU 0,865/0,865 (excl konektor/deck 0,885/0,883),
  rata-rata axis→skeleton 1,37 px PASS, maks 25,0 px di 3 aproksimasi
  jembatan/underpass yang terdokumentasi di `docs/world/w2-report.md` §6.
- graphEditor: highlight konektor + inspeksi klik; editing belum ada.

## 10. Status W3 (Voksel Dunia dari Mask)

- `src/game/world/voxelizeWorld.ts`: `voxelizeWorldPackage(pkg, masks)`
  (re-export dari `voxel/gen.ts`). Heightmap §9.3: noise seeded, gunung
  90 wu terasering (snow ≥55 wu), sungai ukir −3 wu (pond/riverbed/sand),
  koridor jalan dari graf (Laplacian + grade clamp 4%/6%, blend 18 px).
- Material baru `MAT_SNOW`/`MAT_RIVERBED`/`MAT_DECK` (id 17–19, append-only).
- Terukur di paket asli: 359 ms, 10,68 MB, diff material vs mask 0,000%,
  tinggi −4,5..90,0 wu. Detail + utang (terrasering hijau §9.3.3, dek W4)
  di `docs/world/w3-report.md`. Test: `tests/world-voxelize.test.ts`.

## 11. Status W4 (DeckLayer)

- `VoxelGrid.deckLevels` + `groundHeightForWorld`; `WorldQuery.groundHeightFor`
  (spline pass-through). Migrasi: physics, isColumnBlocked, isProjectileBlocked,
  raycast, respawn. Serialisasi v2 (+blok deckLevels, v1 tetap terbaca).
- Builder `src/game/world/deckLayer.ts` (ramp smoothstep, validasi grade ≤8%,
  assignment sampel-terdekat); dipanggil dari `voxelizeWorldPackage`.
  Semua D1–D10 terangkat sesuai `zDeckWu`; 101.814 kolom berdek; tanpa warning grade.
- Koreksi pusat D3 di kurasi (plan 2370,600 -> aktual 2400,530 di bawah EW).
  Utang: visual dek (W7), gate-deck z (W6), kepingan D7 pendek.
  Detail: `docs/world/w4-report.md`. Test: `tests/world-deck.test.ts`.

## 12. Status W5 (Adapter Event + TrackId Dinamis + Koridor)

- `events.json` (8 event) + loader; `eventAdapter.ts` (Dijkstra->buildTrack,
  gates monoton, surface zones dari edge); `eventRegistry.ts` (cache track/
  grid/runtime, prime async untuk browser via `maskLoader.ts`).
- `TrackId = BuiltinTrackId | event:<world>:<event>`; getTrack/save/records
  menerima id dinamis; TrackSelect menampilkan event alpine + preload grid.
- Koridor: wall di VoxelWorldQuery.queryBoundary, warn+respawn 3s di RaceSim
  (+snapshot offCorridor/gateCount, RaceHud banner+checkpoint event).
- Terukur: validateConnectivity semua event lolos; AI 10x highway-dash &
  touge-utara selesai; full-grid 8 mobil selesai. Detail: `docs/world/w5-report.md`.

## 13. Status W6 (Checkpoint & Navigasi)

- CheckpointGate +z/layer/timeBonusSec/optional; isPassingGate sadar-dek
  (beda >2wu ditolak); adapter mengisi layer/z dari span rute + headingDeg.
- advanceProgress: sekuensial ketat, skip opsional (sprint), bonus waktu.
- Snapshot nextGateX/Y/S/bearing/jarak; RaceHud panah+distans+flash,
  engine chime 880Hz; TrackMinimap marker gate; navigationPathPoints (graf).
- Detail: `docs/world/w6-report.md`. Utang: skip opsional circuit, visual 3D gate (W7).

## 14. Status W7 (Render Dunia Besar)

- Streaming/LOD/worker/far-terrain sudah ada untuk track dan bekerja untuk
  grid dunia; W7 menambah: mesher dek (slab+skirt+rail lip+pilar via
  FLAG_DECK_PILLAR dari builder), sky mengikuti fokus, foam air terjun,
  visual gate event (plumbing engine->renderer->voxelWorld).
- Test: `tests/world-render.test.ts` (mesher dek/pilar, flag builder,
  budget+unload streaming, foam). 60FPS/soak belum terverifikasi headless
  (butuh sesi perangkat, formal di W14).

## 15. Status W8 (Landmark & Dekorasi)

- landmarks.json authored (2 grandstand, pit, gantry, bridge D6-D9, 5 jump);
  placeLandmarks di voxelizeWorldPackage: landmark props + pohon seed/prosedural
  (clearance DT grid + edge graf) + batu bahu/gunung. Render baru di voxelWorld
  (grandstand/garage/gantry/truss/concrete/ramp wedge/rock instanced).
- Voxelisasi lengkap 847ms/14.33MB; deterministik. Screenshot topdown manual
  belum dilakukan. Detail: `docs/world/w8-report.md`.

## 16. Status W9 (Free Roam / Tour)

- Tour mode: tombol Jelajah Dunia (TitleScreen) -> prime grand-tour ->
  engine.startExplore (spawn Gerbang Barat). Marker emas 3D+minimap per event
  (registry getEventMarkers), prompt [E]/klik saat <=70wu (engine snapshot
  nearEvent/eventMarkers), mulai event via GameApp launchRace dgn save pemain.
- Explore: stuck respawn + reset [R] aktif. Test west->east drive, respawn,
  ganti 3 event di grid sama tanpa tumbuh memori. Detail: `docs/world/w9-report.md`.

## 17. Status W10 (Tour: Progres & UI)

- tour.json (6 hub + eventOrder 8 event); SaveData.tour + migrasi normalizeSave;
  mergeSaves menggabung tour deterministik (cloud JSON utuh, tanpa migrasi server).
- tourProgress.ts: bintang par-time, XP first-clear+star-delta, discovery hub,
  fast-travel gating. GameApp mencatat finis event (bintang di ResultsScreen);
  engine discovery hub explore + teleportExploreTo.
- TourMapScreen (peta referensi zoom/pan, marker event/hub, panel progres,
  mulai event, fast travel) dari title & tombol PETA HUD. Detail: `docs/world/w10-report.md`.

## 18. Status W11 (Poles Visual & Audio)

- Mesher: long-shadow AO baked (azimuth matahari) untuk semua track;
  worldAreaTint regional khusus grass di grid ber-deckLevels.
- Audio: node ambient wind+river (ambientMix + nearestWaterDistanceWu),
  wiring engine throttled. Waterfall: streak planes bertekstur animasi
  di atas foam discs W7. Cuaca dinamis terverifikasi di event dirt.
- Detail: `docs/world/w11-report.md`. Utang: bayangan pohon baked, tint material lain.

## 19. Status W12 (Lalu Lintas Dekoratif, opsional)

- WorldTraffic (sim graf: belok bias lurus, dead-end reverse, oneWay,
  spawn/despawn pita fokus 550-950wu, deterministik) + mesh sederhana
  di voxelWorld (z via groundHeightFor, ikut dek). Renderer-only:
  tidak ada tabrakan dengan pemain secara konstruksi.
- Detail: `docs/world/w12-report.md`. Utang: model mobil detail, fade-in spawn.

## 20. Status W13 (Multiplayer Event, opsional)

- Handshake hash paket alpine (FNV-1a) di create_room/set_track ->
  room_state/race_started; client menolak mismatch. Server & client
  membangun sim event di atas VoxelWorldQuery dari grid yang sama
  (maskLoader browser vs maskLoaderNode sharp, dynamic import registry).
- Lobby mencantumkan event alpine; determinisme lintas-instans teruji
  (grid bit-identik + sim identik 900 langkah). Detail: `docs/world/w13-report.md`.

## 21. Status W14 (Performa, QA, Rilis)

- QualityProfile.propDensity (desktop 1 / mobile-low 0.45); registry
  cache grid per bucket density 0.05; offline prime = profil renderer,
  online prime selalu bucket 1 (= server, W13). placeLandmarks:
  seedPlaced dihitung dari yang terpasang (60 seed tertolak tak lagi
  di-backfill; trees d1: 1083 -> 1023).
- tests/world-soak.test.ts (7): profil adaptif, invarian terrain lintas
  density, bucket cache, soak proxy 8 event x 1800 langkah + free-roam
  4200 langkah di satu grid immutable, heap sanity longgar.
- CHANGELOG.md dibuat. BELUM terverifikasi: soak 30 mnt real-time/60FPS
  di device low-end, sesi 2-browser, prime maskLoader browser.
- Detail: `docs/world/w14-report.md`.

## 22. Fix pascarilis W14 (boot crash + tanjakan)

- W12 regression: `trafficGroup!.name` on null group bricked boot on
  builtin tracks behind a misleading WebGL error screen. Fixed via
  `createTrafficGroup()` helper + unit tests; engine/GameApp init errors
  now logged to console. Verified in real Chromium (title + Jelajah).
- Tanjakan: queryBoundary treated cumulative rise across car radius as
  wall, blocking uniform banks >~20% grade. Now per-column gradient
  normalized from anchor column; MAX_CLIMB_STEP_WU 1.5 -> 3.0 (terrace
  risers climbable, 6wu cliffs still walls). Tests in voxel-physics.
