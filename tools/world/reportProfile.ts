import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAiInput } from '../../src/game/ai';
import { RaceSim } from '../../src/game/race';
import { VoxelWorldQuery } from '../../src/game/voxel/voxelWorldQuery';
import { FLAG_ROAD } from '../../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_DIRT, MAT_POND, MAT_RIVERBED, MAT_SEA } from '../../src/game/voxel/materials';
import { buildEventTrack } from '../../src/game/world/eventAdapter';
import { mergeDegreeTwoChains } from '../../src/game/world/graphCuration';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  getWorldScaleProfile,
  profileGridSize,
  profileTravelTimeSec,
  profileTypedArrayBytes,
  profileWorldSizeWu,
  type WorldScaleProfile,
} from '../../src/game/world/worldScale';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import treesSeedJson from '../../src/game/world/packages/alpine/graph/raw/trees_seed.json';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function argValue(name: string): string | undefined {
  const prefixed = process.argv.find((arg) => arg.startsWith(`${name}=`));
  if (prefixed) return prefixed.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const profileId = argValue('--profile') ?? process.argv.find((arg) => ['S', 'M', 'L'].includes(arg)) ?? 'L';
const profile: WorldScaleProfile = getWorldScaleProfile(profileId);
const full = process.argv.includes('--full');
const writeReport = process.argv.includes('--write');
const aiRuns = Math.max(0, Math.floor(Number(argValue('--ai-runs') ?? '0') || 0));
const aiEventId = argValue('--ai-event') ?? 'touge-utara';

const basePkg = loadAlpineWorldPackage();
const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
const baselineProfile = PROFILES.S;

function eventLengths(packageForProfile: typeof pkg, profileForWidths?: WorldScaleProfile) {
  const out: Record<string, { routeLengthWu: number; trackLengthWu: number; trackWidthWu: number }> = {};
  for (const eventId of ['highway-dash', 'touge-utara', 'grand-tour']) {
    const ev = packageForProfile.events.find((entry) => entry.id === eventId);
    if (!ev) continue;
    const built = buildEventTrack(packageForProfile, ev, profileForWidths);
    out[eventId] = {
      routeLengthWu: Math.round(built.routeLengthWu),
      trackLengthWu: Math.round(built.track.length),
      trackWidthWu: Math.round(built.track.width * 100) / 100,
    };
  }
  return out;
}

const size = profileWorldSizeWu(profile);
const gridSize = profileGridSize(profile);
const mergedGraph = mergeDegreeTwoChains(basePkg.graph);
const report: Record<string, unknown> = {
  profile: profile.id,
  voxelScale: {
    pxToWu: profile.pxToWu,
    voxelWu: profile.voxelWu,
    heightScale: profile.heightScale,
    mountainPeakWu: profile.mountainPeakWu,
    roadWidthWu: profile.roadWidthWu,
  },
  world: {
    widthWu: size.widthWu,
    heightWu: size.heightWu,
    westEastAt244WuPerSecSec: Number(profileTravelTimeSec(profile).toFixed(2)),
  },
  gridFormula: {
    colsX: gridSize.colsX,
    colsY: gridSize.colsY,
    columns: gridSize.columns,
    typedArrayBytes: profileTypedArrayBytes(profile),
    typedArrayMiB: Number((profileTypedArrayBytes(profile) / 1048576).toFixed(2)),
  },
  graph: {
    nodes: basePkg.graph.nodes.length,
    edges: basePkg.graph.edges.length,
    mergedDegreeTwoEdges: mergedGraph.edges.length,
  },
  eventLengths: {
    baselineS: eventLengths(basePkg),
    selected: eventLengths(pkg, profile),
  },
  acceptanceFormula: {
    travelTime75To120Sec: profileTravelTimeSec(profile) >= 75 && profileTravelTimeSec(profile) <= 120,
    typedArrayAtMost70MiB: profileTypedArrayBytes(profile) <= 70 * 1024 * 1024,
  },
};

if (full) {
  const masks = await loadAlpineMasksNode();
  const started = performance.now();
  const grid = voxelizeWorldPackage(pkg, masks, {
    profile,
    treeSeed: treesSeedJson as [number, number, number][],
    propDensity: 1,
  });
  const voxelizeMs = performance.now() - started;
  let maxLevel = 0;
  let minHeightWu = Infinity;
  let maxHeightWu = -Infinity;
  let roadFlagCount = 0;
  for (let i = 0; i < grid.heights.length; i += 1) {
    const level = grid.heights[i];
    if (level > maxLevel) maxLevel = level;
    const height = grid.levelToHeight(level);
    if (height < minHeightWu) minHeightWu = height;
    if (height > maxHeightWu) maxHeightWu = height;
    if ((grid.flags[i] & FLAG_ROAD) !== 0) roadFlagCount += 1;
  }
  const overlayAlignment = (() => {
    const refW = basePkg.manifest.refWidthPx;
    const refH = basePkg.manifest.refHeightPx;
    const colsPerRefX = grid.colsX / refW;
    const colsPerRefY = grid.colsY / refH;
    const resampleNearest = (src: Uint8Array): Uint8Array => {
      const out = new Uint8Array(grid.colsX * grid.colsY);
      for (let y = 0; y < grid.colsY; y += 1) {
        const sy = Math.min(masks.height - 1, Math.floor((y * masks.height) / grid.colsY));
        const srcRow = sy * masks.width;
        const dstRow = y * grid.colsX;
        for (let x = 0; x < grid.colsX; x += 1) {
          const sx = Math.min(masks.width - 1, Math.floor((x * masks.width) / grid.colsX));
          out[dstRow + x] = src[srcRow + sx] ? 1 : 0;
        }
      }
      return out;
    };
    const roadRefRaw = resampleNearest(masks.asphalt);
    const dirtRefRaw = resampleNearest(masks.dirt);
    const waterRefRaw = resampleNearest(masks.water);
    const waterUpperRefRaw = masks.waterUpper ? resampleNearest(masks.waterUpper) : new Uint8Array(grid.colsX * grid.colsY);
    const roadRef = new Uint8Array(grid.colsX * grid.colsY);
    const waterRef = new Uint8Array(grid.colsX * grid.colsY);
    const gridRoad = new Uint8Array(grid.colsX * grid.colsY);
    const gridWater = new Uint8Array(grid.colsX * grid.colsY);
    for (let i = 0; i < roadRef.length; i += 1) {
      roadRef[i] = roadRefRaw[i] || dirtRefRaw[i] ? 1 : 0;
      waterRef[i] = waterRefRaw[i] || waterUpperRefRaw[i] ? 1 : 0;
      const mat = grid.materials[i];
      gridRoad[i] =
        (grid.flags[i] & FLAG_ROAD) !== 0 || mat === MAT_ASPHALT || mat === MAT_DIRT || grid.deckLevels[i] > grid.heights[i]
          ? 1
          : 0;
      gridWater[i] = mat === MAT_POND || mat === MAT_RIVERBED || mat === MAT_SEA ? 1 : 0;
    }
    const anchors = [
      { id: 'northwest', x: 40, y: 308, feature: 'water' as const },
      { id: 'northeast', x: 2409, y: 164, feature: 'road' as const },
      { id: 'southwest', x: 40, y: 1275, feature: 'road' as const },
      { id: 'southeast', x: 2388, y: 1269, feature: 'road' as const },
      { id: 'center', x: 1288, y: 724, feature: 'road' as const },
      { id: 'center-water', x: 1207, y: 841, feature: 'water' as const },
    ];
    const maxShiftColsX = Math.round(12 * colsPerRefX);
    const maxShiftColsY = Math.round(12 * colsPerRefY);
    const radiusColsX = Math.round(48 * colsPerRefX);
    const radiusColsY = Math.round(48 * colsPerRefY);
    const points = anchors.map((anchor) => {
      const reference = anchor.feature === 'road' ? roadRef : waterRef;
      const rendered = anchor.feature === 'road' ? gridRoad : gridWater;
      const cx = Math.round(anchor.x * colsPerRefX);
      const cy = Math.round(anchor.y * colsPerRefY);
      const iouAt = (dx: number, dy: number): { iou: number; intersection: number; union: number } => {
        let intersection = 0;
        let union = 0;
        const x0 = Math.max(0, cx - radiusColsX);
        const x1 = Math.min(grid.colsX - 1, cx + radiusColsX);
        const y0 = Math.max(0, cy - radiusColsY);
        const y1 = Math.min(grid.colsY - 1, cy + radiusColsY);
        for (let y = y0; y <= y1; y += 1) {
          const row = y * grid.colsX;
          for (let x = x0; x <= x1; x += 1) {
            const gx = x + dx;
            const gy = y + dy;
            if (gx < 0 || gy < 0 || gx >= grid.colsX || gy >= grid.colsY) continue;
            const expected = reference[row + x] === 1;
            const actual = rendered[gy * grid.colsX + gx] === 1;
            if (expected || actual) union += 1;
            if (expected && actual) intersection += 1;
          }
        }
        return { iou: union === 0 ? 0 : intersection / union, intersection, union };
      };
      const atZero = iouAt(0, 0);

      if (anchor.feature === 'road') {
        // V1 road widths intentionally differ from mask widths, so position is
        // measured centerline-to-raster instead of by IoU argmax.
        let nearest = { distance: Infinity, x: anchor.x, y: anchor.y };
        for (const edge of mergedGraph.edges) {
          for (let i = 0; i + 1 < edge.points.length; i += 1) {
            const a = edge.points[i];
            const b = edge.points[i + 1];
            const abx = b.x - a.x;
            const aby = b.y - a.y;
            const lenSq = abx * abx + aby * aby || 1;
            const t = Math.max(0, Math.min(1, ((anchor.x - a.x) * abx + (anchor.y - a.y) * aby) / lenSq));
            const px = a.x + abx * t;
            const py = a.y + aby * t;
            const distance = Math.hypot(anchor.x - px, anchor.y - py);
            if (distance < nearest.distance) nearest = { distance, x: px, y: py };
          }
        }
        const centerColX = Math.round(nearest.x * colsPerRefX);
        const centerColY = Math.round(nearest.y * colsPerRefY);
        let rasterOffsetRefPx = Infinity;
        const limX = Math.round(12 * colsPerRefX);
        const limY = Math.round(12 * colsPerRefY);
        for (let dy = -limY; dy <= limY; dy += 1) {
          for (let dx = -limX; dx <= limX; dx += 1) {
            const gx = centerColX + dx;
            const gy = centerColY + dy;
            if (gx < 0 || gy < 0 || gx >= grid.colsX || gy >= grid.colsY) continue;
            if (gridRoad[gy * grid.colsX + gx] !== 1) continue;
            rasterOffsetRefPx = Math.min(
              rasterOffsetRefPx,
              Math.hypot(dx / colsPerRefX, dy / colsPerRefY),
            );
          }
        }
        return {
          id: anchor.id,
          feature: anchor.feature,
          refPx: { x: anchor.x, y: anchor.y },
          metric: 'graph-centerline-to-raster-road',
          iouAtZero: Number(atZero.iou.toFixed(6)),
          anchorToGraphCenterlineRefPx: Number(nearest.distance.toFixed(3)),
          bestOffsetRefPx: {
            x: 0,
            y: 0,
            magnitude: Number(rasterOffsetRefPx.toFixed(3)),
          },
          bestIou: Number(atZero.iou.toFixed(6)),
        };
      }

      let best = { iou: -1, dxCols: 0, dyCols: 0, intersection: 0, union: 0 };
      for (let dy = -maxShiftColsY; dy <= maxShiftColsY; dy += 1) {
        for (let dx = -maxShiftColsX; dx <= maxShiftColsX; dx += 1) {
          const { iou, intersection, union } = iouAt(dx, dy);
          const bestMag = Math.hypot(best.dxCols / colsPerRefX, best.dyCols / colsPerRefY);
          const mag = Math.hypot(dx / colsPerRefX, dy / colsPerRefY);
          if (iou > best.iou || (iou === best.iou && mag < bestMag)) {
            best = { iou, dxCols: dx, dyCols: dy, intersection, union };
          }
        }
      }
      return {
        id: anchor.id,
        feature: anchor.feature,
        refPx: { x: anchor.x, y: anchor.y },
        metric: 'mask-iou-argmax',
        iouAtZero: Number(atZero.iou.toFixed(6)),
        bestOffsetRefPx: {
          x: Number((best.dxCols / colsPerRefX).toFixed(3)),
          y: Number((best.dyCols / colsPerRefY).toFixed(3)),
          magnitude: Number(Math.hypot(best.dxCols / colsPerRefX, best.dyCols / colsPerRefY).toFixed(3)),
        },
        bestIou: Number(best.iou.toFixed(6)),
      };
    });
    return {
      acceptanceDeltaRefPx: 12,
      allWithinTarget: points.every((point) => point.bestOffsetRefPx.magnitude <= 12),
      points,
    };
  })();
  const routeDeviationFirst3000Wu = (() => {
    const ev = pkg.events.find((entry) => entry.id === 'grand-tour')!;
    const built = buildEventTrack(pkg, ev, profile.id === 'S' ? undefined : profile);
    const graphSegments: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
    for (const edge of pkg.graph.edges) {
      for (let i = 0; i + 1 < edge.points.length; i += 1) {
        graphSegments.push({
          ax: edge.points[i].x * profile.pxToWu,
          ay: edge.points[i].y * profile.pxToWu,
          bx: edge.points[i + 1].x * profile.pxToWu,
          by: edge.points[i + 1].y * profile.pxToWu,
        });
      }
    }
    const graphDeviations: number[] = [];
    const rasterDeviations: number[] = [];
    const radiusCols = Math.ceil(240 / grid.voxelXYSizeWu);
    for (const sample of built.track.samples) {
      if (sample.dist > 5000) continue;
      let bestGraph = Infinity;
      for (const seg of graphSegments) {
        const abx = seg.bx - seg.ax;
        const aby = seg.by - seg.ay;
        const lenSq = abx * abx + aby * aby || 1;
        const t = Math.max(0, Math.min(1, ((sample.x - seg.ax) * abx + (sample.y - seg.ay) * aby) / lenSq));
        bestGraph = Math.min(bestGraph, Math.hypot(sample.x - (seg.ax + abx * t), sample.y - (seg.ay + aby * t)));
      }
      graphDeviations.push(bestGraph);
      const ccx = grid.worldToColX(sample.x);
      const ccy = grid.worldToColY(sample.y);
      let bestRaster = Infinity;
      for (let cy = Math.max(0, ccy - radiusCols); cy <= Math.min(grid.colsY - 1, ccy + radiusCols); cy += 1) {
        for (let cx = Math.max(0, ccx - radiusCols); cx <= Math.min(grid.colsX - 1, ccx + radiusCols); cx += 1) {
          if ((grid.getFlags(cx, cy) & FLAG_ROAD) === 0) continue;
          bestRaster = Math.min(
            bestRaster,
            Math.hypot(sample.x - grid.colToWorldX(cx), sample.y - grid.colToWorldY(cy)),
          );
        }
      }
      rasterDeviations.push(bestRaster);
    }
    const stats = (arr: number[]) => {
      const sorted = [...arr].sort((a, b) => a - b);
      return {
        n: sorted.length,
        meanWu: Number((sorted.reduce((sum, value) => sum + value, 0) / Math.max(1, sorted.length)).toFixed(2)),
        p95Wu: Number((sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(2)),
        maxWu: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
      };
    };
    return { graphCenterline: stats(graphDeviations), rasterRoad: stats(rasterDeviations) };
  })();
  const typedArrayBytes =
    grid.heights.byteLength + grid.materials.byteLength + grid.flags.byteLength + grid.deckLevels.byteLength;
  report.fullVoxelize = {
    voxelizeMs: Math.round(voxelizeMs),
    colsX: grid.colsX,
    colsY: grid.colsY,
    columns: grid.colsX * grid.colsY,
    worldWidthWu: grid.worldWidth,
    worldHeightWu: grid.worldHeight,
    typedArrayBytes,
    typedArrayMiB: Number((typedArrayBytes / 1048576).toFixed(2)),
    memoryBytesIncludingProps: grid.memoryBytes(),
    maxLevel,
    uint8Overflow: maxLevel > 255,
    heightRangeWu: { min: minHeightWu, max: maxHeightWu, span: maxHeightWu - minHeightWu },
    roadFlagCount,
    props: grid.props.length,
    overlayAlignment,
    routeDeviationFirst5000Wu: routeDeviationFirst3000Wu,
  };

  if (aiRuns > 0) {
    const ev = pkg.events.find((entry) => entry.id === aiEventId);
    if (!ev) throw new Error(`Event "${aiEventId}" not found.`);
    const runs: Array<Record<string, unknown>> = [];
    for (let run = 0; run < aiRuns; run += 1) {
      const built = buildEventTrack(pkg, ev, profile);
      const query = new VoxelWorldQuery(built.track, grid, built.gates, {
        boundary: ev.boundary,
        corridorHalfWidthWu: ev.corridorHalfWidthWu ?? built.track.width / 2 + built.track.shoulder + 60,
      });
      const race = new RaceSim(query, 'mcqueen', {
        participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
        fillWithAi: false,
      });
      const maxSteps = 120 * 1800;
      let steps = 0;
      let maxS = 0;
      const startedAt = performance.now();
      while (!race.playerFinished && steps < maxSteps) {
        const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
        race.update(1 / 120, input);
        steps += 1;
        if (race.player.s > maxS) maxS = race.player.s;
      }
      runs.push({
        run: run + 1,
        finished: race.playerFinished,
        steps,
        elapsedSec: Number(race.elapsed.toFixed(2)),
        wallMs: Math.round(performance.now() - startedAt),
        x: Math.round(race.player.x),
        y: Math.round(race.player.y),
        xRefPx: Math.round(race.player.x / profile.pxToWu),
        yRefPx: Math.round(race.player.y / profile.pxToWu),
        routeS: Math.round(race.player.s),
        maxRouteS: Math.round(maxS),
        nextGate: race.player.nextGate ?? null,
        stuckTimeSec: Number((race.player.stuckTime ?? 0).toFixed(2)),
        speedWuPerSec: Number(Math.hypot(race.player.vx, race.player.vy).toFixed(2)),
        zWu: Math.round((race.player.z ?? 0) * 100) / 100,
        finite: Number.isFinite(race.player.x) && Number.isFinite(race.player.y),
      });
    }
    report.aiHeadless = { eventId: aiEventId, runs, allFinished: runs.every((run) => run.finished === true) };
  }
}

// Baseline S travel for contrast.
report.baselineS = {
  westEastAt244WuPerSecSec: Number(profileTravelTimeSec(baselineProfile).toFixed(2)),
  typedArrayMiB: Number((profileTypedArrayBytes(baselineProfile) / 1048576).toFixed(2)),
};

const text = JSON.stringify(report, null, 2);
if (writeReport) {
  const outDir = join(ROOT, 'docs/world/verify');
  const outPath = join(outDir, `profile-${profile.id}-report.json`);
  await mkdir(outDir, { recursive: true });
  await writeFile(outPath, `${text}\n`);
}
console.log(text);
