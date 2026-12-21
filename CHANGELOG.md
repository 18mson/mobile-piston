# Changelog

Semua perubahan penting proyek Mobile Piston dicatat di sini.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/) secara longgar.

## [Belum rilis] — Open World Tour (dunia alpine)

Fitur dunia terbuka berdasarkan `docs/world/open-world-tour-plan.md`.
Status per milestone ada di `docs/world/inventory.md`.

### Ditambahkan

- **W0–W1** Test determinisme awal; paket dunia alpine (`worldPackage`)
  dengan tipe & validator, loader, dan seed (mask graf terkurasi).
- **W2–W2.1** Ekstraksi mask dari referensi topdown dan kurasi graf jalan
  (skeleton, lebar dari distance transform, connector terandai).
- **W3** Voxelisasi paket dunia: terrain berundak pegunungan, sungai,
  koridor jalan, shoulder — material `snow/riverbed/deck` baru.
- **W4** Lapisan dek multi-elevasi: jembatan & underpass nyata dengan
  ramp halus, pillar, dan `groundHeightFor` sadar lapisan.
- **W5** Delapan event dunia di atas graf (highway-dash, pit-grand-prix,
  touge-utara, jalur-tengah, hutan-timur, rimba-lumpur, lintas-sungai,
  grand-tour): routing Dijkstra, gate monotonic, zona batas koridor.
- **W6** Gate dengan elevasi/lapisan, bonus waktu checkpoint opsional,
  panah navigasi HUD + jarak, marker gate di minimap, chime checkpoint.
- **W7** Mesher dek (slab, skirt, rel, pillar), worker streaming chunk,
  far-terrain, air terjun foam, visual gate event di 3D.
- **W8** Landmark dari appendix plan (grandstand, pit-garage, gantry,
  jembatan truss/concrete), seed trees dari deteksi canopy, scatter
  prosedural trees/rocks sadar jarak jalan.
- **W9** Mode Jelajah Dunia (free roam): marker event 3D + minimap,
  prompt [E] mulai event, respawn saat nyangkut, reset [R].
- **W10** Progres tour tersimpan (save): bintang per hub, XP tour,
  fast-travel antar-hub, peta tour interaktif, leaderboard per event.
- **W11** Poles: bayangan baked panjang, tint warna per area, audio
  ambient angin/sungai, streak air terjun, cuaca dinamis di dunia besar.
- **W12** Lalu lintas dekoratif: mobil NPC menyusuri graf jalan
  (belok bias lurus, hormati one-way, kepadatan adaptif mengikuti
  kamera), tanpa tabrakan secara konstruksi.
- **W13** Multiplayer event: host memilih event dunia di lobby;
  handshake hash paket (FNV-1a) menolak build berbeda; server & client
  membangun grid/sim deterministik identik dari paket yang sama
  (loader mask Node via sharp untuk server).
- **W14** Performa/QA/rilis: density props adaptif per profil kualitas
  (bucket cache grid; online selalu density 1 agar sinkron server),
  sweep konstanta `ALPINE_CROSSROADS_ID`, soak proxy headless semua
  event, laporan per milestone di `docs/world/w*-report.md`.

### Diperbarui

- `RaceSim`/`WorldQuery` kini sadar gate multi-elevasi dan koridor event;
  save format naik versi dengan `deckLevels` (v1 tetap terbaca) dan
  progres tour.

### Diperbaiki

- Boot crash regresi W12 (grup traffic null di track builtin) yang
  menampilkan layar error WebGL menyesatkan; kini error init tercatat
  di console dan ada test regresinya.
- Tanjakan: tebing jalan yang seragam curam kini bisa didaki (cek
  blokir dinormalisasi per-kolom dari posisi mobil); riser terrace
  3 wu bisa dilewati, cliff 6 wu tetap dinding.

### Utang rilis yang belum terverifikasi

- Soak real-time 30 menit + frame-rate di perangkat low-end asli
  (proxy headless W14 sudah hijau).
- Sesi multiplayer dua browser sungguhan (jalur headless-nya teruji).
- Screenshot topdown & dengar audio ambient (butuh browser/device).
- Metrik IoU graf 0,865 vs target plan ≥0,90 (atap struktural; mean axis
  distance lulus) — lihat `docs/world/w2-report.md` §6.
