# Laporan W12 — Lalu Lintas Dekoratif (opsional)

Milestone opsional W12 dari `docs/world/open-world-tour-plan.md` (§1, §11):
mobil NPC pada graf, tanpa tabrakan, kepadatan adaptif.

## Yang diimplementasikan

**Simulasi** (`src/game/world/traffic.ts`, murni tanpa rendering):
- `WorldTraffic(graph, factor, focus, options)`: mobil menyusuri edge
  graf terkurasi (termasuk kepingan dek & connector), memilih belokan
  di junction dengan bias lurus (beban 0,35 + 1,3·dot, U-turn hanya di
  dead-end), membalik arah di ujung buntu dua-arah, dan mati/respawn
  di ujung buntu satu-arah.
- Edge `oneWay` tidak pernah dilanggar (spawn, belok, dan balik arah
  semua menghormati arah izin).
- Kecepatan per permukaan (aspal 110–170 wu/dtk, tanah 65–110),
  offset lajur kanan 10–24 wu dari as jalan.
- Adaptif: target populasi (default 18, mobile-low 10) dipertahankan
  dengan spawn di pita 550–950 wu dari fokus kamera dan despawn di
  >1200 wu — kepadatan mengikuti pemain, tidak pernah menumpuk jauh.
- Deterministik per seed (mulberry32); tidak ada tabrakan dengan
  pemain/pembalap lain secara konstruksi (mobil hanya ada di renderer,
  bukan di `RaceSim`).

**Rendering** (`voxelWorld.ts`): grup traffic hanya pada grid ukuran
dunia; tiap mobil adalah grup sederhana (body berwarna + kabin +
4 roda, geometri bersama) yang diposisikan mengikuti simulasi,
dengan `z` dari `groundHeightForWorld` berhint elevasi mobil
sebelumnya — mobil ikut naik ke dek W4 dan turun lagi secara benar
di underpass. Mesh dibuat/dibuang mengikuti spawn/despawn simulasi,
did dispose bersama grup saat ganti track.

## Hasil teruji (`tests/world-traffic.test.ts`, 6 test)

- Mobil maju menyusuri edge dan berganti edge di junction, tetap di
  dalam batas dunia sintetis.
- Dead-end dua-arah: mobil membalik (dir +1 dan −1 sama-sama muncul).
- Edge satu-arah: mobil di atasnya selalu berarah +1 selama 20 dtk.
- Fokus dipindah jauh: mobil lama despawn, baru spawn di sekitar
  fokus; dua simulasi seed sama menghasilkan posisi identik.
- Graf alpine asli di sekitar hub barat: populasi bertahan dan
  bergerak selama 20 dtk sim.
- Mesh mobil traffic terbangun (body+kabin+roda).

## Checklist acceptance W12

- [x] Mobil NPC pada graf
- [x] Tanpa tabrakan (renderer-only, di luar `RaceSim`)
- [x] Kepadatan adaptif mengikuti fokus kamera

## Utang tercatat

- Mobil lalu lintas memakai model kotak sederhana (bukan model mobil
  dari garasi) — poles visual bisa menyusul bila diinginkan.
- Pop-in saat spawn di pita 550–950 wu masih mungkin terlihat bila
  pemain menoleh tepat saat spawn; fade-in belum diimplementasikan.
- Lalu lintas tetap berjalan saat balapan event berlangsung (mobil
  dekoratif tidak berinteraksi) — penerimaan plan memang demikian.
