import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { buildEventTrack } from '../../src/game/world/eventAdapter';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  type WorldScaleProfile,
} from '../../src/game/world/worldScale';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import { MAX_TERRAIN_LEVEL } from '../../src/game/world/terrainGen';
import treesSeedJson from '../../src/game/world/packages/alpine/graph/raw/trees_seed.json';

const masks = await loadAlpineMasksNode();
const basePkg = loadAlpineWorldPackage();

function polylineLength(points: { x: number; y: number }[]): number {
  return points.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - points[i].x, point.y - points[i].y), 0);
}

function pointAtArc(points: { x: number; y: number }[], arcTarget: number): { x: number; y: number } {
  let remaining = arcTarget;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (remaining <= len) {
      const t = len === 0 ? 0 : remaining / len;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= len;
  }
  return points[points.length - 1];
}

function reportProfile(profile: WorldScaleProfile) {
  const pkg = profile.id === 'S' ? basePkg : cloneWorldPackageWithScaleProfile(basePkg, profile);
  const started = performance.now();
  const grid = voxelizeWorldPackage(pkg, masks, {
    treeSeed: treesSeedJson as [number, number, number][],
    propDensity: 1,
    ...(profile.id === 'S' ? {} : { profile }),
  });
  const voxelizeMs = Math.round(performance.now() - started);

  let minLevel = 255;
  let maxLevel = 0;
  let minWu = Infinity;
  let maxWu = -Infinity;
  for (let i = 0; i < grid.heights.length; i += 1) {
    const level = grid.heights[i];
    if (level < minLevel) minLevel = level;
    if (level > maxLevel) maxLevel = level;
  }
  minWu = grid.levelToHeight(minLevel);
  maxWu = grid.levelToHeight(maxLevel);

  // Per-event route grade stats from the built track samples.
  const events: Record<string, unknown> = {};
  for (const ev of pkg.events) {
    const built = buildEventTrack(pkg, ev, profile.id === 'S' ? undefined : profile);
    const samples = built.track.samples;
    const stepSamples = Math.max(1, Math.round(40 / Math.max(1, samples[1]?.dist - samples[0]?.dist || 40)));
    let lengthWu = 0;
    let overThreeWu = 0;
    let absGradeSum = 0;
    let maxGrade = 0;
    let zStart = 0;
    let zMax = -Infinity;
    let zMin = Infinity;
    let prev: { x: number; y: number; z: number; d: number } | null = null;
    let drivableZ = -Infinity;
    for (let i = 0; i < samples.length; i += stepSamples) {
      const s = samples[i];
      // Deck-aware drivable surface with a continuity hint, so crossing
      // an overpass does not read as a vertical wall in the heightfield.
      const z = grid.groundHeightForWorld(s.x, s.y, drivableZ);
      drivableZ = z;
      if (prev === null) {
        zStart = z;
        prev = { x: s.x, y: s.y, z, d: s.dist };
        continue;
      }
      const len = Math.max(1, s.dist - prev.d);
      const grade = Math.abs(z - prev.z) / len;
      lengthWu += len;
      absGradeSum += grade * len;
      if (grade > 0.03) overThreeWu += len;
      if (grade > maxGrade) maxGrade = grade;
      prev = { x: s.x, y: s.y, z, d: s.dist };
      if (z > zMax) zMax = z;
      if (z < zMin) zMin = z;
    }
    const zEnd = samples.length > 0 ? drivableZ : 0;
    if (zMax === -Infinity) {
      zMax = zStart;
      zMin = zStart;
    }
    events[ev.id] = {
      lengthWu: Math.round(lengthWu),
      netGainWu: Math.round(zEnd - zStart),
      maxMinusStartWu: Math.round(zMax - zStart),
      climbRangeWu: Math.round(zMax - zMin),
      avgAbsGradePercent: Number(((lengthWu > 0 ? absGradeSum / lengthWu : 0) * 100).toFixed(2)),
      maxGradePercent: Number((maxGrade * 100).toFixed(2)),
      overThreePercentShare: lengthWu > 0 ? Number((overThreeWu / lengthWu).toFixed(4)) : 0,
      zMinWu: Math.round(zMin),
      zMaxWu: Math.round(zMax),
    };
  }

  // Deck clearance measured on the built grid (deck level minus ground).
  const scaleX = grid.colsX / pkg.manifest.refWidthPx;
  const scaleY = grid.colsY / pkg.manifest.refHeightPx;
  const decks: Record<string, unknown> = {};
  let minClearance = Infinity;
  for (const deck of pkg.decks) {
    const edge = pkg.graph.edges.find((e) => e.id === deck.edgeId);
    if (!edge) {
      decks[deck.id] = { missing: true };
      continue;
    }
    const total = polylineLength(edge.points);
    let deckCount = 0;
    let minGap = Infinity;
    let maxGap = -Infinity;
    for (let arc = deck.fromS; arc <= deck.toS; arc += Math.max(2, total / 40)) {
      const p = pointAtArc(edge.points, arc);
      const cx = Math.max(0, Math.min(grid.colsX - 1, Math.round(p.x * scaleX)));
      const cy = Math.max(0, Math.min(grid.colsY - 1, Math.round(p.y * scaleY)));
      const deckLevel = grid.deckLevels[cy * grid.colsX + cx];
      if (deckLevel === 0) continue;
      deckCount += 1;
      const gap = grid.levelToHeight(deckLevel) - grid.getHeightWu(cx, cy);
      if (gap < minGap) minGap = gap;
      if (gap > maxGap) maxGap = gap;
    }
    if (minGap < minClearance) minClearance = minGap;
    decks[deck.id] = {
      deckSamples: deckCount,
      minClearanceWu: deckCount > 0 ? Number(minGap.toFixed(1)) : null,
      maxClearanceWu: deckCount > 0 ? Number(maxGap.toFixed(1)) : null,
    };
  }

  return {
    profile: profile.id,
    voxelizeMs,
    heightRangeWu: { min: minWu, max: maxWu, span: maxWu - minWu },
    maxLevel,
    levelCap: MAX_TERRAIN_LEVEL,
    clampedColumns: grid.clampedColumns,
    events,
    touge: events['touge-utara'],
    decks,
    minDeckClearanceWu: minClearance === Infinity ? null : Number(minClearance.toFixed(1)),
  };
}

const ids = process.argv.filter((arg) => ['S', 'M', 'L'].includes(arg));
const profiles = ids.length > 0 ? ids.map((id) => PROFILES[id as 'S' | 'M' | 'L']) : [PROFILES.L, PROFILES.M];
for (const profile of profiles) {
  console.log(JSON.stringify(reportProfile(profile), null, 2));
}
