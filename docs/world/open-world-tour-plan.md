# mobile-piston — Open World Map + Tour Mode (ala Forza Horizon)

## Execution Plan untuk opencode

**Repo:** `18mson/mobile-piston` (TypeScript strict, Vite, React, Three.js, Vitest)
**Referensi visual:** `world-seed/reference_topdown.jpg` (2576 × 1449 px, gaya voxel/Minecraft topdown)
**Status:** Perencanaan. Belum ada yang diimplementasikan di plan ini.
**Bahasa:** komentar kode dan nama identifier dalam Inggris, dokumen ini Indonesia.

---

## 0. Cara opencode memakai dokumen ini

1. Kerjakan **satu milestone (W0, W1, ...) per sesi**. Jangan lompat.
2. Setiap milestone punya **Tasks**, **Acceptance**, **Deliverable**. Milestone selesai hanya jika semua Acceptance centang dan `npm run typecheck && npm test` hijau.
3. **Jangan ubah perilaku fisika, AI, race rules, netcode** kecuali tertulis eksplisit di task. Test determinisme (W0) harus tetap hijau.
4. Setiap angka koordinat di dokumen ini adalah **piksel gambar referensi** kecuali ditulis `wu` (world unit). Konversi hanya lewat modul `worldScale.ts` (lihat §4). Jangan menulis konstanta konversi di tempat lain.
5. Angka seed di Appendix A akurasi ±25 px. Itu titik awal, bukan kebenaran. Kebenaran = mask di `world-seed/masks/` dan hasil kurasi W2.
6. Commit per milestone dengan pesan `feat(world): W<n> <ringkas>`.

---

## 1. Tujuan dan Non-Goal

### Tujuan

Membangun **satu dunia besar** (open world) berdasarkan gambar topdown, yang bisa dipakai dua cara dari data yang sama:

1. **Map terpisah** — potongan rute dari dunia dijadikan event/map biasa (sprint, circuit, time attack) yang memakai pipeline race yang sudah ada.
2. **Tour penuh ala Forza** — free roam di seluruh dunia, hub, marker event, navigasi ke checkpoint, event berurutan dengan bintang/hadiah, progres tersimpan.

Persyaratan presisi: rute jalan (aspal dan tanah), jembatan, overpass, underpass, sungai, dan landmark harus mengikuti gambar sedekat mungkin, terukur (lihat metrik di W2).

### Non-goal (v1)

- Tidak mengubah model fisika mobil, AI inti, tire/weather, power-up.
- Tidak ada lalu lintas AI yang bisa ditabrak di v1 (hanya dekorasi opsional, W12).
- Multiplayer free roam tidak masuk v1. Multiplayer **event** masuk di W13 (opsional).
- Tidak ada day/night cycle baru di v1.

---

## 2. Temuan Audit Kode Saat Ini

Sumber: `src_2.zip`.

| Temuan | Lokasi | Konsekuensi |
| --- | --- | --- |
| Sudah ada blockout open world `alpine-crossroads`: 4800×2400, 5 checkpoint lingkaran, 6 route polyline | `world/openWorldMap.ts` | Dipakai sebagai cetakan; diganti data dari gambar. |
| Rute di-voxelisasi sebagai segmen dengan tinggi sinus, tanpa dinding | `voxel/gen.ts` `voxelizeOpenWorldMap` | Diganti voxelisasi berbasis mask (1 px = 1 kolom). |
| "Backbone" dunia masih **satu spline loop** (`buildTrack`) yang hanya dipakai agar `s`, AI, respawn, dan progress jalan | `track/alpineCrossroads.ts` | Open world graf tidak bisa dipetakan ke satu spline. Solusi: spline per **event** (§7). |
| Gate checkpoint = garis berorientasi `CheckpointGate {x,y,tx,ty,nx,ny,halfWidth,s}` | `voxel/nav.ts` | Format gate dipertahankan; checkpoint dunia dikonversi ke gate. |
| `engine.setTrack(track, voxelGrid?, gates?)` sudah menerima grid dan gate dari luar | `engine.ts:130` | **Hook reuse sudah ada**: grid dunia dibuat sekali, event hanya menukar track + gates. |
| Hardcode `track.id === 'alpine-crossroads'` di 6 tempat | `gen.ts:169`, `voxelWorldQuery.ts:79`, `render3d/voxelWorld.ts:230` dan `:438`, `render3d/renderer3d.ts:1017`, `components/hud/RaceHud.tsx:114-122` | Harus dihapus; diganti lookup ke `WorldPackage` aktif. |
| `TrackId` adalah union literal 5 id | `types.ts:17` | Perlu id dinamis untuk event dunia (§7.4). |
| `VoxelGrid`: `heights/materials/flags` = `Uint8Array` per kolom; `VOXEL_XY_SIZE = 2`, `VOXEL_Z_SIZE = 0.5`, `VOXEL_Z_BASE = -16` | `voxel/grid.ts`, `voxel/constants.ts` | Tinggi ±-16..+111 wu. **Satu tinggi per kolom → belum bisa overpass/underpass.** Perlu DeckLayer (§6). |
| Ada overlay 3D sparse (`SparseOverlayBlock`) tapi `groundHeight(x,y)` hanya membaca heightfield | `voxel/grid.ts`, `voxelWorldQuery.ts:97` | Overlay cukup untuk visual, tidak untuk fisika. |
| `WorldQuery` sudah mengabstraksi fisika/AI/progress dari penyimpanan dunia | `world/worldQuery.ts` | Titik ekstensi utama. Tambahkan method, jangan bongkar. |
| Material tersedia: asphalt, shoulder, dirt, puddle, mud, grass, sand, rock, sea, pond, ice, boost, wood, concrete, steel, rubber | `voxel/materials.ts` | Perlu tambah `MAT_SNOW`, `MAT_RIVERBED`, `MAT_DECK` (opsional `MAT_GUARDRAIL`). |
| Ada `mesherWorker.ts`, `voxelChunks.ts`, `farTerrain.ts`, editor voxel (`voxel/editor*`, `customTrack.ts`) | `voxel/`, `render3d/` | Dipakai ulang untuk streaming chunk dan tool kurasi. |
| Save/cloud sync sudah ada (Supabase) | `save.ts`, `auth/sync.ts`, `progression.ts` | Progres tour disimpan lewat skema save versi baru. |

Yang **tidak** disentuh: `physics.ts`, `ai.ts` (kecuali pembacaan route baru lewat interface yang sama), `arcade.ts`, `audio.ts`, `net/*`, `data/cars.ts`.

---

## 3. Keputusan Arsitektur Inti

1. **Satu dunia, banyak event.** Dunia = data statis (`WorldPackage`). Map/event = *tampilan* atas dunia: rute + checkpoint + aturan. Event diubah menjadi `Track` lewat adapter, sehingga `race.ts`, `physics.ts`, `ai.ts` tetap memakai `Track`/`WorldQuery` seperti sekarang.
2. **Mask adalah sumber kebenaran geometri, graf adalah sumber kebenaran logika.** Tanah/aspal/air divoksel langsung dari mask (presisi 1 px). Graf jalan dipakai untuk navigasi, AI, checkpoint, minimap, dan penamaan rute.
3. **Skala tetap 1 px = 1 voxel column = 2 wu.** Tanpa resampling, jadi tidak ada galat presisi dari konversi. Dunia = **5152 × 2898 wu** (2576 × 1449 kolom, ±3.73 juta kolom, ±11 MB untuk tiga array Uint8).
4. **Multi-level dengan DeckLayer**, bukan mengubah heightfield menjadi 3D penuh.
5. **Batas area event = koridor virtual di `queryBoundary`**, bukan dinding voxel. Grid dunia bersama tidak boleh dimutasi oleh event.
6. **Deterministik.** Semua hal yang tergantung seed (pohon, prop) memakai seed dari manifest sehingga semua client sama.
7. **Data-driven.** Menambah event baru = menambah entri JSON, tanpa kode.

---

## 4. Sistem Koordinat dan Skala

```ts
// src/game/world/worldScale.ts  (SATU-SATUNYA tempat konversi)
export const REF_W = 2576;
export const REF_H = 1449;
export const PX_TO_WU = 2;                 // = VOXEL_XY_SIZE, 1 px = 1 kolom
export const WORLD_W_WU = REF_W * PX_TO_WU; // 5152
export const WORLD_H_WU = REF_H * PX_TO_WU; // 2898
export const pxToWu = (p: { x: number; y: number }) => ({ x: p.x * PX_TO_WU, y: p.y * PX_TO_WU });
export const wuToPx = (p: { x: number; y: number }) => ({ x: p.x / PX_TO_WU, y: p.y / PX_TO_WU });
```

Orientasi: gambar `y` bertambah ke bawah, sama dengan `y` dunia saat ini (lihat `voxelizeOpenWorldMap`). Jangan membalik sumbu.

**Lebar jalan terukur dari mask** (median dari distance transform, dalam px → wu):

| Jenis | Lebar px | Lebar wu | Catatan |
| --- | --- | --- | --- |
| Jalan tanah | ±37 | ±74 | Cocok dengan route tanah blockout lama (72–76). |
| Satu carriageway highway | ±52 | ±104 | Blockout lama memakai 116. |
| Highway dua arah penuh (trunk barat) | ±108 | ±216 | y 1170–1280 px. |

**Task wajib W1:** ukur panjang mobil terbesar di `data/cars.ts` / model, bandingkan dengan lebar jalan di atas. Jika jalan terasa sempit/lebar untuk gameplay kart, ubah **hanya** `PX_TO_WU` (mis. 2.5) dan jalankan ulang seluruh pipeline. Karena semua lewat `worldScale.ts`, perubahan satu baris. Jika `PX_TO_WU ≠ VOXEL_XY_SIZE`, voxelisasi harus resample mask secara nearest-neighbor (sudah dicakup test W3).

---

## 5. Format Data: WorldPackage

```text
src/game/world/packages/alpine/            # id paket
├── world.json        # manifest: id, nama, ref image size, PX_TO_WU, seed, versi skema
├── masks/            # PNG 8-bit, ukuran = REF_W×REF_H
│   ├── asphalt.png  dirt.png  water.png  water_upper.png  mountain.png
│   └── (opsional) height_hint.png
├── graph.json        # RoadGraph terkurasi (nodes, edges)
├── decks.json        # DeckLayer: jembatan/overpass/underpass
├── landmarks.json    # grandstand, pit, gantry, jump, dll (posisi px, yaw, tipe)
├── props.json        # pohon, batu (hasil ekstraksi + seed)
├── events.json       # EventDefinition[]
└── tour.json         # TourDefinition (hub, urutan, unlock)
```

Loader: `loadWorldPackage(id)` memvalidasi dengan skema (zod atau validator tulisan sendiri) dan mengembalikan objek bertipe. Di build, PNG di-bundle sebagai asset dan didecode ke `Uint8Array` sekali saat boot (progress hook untuk `BootScreen`).

### Tipe inti (ringkas)

```ts
export type Surface = 'asphalt' | 'dirt';

export interface RoadNode { id: string; x: number; y: number; layer: number }  // px
export interface RoadEdge {
  id: string; a: string; b: string;
  surface: Surface; widthPx: number;
  layer: number;                 // 0 = tanah, 1 = deck atas, -1 = underpass
  points: { x: number; y: number }[];   // px, polyline termasuk ujung node
  name?: string;                 // "Trunk Barat", "Touge Utara"
  oneWay?: boolean;
}
export interface RoadGraph { nodes: RoadNode[]; edges: RoadEdge[] }

export interface DeckSegment {
  id: string; edgeId: string;
  fromS: number; toS: number;    // jarak di edge (px)
  zDeckWu: number;               // tinggi dek
  rampInPx: number; rampOutPx: number; // panjang tanjakan masuk/keluar
  pillars: boolean; rails: boolean;
}

export interface WorldCheckpoint {
  id: string; name?: string;
  x: number; y: number;          // px
  radiusPx: number;              // kompatibel dgn OpenWorldCheckpoint
  headingDeg?: number;           // jika ada → jadi gate berorientasi
  kind: 'gate' | 'circle';
  timeBonusSec?: number;
  optional?: boolean;
}

export type EventKind = 'sprint' | 'circuit' | 'checkpoint-rush' | 'time-attack' | 'speed-trap' | 'drift-zone' | 'free-roam';
export interface EventDefinition {
  id: string; name: string; kind: EventKind;
  route: { via: string[] };      // urutan node id; rute = shortest path antar node berurutan di RoadGraph
  closed?: boolean;              // circuit
  laps?: number;
  checkpoints: WorldCheckpoint[];// urutan wajib kecuali optional
  ordered: boolean;
  boundary: 'open' | 'corridor-warn' | 'corridor-wall';
  corridorHalfWidthWu?: number;
  surfaceClass: 'asphalt' | 'dirt' | 'mixed';
  recommendedTires?: ('standard'|'grip'|'rain'|'terrain')[];
  weather?: 'clear' | 'rain' | 'dynamic';
  parTimesSec: { gold: number; silver: number; bronze: number };
  reward: { xp: number; credits?: number; unlocks?: string[] };
  grid?: { nodeId: string; headingDeg: number; slots?: number };
}
```

---

## 6. Multi-Level Jalan (Jembatan, Overpass, Underpass)

**Masalah:** `heights` satu nilai per kolom. Gambar punya banyak persilangan bertingkat.

**Solusi: `DeckLayer`**

- Array tambahan `deckLevel: Uint8Array(colsX*colsY)` (0 = tidak ada dek, selain itu level tinggi dek, skala sama dengan `heights`). Kolom tanpa dek tidak terpengaruh.
- Tambahkan di `WorldQuery`:
  ```ts
  groundHeightFor(x: number, y: number, zHint: number): number;
  // dek terdekat dengan z <= zHint + MAX_CLIMB_STEP_WU, jika tidak ada → heightfield
  ```
- `groundHeight(x,y)` tetap ada (mengembalikan dek tertinggi atau tanah, dipakai kode lama), tetapi **physics, projectile, raycast, respawn harus beralih ke `groundHeightFor` dengan `racer.z`**. Cari semua panggilan `groundHeight(` dan migrasikan (task W5).
- Underpass: kolom di bawah dek tetap tinggi tanah. Mobil di bawah memiliki `z` tanah, tidak naik ke dek karena dek > `zHint + MAX_CLIMB_STEP_WU`.
- Tanjakan: tinggi dek sepanjang edge memakai profil `smoothstep` dari tinggi tanah ke `zDeckWu` sepanjang `rampInPx`/`rampOutPx`. Kemiringan maksimum 8% (validasi otomatis).
- Visual: mesher menghasilkan slab dek + pilar (tiap 24 px) + pagar. Gunakan `SparseOverlayBlock` atau mesh kustom per chunk.
- Navigasi/respawn: `getRespawnPose` harus mengembalikan `z` dek bila posisi di dek.

### Persilangan yang harus ada (posisi px dari gambar)

| ID | Deskripsi | Pusat (x, y) | Atas | Bawah |
| --- | --- | --- | --- | --- |
| D1 | Dirt melewati **atas** highway N–S (dek beton) | 2100, 143 | dirt | highway N–S |
| D2 | Highway N–S **atas** highway E–W (overpass, ±y 390–690) | 2100, 530 | N–S | E–W |
| D3 | Dirt **bawah** highway E–W timur | 2370, 600 | highway | dirt |
| D4 | Dirt **bawah** trunk barat (tanggul) | 400, 1215 | trunk | dirt |
| D5 | Flyover diagonal NW→SE **atas** highway diagonal | ±1000, 1110 | flyover | highway diag |
| D6 | Jembatan dirt atas sungai (rangka kayu/beton) | 805, 545 | dirt | sungai |
| D7 | Jembatan truss atas sungai | 945, 745 | dirt | sungai |
| D8 | Jembatan beton diagonal SE atas sungai | 1400, 1150 | jalan | sungai |
| D9 | Jembatan truss baja bawah | 1760, 1312 | dirt | sungai |
| D10 | Highway diagonal melewati sungai (viaduct pendek) | ±1270, 930 | highway | sungai |

Verifikasi setiap D di overlay W2; koreksi pusat sebelum mengunci `decks.json`.

---

## 7. Dari Dunia ke Event (Reuse Map)

### 7.1 Adapter

```ts
// src/game/world/eventAdapter.ts
export function buildEventTrack(world: WorldPackage, ev: EventDefinition): {
  track: Track;               // kompatibel buildTrack: samples, length, startPoint, startHeading, gridSlots, sprint/closed
  gates: CheckpointGate[];    // dari ev.checkpoints (gate berorientasi; circle → gate pada tangent edge terdekat)
}
```

Langkah:
1. Cari rute: shortest path (Dijkstra, bobot = panjang edge, penalti pindah permukaan opsional) antar `route.via` berurutan.
2. Gabungkan polyline → resample jarak tetap → Catmull-Rom halus → `buildTrack`-style `samples`. Perhatikan **persimpangan tajam** antar edge: sisipkan fillet radius minimum agar spline tidak melonjak.
3. `sprint = (kind !== 'circuit')`, set `startS/finishS` dari checkpoint pertama/terakhir.
4. `worldWidth/worldHeight = WORLD_*_WU`. `width/shoulder` dari rata-rata edge rute (event campuran memakai lebar minimum untuk AI).
5. `surfaces` (dirt/puddle zones) **diisi dari mask** sepanjang rute agar sistem `surfaceAtDistance` yang ada tetap konsisten.
6. Grid start dari `ev.grid` + `slots`.

### 7.2 Factory dunia per event

```ts
createWorldForEvent(world, ev) => new VoxelWorldQuery(track, sharedGrid, gates)  // sharedGrid = grid dunia, sekali dibuat
```

- `engine.setTrack(track, sharedGrid, gates)` dipakai apa adanya. Tambahkan cache sehingga pergantian event **tidak** me-rebuild grid/mesh dunia.
- Hapus semua `track.id === 'alpine-crossroads'`; ganti dengan `activeWorld?.hasGatesFor(track.id)` / lookup registry.
- `VoxelWorldQuery.validateConnectivity()` dijalankan per event saat load (dev) dan di test.

### 7.3 Batas area

- `open`: tidak ada batas selain tepi dunia (tepi dunia memakai dinding virtual + tebing).
- `corridor-warn`: di luar koridor muncul peringatan "kembali ke rute", setelah N detik respawn ke titik rute terdekat.
- `corridor-wall`: `queryBoundary` mengembalikan kontak dinding virtual di tepi koridor (tanpa mengubah voxel). Dipakai untuk map yang ingin terasa seperti sirkuit biasa.

### 7.4 ID track dinamis

- Ubah `TrackId` menjadi `BuiltinTrackId | WorldEventTrackId`, dengan `WorldEventTrackId` berbentuk string `event:<worldId>:<eventId>` (template literal type).
- Perbarui `TRACKS`/`getTrack` agar `getTrack('event:alpine:touge-utara')` memanggil adapter + cache.
- `TrackSelectScreen`, `TrackPreview`, `TrackMinimap`, `records.ts` (leaderboard), `save.ts` harus menerima id string ini. Cek semua `Record<TrackId, ...>`.

### 7.5 Contoh event bawaan (dari gambar)

Rute memakai id node dari graf terkurasi (nama di Appendix A). Semua boleh dituning.

| ID | Nama | Jenis | Rute ringkas | Permukaan |
| --- | --- | --- | --- | --- |
| `highway-dash` | Highway Dash | sprint | Gerbang barat (0,1215) → trunk → diagonal → pit straight → persimpangan timur (2090,540) | aspal |
| `pit-grand-prix` | Pit Grand Prix | circuit | Pit start (1600,650) → timur → ramp N–S → bawah overpass → diagonal → pit | aspal |
| `touge-utara` | Touge Utara | sprint/circuit | Hairpin barat (200,950) → lengan atas → D6 → ular utara → jembatan D1 | tanah |
| `jalur-tengah` | Jalur Tengah | sprint | Hairpin barat → lengan bawah → D7 → S-curve tengah → gabung ular utara | tanah |
| `hutan-timur` | Hutan Timur | sprint | D1 → loop NE (2500,250) → D3 → ke selatan | tanah |
| `rimba-lumpur` | Rimba Lumpur | circuit | Jaringan dirt tenggara (2200–2450, 800–1350) | tanah |
| `lintas-sungai` | Lintas Sungai | sprint | D5 flyover → persimpangan segitiga (1290,1290) → D9 → rimba tenggara | campuran |
| `grand-tour` | Grand Tour | checkpoint-rush | Semua hub berurutan (lihat §8) | campuran |

---

## 8. Mode Tour (Forza-style)

### 8.1 Loop gameplay

1. **Free roam**: pemain spawn di hub, bebas berkendara di seluruh dunia. Tidak ada AI balap.
2. **Marker event** di peta dan di dunia (pilar cahaya/ikon). Masuk zona start → prompt mulai.
3. **Event**: teleport halus ke grid (atau rolling start), AI rival mengikuti rute event, checkpoint berurutan, bintang berdasarkan `parTimesSec`.
4. **Navigasi**: garis rute ke target (checkpoint berikut atau marker event) memakai pathfinding graf. Gunakan ulang `racingLine.ts`/`render3d/racingLineMesh.ts` untuk menggambar; sumber titiknya diganti polyline graf (bukan garis balap optimal).
5. **Hub / fast travel**: titik pit, persimpangan tengah, hutan timur, hairpin barat. Fast travel hanya ke hub yang sudah ditemukan.
6. **Progres**: event selesai, bintang, hub ditemukan, collectible (papan bonus), total XP. Terhubung ke `progression.ts` (XP/level yang sudah ada) dan kunci mobil/ban.

### 8.2 Checkpoint

- Satu tipe `WorldCheckpoint` (§5). `kind:'circle'` kompatibel dengan checkpoint blockout lama; `kind:'gate'` memakai garis berorientasi.
- Deteksi lewat `isPassingGate` yang ada. Untuk `circle`, jarak ≤ radius dari posisi mobil (3D, abaikan beda dek > 2 wu agar tidak memicu checkpoint di jalan bawah).
- `ordered:true` → wajib berurutan; `optional` → bonus waktu.
- Tambah feedback: efek lewat gate (suara, flash, +waktu), HUD jarak ke checkpoint, panah arah di layar.

### 8.3 Penyimpanan

- Skema save baru `tour: { version: 1, completed: Record<eventId, {bestMs, stars}>, discoveredHubs: string[], collectibles: string[], xpTour: number }` di `save.ts`, dimigrasi dari versi lama tanpa kehilangan data. Sinkron ke Supabase lewat `auth/sync.ts` (tambah kolom/JSON field, jangan memecah skema yang ada).
- Leaderboard per event memakai `records.ts` dengan `TrackId` dinamis (§7.4).

### 8.4 UI

- `TourMapScreen` (peta penuh dari mask, zoom/pan, marker, filter), layar "Tour" di `TitleScreen`.
- `RaceHud`: ganti blok hardcode `isOpenWorld` (baris 114–122) dengan komponen `TourObjectiveHud` yang membaca event aktif.
- `TrackMinimap` memakai peta mask jika event bertipe dunia (§9.3).

---

## 9. Pipeline Gambar → Dunia (Inti Presisi)

### 9.1 Mask (sudah ada seed)

Tersedia di `world-seed/masks/`. Skrip referensi `tools/extract_masks.py`. Port ke TypeScript (`tools/world/extractMasks.ts`, memakai `sharp`/`pngjs`) agar reprodusibel di repo. Ambang HSV:

| Kelas | Aturan |
| --- | --- |
| aspal | `S<45`, `45<V<150`, `abs(R-B)<30` |
| tanah | `5≤H≤22`, `S>70`, `V>70`, `R>G>B` |
| air | `95≤H≤115`, `S>90` (dipisah: sungai bawah vs sungai di area salju) |
| gunung/salju | S rendah, V tinggi, hanya area barat laut x<1000, y<800 |

Pasca-proses: open 3×3, close 7×7, buang komponen kecil, close 13–15 untuk menutup lubang akibat mobil dekorasi di gambar.

**Catatan masalah yang diketahui di seed:**
- Mask aspal ikut menangkap bebatuan abu-abu di area salju. Mask final aspal harus dipotong dengan *exclusion polygon* area gunung.
- Jalan tanah di bawah bayangan jembatan/overpass bisa terputus. Diperbaiki lewat graf + DeckLayer, bukan mask.
- Mobil dekorasi di jalan menimbulkan lubang kecil; sudah ditutup oleh close, cek manual di W2.

### 9.2 Graf jalan

1. Skeletonize mask → graf piksel → edge antar junction/endpoint → simplifikasi RDP (eps 3 px). Seed mentah: `graph/dirt_skeleton_RAW.json` (151 edge, terfragmentasi) dan `asphalt_skeleton_RAW.json` (232 edge). **Jangan dipakai mentah.**
2. **Kurasi di tool dev** (`tools/world/graphEditor`): overlay referensi + mask + graf; operasi: gabung edge, hapus spur < 30 px, snap node ke junction, set `surface/layer/name/width`, pecah edge di titik dek. Output `graph.json`.
3. Aspal (highway lebar) dikuratori manual: **satu edge per carriageway**, atau satu edge as median untuk jalan dua arah, tergantung kebutuhan gameplay (AI hanya butuh as; mask yang menentukan lebar sebenarnya).
4. Validasi graf (otomatis, `npm run world:verify`):
   - semua edge terhubung dalam komponen yang diharapkan,
   - tidak ada edge dengan titik di luar mask jalan > 6 px,
   - kelengkungan minimum ≥ radius belok yang layak untuk mobil terbesar,
   - kemiringan dek ≤ 8%.

### 9.3 Heightmap dan terrain

Gambar tidak memuat kedalaman. Strategi bertahap:

1. **Dasar:** tanah rata di ketinggian dasar + noise frekuensi rendah (seed dari manifest).
2. **Gunung barat laut:** poligon dari `mountain.png`, tinggi naik hingga ±90 wu dengan falloff, kuantisasi bertingkat (efek terasering voxel seperti di gambar). Material `MAT_SNOW` puncak, `MAT_ROCK` lereng.
3. **Terasering bukit hijau:** gambar punya teras bertingkat di sekitar bukit tengah loop dirt; modelkan dengan kuantisasi ketinggian tiap 2–3 level di area `terrain_hint` (poligon manual).
4. **Sungai:** ukir −3 wu pada `water.png`; tepi pasir (`MAT_SAND`) 4–6 px. Air `MAT_POND`/`MAT_SEA` bertipe hazard sesuai aturan yang ada (`isHazard`).
5. **Koridor jalan:** ratakan tinggi sepanjang edge (profil mulus, kemiringan ≤ 6% untuk dirt, ≤ 4% aspal) lalu blend ke terrain sejauh 12–20 px. Dek jembatan lewat DeckLayer, bukan heightfield.
6. **Opsional:** `height_hint.png` buatan seniman (grayscale) menimpa langkah 1–3 bila tersedia.

Batas Uint8: tinggi maksimum ±111 wu. Puncak > 100 wu harus di-clamp (test).

### 9.4 Pohon dan prop

- `graph/trees_seed.json` (233 kanopi terdeteksi, parsial). Pohon sebenarnya di gambar jauh lebih banyak; **lengkapi** dengan penempatan prosedural seeded di area `MAT_GRASS`, menghindari koridor jalan (jarak ≥ lebar/2 + bahu + 8 px), kepadatan lebih tinggi di sekitar blob yang terdeteksi agar mirip gambar.
- Prop dekat jalan = tabrakan (`VoxelPropPlacement`, destructible seperti `placeTrackProps`). Prop jauh = instancing tanpa tabrakan.

### 9.5 Metrik presisi (wajib lulus di W2/W3)

| Metrik | Cara ukur | Ambang |
| --- | --- | --- |
| IoU mask tanah (graf dibuffer lebar edge vs mask) | `world:verify` | ≥ 0.90 |
| IoU mask aspal | idem | ≥ 0.90 |
| Jarak rata-rata as graf ke skeleton mask | idem | ≤ 3 px (6 wu) |
| Jarak maksimum | idem | ≤ 8 px |
| Voxelisasi: kolom tanah/aspal vs mask | piksel per piksel | selisih ≤ 1% |
| Posisi landmark vs overlay | review visual (screenshot diff) | ≤ 12 px |

`world:verify` menulis PNG diff ke `docs/world/verify/` (hijau = cocok, merah = graf tanpa mask, biru = mask tanpa graf).

---

## 10. Rendering

Renderer Three.js yang ada dipertahankan (rencana 2D canvas di dokumen lain **tidak** bagian dari plan ini).

| Area | Rencana |
| --- | --- |
| Chunk | 2576×1449 kolom / 32 = 81×46 ≈ 3.7k chunk. Streaming radius berdasarkan kamera, mesh di worker (`mesherWorker.ts`), antrian prioritas jarak, anggaran waktu mesh per frame. |
| LOD | Dekat: voxel penuh. Menengah: mesh sederhana (kurangi AO). Jauh: perluas `farTerrain.ts` memakai mask warna (1 tekstur kecil). |
| Material baru | salju, dasar sungai, dek beton/aspal bertepi, pagar jembatan. |
| Air | Shader/animasi sederhana, buih di air terjun (3 titik: ±(690,420), ±(1330,1090), ±(1690,1250) px), arus mengikuti arah sungai. |
| Dek | Slab + pilar + pagar dari `decks.json`. |
| Bangunan | Grandstand (2 buah), garasi pit, gantry start, jembatan truss (prop kustom). |
| Cahaya | Bayangan statis baked pada vertex color (gambar punya bayangan pohon panjang) — opsional, di W11. |
| Anggaran | Target 60 FPS di perangkat target saat ini; pantau memori (heap datar). |

---

## 11. Milestone

Estimasi hari-developer, kasar, satu orang.

### Fase A — Fondasi

**W0 — Baseline dan Pengaman (0.5 h)**
- [ ] Test determinisme sim (seed tetap, N langkah, snapshot `RacerState`).
- [ ] Daftar semua `groundHeight(`, `nearestRoadPoint(`, `'alpine-crossroads'`, `TrackId` yang dipakai.
- [ ] Screenshot + frame time `alpine-crossroads` saat ini sebagai baseline.
- **Acceptance:** test hijau di CI; daftar tersimpan di `docs/world/inventory.md`.

**W1 — Skala, Tipe, Loader (1 h)**
- [ ] `worldScale.ts`, tipe §5, skema validator, `loadWorldPackage`.
- [ ] Salin `world-seed/` ke `src/game/world/packages/alpine/` (masks + RAW) dan `docs/world/reference_topdown.jpg`.
- [ ] Ukur panjang mobil vs lebar jalan, putuskan `PX_TO_WU` (§4).
- **Acceptance:** loader memuat paket kosong valid; test unit skala (round-trip px↔wu).

**W2 — Mask → Graf Terkurasi (3–4 h)** *(milestone terpenting untuk presisi)*
- [ ] Port ekstraksi mask ke TS, hasil sama dengan seed (diff piksel ≤ 0.5%).
- [ ] Potong mask aspal dengan exclusion area gunung; mask air dipisah.
- [ ] Tool `graphEditor` (dev page): overlay, snap, merge, hapus spur, set atribut.
- [ ] Kurasi `graph.json` penuh: trunk barat, diagonal, timur, N–S + ramp Y-split, flyover diagonal + ramp, ramp loop barat, jaringan dirt (SW hairpin, lengan atas/bawah, ular utara, S-curve tengah, loop NE, jaringan tenggara, stub selatan di bawah trunk), akses pit.
- [ ] `world:verify` + PNG diff.
- **Acceptance:** metrik §9.5 terpenuhi; graf terhubung sesuai topologi Appendix A.
- **Deliverable:** `graph.json`, `decks.json` (draf), laporan verify.

**W3 — Voksel Dunia dari Mask (2–3 h)**
- [ ] `voxelizeWorldPackage(pkg): VoxelGrid` (ganti `voxelizeOpenWorldMap`): material dari mask, heightmap §9.3, bahu jalan, tepi sungai.
- [ ] Tambah `MAT_SNOW`, `MAT_RIVERBED`, `MAT_DECK` + definisi grip/drag.
- [ ] Jalan: `FLAG_ROAD|FLAG_PROTECTED`; bahu `FLAG_SHOULDER`.
- **Acceptance:** test piksel-per-piksel vs mask (≤ 1%); waktu voksel < 3 s di perangkat dev; memori grid < 20 MB; tinggi ter-clamp dalam Uint8.

### Fase B — Multi-level dan Event

**W4 — DeckLayer (3 h)**
- [ ] `deckLevel` array, builder dari `decks.json` (profil tanjakan, validasi kemiringan).
- [ ] `WorldQuery.groundHeightFor`; implement di `VoxelWorldQuery`/`SplineWorldQuery` (spline = pass-through).
- [ ] Migrasi pemanggil `groundHeight` di physics, arcade (proyektil), raycast, respawn.
- **Acceptance:** test: mobil di dek D2 dan mobil di jalan bawahnya memiliki `z` berbeda di `(x,y)` sama; underpass D3/D4 tidak mengangkat mobil ke dek; determinisme (W0) tetap hijau untuk track lama.

**W5 — Adapter Event→Track dan Hapus Hardcode (3 h)**
- [ ] `eventAdapter.ts` (§7.1), cache, `TrackId` dinamis (§7.4).
- [ ] Hapus 6 hardcode `alpine-crossroads`; `RaceHud` memakai data event.
- [ ] `engine.setTrack` dengan grid bersama; tidak rebuild grid saat ganti event.
- [ ] Koridor virtual `corridor-warn` dan `corridor-wall`.
- **Acceptance:** event `highway-dash` dan `touge-utara` bisa dimainkan dari menu; ganti event < 500 ms; `validateConnectivity()` lolos; AI rival menyelesaikan event tanpa tersangkut (test headless 10 kali).

**W6 — Checkpoint dan Navigasi (2 h)**
- [ ] `WorldCheckpoint` → `CheckpointGate`; deteksi dek-aware.
- [ ] Garis navigasi (graf → mesh via `racingLineMesh`), panah HUD, jarak, minimap marker.
- [ ] Efek lewat checkpoint, bonus waktu.
- **Acceptance:** event berurutan menolak checkpoint yang dilewati tidak berurutan; checkpoint di jalan bawah tidak terpicu dari dek di atasnya.

### Fase C — Dunia Hidup

**W7 — Render Dunia Besar (4–5 h)**
- [ ] Streaming chunk + worker, LOD jauh dari mask, anggaran mesh per frame.
- [ ] Render dek/pilar/pagar, air, salju, air terjun.
- **Acceptance:** 60 FPS target perangkat saat berkendara highway dan dirt; tidak ada "pop-in" besar dalam 150 wu pandangan; heap datar 10 menit.

**W8 — Landmark dan Dekorasi (3 h)**
- [ ] Grandstand ×2, pit/garasi, gantry & garis checkered, jembatan truss, kicker/jump dirt (Appendix A), pohon (seed + prosedural), batu.
- **Acceptance:** setiap landmark Appendix A berada ≤ 12 px dari gambar; perbandingan screenshot topdown (kamera atas) vs referensi tampak sepadan.

**W9 — Free Roam (3 h)**
- [ ] Mode tour tanpa event: spawn di hub, tidak ada AI, respawn aman, reset jika terbalik.
- [ ] Marker event 3D + minimap, prompt mulai event, transisi masuk/keluar event.
- **Acceptance:** bisa berkendara dari ujung barat ke timur tanpa error; masuk dan keluar tiga event berturut-turut tanpa kebocoran memori.

**W10 — Tour: Progres dan UI (3–4 h)**
- [ ] `tour.json`, hub + fast travel, bintang, hadiah XP, skema save, sinkron cloud.
- [ ] `TourMapScreen`, `TourObjectiveHud`.
- **Acceptance:** progres bertahan setelah reload dan login ulang; migrasi save lama berhasil; leaderboard per event berfungsi.

### Fase D — Poles dan Rilis

**W11 — Poles Visual dan Audio (2–3 h)**
- [ ] Bayangan baked, warna per area, suara ambient sungai/angin, efek air terjun.
- [ ] Cuaca dinamis di dunia besar (rain + wetness memakai sistem ada; ban `terrain` relevan di dirt).

**W12 — Lalu Lintas Dekoratif (opsional, 2 h)**
- [ ] Mobil NPC pada graf, tanpa tabrakan, kepadatan adaptif.

**W13 — Multiplayer Event (opsional, 3 h)**
- [ ] Host memilih event dunia; kedua sisi membangun event deterministik dari paket yang sama (hash versi paket di handshake). Free roam multiplayer tetap di luar scope.

**W14 — Performa, QA, Rilis (3 h)**
- [ ] Profil perangkat rendah, adaptif kualitas (radius chunk, kepadatan prop).
- [ ] Soak test: 30 menit free roam + 10 event, heap datar.
- [ ] Semua test hijau; dokumentasi (`docs/world/`), changelog.

**Total estimasi:** ±35–45 hari-developer (W12–W13 opsional ±5).

### Vertical slice (checkpoint go/no-go)

W0–W3 + W5 + satu event (`touge-utara`) + render dasar W7 = dunia yang terlihat benar dari kamera atas, satu event dapat dimainkan. Evaluasi di titik ini: apakah presisi dan skala terasa tepat sebelum investasi ke fitur tour.

### Jalur kritis

W1 → W2 → W3 → W4 → W5 → W6 → W9 → W10 → W14.
Paralel: W7 dan W8 setelah W3; W11 setelah W7.

---

## 12. Sesi Pertama (kerjakan hanya ini)

Hanya **W0 dan W1**, lalu berhenti dan laporkan:

1. Buat test determinisme dan daftar inventaris (W0).
2. Buat `worldScale.ts`, tipe paket, loader + skema, salin seed (W1).
3. Hitung panjang mobil vs lebar jalan, laporkan rekomendasi `PX_TO_WU`.
4. Jangan mulai graf, voksel, atau render sebelum laporan di atas disetujui.

---

## 13. Risiko dan Mitigasi

| Risiko | Mitigasi |
| --- | --- |
| Overpass/underpass merusak fisika (mobil nempel dek salah) | DeckLayer + `groundHeightFor(z)`; test eksplisit D2/D3/D4; determinisme track lama. |
| Skeleton otomatis berantakan di aspal lebar/persimpangan | Kurasi manual W2, metrik IoU, tool overlay; mask tetap sumber geometri. |
| Dunia 3.7 juta kolom berat untuk mesh/memori | Streaming + worker + LOD + anggaran; ukur di W7 sebelum polesan. |
| Rute event berpotongan sendiri (spline loop lewat persimpangan) | Adapter memakai fillet dan memisahkan `s` per segmen; AI mengikuti `s` event, bukan graf. |
| `TrackId` dinamis menembus banyak `Record<TrackId,...>` | Audit di W0, ubah di W5 dengan compiler membantu (strict). |
| Pohon/gunung tidak sama persis dengan gambar | Metrik presisi fokus pada jalan/air/landmark; vegetasi dan gunung "mirip" cukup. |
| Skala jalan tidak cocok untuk mobil | Satu konstanta `PX_TO_WU`; keputusan di W1. |
| Cuaca/ban di open world (dirt vs aspal bergantian) | Event menyimpan `recommendedTires`; sistem tire/weather yang ada tidak diubah. |
| Heap membesar saat ganti event | Cache event berbatas, `dispose` jelas, soak test W14. |
| Multiplayer desync | Paket + seed + hash versi; W13 opsional. |

---

## 14. Definition of Done

- [ ] Dunia dari gambar: jalan aspal dan tanah, sungai, jembatan, overpass, underpass sesuai metrik §9.5.
- [ ] Event dunia dapat dipilih sebagai map biasa dan berjalan di pipeline race yang ada.
- [ ] Mode Tour: free roam, marker event, checkpoint berurutan, navigasi, bintang, hub, progres tersimpan dan tersinkron.
- [ ] Tidak ada `track.id === 'alpine-crossroads'` tersisa.
- [ ] Fisika/AI/netcode tidak berubah (test determinisme hijau).
- [ ] Performa stabil di perangkat target; heap datar saat soak.
- [ ] Dokumentasi di `docs/world/` dan cara menambah event baru lewat JSON.

---

## Appendix A — Peta Fitur dari Gambar (px, ±25)

Konvensi: (x, y) piksel gambar 2576×1449. Gunakan sebagai seed lalu verifikasi di overlay W2.

### A.1 Highway dan aspal

| Fitur | Seed titik as (median) / deskripsi |
| --- | --- |
| **Trunk barat** (E–W, dua carriageway, ±108 px total) | (0,1215) → (420,1215) → (560,1205); tanggul ±(300–500) dengan dirt lewat di bawah di x≈400 (D4). |
| **Diagonal utama** (trunk → timur laut) | (560,1205) → (700,1180) → (850,1125) → (1000,1075) → (1150,1000) → (1288,~915) → (1500,~700) → (1700,~620) → (2050,~530). Titik tengah akurasi ±50; verifikasi dengan mask. |
| **Highway E–W timur** | (2150,528) → tepi kanan (2576,528), median kuning y≈528, lebar ±110. |
| **Highway N–S** | x≈2100, dari y=0 sampai dead-end ±y 910 (ada barrier); median kuning di x≈2100; lebar ±110. |
| **Y-split N–S dan ramp** | Percabangan di y≈330–440: ramp kiri melengkung ke barat daya bergabung dengan diagonal di ±(1950,500); ramp kanan melengkung ke tenggara bergabung ke E–W di ±(2250,470). |
| **Ramp & flyover barat** | Flyover diagonal NW→SE: ±(830,860) → (1000,1090) → (1130,1250) → (1330,1330); ramp loop di ±(800–860, 850–1260); kerb merah-putih di ±(760,1100), (840,1240), (1040,950), (1120,1070). |
| **Persimpangan segitiga selatan** | ±(1260–1320, 1240–1300); lanjut ke dirt timur (1400,1320) menuju D9. |
| **Zona pit/start** | Garis start & gantry ±(1598–1688, 630–700) di diagonal; grandstand 1 ±(1490–1700, 495–640); grandstand 2 ±(1678–1898, 735–885); paddock/garasi ±(1600–1800, 650–760); akses pit lane sejajar diagonal. |

### A.2 Jalan tanah

| Fitur | Seed |
| --- | --- |
| **Hairpin barat daya** | Titik terluar ±(200,950); lengan atas y≈800–830 (barat), lengan bawah y≈1020–1050 (timur). Pusat bukit ±(330,950). |
| **Lengan atas → D6 → ular utara** | (660,730) → (805,545) jembatan → (950,420) → loop ±(1100–1250, 350–570) → ular utara ±(1200–1950, 80–450) naik ke jalur atas y≈100–140 menuju D1 (2100,143). |
| **Lengan bawah → D7 → S-curve tengah** | (720,870) → (880,740) → D7 (945,745) → timur (1100,720) → S-curve ±(1250–1750, 600–720) → naik (1800,430)→ bergabung ke ular utara ±(1850,150–430). |
| **Stub selatan bawah trunk** | (400,1050) → D4 (400,1215) → selatan (400,1449). Titik keluar/masuk peta. |
| **Loop timur laut** | D1 (2100,143) → (2350,140) → (2480,190) → hairpin (2520,250) → (2400,430) → D3 (2370,600) → selatan (2400,720–840). |
| **Jaringan tenggara** | Area ±(1550–2450, 780–1350): ular S-ganda ±(1800–2000, 850–1100), loop timur ±(2200–2450, 800–1300), lintasan bawah y≈1290–1340 menuju D9; terhubung ke D8 (1400,1150) di barat dan ke aspal di persimpangan segitiga. |

### A.3 Sungai dan air

| Fitur | Seed |
| --- | --- |
| Sungai atas (area salju) | (430,50) → (450,260) → (520,320) → (700,440) air terjun ±(690,420) → (800,540) → (900,600). |
| Sungai tengah | (940,640) → (1000,800) → (1160,840) kolam → bawah diagonal highway D10 ±(1270,930). |
| Sungai selatan | (1280,940) → (1370,1050) air terjun ±(1330,1090) → (1500,1230) → (1620,1230) air terjun ±(1690,1250) → bawah D9 (1760,1312) → tepi bawah (1840,1449). |

### A.4 Jump/kicker dirt (kandidat)

(1418,210), (1470,300), (1690,430), (1760,910), (2040,1180). Tiap jump = tanjakan kayu + landing; cek gameplay (kecepatan masuk) sebelum dikunci.

### A.5 Hub kandidat

| Hub | Posisi | Fungsi |
| --- | --- | --- |
| Gerbang Barat | (60,1215) | Spawn awal, event `highway-dash` |
| Pit & Paddock | (1650,700) | Start `pit-grand-prix`, garasi |
| Simpang Timur | (2090,540) | Pusat; event aspal |
| Hairpin Barat | (260,940) | Event `touge-utara`, `jalur-tengah` |
| Hutan Timur | (2380,260) | Event `hutan-timur` |
| Rimba Selatan | (2000,1100) | Event `rimba-lumpur` |

### A.6 Topologi yang diharapkan (untuk validasi graf)

- Aspal: trunk barat ↔ diagonal ↔ pit ↔ simpang timur ↔ E–W timur; N–S ↔ ramp kiri ↔ diagonal; N–S ↔ ramp kanan ↔ E–W; flyover ↔ persimpangan segitiga selatan; stub N–S selatan = dead-end.
- Tanah: SW hairpin ↔ (lengan atas → ular utara → D1) dan (lengan bawah → S-curve tengah → ular utara); D1 ↔ loop NE ↔ jaringan tenggara; jaringan tenggara ↔ D9 ↔ persimpangan segitiga.
- Pertemuan aspal–tanah: persimpangan segitiga selatan, ramp barat (verifikasi), pit.
- `graph:report` harus mencetak siklus (loop) yang ditemukan agar event circuit bisa dipilih darinya.

---

## Appendix B — Isi `world-seed/`

| File | Isi |
| --- | --- |
| `reference_topdown.jpg` | Gambar referensi asli |
| `masks/clean_asphalt.png` | Mask aspal (masih mengandung noise batu di gunung, lihat §9.1) |
| `masks/clean_dirt.png` | Mask jalan tanah (bersih) |
| `masks/clean_water.png`, `clean_water_upper.png` | Sungai bawah dan sungai area salju |
| `masks/clean_mountain.png` | Area gunung/salju barat laut |
| `graph/dirt_skeleton_RAW.json`, `asphalt_skeleton_RAW.json` | Edge hasil skeleton, mentah |
| `graph/trees_seed.json` | `[x,y,diameter]` 233 kanopi terdeteksi |
| `tools/extract_masks.py`, `skeleton_trace.py` | Skrip referensi (Python) |

---

## Appendix C — Pemetaan File yang Akan Disentuh

| File | Perubahan |
| --- | --- |
| `world/openWorldMap.ts` | Diganti/diperluas oleh `world/packages/*` dan tipe §5; validator lama dimigrasi. |
| `voxel/gen.ts` | `voxelizeOpenWorldMap` → `voxelizeWorldPackage`; hapus cabang `alpine-crossroads`. |
| `voxel/grid.ts` | Tambah `deckLevel`; sinkron serialize bila perlu. |
| `voxel/materials.ts` | Material baru. |
| `voxel/voxelWorldQuery.ts` | `groundHeightFor`, koridor virtual, hapus hardcode gate. |
| `world/worldQuery.ts`, `splineWorldQuery.ts` | Tambah method antarmuka. |
| `track/alpineCrossroads.ts`, `track/tracks.ts` | Digantikan registry event dunia. |
| `types.ts` | `TrackId` dinamis. |
| `engine.ts` | Cache grid dunia, pergantian event. |
| `physics.ts`, `arcade.ts` | Hanya pemanggilan `groundHeightFor` (tanpa ubah rumus). |
| `render3d/voxelWorld.ts`, `renderer3d.ts`, `farTerrain.ts` | Streaming, dek, air, hapus hardcode. |
| `components/hud/RaceHud.tsx`, `TrackMinimap.tsx`, `TrackPreview.tsx`, `TrackSelectScreen.tsx` | Event dunia, objective HUD, minimap dari mask. |
| `save.ts`, `progression.ts`, `records.ts`, `auth/sync.ts` | Skema tour + migrasi. |
| `tools/world/*` | Ekstraksi mask, graph editor, `world:verify`, `graph:report`. |
