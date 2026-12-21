# Laporan W13 — Multiplayer Event (opsional)

Milestone opsional W13 dari `docs/world/open-world-tour-plan.md` (§11):
host memilih event dunia; kedua sisi membangun event deterministik dari
paket yang sama (hash versi paket di handshake). Free roam multiplayer
tetap di luar scope.

## Yang diimplementasikan

**Handshake hash paket**
- `worldPackageHash(pkg)`: FNV-1a atas JSON kanonik manifest+graph+
  decks+events+landmarks+tour (stabil & ter-cache per paket).
- Protokol: `create_room`/`set_track` membawa `worldHash` opsional dari
  host; server menyimpannya di room dan menyiarkannya di `room_state`
  dan semua `race_started` (start, rejoin, spectator).
- Client menolak mulai balapan event bila hash tidak cocok persis
  (`worldEventHashMatches`): pesan “Versi dunia event tidak cocok…”
  — track builtin tidak terPengaruh.

**Sim server & client yang identik**
- Server (`GameRoom.startRace`, kini async): untuk track event, server
  mem-prime runtime yang sama (`primeWorldEventRuntime`) dan membuat
  `RaceSim` di atas `VoxelWorldQuery` dari `createWorldForEvent` —
  grid voxel + gates + koridor identik dengan client, bukan spline.
- Client: `engine.startOnlineRace` mem-prime runtime yang sama,
  renderer dibangun dengan grid/gates/marker yang sama, dan
  `NetRaceSync` menerima world query + cuaca yang sama dengan server
  (sebelumnya sim lokal selalu clear-weather — kini diteruskan).
- Loader mask dibelah per environment: browser tetap `<img>`+canvas
  (`maskLoader` + aset statis terpisah), Node memakai sharp dari file
  yang sama (`maskLoaderNode`) — registry memilih via dynamic import,
  sehingga server tidak pernah mengevaluasi impor PNG browser.
  (Sebelum W13, impor statis PNG di registry akan membuat server
  gagal boot di Node untuk track apa pun.)

**UI**: lobby multiplayer kini mencantumkan 8 event alpine sebagai
pilihan lintasan host (preview memakai track adapter). Pembuatan room
dan pergantian track mengirim hash paket; tamu melihat hash yang sama
di room_state.

## Hasil teruji (`tests/world-multiplayer-event.test.ts`, 5 test)

- Hash stabil untuk paket sama, berubah untuk konten berbeda;
  `worldEventHashMatches`: builtin selalu cocok, event wajib hash persis.
- `GameRoom` event-track: `room_state` dan `race_started` membawa
  `worldHash` yang sama; startRace async berjalan di Node.
- `primeWorldEventRuntime(\"event:alpine:highway-dash\")` di Node:
  grid 2576×1449 terbangun lewat sharp dan ter-cache (identitas sama).
- **Determinisme lintas-instans**: dua grid dibangun terpisah dari
  mask yang sama bit-identik (heights/materials/deckLevels), dan dua
  sim (host/guest) dengan input identik menghasilkan keadaan pemain
  yang sama persis setelah 900 langkah (x/y/z/s sama).

## Checklist acceptance W13

- [x] Host memilih event dunia (lobby mencantumkan event alpine)
- [x] Kedua sisi membangun event deterministik dari paket sama
      (grid bit-identik + sim identik teruji)
- [x] Hash versi paket di handshake (create/set_track → room_state →
      race_started; client menolak mismatch)
- [x] Free roam multiplayer tidak disentuh (tetap di luar scope)

## Utang tercatat

- Verifikasi dua browser sungguhan (host+guest) belum dilakukan di
  environment ini; jalur yang teruji adalah room server sungguhan
  (headless) + determinisme sim. Sesi manual dua client disarankan
  sebelum rilis (masuk W14).
- Hash adalah FNV-1a 32-bit untuk deteksi versi, bukan tanda tangan
  kriptografis — cukup untuk mencegah desync antar-build.
