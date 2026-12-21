# Laporan W9 — Free Roam (Mode Tour)

Milestone W9 dari `docs/world/open-world-tour-plan.md` (§8.1, §11).
Mode explore yang sudah ada (solo, tanpa AI lawan) kini bisa dimainkan
di **seluruh dunia alpine** sebagai mode tour: spawn di hub barat
(Gerbang Barat), berkendara bebas, dan mulai event dari marker emas.

## Yang diimplementasikan

**Masuk mode tour**
- Tombol **“Jelajah Dunia”** di TitleScreen (`onExploreWorld`):
  mem-prime runtime `grand-tour` (grid dipakai bersama dari cache),
  memasang track grand-tour, lalu `engine.startExplore` — mobil spawn
  di startPoint rute grand-tour, tepat di Gerbang Barat (hub barat).
- Backbone free-roam adalah spline grand-tour (hub-to-hub), jadi
  `nearestRoadPoint`/AI-input/respawn punya referensi di seluruh dunia;
  mode explore klasik di track builtin tidak berubah.

**Marker event**
- Registry: `getEventMarkers()` — satu marker per event authored di
  node start-nya (world units), `nearestEventMarker()` untuk prompt.
- 3D (`voxelWorld.createEventMarkerGroup`): pilar cahaya emas
  semi-transparan + ring di tanah per marker, hanya pada track
  grand-tour; plumbing engine → `Renderer3D(..., markers)`.
- Minimap: marker digambar sebagai diamond emas dalam radius radar.

**Prompt mulai event**
- Engine menghitung marker terdekat (≤70 wu) tiap snapshot explore dan
  menyuntikkannya sebagai `snapshot.nearEvent` + `snapshot.eventMarkers`.
- RaceHud menampilkan banner “EVENT: {nama} — TEKAN [E] UNTUK MULAI”
  (bisa diklik untuk sentuh); tombol [E] di engine memanggil
  `onStartEventFromTour` → GameApp meng-commit pilihan track event
  lalu `primeWorldEventRuntime` + launch balapan dengan setting save
  pemain (mobil/talen/cuaca sama seperti start manual).
- Keluar event mengikuti alur lama (hasil → menu/title), lalu
  “Jelajah Dunia” bisa dipakai lagi — grid yang sama dipakai ulang.

**Respawn & reset explore**
- Stuck >2,6 dtk saat explore → respawn ke titik jalan terdistat
  (sebelumnya explore tidak punya recovery stuck).
- Tombol reset [R] kini juga aktif di explore (sebelumnya hanya race).

## Hasil teruji (`tests/world-tour.test.ts`, 6 test)

- Registry marker: 8 marker (satu per event), koordinat di dalam dunia,
  `nearestEventMarker` benar dalam/jauh luar radius.
- Grup marker 3D membangun 2 mesh per marker.
- Explore autopilot berkendara dari hub barat ke timur >600 wu dalam
  25 dtk sim tanpa NaN/error.
- Mobil yang diparkir 400 wu di luar koridor respawn kembali ke jalan
  (<80 wu) dalam ≤5 dtk.
- Tiga query event (highway-dash, touge-utara, pit-grand-prix) dibuat
  berurutan di atas **objek grid yang sama**: `memoryBytes` dan jumlah
  prop grid tidak berubah (tidak ada duplikasi/memori bocor di level
  query; renderer lama di-dispose engine pada setiap `setTrack`).

## Checklist acceptance W9

- [x] Mode tour tanpa event: spawn di hub, tidak ada AI lawan
- [x] Respawn aman (stuck) dan reset [R] di explore
- [x] Marker event 3D + minimap, prompt mulai event (tekan [E]/klik)
- [x] Transisi masuk event dari tour; keluar kembali ke tour lewat menu
- [x] Berkendara ujung barat ke timur tanpa error (headless explore)
- [~] “Masuk-keluar tiga event tanpa kebocoran memori”: teruji di level
      query/grid (identitas grid + ukuran tetap); kebocoran renderer
      WebGL hanya bisa dibuktikan dengan sesi browser manual / soak W14.

## Utang tercatat

- Progres tour (bintang/unlock/fast-travel/hub ditemukan): W10.
- Backbone explore adalah spline grand-tour; area jauh dari rute tour
  (sebagian dirt SE) tetap bisa dijelajahi, tapi `nearestRoadPoint`
  untuk respawn merujuk ke spline terdistat — perbaikan dengan query
  berbasis graf penuh menunggu kebutuhan W10/W12.
- Teleport halus antar-event: saat ini transisi memakai prime cache
  (grid sudah ada, jadi praktis instan setelah kunjungan pertama).
