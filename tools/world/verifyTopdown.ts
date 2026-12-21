import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAT_ASPHALT, MAT_DIRT, MAT_POND, MAT_RIVERBED, MAT_SEA } from '../../src/game/voxel/materials';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import treesSeedJson from '../../src/game/world/packages/alpine/graph/raw/trees_seed.json';
import sharp from 'sharp';
import { saveRgbPng } from './imageIo';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const OUT_DIR = join(ROOT, 'docs/world/verify');
const TOP_PATH = join(OUT_DIR, 'top.png');

function measure(reference: Uint8Array, rendered: Uint8Array) {
  let intersection = 0;
  let union = 0;
  let referencePixels = 0;
  let renderedPixels = 0;
  for (let i = 0; i < reference.length; i += 1) {
    if (reference[i]) referencePixels += 1;
    if (rendered[i]) renderedPixels += 1;
    if (reference[i] && rendered[i]) intersection += 1;
    if (reference[i] || rendered[i]) union += 1;
  }
  return {
    referencePixels,
    renderedPixels,
    intersection,
    union,
    iou: union === 0 ? 1 : intersection / union,
  };
}

async function main(): Promise<void> {
  if (!existsSync(TOP_PATH)) {
    throw new Error('Missing docs/world/verify/top.png. In ?debug=1, use “Simpan top-down penuh” first.');
  }
  const pkg = loadAlpineWorldPackage();
  const masks = await loadAlpineMasksNode();
  const grid = voxelizeWorldPackage(pkg, masks, {
    treeSeed: treesSeedJson as [number, number, number][],
    propDensity: 1,
  });
  const screenshotMeta = await sharp(TOP_PATH).metadata();
  const screenshot = { width: screenshotMeta.width ?? 0, height: screenshotMeta.height ?? 0 };
  if (screenshot.width !== grid.colsX || screenshot.height !== grid.colsY) {
    throw new Error(
      `Top screenshot is ${screenshot.width} × ${screenshot.height}; expected ${grid.colsX} × ${grid.colsY}.`,
    );
  }

  const roadReference = new Uint8Array(grid.colsX * grid.colsY);
  const roadGrid = new Uint8Array(roadReference.length);
  const waterReference = new Uint8Array(roadReference.length);
  const waterGrid = new Uint8Array(roadReference.length);
  const diff = new Uint8Array(roadReference.length * 3);
  for (let i = 0; i < roadReference.length; i += 1) {
    roadReference[i] = masks.asphalt[i] || masks.dirt[i] ? 1 : 0;
    const material = grid.materials[i];
    roadGrid[i] = material === MAT_ASPHALT || material === MAT_DIRT ? 1 : 0;
    waterReference[i] = masks.water[i] || (masks.waterUpper?.[i] ?? 0) ? 1 : 0;
    waterGrid[i] = material === MAT_POND || material === MAT_RIVERBED || material === MAT_SEA ? 1 : 0;

    const offset = i * 3;
    if (roadReference[i] && roadGrid[i]) {
      diff[offset] = 37;
      diff[offset + 1] = 196;
      diff[offset + 2] = 112;
    } else if (roadGrid[i]) {
      diff[offset] = 230;
      diff[offset + 1] = 69;
      diff[offset + 2] = 58;
    } else if (roadReference[i]) {
      diff[offset] = 54;
      diff[offset + 1] = 133;
      diff[offset + 2] = 222;
    } else if (waterReference[i] && waterGrid[i]) {
      diff[offset] = 35;
      diff[offset + 1] = 181;
      diff[offset + 2] = 211;
    } else if (waterGrid[i]) {
      diff[offset] = 246;
      diff[offset + 1] = 151;
      diff[offset + 2] = 44;
    } else if (waterReference[i]) {
      diff[offset] = 203;
      diff[offset + 1] = 72;
      diff[offset + 2] = 180;
    } else {
      diff[offset] = 31;
      diff[offset + 1] = 40;
      diff[offset + 2] = 44;
    }
  }

  const road = measure(roadReference, roadGrid);
  const water = measure(waterReference, waterGrid);
  const report = {
    screenshot: {
      path: 'docs/world/verify/top.png',
      render: 'orthographic, full-world grid raster, one reference pixel per grid column',
      dimensions: { width: screenshot.width, height: screenshot.height },
    },
    diff: {
      path: 'docs/world/verify/top-diff.png',
      colors: {
        roadMatch: '#25c470',
        roadGridOnly: '#e6453a',
        roadReferenceOnly: '#3685de',
        waterMatch: '#23b5d3',
        waterGridOnly: '#f6972c',
        waterReferenceOnly: '#cb48b4',
        neither: '#1f282c',
      },
    },
    comparison: 'final mask-derived grid material classes against reference road and water masks',
    metrics: { road, water },
    acceptance: {
      roadIoUAtLeast90Percent: road.iou >= 0.9,
      waterIoUAtLeast90Percent: water.iou >= 0.9,
    },
  };

  mkdirSync(OUT_DIR, { recursive: true });
  await saveRgbPng(join(OUT_DIR, 'top-diff.png'), diff, grid.colsX, grid.colsY);
  writeFileSync(join(OUT_DIR, 'top-diff-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

await main();
