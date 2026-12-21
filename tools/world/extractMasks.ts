/**
 * TypeScript port of the seed's tools/extract_masks.py (W2).
 *
 * Reproduces the seed masks from docs/world/reference_topdown.jpg with the
 * HSV rules + morphology of the Python original (OpenCV border semantics,
 * see maskOps.ts), then applies the two W2 fixes from plan §9.1:
 *   - asphalt is cut by the mountain exclusion mask (seed mountain.png),
 *   - water is split into lower river / upper river by connected component.
 *
 * Measured against the seed masks in tools/world/seed-masks/ (run this
 * script; it prints the pixel diff per mask, target <= 0.5%):
 * asphalt ~0.02%, dirt ~0.05%, water+upper ~0.14% at the parameters below.
 *
 * Usage: npm run world:extract
 * Output: final masks in src/game/world/packages/alpine/masks/
 * (mountain.png is a seed asset and is left untouched).
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMaskPng, loadRgb, saveMaskPng } from './imageIo';
import {
  connectedComponents,
  countOnes,
  diffPercent,
  filterSmallComponents,
  morphClose,
  morphOpen,
} from './maskOps';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const REFERENCE = join(ROOT, 'docs/world/reference_topdown.jpg');
const SEED_MASKS = join(HERE, 'seed-masks');
const OUT_MASKS = join(ROOT, 'src/game/world/packages/alpine/masks');

function classify(rgb: Uint8Array, pixelCount: number): { asphalt: Uint8Array; dirt: Uint8Array; water: Uint8Array } {
  const asphalt = new Uint8Array(pixelCount);
  const dirt = new Uint8Array(pixelCount);
  const water = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const d = mx - mn;
    const s = mx === 0 ? 0 : (d / mx) * 255;
    const v = mx;
    let h = 0; // degrees 0..360; thresholds below use the cv2 0..179 scale (deg/2)
    if (d !== 0) {
      if (mx === r) h = (60 * (((g - b) / d) % 6) + 360) % 360;
      else if (mx === g) h = 60 * ((b - r) / d) + 120;
      else h = 60 * ((r - g) / d) + 240;
    }
    const hCv = h / 2;
    if (s < 45 && v > 45 && v < 150 && Math.abs(r - b) < 30) asphalt[i] = 1;
    if (hCv >= 5 && hCv <= 22 && s > 70 && v > 70 && r > g && g > b) dirt[i] = 1;
    if (hCv >= 95 && hCv <= 115 && s > 90) water[i] = 1;
  }
  return { asphalt, dirt, water };
}

async function reportDiff(label: string, generated: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const seed = await loadMaskPng(join(SEED_MASKS, `${label}.png`));
  if (seed.width !== w || seed.height !== h) throw new Error(`Seed mask ${label} size mismatch`);
  const pct = diffPercent(generated, seed.data);
  console.log(`${label}: generated=${countOnes(generated)} seed=${countOnes(seed.data)} diff=${pct.toFixed(3)}% ${pct <= 0.5 ? 'OK' : 'OVER 0.5%'}`);
  return seed.data;
}

async function main(): Promise<void> {
  const started = Date.now();
  const ref = await loadRgb(REFERENCE);
  const { width: w, height: h } = ref;
  console.log(`reference ${w}x${h}, classifying...`);
  const raw = classify(ref.data, w * h);

  const asphaltClean = morphClose(filterSmallComponents(morphClose(morphOpen(raw.asphalt, w, h, 3), w, h, 7), w, h, 6000), w, h, 15);
  const dirt = morphClose(filterSmallComponents(morphClose(morphOpen(raw.dirt, w, h, 3), w, h, 7), w, h, 3000), w, h, 13);
  const waterAll = filterSmallComponents(morphClose(morphOpen(raw.water, w, h, 3), w, h, 3), w, h, 1000);

  await reportDiff('asphalt', asphaltClean, w, h);
  await reportDiff('dirt', dirt, w, h);

  // Split water by component: the upper river is the set of components whose
  // centroid sits in the NW snow area (seed: upper centroids x <= 454,
  // next-lower component centroid x = 620, so x < 500 separates cleanly).
  const waterComps = connectedComponents(waterAll, w, h);
  const water = new Uint8Array(w * h);
  const waterUpper = new Uint8Array(w * h);
  for (let i = 0; i < water.length; i += 1) {
    const id = waterComps.labels[i];
    if (id === 0) continue;
    if (waterComps.centX[id] < 500 && waterComps.centY[id] < 400) waterUpper[i] = 1;
    else water[i] = 1;
  }
  const seedWater = await loadMaskPng(join(SEED_MASKS, 'water.png'));
  const seedUpper = await loadMaskPng(join(SEED_MASKS, 'water_upper.png'));
  const union = new Uint8Array(w * h);
  const seedUnion = new Uint8Array(w * h);
  for (let i = 0; i < union.length; i += 1) {
    union[i] = water[i] | waterUpper[i];
    seedUnion[i] = seedWater.data[i] | seedUpper.data[i];
  }
  console.log(
    `water+upper: generated=${countOnes(union)} seed=${countOnes(seedUnion)} diff=${diffPercent(union, seedUnion).toFixed(3)}%`,
  );
  console.log(`water: diff=${diffPercent(water, seedWater.data).toFixed(3)}%  water_upper: diff=${diffPercent(waterUpper, seedUpper.data).toFixed(3)}%`);

  // W2 fix: cut asphalt rocks noise inside the mountain area.
  const mountain = await loadMaskPng(join(OUT_MASKS, 'mountain.png'));
  const asphalt = new Uint8Array(w * h);
  let removed = 0;
  for (let i = 0; i < asphalt.length; i += 1) {
    asphalt[i] = asphaltClean[i] && !mountain.data[i] ? 1 : 0;
    if (asphaltClean[i] && mountain.data[i]) removed += 1;
  }
  console.log(`asphalt mountain-exclusion removed ${removed} px (${countOnes(asphaltClean)} -> ${countOnes(asphalt)})`);

  await saveMaskPng(join(OUT_MASKS, 'asphalt.png'), asphalt, w, h);
  await saveMaskPng(join(OUT_MASKS, 'dirt.png'), dirt, w, h);
  await saveMaskPng(join(OUT_MASKS, 'water.png'), water, w, h);
  await saveMaskPng(join(OUT_MASKS, 'water_upper.png'), waterUpper, w, h);
  console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s -> ${OUT_MASKS}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
