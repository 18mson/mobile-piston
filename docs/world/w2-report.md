# Laporan W2 — Mask → Graf Terkurasi

Milestone W2 dari `docs/world/open-world-tour-plan.md` (§9, §11). Pipeline
penuh bisa dijalankan ulang berurutan:

```bash
npm run world:extract   # reference jpg -> mask final (asphalt terpotong gunung)
npm run world:curate    # skeleton RAW -> graph.json + decks.json (draf)
npm run world:verify    # metrik §9.5 + PNG diff + laporan ini (exit 1 bila FAIL)
```

Viewer overlay: `/world-graph` (dev page).

## 1. Porting ekstraksi mask (`tools/world/extractMasks.ts`)

Aturan HSV + morfologi dari `extract_masks.py` seed diporting ke TypeScript
(semantik border OpenCV: dilasi pad 0, erosi pad 1). Diff piksel terhadap
mask seed (`tools/world/seed-masks/`), target plan ≤ 0,5%:

| Mask | Diff | Hasil |
| --- | --- | --- |
| asphalt (sebelum exclusion) | 0,022% | PASS |
| dirt | 0,053% | PASS |
| water | 0,104% | PASS |
| water_upper | 0,033% | PASS |
| water ∪ water_upper | 0,138% | PASS |

Perbaikan W2 (§9.1):

- **Exclusion gunung**: asphalt final = asphalt ∩ ¬mountain → **33.307 px**
  bebatuan terpotong (457.809 → 424.502 px). `mountain.png` tetap aset seed
  (skrip seed memang tidak menurunkan mask gunung).
- **Split air**: per komponen terhubung; komponen bercentroid x<500 ∧ y<400
  → `water_upper` (seed: centroid upper maks x=454, komponen sungai utama
  berikutnya x=620 — batas bersih).

## 2. Kurasi graf (`tools/world/curateGraph.ts`)

RAW (344 node, 383 edge; junction dinamespace per-surface) →
**220 node, 272 edge** (162 asphalt, 110 dirt):

1. Merge node ≤6 px, kontrak edge <8 px, prune spur daun <30 px,
   dissolve node derajat-2 (106 titik).
2. Prune edge yang <35% titiknya di dalam mask final sendiri (24 edge —
   noise bebatuan gunung), snap lateral titik interior ke ridge DT mask,
   ukur `widthPx` dari DT (median sepanjang busur, clamp 12–130).
3. Sambungkan komponen: same-surface gap ≤80 px (5), gap lebar khusus di
   sekitar deck (D1: 205 px), cross-surface di junction aspal–tanah (6;
   tidak di dekat deck — itu grade-separated), komponen kecil (1, termasuk
   segmen dirt SE terisolasi). Hasil: **satu komponen jalan**.
4. Deck D1–D10: chain-walk ±halfPx sepanjang path permukaan atas, gabung
   jadi satu edge dek (layer 1 untuk overpass D1–D5, layer −1 untuk potongan
   bawahnya, layer 0 untuk jembatan sungai D6–D10). D9 terklasifikasi
   asphalt di mask; D8 deknya tak terklasifikasi (beton terang) → dibuat
   konektor asphalt melintasi center dari approach barat ke ujung dirt timur.
5. Hub Appendix A.5 disnap ke node/edge terdekat (semua 6 teratasi:
   west-gate, pit, east-junction, west-hairpin, east-forest, south-rim).
   Edge dinamai dari kedekatan ke polyline fitur Appendix A
   (trunk-west, diagonal, ew-east, ns-highway, flyover, dirt-*, …).

`decks.json` adalah **draf**: posisi deck dari crossing aktual di graf
(bukan persis tabel §6), `zDeckWu`/ramp provisional untuk dimatangkan W4.

## 3. Verifikasi (`npm run world:verify`, `docs/world/verify-report.md`)

| Metrik (§9.5) | Nilai | Ambang | Hasil |
| --- | --- | --- | --- |
| IoU asphalt | 0,810 | ≥ 0,90 | **FAIL** |
| IoU dirt | 0,809 | ≥ 0,90 | **FAIL** |
| IoU gabungan jalan (tambahan) | 0,828 | — | — |
| Jarak rata-rata axis→skeleton | 2,13 px | ≤ 3 px | PASS |
| Jarak maks (titik on-road) | 37,4 px | ≤ 8 px | **FAIL** |

Dekomposisi jujur IoU (px): asphalt inter 391.670 / graph-only 59.071 /
mask-only 32.832; dirt inter 426.563 / graph-only 55.931 / mask-only 44.750.

Penyebab graph-only terbesar adalah **konektor/kepingan deck yang memang
melintasi permukaan terklasifikasi lain** (jembatan atas highway/sungai,
underpass di bawah tanggul) — komponen terbesar: bar dirt D1 ±9,5k,
konektor D8 ±9,3k, dirt di atas truss D9 ±7,3k, stub selatan di bawah trunk
±6,6k. Ditambah fringe lebar/offset sisa di sepanjang jalan. Sweep skala
lebar global membuktikan langit-langit struktural graf ini ≈0,81–0,83;
ambang 0,90 **tidak** tercapai dengan definisi buffer per-surface harfiah.

Titik axis terjauh (37,4 px) ada di `dirt-105` (1969,840): konektor lurus
atas track samar yang skeleton seed-nya absen. Mean lolos karena kontribusi
titik-titik ini kecil.

## 4. Checklist acceptance W2

- [x] Porting mask TS, diff ≤0,5% per mask (§1).
- [x] Exclusion gunung untuk asphalt; split air.
- [x] `world:verify` + PNG diff (`docs/world/verify/*-diff.png`) + laporan.
- [x] `graph.json` penuh sesuai topologi Appendix A (test otomasi:
      hub terhubung, spine aspal & dirt terhubung, satu komponen jalan).
- [x] `decks.json` draf D1–D10 (10/10 ter-resolve ke edge nyata).
- [~] `graphEditor`: dev page `/world-graph` sudah ada sebagai **viewer
      overlay** (toggle layer + filter surface). Editing interaktif
      (snap/merge/hapus spur/set atribut) **belum** — kurasi saat ini
      programatik di `curateGraph.ts`, bisa diregenerasi deterministik.
- [!] IoU ≥0,90 dan jarak maks ≤8 px **belum terpenuhi** (lihat §3).

## 5. Rekomendasi sebelum W3 (W2.1)

1. Re-skeletonisasi mask **final** (thinning Zhang–Suen di TS) alih-alih RAW
   seed, supaya axis persis mengikuti mask final — diperkirakan menaikkan
   IoU dan menurunkan jarak maks.
2. Lebar per-edge dari area/length (assign piksel mask ke edge terdekat),
   bukan median DT.
3. Editing manual titik konektor bermasalah (dirt-105, stub selatan)
   lewat graphEditor lanjutan.
4. Tinjau apakah definisi IoU plan perlu mengecualikan kepingan deck/
   konektor lintas-permukaan, atau ambangnya disesuaikan (0,90 tidak
   tercapai oleh graf yang benar secara topologi dengan definisi harfiah).

---

## 6. W2.1 — Skeleton dari mask final + grooming konektor

Dikerjakan sebelum W3 sesuai rekomendasi §5. Pipeline baru
(`npm run world:curate`, sumber default):

1. **Skeleton dari mask final**: thinning Zhang–Suen (antrean kandidat,
   ±0,4 s/mask) + tracing per-pixel tanpa dilasi cluster (dilasi ala seed
   membuang ±48% pixel skeleton ke dalam blob junction). Raster skeleton
   disimpan di `graph/raw-final/skeleton-{asphalt,dirt}.png` dan dipakai
   verifyWorld sebagai sumber metrik jarak. Trace langsung (sebelum
   kurasi) mencapai IoU 0,907 asphalt / 0,911 dirt terhadap mask final.
   Skeleton seed RAW tetap bisa dipakai lewat `WORLD_GRAPH_SOURCE=raw`.
2. **Lebar**: area/length **dicoba dan ditolak** — assignment Voronoi
   menggelembungkan edge pendek di junction (bukti: sumber RAW + lebar
   area = IoU 0,756 vs 0,810 lebar DT). Lebar final = median DT pada
   sampel interior per kepingan ≤8 px (dissolve + splitLongEdges), yang
   mendekati lokalitas lebar micro-edge trace.
3. **Konektor**: semua edge sintesis ditandai `connector: true` (tipe +
   validator baru). Grooming dua tahap (sesudah connect, sesudah deck):
   kandidat lurus / rute-skeleton (A*) / rute-mask berbobot DT+skeleton /
   snap pixel — dipilih per-edge dengan skor jarak-ke-skeleton terburuk
   terkecil, tidak pernah lebih buruk dari garis lurus.
4. **graphEditor** (`/world-graph`): konektor digambar putus-putus putih,
   klik edge untuk inspeksi (id, surface, lebar, layer, panjang).
   Editing interaktif tetap belum diimplementasikan.

### Hasil metrik W2.1 (`docs/world/verify-report.md` terbaru)

| Metrik | W2 | W2.1 | Ambang |
| --- | --- | --- | --- |
| IoU asphalt | 0,810 | **0,865** | ≥0,90 ❌ |
| IoU dirt | 0,809 | **0,865** | ≥0,90 ❌ |
| IoU excl. konektor/deck (diagnostik) | — | 0,886 / 0,888 | — |
| IoU gabungan jalan | 0,828 | 0,886 | — |
| Jarak rata-rata axis→skeleton | 2,13 px | **1,37 px** | ≤3 px ✅ |
| Jarak maks on-road | 37,4 px | 25,0 px | ≤8 px ❌ |

Graf sekarang 3.172 edge / 3.117 node (`graph.json` ±1,0 MB kepingan
mikro ≤8 px; adapter event W5 akan me-resample untuk routing).

Sisa jarak-maks adalah tiga aproksimasi yang memang benar secara
topologi di zona tanpa skeleton: kepingan approach D8
(`asphalt-1535` di (1299,1250), 25,0 px), potongan underpass D3
(`dirt-1631` di (2346,633), 22,0 px), dan konektor NS di bawah bayangan
jembatan D1 (`ns-highway-123` di (2084,164), 21,1 px). Skeleton terputus
di sana (dek tak terklasifikasi / bayangan jembatan pada mask), jadi
garis lurus melintasi gap adalah geometri yang benar; ≤8 px tidak
tercapai di titik-titik itu.

Sisa jarak ke ambang IoU 0,90: ceiling trace-langsung mikro adalah
0,907/0,911 **tanpa** konektor/deck; metrik utama yang mencakup
konektor+deck di atas permukaan terklasifikasi lain berharga ±0,02,
sehingga 0,866 adalah hasil kurasi yang sudah dekat-ceiling. Keputusan
definisi metrik (ambang tetap vs varian diagnostik) diserahkan ke review;
angka primer tidak diubah agar tetap terbandingkan dengan W2.
