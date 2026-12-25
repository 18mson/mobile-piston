# Rencana Game Baru: Voxel Ascent

Dokumen ini adalah rencana migrasi dari branch voxel ke game baru. Map lama tidak
menjadi fondasi final. Sistem voxel, renderer, kendaraan, dan bagian gameplay yang
masih berguna akan dipindahkan secara selektif.

## Arah referensi

**Station to Station** dipakai sebagai referensi world-building, bukan sebagai
template gameplay atau sumber aset. Hal yang diambil:

- dunia voxel terasa seperti diorama yang sengaja disusun, bukan terrain noise yang
  tidak memiliki orientasi;
- setiap kawasan memiliki landmark, warna material, dan bentuk yang mudah dikenali;
- dunia berkembang dari kawasan kecil ke kawasan yang lebih besar melalui koneksi
  yang terlihat;
- lembah, bukit, tebing, air, vegetasi, dan bangunan memberi skala pada dunia;
- komposisi kamera selalu membantu pemain membaca hubungan antar tempat.

Hal yang tidak diambil:

- loop membangun jaringan kereta api;
- sistem ekonomi, produksi, atau misi dari game referensi;
- aset, layout, nama kawasan, atau prop yang ditiru;
- gaya simulasi yang menggantikan kontrol balap langsung.

## Design Read

Membaca proyek ini sebagai game balap arcade voxel untuk pemain kasual di desktop
dan mobile, dengan bahasa visual diorama pegunungan yang padat dan terbaca. Dial:
**ENERGY 3 / RHYTHM 2 / MOTION 3**.

- **ENERGY 3:** kamera top-down miring, lompatan, tanjakan, dan landmark besar menjadi fokus.
- **RHYTHM 2:** base camp, quarry, ravine, ridge, dan summit memiliki komposisi yang
  berbeda, tetapi tetap terasa sebagai satu wilayah.
- **MOTION 3:** gerak utama berasal dari kendaraan, kamera, debu, lompatan, dan
  perubahan elevasi. Dekorasi tidak dianimasikan hanya untuk mengisi ruang.

## Konsep produk

### Nama kerja

**Voxel Ascent**.

### Premis

Balapan dari kawasan bawah ke puncak massif voxel. Pemain memilih jalur aman,
jalur teknis, atau shortcut vertikal. Kecepatan, sudut lompatan, dan kualitas
pendaratan sama pentingnya dengan posisi terhadap lawan.

### Loop utama

1. Membaca preview kawasan dan pilihan rute.
2. Memilih kendaraan dan setup dasar.
3. Balapan melewati beberapa sektor ketinggian.
4. Mengambil risiko pada tanjakan, ramp, dan shortcut.
5. Melakukan pendaratan yang stabil atau menerima penalti.
6. Mencapai checkpoint dan finish.
7. Melihat waktu sektor, kualitas rute, dan membuka kawasan berikutnya.

## Struktur dunia

Dunia tidak dibuat sebagai satu map besar yang penuh dekorasi. MVP memakai satu
massif yang dibagi menjadi kawasan yang saling tersambung.

```text
Base Camp
  -> Quarry Switchbacks
  -> Ravine Crossing
  -> Cloudline Ridge
  -> Summit Crown
```

### Base Camp

Kawasan pengantar dengan tanah relatif datar, garasi, start gate, dan landmark
puncak yang terlihat jauh. Fungsinya memberi orientasi dan mengajari kontrol.

### Quarry Switchbacks

Tebing tambang bertingkat dengan jalan zig-zag. Jalur luar lebih lebar dan aman,
jalur dalam lebih pendek tetapi membutuhkan kontrol steering yang lebih presisi.

### Ravine Crossing

Lembah yang memisahkan dua elevasi. Berisi bridge voxel, jalur bawah yang stabil,
dan ramp antar tebing. Landmark utama harus terlihat dari Base Camp.

### Cloudline Ridge

Punggung gunung terbuka dengan pandangan jauh. Jalur bercabang terlihat dari
ketinggian ini, sehingga pemain dapat memilih risiko secara sadar.

### Summit Crown

Kawasan finish di elevasi tertinggi. Siluet puncak dan finish gate menjadi focal
point, bukan dekorasi kecil yang hilang di terrain.

## Prinsip konstruksi voxel

### 1. Kawasan dibangun dari bentuk besar terlebih dahulu

Urutan pembuatan setiap kawasan:

1. silhouette lembah atau gunung;
2. platform dan terrace utama;
3. jalan, ramp, bridge, dan tunnel;
4. landmark orientasi;
5. material transition;
6. prop kecil dan debris.

Noise hanya dipakai sebagai detail sekunder. Jalan dan hubungan antar kawasan
ditentukan secara sengaja agar terbaca dari kamera balap.

### 2. Elevasi menjadi bahasa navigasi

Setiap kawasan memiliki elevation band yang berbeda. Perbedaan ketinggian harus
terlihat dari terrace, bayangan, tebing, air terjun kecil, jembatan, atau landmark,
bukan hanya dari angka internal.

### 3. Landmark per kawasan

Setiap kawasan mendapat satu landmark utama dan beberapa landmark sekunder.

| Kawasan | Landmark utama | Fungsi gameplay |
|---|---|---|
| Base Camp | menara start dan puncak jauh | orientasi awal |
| Quarry | dinding batu bertingkat | membaca switchback |
| Ravine | bridge besar atau crane tua | membaca gap dan ramp |
| Ridge | menara cuaca | membaca cabang rute |
| Summit | crown gate | tujuan akhir |

Landmark dibuat sebagai geometri voxel nyata, bukan gambar latar.

### 4. Transisi biome yang singkat dan terarah

MVP menggunakan tiga keluarga material:

- rumput dan tanah di kawasan bawah;
- batu, tanah merah, dan material quarry di tengah;
- batu gelap, salju tipis, atau kabut di kawasan puncak.

Perubahan material membantu pemain mengetahui elevasi dan progres tanpa HUD yang
terlalu ramai.

## Gameplay verticality

### Mode MVP

#### Summit Sprint

Balapan point-to-point dari Base Camp ke Summit Crown. Checkpoint mengikuti urutan
kawasan dan elevasi.

#### Descent Run

Balapan turun dari puncak. Fokusnya kecepatan, kontrol airborne, dan kualitas
pendaratan. Mode ini dibangun setelah Summit Sprint stabil.

### Pilihan jalur

| Jalur | Keuntungan | Risiko |
|---|---|---|
| Aman | lebar dan mudah dikoreksi | lebih panjang |
| Teknis | tikungan lebih pendek | mudah kehilangan kecepatan |
| Vertikal | shortcut dengan ramp atau drop | gagal landing bisa kehilangan banyak waktu |
| Bawah | grip dan arah lebih jelas | tidak mendapat garis tercepat |
| Atas | pandangan dan kecepatan lebih baik | tepi terbuka dan ruang sempit |

### Sistem yang dibutuhkan

- elevation-aware surface query;
- `z` dan `vz` yang konsisten pada racer state;
- ramp dengan launch direction dan landing zone;
- airborne state yang tidak langsung menempel ke terrain;
- landing quality berdasarkan sudut dan kecepatan;
- checkpoint berdasarkan urutan gate dan elevation band;
- respawn ke titik valid pada route yang dipilih;
- kamera climb dan airborne;
- AI route sample yang menyimpan elevasi dan jenis transisi.

## Arsitektur migrasi

### Dipertahankan dari branch voxel

- `src/game/voxel/` sebagai fondasi grid, mesher, serialization, dan editor;
- `src/game/world/worldQuery.ts` dan `voxelWorldQuery.ts`;
- renderer 3D dan voxel car builders;
- physics, input, audio, dan sebagian race engine;
- test determinism, mesher, voxel object, dan voxel physics yang masih relevan.

### Dipisahkan

- world geometry dipisahkan dari race route;
- course baru tidak boleh mengimpor map pesisir lama;
- checkpoint tidak boleh bergantung hanya pada jarak spline;
- preview world memakai metadata kawasan, bukan data track lama;
- progression memakai course dan sector ID baru.

### Target struktur

```text
src/game/course/
  courseTypes.ts
  voxelAscent.ts
  summitSprint.ts
  descentRun.ts

src/game/world/
  worldQuery.ts
  voxelWorldQuery.ts
  elevation.ts
  checkpoints.ts
  landmark.ts

src/game/voxel/
  grid.ts
  terrain.ts
  ramps.ts
  mesher.ts
  serialize.ts
```

## Fase implementasi

### Status implementasi saat ini

- Fase 0 selesai: project baru, baseline, dan audit dependency dibuat.
- Fase 1 selesai: course abstraction, elevated route adapter, dan voxel query aktif.
- Fase 2 selesai: renderer menerima landmark course dan route runtime dapat dimainkan; transition route dipetakan ke rentang `s`, memiliki perubahan elevasi nyata, dan screenshot browser Quarry Cut menunjukkan elevated road, ravine structure, serta terrain separation.
- Fase 3 selesai: route transitions, `z`/`vz`, airborne state, landing quality, recovery penalty, sector runtime helper, split timing Summit Sprint, dan drop gap fisik tersedia. AI menyelesaikan Quarry Cut dengan airborne frame dan landing state.
- Fase 5 selesai: Mountain Briefing, route selection, course HUD, copy Voxel Race, sector result, dan progression save aktif. Jalur title dan garage sekarang langsung menuju Mountain Briefing, tanpa bocor ke Track Select legacy.
- Polish pass selesai: boost pad di corridor Summit Sprint dihapus agar ramp, landing, dan route choice terbaca jelas.
- Kamera final selesai: hanya ada satu kamera gameplay, top-down miring (diorama oblique sekitar 48 derajat, north-up dengan look-ahead kecepatan). Opsi chase dan cockpit dihapus total dari UI HUD, tombol `V`/gamepad, engine, renderer, dan save; `CameraRig` menjadi top-down saja dan `chaseCamera`/overlay kokpit dihapus. Save lama yang berisi `cameraMode` dinormalkan tanpa field tersebut.
- Open map selesai: Crownline dibangun dengan `openWorld` (boundary `open`, tanpa end cap sprint, tanpa ring barrier, tanpa kolom `FLAG_WALL`, tanpa tire-stack pinggir jalan). Terrain offroad mengikuti elevasi jalan terdekat dan menurun landai, jadi pemain dapat keluar jalan di titik mana pun, berkeliaran di lereng, dan naik kembali; checkpoint, ramp, drop, dan finish tetap menjadi struktur balapan.
- Diorama referensi selesai: sungai diagonal berbelok dipahat di bawah bantaran (air `MAT_POND`, tepi `MAT_RIVERBED`), loop jalan tanah tertutup sepanjang sekitar 4.700wu melintasi sungai dua kali dengan jembatan kayu di tiap perpotongan, pagar ranch mengikuti tepi loop, dan sebaran seeded pohon bulat, conifer, batu, semak, serta bunga di seluruh map (jauh dari jalan, loop, dan air). Kolom route aspal yang terproteksi tidak pernah tertimpa fitur open map. Kamera gameplay dipersempit ke FOV 34 pada jarak lebih jauh (pitch tetap sekitar 48 derajat) untuk rasa isometrik yang lebih datar seperti gambar referensi.
- Antena default selesai: setiap model mobil membawa antena atap dengan bendera kecil secara bawaan (dipasang di grup mobil, ditanam ke puncak atap), tanpa perlu membuka aksesori `antenna-flag` opsional.
- Start-corridor cleanup selesai: legacy start gantry, checkerboard, dan posts tidak lagi dirender atau dibuat pada course Crownline, sehingga launch lane tidak tertutup elemen lama. Landmark course tetap menjadi satu-satunya struktur navigasi khusus Crownline.
- Progression course dasar selesai: route completion dan best total time tersimpan di `SaveData`.
- Fase 6 selesai: semua map legacy dihapus. Game hanya punya satu map builtin, Crownline Mountain (`voxel-ascent`); definisi Lereng Kopi, Pelabuhan, Rimba Lumpur, Touge Haruna, dan Pulau Pantai beserta registry lamanya dibuang, `TrackId` menyempit ke satu nilai, `selectedTrackId` dan unlock track dihapus dari save (data lama dinormalkan), layar pilih lintasan legacy dibuang (editor dan lintasan kustom kini diakses dari Mountain Briefing dengan basis Crownline), renderer spline lama `world.ts` dan cabang terrain coast/highland/wetland/coastal-island di voxelizer dibuang. Multiplayer dan netcode berjalan di voxel world Crownline yang sama dengan mode pemain tunggal.

### Fase 0: baseline dan dependency audit

- tandai commit branch voxel sebagai baseline;
- catat semua import map lama;
- catat screen, save, server, dan test yang bergantung pada `TrackId` lama;
- tidak menghapus map pada fase ini.

### Fase 1: course abstraction

- buat tipe course dan sector;
- buat route point yang memiliki elevasi, transisi, dan checkpoint;
- jalankan satu route pendek tanpa UI baru;
- pastikan `VoxelWorldQuery` dapat menjadi sumber surface utama.

### Fase 2: prototype dunia

- bangun Base Camp dan Quarry Switchbacks;
- buat terrain silhouette, terrace, jalan, satu ramp, dan satu landmark;
- validasi kamera dari base ke quarry;
- validasi mobil dapat naik, melompat, mendarat, dan respawn.

### Fase 3: race verticality

- tambah checkpoint elevasi;
- tambah satu branch route;
- tambah landing quality dan recovery penalty;
- pindahkan AI ke route samples yang memahami tanjakan;
- selesaikan Summit Sprint.

### Fase 4: world expansion

- tambah Ravine Crossing, Cloudline Ridge, dan Summit Crown;
- tambah bridge, tunnel, dan route shortcut;
- tambahkan material transition dan landmark tiap kawasan;
- pastikan kawasan tetap terbaca dari kamera balap.

### Fase 5: UI dan progression

- ganti track select menjadi mountain route briefing;
- tampilkan sektor, elevasi relatif, checkpoint, dan route branch;
- sesuaikan hasil balapan dari lap result menjadi sector result;
- hapus nama serta thumbnail map lama dari flow utama.

### Fase 6: hapus map lama (ditunda di luar MVP)

Dilakukan hanya setelah semua import dan dependency sudah pindah. Untuk MVP game baru, fitur ini tidak diperlukan agar Summit Sprint dapat selesai dan dimainkan:

- hapus registrasi lima map lama;
- hapus generator terrain yang hanya digunakan map lama;
- hapus data preview dan progression lama;
- pertahankan hanya utilitas yang masih dipakai oleh world baru;
- jalankan grep, typecheck, test, build, dan smoke test.

Status: ditunda dengan sengaja. Multiplayer dan map lama tidak tampil pada flow utama, sementara compatibility code dipertahankan agar test dan penyimpanan lama tidak rusak.

### Fase 7: Descent Run dan polish

- tambah route turun;
- tune landing, kamera, debu, shadow, dan audio;
- optimasi mesher dan prop untuk profil mobile;
- playtest desktop, mobile landscape, dan mobile portrait.

## Batas MVP

MVP hanya memiliki:

- satu massif voxel;
- satu kendaraan utama;
- Summit Sprint;
- tiga kawasan yang benar-benar playable;
- satu route branch;
- ramp, airborne, landing, checkpoint, respawn;
- kamera top-down miring dan airborne;
- hasil berdasarkan waktu total dan waktu sektor.

Ditunda:

- multiplayer;
- power-up kompleks;
- destructible voxel;
- procedural mountain penuh;
- banyak kendaraan;
- editor course penuh;
- sistem ekonomi atau pembangunan kawasan.

## Gerbang kualitas

- pemain dapat menyebutkan arah menuju kawasan berikutnya tanpa membuka map besar;
- landmark utama terlihat dan berguna untuk orientasi;
- jalur aman dan shortcut memiliki tradeoff yang jelas;
- kegagalan landing dapat dipahami dari input dan feedback;
- kendaraan tidak menembus ramp atau terrain;
- AI dapat menyelesaikan route utama tanpa teleport;
- tidak ada map lama yang muncul di UI atau save baru;
- world baru tetap terbaca pada kamera top-down miring dan layar mobile;
- build, typecheck, test, dan smoke test lulus sebelum fase dianggap selesai.

