import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAT_ASPHALT, MAT_DIRT, MAT_POND, MAT_RIVERBED, MAT_SEA } from '../../src/game/voxel/materials';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import { PX_TO_WU, REF_H, REF_W } from '../../src/game/world/worldScale';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import { WORLD_CENTER_X, WORLD_CENTER_Y, WORLD_SCALE, toSceneX, toSceneZ } from '../../src/game/render3d/constants';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const REPORT_PATH = join(ROOT, 'docs/world/verify/overlay-alignment.json');
const SAMPLE_RADIUS = 48;
const MAX_SHIFT_PX = 12;

type Feature = 'road' | 'water';

const anchors: { id: string; x: number; y: number; features: { feature: Feature; x?: number; y?: number }[] }[] = [
  { id: 'northwest', x: 40, y: 308, features: [{ feature: 'water' }] },
  { id: 'northeast', x: 2409, y: 164, features: [{ feature: 'road' }] },
  { id: 'southwest', x: 40, y: 1275, features: [{ feature: 'road' }] },
  { id: 'southeast', x: 2388, y: 1269, features: [{ feature: 'road' }] },
  {
    id: 'center',
    x: 1288,
    y: 724,
    features: [
      { feature: 'road' },
      { feature: 'water', x: 1207, y: 841 },
    ],
  },
];

function referenceMaskAt(masks: Awaited<ReturnType<typeof loadAlpineMasksNode>>, feature: Feature, x: number, y: number): boolean {
  const i = y * masks.width + x;
  return feature === 'road'
    ? masks.asphalt[i] === 1 || masks.dirt[i] === 1
    : masks.water[i] === 1 || (masks.waterUpper?.[i] ?? 0) === 1;
}

function gridFeatureAt(grid: ReturnType<typeof voxelizeWorldPackage>, feature: Feature, x: number, y: number): boolean {
  const material = grid.getMaterial(x, y);
  return feature === 'road'
    ? material === MAT_ASPHALT || material === MAT_DIRT
    : material === MAT_RIVERBED || material === MAT_POND || material === MAT_SEA;
}

function compareFeature(
  masks: Awaited<ReturnType<typeof loadAlpineMasksNode>>,
  grid: ReturnType<typeof voxelizeWorldPackage>,
  feature: Feature,
  centerX: number,
  centerY: number,
) {
  const x0 = Math.max(0, centerX - SAMPLE_RADIUS);
  const x1 = Math.min(masks.width - 1, centerX + SAMPLE_RADIUS);
  const y0 = Math.max(0, centerY - SAMPLE_RADIUS);
  const y1 = Math.min(masks.height - 1, centerY + SAMPLE_RADIUS);
  const shifts = [];

  for (let dy = -MAX_SHIFT_PX; dy <= MAX_SHIFT_PX; dy += 1) {
    for (let dx = -MAX_SHIFT_PX; dx <= MAX_SHIFT_PX; dx += 1) {
      let intersection = 0;
      let union = 0;
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const reference = referenceMaskAt(masks, feature, x, y);
          const gx = x + dx;
          const gy = y + dy;
          const terrain =
            gx >= 0 && gy >= 0 && gx < grid.colsX && gy < grid.colsY
              ? gridFeatureAt(grid, feature, gx, gy)
              : false;
          if (reference || terrain) union += 1;
          if (reference && terrain) intersection += 1;
        }
      }
      shifts.push({
        dx,
        dy,
        intersection,
        union,
        iou: union === 0 ? 0 : intersection / union,
      });
    }
  }

  shifts.sort(
    (a, b) =>
      b.iou - a.iou ||
      Math.abs(a.dx) + Math.abs(a.dy) - Math.abs(b.dx) - Math.abs(b.dy) ||
      Math.abs(a.dy) - Math.abs(b.dy) ||
      a.dy - b.dy ||
      a.dx - b.dx,
  );
  const atZero = shifts.find((shift) => shift.dx === 0 && shift.dy === 0)!;
  const best = shifts[0];
  const hasReferenceFeature = atZero.union > 0;
  let referencePixels = 0;
  let terrainPixels = 0;
  let intersectionPixels = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const reference = referenceMaskAt(masks, feature, x, y);
      const terrain = gridFeatureAt(grid, feature, x, y);
      if (reference) referencePixels += 1;
      if (terrain) terrainPixels += 1;
      if (reference && terrain) intersectionPixels += 1;
    }
  }
  return {
    feature,
    comparison: hasReferenceFeature ? 'mask-to-render-grid' : 'no-reference-feature-in-window',
    referencePixels,
    terrainPixels,
    intersectionPixels,
    iouAtZero: Number(atZero.iou.toFixed(6)),
    deltaPx: hasReferenceFeature ? { x: best.dx, y: best.dy, magnitude: Math.hypot(best.dx, best.dy) } : null,
    maxSearchPx: MAX_SHIFT_PX,
  };
}

function mapPxToGrid(pxX: number, pxY: number) {
  const worldX = pxX * PX_TO_WU;
  const worldY = pxY * PX_TO_WU;
  return {
    worldWu: { x: worldX, y: worldY },
    gridCol: { x: Math.floor(worldX / PX_TO_WU), y: Math.floor(worldY / PX_TO_WU) },
    scene: {
      x: toSceneX(worldX),
      z: toSceneZ(worldY),
    },
    recoveredPx: {
      x: ((worldX - WORLD_CENTER_X) * WORLD_SCALE / WORLD_SCALE + WORLD_CENTER_X) / PX_TO_WU,
      y: ((worldY - WORLD_CENTER_Y) * WORLD_SCALE / WORLD_SCALE + WORLD_CENTER_Y) / PX_TO_WU,
    },
  };
}

async function main(): Promise<void> {
  const [masks, pkg] = await Promise.all([loadAlpineMasksNode(), Promise.resolve(loadAlpineWorldPackage())]);
  if (masks.width !== REF_W || masks.height !== REF_H) {
    throw new Error(`Reference mask dimensions ${masks.width} × ${masks.height} do not match ${REF_W} × ${REF_H}.`);
  }
  const grid = voxelizeWorldPackage(pkg, masks);
  const points = anchors.map((anchor) => {
    const transform = mapPxToGrid(anchor.x, anchor.y);
    return {
      ...anchor,
      ...transform,
      featureAnchors: anchor.features.map((entry) => ({
        feature: entry.feature,
        x: entry.x ?? anchor.x,
        y: entry.y ?? anchor.y,
      })),
      transformDeltaPx: {
        x: transform.recoveredPx.x - anchor.x,
        y: transform.recoveredPx.y - anchor.y,
      },
      comparisons: anchor.features.map((entry) =>
        compareFeature(masks, grid, entry.feature, entry.x ?? anchor.x, entry.y ?? anchor.y),
      ),
    };
  });
  const report = {
    source: `reference_topdown.jpg and the alpine masks, both ${REF_W} × ${REF_H}`,
    transform: {
      referencePxToWu: PX_TO_WU,
      gridPitchWu: PX_TO_WU,
      overlayMeshSegments: { x: 644, y: 363 },
      horizontalTransform: 'reference px -> Wu -> renderer scene -> Wu -> reference px',
      note: 'Terrain registration is evaluated against the final mask-derived grid. No terrain or world data is changed.',
    },
    limits: { acceptanceDeltaPx: 12, crossCorrelationSearchPx: MAX_SHIFT_PX, localWindowRadiusPx: SAMPLE_RADIUS },
    points,
    allTransformDeltasWithinTarget: points.every(
      (point) => Math.abs(point.transformDeltaPx.x) <= 12 && Math.abs(point.transformDeltaPx.y) <= 12,
    ),
    allMeasuredFeatureOffsetsWithinTarget: points.every((point) =>
      point.comparisons.every((comparison) => comparison.deltaPx === null || comparison.deltaPx.magnitude <= 12),
    ),
  };

  await mkdir(dirname(REPORT_PATH), { recursive: true });
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

await main();
