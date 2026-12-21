# Laporan W10 — Tour: Progres dan UI

Milestone W10 dari `docs/world/open-world-tour-plan.md` (§8, §11).
Progres tour sekarang tersimpan, tersinkron, dan bisa dilihat/dipakai
dari peta tour penuh.

## Yang diimplementasikan

**Data tour** (`packages/alpine/tour.json`, dimuat loader + divalidasi):
6 hub (Gerbang Barat, Hairpin Barat, Pit & Paddock, Simpang Timur,
Hutan Timur, Rimba Selatan — koordinat dari node graf) dan urutan
progresi 8 event authored.

**Skema save & migrasi** (§8.3): `SaveData.tour?: TourProgress`
(`version 1`, `completed` per event `{bestMs, stars}`, `discoveredHubs`,
`collectibles`, `xpTour`) di `types.ts`; `normalizeSave` memigrasi save
lama (tanpa field tour → default dengan hub spawn terdaftar) dan
mensanitasi data rusak per-field tanpa membuang save. Cloud sync:
`mergeSaves` menggabungkan tour secara deterministik (best time
terkecil, bintang terbesar, union hub/collectible, xpTour terbesar) —
kolom `data` Supabase adalah JSON save utuh sehingga tidak ada migrasi
skema server yang diperlukan.

**Aturan progres** (`src/game/world/tourProgress.ts`, murni):
- Bintang dari `parTimesSec` event: ≤gold 3★, ≤silver 2★, ≤bronze 1★,
  lebih lambat 0★ (tetap tercatat selesai).
- XP: reward event saat penyelesaian pertama + 25 XP per bintang baru;
  `xpTour` mengakumulasi jumlah yang sama yang ditambahkan ke XP utama
  (`progression.ts`) di handler finis GameApp.
- Discovery hub idempoten; fast travel hanya ke hub terdaftar
  (Gerbang Barat selalu terdaftar sebagai spawn).

**Alur main**
- Finis event dunia → handler finis GameApp mencatat tour (bintang
  ditampilkan di ResultsScreen, XP tour masuk announcement) bersama
  best-lap/record yang sudah ada; leaderboard per event memakai
  `records.ts` dengan id dinamis (sudah jalan sejak W5).
- Explore: engine mendeteksi masuk radius hub (≤70 wu), snapshot
  membawa `nearHub`, callback `onHubDiscovered` meng-commit discovery
  ke save sekali per kedatangan.
- Fast travel: dari peta tour — di explore langsung teleport
  (`engine.teleportExploreTo`), dari title masuk tour dulu lalu
  teleport di hub tujuan.

**UI**
- `TourMapScreen`: peta referensi penuh dengan zoom (roda/pinch tombol)
  + pan (drag), marker event emas & hub biru (kerangka bila belum
  ditemukan), panel detail (mulai event / fast travel), daftar event
  urutan tour dengan bintang & waktu terbaik, dan ringkasan total
  bintang/event selesai/XP. Dibuka dari tombol “Peta Tour” di title
  maupun tombol PETA di HUD saat tour.
- `TourObjectiveHud` terwujud sebagai plate checkpoint event di
  RaceHud (nama checkpoint + panah + jarak + hitung mundur gate)
  yang kini juga memuat objective tour saat explore
  (banner event terdekat dari W9).

## Hasil teruji (`tests/world-tour-progress.test.ts`, 8 test)

- Ambang bintang tepat di batas gold/silver/bronze.
- Award XP: penyelesaian pertama (100 + 75), replay lebih lambat
  (0, best/bintang bertahan), perbaikan bintang (+50).
- Discovery idempoten + gating fast-travel.
- Migrasi save pra-tour: field lama utuh + tour default;
  data tour rusak (bintang 9, bestMs negatif, event asing, xpTour
  negatif) disanitasi per-field.
- `mergeSaves` menggabungkan tour dari dua save sesuai aturan.
- Data tour paket: 6 hub (koordinat wu benar), eventOrder menutupi
  semua event authored.

## Checklist acceptance W10

- [x] `tour.json`, hub + fast travel (hanya yang ditemukan)
- [x] Bintang dari par-time + hadiah XP (tour & XP utama)
- [x] Skema save tour + migrasi save lama berhasil
- [x] Sinkron cloud (merge deterministik di `mergeSaves`)
- [x] `TourMapScreen` (peta penuh, zoom/pan, marker, progres);
      objective HUD event di RaceHud
- [x] Progres bertahan reload & login ulang: tersimpan di `SaveData`
      lokal + kolom `data` cloud yang sama (merge teruji);
      login ulang memakai jalur `syncOnLogin` yang sudah ada
- [x] Leaderboard per event berfungsi via `records.ts` id dinamis

## Utang tercatat

- Collectible papan bonus: field skema ada, penempatan/pengambilan
  belum diimplementasikan (tidak ada titik collectible di data paket).
- Fast-travel hanya dari peta tour; belum ada shortcut keyboard.
- Kunci mobil/ban khusus tour tidak ditambahkan (unlock tetap lewat
  XP/level `progression.ts` yang sudah ada — XP tour masuk ke pool yang
  sama).
