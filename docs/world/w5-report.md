# Laporan W5 — Adapter Event→Track, TrackId Dinamis, Koridor

Milestone W5 dari `docs/world/open-world-tour-plan.md` (§7, §11).
Satu dunia (`WorldPackage` alpine) sekarang bisa dimainkan sebagai event
biasa dari menu, tanpa me-rebuild grid dunia saat berganti event.

## Yang diimplementasikan

**Data event** (`src/game/world/packages/alpine/events.json`, dimuat loader)
— 8 event dari tabel §7.5 plan, rute via node graf terkurasi (hub +
node fitur terdekat), checkpoint di node via, par-time proporsional
panjang rute Dijkstra:

| Event | Jenis | Panjang | Boundary |
| --- | --- | --- | --- |
| highway-dash | sprint aspal | 4.817 wu | open |
| pit-grand-prix | circuit aspal (3 lap) | 4.770 wu | corridor-wall |
| touge-utara | sprint dirt | 10.835 wu | open |
| jalur-tengah | sprint dirt | 18.081 wu | open |
| hutan-timur | sprint dirt | 8.061 wu | open |
| rimba-lumpur | circuit dirt (3 lap) | 4.906 wu | corridor-wall |
| lintas-sungai | sprint campuran | 4.678 wu | open |
| grand-tour | checkpoint-rush campuran | 19.382 wu | corridor-warn |

**Adapter** (`src/game/world/eventAdapter.ts`): Dijkstra atas RoadGraph
(menghormati `oneWay`) antar node `via` berurutan → gabung polyline →
resample kontrol 48 wu → `buildTrack` lama (Catmull-Rom + resample
sampel) untuk sprint (runway 200/runout 100 mengelilingi checkpoint
pertama/terakhir) maupun circuit tertutup. Lebar dari edge rute
(minimum untuk campuran), `surfaces` dirt dari run permukaan edge,
grid slot dari `ev.grid.slots`. Gates checkpoint diproyeksikan monoton
(indeks sampel tak pernah mundur) sehingga urutan wajib terjaga.

**Registry & cache** (`src/game/world/eventRegistry.ts`,
`maskLoader.ts`): paket dimuat sekali; adapter dibuild sekali per event
(cache identitas objek); grid dunia dibangun **sekali** dari mask yang
didecode browser (`<img>`+canvas, promise ter-cache) dan dipakai ulang
semua event. `primeWorldEventRuntime`/`getWorldEventRuntimeSync`,
`createWorldForEvent(pkg, ev, grid)` untuk jalur test/node (sharp).
Engine: `setTrack` event-track mem-prime runtime secara async lalu
memasang yang sudah jadi; pergantian sesudah itu <1 ms untuk track
(cache) dan grid tidak pernah dibangun ulang.

**TrackId dinamis** (§7.4): `BuiltinTrackId | \`event:${string}:${string}\``
+ helper `format/parse/isWorldEventTrackId` di `types.ts`. `getTrack`
memanggil adapter untuk id event; `isValidTrackId` bersama dipakai
`save.ts` (seleksi tersimpan) dan `records.ts` (leaderboard per event).
`TRACK_ORDER` tetap hanya builtin (lobby multiplayer tidak berubah;
event online tetap W13).

**UI**: TrackSelectScreen menampilkan 8 event alpine setelah builtin
(badge “event alpine”), preview/minimap membaca track adapter;
screen mem-prime grid di background saat dibuka. RaceHud: plate
checkpoint membaca data event dari snapshot (nama checkpoint dari
definisi event), banner “KEMBALI KE RUTE!” untuk corridor-warn.
Blok explore lama yang hardcode `alpine-crossroads` kini memakai
`checkpointGateCount > 0`.

**Koridor** (§7.3): `corridor-wall` di `VoxelWorldQuery.queryBoundary`
(kontak dinding virtual di tepi koridor, grid tidak dimutasi);
`corridor-warn` di RaceSim — timer per mobil di luar koridor, respawn
ke titik rute terdistat setelah 3 s, flag `offCorridor` di snapshot.

## Hasil terukur

- `validateConnectivity()` lolos untuk **kedua-duanya** event acceptance
  dan ke-8 event authored (test).
- AI autopilot menyelesaikan **highway-dash & touge-utara 10/10 run**
  (solo, tanpa stall/NaN) + 1 balapan penuh 8 mobil highway-dash.
- Pergantian event (cache hit) terukur <1 ms di test; build adapter
  pertama ±40–100 ms; grid ±0,4 s sekali per sesi.
- Determinisme W0 & suite lama tetap hijau (perubahan perilaku hanya
  aktif untuk world-event tracks).

## Checklist acceptance W5

- [x] `eventAdapter.ts`, cache, `TrackId` dinamis
- [x] Hardcode `alpine-crossroads` diganti data event/registry
      (RaceHud, explore progress, engine)
- [x] `engine.setTrack` memakai grid bersama; tidak rebuild saat ganti event
- [x] Koridor virtual `corridor-warn` dan `corridor-wall`
- [x] highway-dash & touge-utara playable dari menu (daftar TrackSelect +
      jalur engine prime; decode mask browser via `maskLoader`)
- [x] Ganti event <500 ms (cache hit)
- [x] `validateConnectivity()` lolos (semua event)
- [x] AI rival menyelesaikan event tanpa tersangkut (headless 10×)

## Catatan

- Jalur prime browser (`maskLoader` via `<img>`) tidak terlatih di test
  node (tidak ada DOM Image); yang teruji adalah factory yang sama
  (`createWorldForEvent` + grid sharp) dan jalur engine dibangun oleh
  `next build`. Verifikasi manual di browser disarankan sebelum rilis.
- Node id di `events.json` adalah id kurasi saat ini (`n###` terurut
  posisi deterministik). Bila kurasi diregenerasi dan id bergeser,
  `events.json` harus diregenerasi juga (validator loader akan gagal
  keras bila node hilang — perilaku yang diinginkan).
- Pit Grand Prix kini memakai node diagonal yang benar (1750,620)
  setelah node (1250,400) terbukti milik jalur snake dirt.
