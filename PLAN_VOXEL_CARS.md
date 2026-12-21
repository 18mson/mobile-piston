# Plan Refactor Mobil Jadi Voxel — Mobile Piston

Refactor **render-only**: fisika, `data/cars.ts`, AI, dan multiplayer tidak berubah.
Keputusan: voxel 0,06 unit scene = kecil dan padat, bentuknya disesuaikan
mengikuti video referensi yang berputar (semua sudut). McQueen sekarang
memakai model voxel OBJ dari editor (45×32×96, dikonversi script
`scripts/obj-to-mcqueen-voxel.mjs` menjadi grid ber-role dengan tekstur
prosedural; ±20.000 tri karena permukaannya fully-stepped); sculptor patch
(`mcqueenVoxel.ts`) dipertahankan sebagai referensi/fallback;
mobil lain di-auto-voxelize dari geometri loft mereka (`autoVoxel.ts`:
surface-stamp + flood-fill + greedy mesh, roda voxel di pivot loft, decal/
lampu rem/api dipertahankan). Sel menyimpan peran warna
(`body/shade/highlight/stripe/glass/...`) bukan RGB tetap, outline
inverted-hull dilepas diganti baked face shading.

Status: **Fase A, B, C selesai.** McQueen voxel sejak Fase A; roda voxel
universal sejak patch; Fase C rollout ke-14 mobil lain selesai via
auto-voxelizer (`buildVoxelCarFromLoft`), terverifikasi test rollout per
mobil di `tests/voxel-car.test.ts` dan screenshot garasi. Yang tersisa:
Fase D (aksesoris masih builder smooth di atas bodi voxel — berfungsi via
anchor, belum voxel), Fase E (builder loft belum dihapus karena menjadi
sumber bentuk auto-voxelizer; penghapusan penuh menunggu ekstraksi
spesifikasi station), Fase F opsional belum dikerjakan.

Arsitektur: `src/game/render3d/cars/voxel/` (`voxelizeStations.ts`,
`voxelCarBuilder.ts`/`mcqueenVoxel.ts`, `families/`, `wheels.ts`).
`CarView` tidak berubah interface; hanya `CAR_BUILDERS` yang menunjuk builder voxel.

| Fase | Isi | Gerbang |
|---|---|---|
| A | Builder voxel + pilot McQueen (station→grid, detail kotak, nomor voxel) | Screenshot garasi + 3 kamera; bounds grid dalam ±1 voxel dari profil loft; `npm run check` |
| B | Roda voxel (ban cincin + pelek), lampu voxel terpisah, cek cockpit | Roda berputar sama; cockpit tidak tertutup atap voxel |
| C | Rollout 15 mobil / 6 keluarga | Test siluet Sally/King/Mater diadaptasi ke bounds voxel; fitur khas tiap mobil utuh |
| D | Aksesoris voxel slot roof/front/rear/side | Garasi + balap benar; ganti aksesoris tanpa bocor memori |
| E | Hapus builder loft lama, audit performa (<6.000 tri/mobil di voxel 0,05) | `npm run check` hijau; waktu lap AI tidak berubah |
| F (opsional) | Serpihan voxel kosmetik dari pool debris saat tabrakan keras | Mobil tetap utuh tanpa damage |

Estimasi: A 2–3 hari, B 1–2, C 3–4, D 2–3, E 1–2, F 1 → total 9–14 hari kerja.
Eksekusi disarankan A+B dulu sebagai pilot yang dinilai visualnya.

Risiko: bagian tipis hilang (tebal minimum 1 voxel + kotak detail manual),
karakter mobil hilang (gerbang screenshot per keluarga), cockpit tertutup
atap, test profil lama harus diadaptasi dengan toleransi ±1 voxel.
