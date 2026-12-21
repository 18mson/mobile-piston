# Laporan W11 — Poles Visual dan Audio

Milestone W11 dari `docs/world/open-world-tour-plan.md` (§10, §11).
Empat item: bayangan baked, warna per area, suara ambient sungai/angin,
efek air terjun — plus verifikasi cuaca dinamis di dunia besar.

## Bayangan panjang baked (mesher)

Pass top-face kini menguji oklusi ke arah azimuth matahari (+x/+z grid):
bila terrain lebih tinggi ditemukan pada jarak 3–15 kolom ke arah itu
dengan kemiringan di atas tan(elevasi)×jarak, AO keempat sudut wajah
dipaksa 0 — bayangan panjang statis dari punggung bukit/teras gunung
meniru bayangan panjang pada gambar referensi, tanpa menunggu
shadow-map real-time (yang di mobile-low mati). Terkunci pada LOD0
saja; chunk datar tidak berubah (test mesher lama tetap hijau).

## Warna per area (`worldAreaTint`)

Hanya grass dan hanya pada chunk ber-deckLevels (grid dunia):
variasi kecerahan per sel 8 kolom (hash deterministik) ±8%, pendalaman
hijau jungle di tenggara (turunkan merah/biru), pemucatan alpine di
barat laut. Track builtin tidak berubah satu byte pun (tint hanya bila
`deckLevels` ada di input chunk).

## Audio ambient sungai/angin

- Node baru di `GameAudio`: angin (noise lembut → lowpass 420 Hz) dan
  sungai (noise putih → bandpass 900 Hz), gain 0 saat tak aktif.
- Mix murni `ambientMix(speed, height, nearestWater, rain)`: angin naik
  oleh kecepatan/ketinggian/hujan; sungai naik saat air terdekat
  mendekat (radius 260 wu). `nearestWaterDistanceWu` memindai kolom
  pond/sea/riverbed di grid (dipakai engine tiap ±12 frame).
- Semua loop audio lama (engine, ban, dirt, hujan, hiss basah) tidak
  berubah; ambient melengkapinya.

## Air terjun

Di samping foam disc yang sudah ada (W7), tiap dari 3 titik air terjun
plan kini memiliki **streak plane** vertikal bertekstur (DataTexture
goresan vertikal, headless-safe) yang menghadap arah aliran sungai dan
beranimasi `offset.y` mengalir ke bawah (diam saat reduced-motion).
Tekstur di-dispose bersama grup foam.

## Cuaca dinamis di dunia besar

Tidak ada kode cuaca baru yang perlu ditulis: event dunia memakai jalur
`RaceSim` yang sama (timeline dinamis dari save, wetness pada zona dirtt
via `surfaceAt`, ban `terrain` dari pilihan pemain). Test membuktikan
timeline seed 7 bertransisi kering→basah dalam 25 detik pertama dan
mobil dirt tetap bisa dikemudikan melaluinya dengan ban terrain.

## Checklist acceptance W11

- [x] Bayangan baked (long-shadow AO di mesher, semua track)
- [x] Warna per area (tint regional grass di grid dunia)
- [x] Suara ambient sungai/angin (node + mix + wiring engine)
- [x] Efek air terjun (foam berdenyut + streak mengalir beranimasi)
- [x] Cuaca dinamis di dunia besar (terverifikasi headless)

## Utang tercatat

- Bayangan baked dari **pohon** (bukan terrain) belum ada — pohon adalah
  prop instanced, bukan heightfield; bayangan pohon panjang ala gambar
  menunggu bake khusus atau mengandalkan shadow-map desktop.
- Warna per area baru menyentuh grass; material lain (dirt/sand/rock)
  belum divariasikan per area.
- Audio ambient tidak terverifikasi audibly di environment ini (tidak
  ada perangkat audio) — logika mix dan scan air teruji unit; dengarkan
  manual sekali di browser (jalur sungai di area salju / jembatan D6
  adalah spot terbaik).
