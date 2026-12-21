import type { Track } from '../types';
import { clamp, hash2d, mod, mulberry32 } from '../utils';
import { sampleAtDistance, surfaceAt } from '../track/geometry';
import { POND, ROAD_Y, WORLD_SCALE, coastYAt, smoothstep } from '../render3d/constants';
import { ROAD_HEIGHT_WU, VOXEL_XY_SIZE, heightWuToLevelForScale } from './constants';
import {
  FLAG_BOOST,
  FLAG_DECK_PILLAR,
  FLAG_PROTECTED,
  FLAG_ROAD,
  FLAG_SHOULDER,
  FLAG_WALL,
  VoxelGrid,
} from './grid';
import {
  MAT_ASPHALT,
  MAT_BOOST,
  MAT_CONCRETE,
  MAT_DIRT,
  MAT_GRASS,
  MAT_MUD_PUDDLE,
  MAT_POND,
  MAT_PUDDLE,
  MAT_ROCK,
  MAT_RUBBER,
  MAT_SAND,
  MAT_SEA,
  MAT_SHOULDER,
  MAT_STEEL,
  type MaterialId,
} from './materials';

const COAST: { x: number; y: number }[] = [
  { x: 0, y: 505 },
  { x: 110, y: 455 },
  { x: 250, y: 482 },
  { x: 360, y: 420 },
  { x: 520, y: 444 },
  { x: 660, y: 392 },
  { x: 820, y: 428 },
  { x: 980, y: 382 },
  { x: 1140, y: 432 },
  { x: 1300, y: 394 },
  { x: 1460, y: 462 },
  { x: 1640, y: 414 },
  { x: 1810, y: 458 },
  { x: 1980, y: 522 },
  { x: 2110, y: 596 },
  { x: 2240, y: 650 },
  { x: 2400, y: 690 },
];

export interface VoxelizeOptions {
  /** Wetness baked into puddle footprints during voxel generation (default 0.5). */
  wetness?: number;
  /** Seed for deterministic Tier 2 prop placement. */
  seed?: number;
}

function sceneHeightToWu(sceneHeight: number): number {
  return (sceneHeight - ROAD_Y) / WORLD_SCALE;
}

const SIN_LUT_BITS = 10;
const SIN_LUT_SIZE = 1 << SIN_LUT_BITS;
const SIN_LUT_MASK = SIN_LUT_SIZE - 1;
const SIN_LUT_SCALE = SIN_LUT_SIZE / (Math.PI * 2);
const SIN_LUT = new Float32Array(SIN_LUT_SIZE);
for (let i = 0; i < SIN_LUT_SIZE; i += 1) {
  SIN_LUT[i] = Math.sin((i / SIN_LUT_SIZE) * Math.PI * 2);
}

function fastSin(x: number): number {
  const idx = Math.floor(x * SIN_LUT_SCALE) & SIN_LUT_MASK;
  return SIN_LUT[idx];
}

function offroadTerrainAt(
  track: Track,
  wx: number,
  wy: number,
  distanceToRoad: number,
): { heightWu: number; material: MaterialId } {
  const roadClear = track.width / 2 + track.shoulder + 22;

  if (track.theme === 'highland') {
    const bank = smoothstep(roadClear, roadClear + 40, distanceToRoad) * 0.8;
    const flat = 1 - smoothstep(roadClear + 36, roadClear + 185, distanceToRoad);
    const ridges =
      (fastSin(wx * 0.009) * 0.7 +
        fastSin(wy * 0.011 + 1.1) * 0.5 +
        fastSin((wx + wy) * 0.005) * 0.5 +
        fastSin(wx * 0.021 - wy * 0.017) * 0.18 +
        1.2) *
      7.2;
    const edgeRise = smoothstep(180, 420, Math.min(wx, 2400 - wx, wy, 1600 - wy) * -1 + 420) * 5;
    let sceneH = 0.6 + bank + ridges * (1 - flat) + edgeRise;
    if (distanceToRoad < roadClear) sceneH = Math.min(sceneH, ROAD_Y - 0.14);
    return { heightWu: sceneHeightToWu(sceneH), material: sceneH > 11.5 ? MAT_ROCK : MAT_GRASS };
  }

  if (track.theme === 'mountain') {
    const bank = smoothstep(roadClear, roadClear + 26, distanceToRoad) * 1.3;
    const rise = smoothstep(roadClear + 18, roadClear + 150, distanceToRoad);
    const ridges =
      (fastSin(wx * 0.008 + 0.4) * 0.7 +
        fastSin(wy * 0.01 + 1.3) * 0.55 +
        fastSin((wx + wy) * 0.0045) * 0.5 +
        fastSin(wx * 0.02 - wy * 0.016) * 0.2 +
        1.3) *
      6.2;
    const edge = Math.min(wx, track.worldWidth - wx, wy, track.worldHeight - wy);
    const edgeRise = smoothstep(280, 30, edge) * 13;
    let sceneH = 0.5 + bank + (ridges + edgeRise) * rise;
    if (distanceToRoad < roadClear) sceneH = Math.min(sceneH, ROAD_Y - 0.14);
    return { heightWu: sceneHeightToWu(sceneH), material: sceneH > 10.5 ? MAT_ROCK : MAT_GRASS };
  }

  if (track.theme === 'wetland') {
    const bank = smoothstep(roadClear, roadClear + 40, distanceToRoad) * 0.55;
    const rise = smoothstep(roadClear + 40, roadClear + 225, distanceToRoad);
    const rolling =
      (fastSin(wx * 0.008) * 0.5 + fastSin(wy * 0.011 + 0.8) * 0.4 + fastSin((wx - wy) * 0.006) * 0.35 + 1.2) *
      1.5;
    const edge = Math.min(wx, track.worldWidth - wx, wy, track.worldHeight - wy);
    const edgeRise = smoothstep(150, 20, edge) * 5.5;
    let sceneH = 0.55 + bank + rolling * rise + edgeRise;
    if (distanceToRoad < roadClear) sceneH = Math.min(sceneH, ROAD_Y - 0.14);
    return { heightWu: sceneHeightToWu(sceneH), material: MAT_GRASS };
  }

  // Coast theme (Pelabuhan)
  const coast = coastYAt(wx, COAST);
  if (wy < coast - 2) {
    return { heightWu: sceneHeightToWu(-1.4), material: MAT_SEA };
  }
  const pondX = (wx - POND.x) / POND.rx;
  const pondY = (wy - POND.y) / POND.ry;
  const pondDistance = pondX * pondX + pondY * pondY;
  const shore = smoothstep(0, 34, wy - coast);
  let sceneH = -0.7 + shore * 1.93;

  if (pondDistance < 1.55) {
    const blend = smoothstep(1.55, 0.9, pondDistance);
    sceneH = sceneH * (1 - blend) + -0.25 * blend;
    return { heightWu: sceneHeightToWu(sceneH), material: MAT_POND };
  }

  const bank = smoothstep(roadClear, roadClear + 36, distanceToRoad) * 0.75;
  const flat = 1 - smoothstep(roadClear + 32, roadClear + 150, distanceToRoad);
  const hill =
    (fastSin(wx * 0.012) * 0.62 +
      fastSin(wy * 0.016 + 1.4) * 0.34 +
      fastSin((wx + wy) * 0.006) * 0.44 +
      0.72) *
    4.2;
  sceneH += bank + hill * (1 - flat);
  if (distanceToRoad < roadClear) sceneH = Math.min(sceneH, ROAD_Y - 0.14);
  const material = sceneH > 6.6 ? MAT_ROCK : wy - coast < 26 ? MAT_SAND : MAT_GRASS;
  return { heightWu: sceneHeightToWu(sceneH), material };
}

/**
 * Coastal island heightfield (Pulau Pantai, 3200x3200 wu):
 * - Outer ocean (MAT_SEA) around the island silhouette (grid A1-E5)
 * - Central bay / lagoon (MAT_SEA) under Jembatan Teluk & Jembatan Timur
 * - Sandy beaches (MAT_SAND, 0.5-3.5 wu) along south/east/west coves
 * - Cliffs & rolling plateau (MAT_GRASS / MAT_ROCK, 6-24 wu)
 * - Northern mountain ridges (26-48 wu) around Tanjakan Bukit & Terowongan Utara
 */
function coastalIslandTerrainAt(
  track: Track,
  wx: number,
  wy: number,
  distanceToRoad: number,
): { heightWu: number; material: MaterialId } {
  const nx = wx / track.worldWidth; // 0 (west A) .. 1 (east E)
  const ny = wy / track.worldHeight; // 0 (north 1) .. 1 (south 5)

  // Organic island silhouette centered near (0.50, 0.52) with slight diagonal tilt
  const dx = (nx - 0.50) / 0.36;
  const dy = (ny - 0.52) / 0.40;
  const angle = Math.atan2(dy, dx);
  const coastWobble =
    0.08 * Math.sin(angle * 3 + 0.6) +
    0.05 * Math.cos(angle * 5 - 0.9) +
    0.03 * Math.sin(angle * 7 + 1.4);
  const islandRad = Math.hypot(dx, dy) - coastWobble;

  // Central eastern bay carving inward from E3 (0.78, 0.52) toward C3 (0.48, 0.50)
  const bayDx = (nx - 0.62) / 0.21;
  const bayDy = (ny - 0.49 + (nx - 0.62) * 0.22) / 0.115;
  const bayRad = Math.hypot(bayDx, bayDy);

  // Small southwest cove near B4 (0.31, 0.69)
  const coveDx = (nx - 0.28) / 0.095;
  const coveDy = (ny - 0.70) / 0.08;
  const coveRad = Math.hypot(coveDx, coveDy);

  const inOuterSea = islandRad > 1.0;
  const inBay = bayRad < 0.88;
  const inCove = coveRad < 0.72;

  if (inOuterSea || inBay || inCove) {
    return { heightWu: -2.0, material: MAT_SEA };
  }

  // Distance inland from closest shoreline (0 at water edge -> 1 deep inland)
  const shoreFromOuter = clamp((1.0 - islandRad) / 0.22, 0, 1);
  const shoreFromBay = clamp((bayRad - 0.88) / 0.18, 0, 1);
  const shoreFromCove = clamp((coveRad - 0.72) / 0.18, 0, 1);
  const inland = Math.min(shoreFromOuter, shoreFromBay, shoreFromCove);

  // Northern highland mass (Tanjakan Bukit B1-C2 & Terowongan Utara D2)
  const northPeak1 = Math.exp(-(((nx - 0.45) / 0.19) ** 2 + ((ny - 0.22) / 0.16) ** 2));
  const northPeak2 = Math.exp(-(((nx - 0.60) / 0.15) ** 2 + ((ny - 0.27) / 0.14) ** 2));
  const westRidge = Math.exp(-(((nx - 0.28) / 0.14) ** 2 + ((ny - 0.36) / 0.18) ** 2));
  const southPromontory = Math.exp(-(((nx - 0.48) / 0.22) ** 2 + ((ny - 0.78) / 0.14) ** 2));

  const detailNoise =
    (fastSin(wx * 0.008) * 0.55 +
      fastSin(wy * 0.009 + 1.2) * 0.45 +
      fastSin((wx + wy) * 0.0045) * 0.4 +
      0.5) *
    2.6;

  // Base plateau + dramatic hills (scaled for coastal-island zSizeWu=1.0, max ~185 wu)
  let heightWu =
    0.5 +
    smoothstep(0, 0.35, inland) * 18.0 +
    northPeak1 * 145.0 +
    northPeak2 * 120.0 +
    westRidge * 58.0 +
    southPromontory * 10.0 +
    detailNoise * 3.0 * smoothstep(0.15, 0.6, inland);

  // Quantize tall hills into crisp voxel terraces (matches reference look)
  if (heightWu > 22 && distanceToRoad > track.width * 0.7) {
    heightWu = Math.round(heightWu / 6.0) * 6.0;
  }

  heightWu = clamp(heightWu, 0.5, 185.0);

  let material: MaterialId = MAT_GRASS;
  if (inland < 0.24 && heightWu < 7.0) {
    material = MAT_SAND;
  } else if (heightWu > 118.0 || (shoreFromBay < 0.34 && heightWu > 18.0) || (shoreFromOuter < 0.24 && heightWu > 22.0)) {
    material = MAT_ROCK;
  }

  return { heightWu, material };
}

/**
 * Stamps an elevated bridge deck polyline into `grid.deckLevels` with regular
 * concrete support pillars (`FLAG_DECK_PILLAR`) along both edges.
 */
function rasterizeBridgeDeck(
  grid: VoxelGrid,
  points: readonly { x: number; y: number; z: number }[],
  halfWidthWu: number,
  pillarSpacingWu = 120,
  addEndBarrier = false,
): void {
  let accumDist = 0;
  let nextPillarDist = pillarSpacingWu * 0.5;
  const colsX = grid.colsX;
  const colsY = grid.colsY;
  // Track closest distance per column so sloped bridge decks write the true
  // nearest-segment elevation instead of inflating downward ramps with max().
  const bestDistSq = new Map<number, number>();

  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const segX = b.x - a.x;
    const segY = b.y - a.y;
    const segLen = Math.hypot(segX, segY) || 1;
    const segLenSq = segLen * segLen;
    const tx = segX / segLen;
    const ty = segY / segLen;
    const nx = -ty;
    const ny = tx;

    const minCx = Math.max(0, Math.floor((Math.min(a.x, b.x) - halfWidthWu - 4) / VOXEL_XY_SIZE));
    const maxCx = Math.min(colsX - 1, Math.floor((Math.max(a.x, b.x) + halfWidthWu + 4) / VOXEL_XY_SIZE));
    const minCy = Math.max(0, Math.floor((Math.min(a.y, b.y) - halfWidthWu - 4) / VOXEL_XY_SIZE));
    const maxCy = Math.min(colsY - 1, Math.floor((Math.max(a.y, b.y) + halfWidthWu + 4) / VOXEL_XY_SIZE));

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      const wy = (cy + 0.5) * VOXEL_XY_SIZE;
      const rowOffset = cy * colsX;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const wx = (cx + 0.5) * VOXEL_XY_SIZE;
        const rawT = ((wx - a.x) * segX + (wy - a.y) * segY) / segLenSq;
        // Trim semicircular end caps at the very start/end of the bridge run
        if ((i === 0 && rawT < 0) || (i === points.length - 2 && rawT > 1)) continue;
        const t = clamp(rawT, 0, 1);
        const px = a.x + segX * t;
        const py = a.y + segY * t;
        const dx = wx - px;
        const dy = wy - py;
        const dSq = dx * dx + dy * dy;
        if (dSq > halfWidthWu * halfWidthWu) continue;
        const idx = rowOffset + cx;
        const prevBest = bestDistSq.get(idx);
        if (prevBest === undefined || dSq < prevBest) {
          bestDistSq.set(idx, dSq);
          const z = a.z + (b.z - a.z) * t;
          grid.deckLevels[idx] = heightWuToLevelForScale(z, grid.scale);
        }
      }
    }

    // Place support pillars at regular intervals along both sides of the bridge,
    // NEVER on top of an underpass road/shoulder so underpasses stay 100% open.
    while (nextPillarDist <= accumDist + segLen) {
      const t = clamp((nextPillarDist - accumDist) / segLen, 0, 1);
      const px = a.x + segX * t;
      const py = a.y + segY * t;
      for (const side of [-1, 1]) {
        const pillarX = px + nx * (halfWidthWu - 8) * side;
        const pillarY = py + ny * (halfWidthWu - 8) * side;
        const pcx = grid.worldToColX(pillarX);
        const pcy = grid.worldToColY(pillarY);
        let hitsLowerRoad = false;
        for (let oy = -6; oy <= 6 && !hitsLowerRoad; oy += 1) {
          for (let ox = -6; ox <= 6; ox += 1) {
            const cx = pcx + ox;
            const cy = pcy + oy;
            if (grid.inBoundsCol(cx, cy) && (grid.flags[cy * colsX + cx] & (FLAG_ROAD | FLAG_SHOULDER)) !== 0) {
              hitsLowerRoad = true;
              break;
            }
          }
        }
        if (hitsLowerRoad) continue;
        for (let oy = -1; oy <= 1; oy += 1) {
          for (let ox = -1; ox <= 1; ox += 1) {
            const cx = pcx + ox;
            const cy = pcy + oy;
            if (grid.inBoundsCol(cx, cy)) {
              const idx = cy * colsX + cx;
              if (grid.deckLevels[idx] > 0) {
                grid.flags[idx] |= FLAG_DECK_PILLAR;
              }
            }
          }
        }
      }
      nextPillarDist += pillarSpacingWu;
    }
    accumDist += segLen;
  }

  // Optional decorative end barrier at the outer edge of a connector stub
  if (addEndBarrier && points.length >= 2) {
    const end = points[0];
    const next = points[1];
    const mag = Math.hypot(next.x - end.x, next.y - end.y) || 1;
    const nx = -(next.y - end.y) / mag;
    const ny = (next.x - end.x) / mag;
    for (let lat = -halfWidthWu + 4; lat <= halfWidthWu - 4; lat += VOXEL_XY_SIZE) {
      grid.addOverlayBlock(end.x + nx * lat, end.y + ny * lat, end.z, 5.0, MAT_CONCRETE);
    }
  }
}

/**
 * Deterministically converts a spline `Track` into a 2-tier `VoxelGrid`.
 * Rasterizes road capsules first so even 4800x3200 Touge Haruna builds quickly in one pass.
 */
export function voxelizeTrack(track: Track, options: VoxelizeOptions = {}): VoxelGrid {
  const wetness = clamp(options.wetness ?? 0.5, 0, 1);
  // Coastal-island 3D tracks use 1.0 wu/level vertical scale (range -16..+239 wu)
  // and maxClimbStepWu=4.0 so steep 30-45 deg ramps and high overpasses fit cleanly.
  const gridOptions =
    track.region?.biome === 'coastal-island'
      ? { scale: { zSizeWu: 1.0, maxClimbStepWu: 4.0 } }
      : undefined;
  const grid = new VoxelGrid(track.worldWidth, track.worldHeight, ROAD_HEIGHT_WU, MAT_GRASS, gridOptions);
  const toLvl = (zWu: number) => heightWuToLevelForScale(zWu, grid.scale);
  const colsX = grid.colsX;
  const colsY = grid.colsY;
  const totalCols = colsX * colsY;

  const distSqField = new Float32Array(totalCols);
  distSqField.fill(1e12);
  const sField = new Float32Array(totalCols);
  const sideField = new Float32Array(totalCols);
  const has3D = track.samples.some((s) => (s.z ?? 0) !== 0 || s.deck || s.tunnel || s.openEdge);
  const roadZField = has3D ? new Float32Array(totalCols) : null;
  const openEdgeField = has3D ? new Uint8Array(totalCols) : null;
  const tunnelField = has3D ? new Uint8Array(totalCols) : null;

  const halfRoad = track.width / 2;
  const hardBoundary = halfRoad + track.shoulder;
  const corridorRadius = hardBoundary + 8;
  const corridorSq = corridorRadius * corridorRadius;

  const samples = track.samples;
  const sampleCount = samples.length;
  const segCount = track.sprint ? sampleCount - 1 : sampleCount;
  const sampleStep = track.length / sampleCount;

  // Pass 1: rasterize ground-level road+shoulder+wall capsules into scratch fields.
  // Elevated bridge deck segments (`a.deck && b.deck`) are skipped here and written
  // to `grid.deckLevels` in Pass 2b so underpasses and sea underneath stay intact.
  for (let i = 0; i < segCount; i += 1) {
    const a = samples[i];
    const b = samples[(i + 1) % sampleCount];
    if (a.deck && b.deck) continue;
    const segX = b.x - a.x;
    const segY = b.y - a.y;
    const segLenSq = segX * segX + segY * segY || 1;
    const segLen = Math.sqrt(segLenSq);
    const tx = segX / segLen;
    const ty = segY / segLen;
    const nx = -ty;
    const ny = tx;
    const az = a.z ?? ROAD_HEIGHT_WU;
    const bz = b.z ?? ROAD_HEIGHT_WU;

    const minCx = Math.max(0, Math.floor((Math.min(a.x, b.x) - corridorRadius) / VOXEL_XY_SIZE));
    const maxCx = Math.min(colsX - 1, Math.floor((Math.max(a.x, b.x) + corridorRadius) / VOXEL_XY_SIZE));
    const minCy = Math.max(0, Math.floor((Math.min(a.y, b.y) - corridorRadius) / VOXEL_XY_SIZE));
    const maxCy = Math.min(colsY - 1, Math.floor((Math.max(a.y, b.y) + corridorRadius) / VOXEL_XY_SIZE));

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      const wy = (cy + 0.5) * VOXEL_XY_SIZE;
      const rowOffset = cy * colsX;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const wx = (cx + 0.5) * VOXEL_XY_SIZE;
        const t = clamp(((wx - a.x) * segX + (wy - a.y) * segY) / segLenSq, 0, 1);
        const px = a.x + segX * t;
        const py = a.y + segY * t;
        const dx = wx - px;
        const dy = wy - py;
        const dSq = dx * dx + dy * dy;
        if (dSq > corridorSq) continue;
        const idx = rowOffset + cx;
        if (dSq < distSqField[idx]) {
          distSqField[idx] = dSq;
          sField[idx] = a.dist + t * sampleStep;
          sideField[idx] = dx * nx + dy * ny;
          if (roadZField) roadZField[idx] = az + (bz - az) * t;
          if (openEdgeField) openEdgeField[idx] = a.openEdge || b.openEdge ? 1 : 0;
          if (tunnelField) tunnelField[idx] = a.tunnel || b.tunnel ? 1 : 0;
        }
      }
    }
  }

  // Pass 1b: 2-sweep 3-4 Chamfer distance propagation from the road edge (in 1/3 voxel units)
  // Gives smooth offroad terrain distance across the entire map in O(cols) without large segment loops.
  const chamfer = new Uint16Array(totalCols);
  const INF_DIST = 60000;
  const orthoStep = 3;
  const diagStep = 4;
  for (let i = 0; i < totalCols; i += 1) {
    if (distSqField[i] < 1e11) {
      const dWu = Math.sqrt(distSqField[i]);
      chamfer[i] = Math.min(INF_DIST, Math.round((dWu / VOXEL_XY_SIZE) * orthoStep));
    } else {
      chamfer[i] = INF_DIST;
    }
  }
  for (let cy = 1; cy < colsY - 1; cy += 1) {
    const row = cy * colsX;
    const prevRow = row - colsX;
    for (let cx = 1; cx < colsX - 1; cx += 1) {
      const i = row + cx;
      const best = Math.min(
        chamfer[i],
        chamfer[i - 1] + orthoStep,
        chamfer[prevRow + cx] + orthoStep,
        chamfer[prevRow + cx - 1] + diagStep,
        chamfer[prevRow + cx + 1] + diagStep,
      );
      chamfer[i] = best;
    }
  }
  for (let cy = colsY - 2; cy >= 1; cy -= 1) {
    const row = cy * colsX;
    const nextRow = row + colsX;
    for (let cx = colsX - 2; cx >= 1; cx -= 1) {
      const i = row + cx;
      const best = Math.min(
        chamfer[i],
        chamfer[i + 1] + orthoStep,
        chamfer[nextRow + cx] + orthoStep,
        chamfer[nextRow + cx - 1] + diagStep,
        chamfer[nextRow + cx + 1] + diagStep,
      );
      chamfer[i] = best;
    }
  }

  const roadLevel = toLvl(ROAD_HEIGHT_WU);
  const shoulderLevel = toLvl(ROAD_HEIGHT_WU - 0.1);
  const wallLevel = toLvl(ROAD_HEIGHT_WU + 4.0);
  const wallMaterial: MaterialId = track.theme === 'mountain' ? MAT_STEEL : MAT_CONCRETE;
  const hasSurfaces = Boolean(track.surfaces && track.surfaces.length > 0);
  const heightsArr = grid.heights;
  const matsArr = grid.materials;
  const flagsArr = grid.flags;

  // Pass 2: populate Tier 1 height, material, and gameplay flags
  for (let cy = 0; cy < colsY; cy += 1) {
    const wy = (cy + 0.5) * VOXEL_XY_SIZE;
    const rowOffset = cy * colsX;
    for (let cx = 0; cx < colsX; cx += 1) {
      const idx = rowOffset + cx;
      const wx = (cx + 0.5) * VOXEL_XY_SIZE;
      const dSq = distSqField[idx];
      const dist = dSq < 1e11 ? Math.sqrt(dSq) : (chamfer[idx] * VOXEL_XY_SIZE) / orthoStep;

      // Sprint end caps
      if (track.sprint && dist <= hardBoundary + 6) {
        const first = samples[0];
        const last = samples[sampleCount - 1];
        const past = (wx - last.x) * last.tx + (wy - last.y) * last.ty;
        const behind = (first.x - wx) * first.tx + (first.y - wy) * first.ty;
        if (past > 0 || behind > 0) {
          heightsArr[idx] = wallLevel;
          matsArr[idx] = MAT_STEEL;
          flagsArr[idx] = FLAG_WALL | FLAG_PROTECTED;
          continue;
        }
      }

      const localRoadZ = roadZField ? roadZField[idx] : ROAD_HEIGHT_WU;
      const localRoadLvl = roadZField ? toLvl(localRoadZ) : roadLevel;
      const localShoulderLvl = roadZField ? toLvl(localRoadZ - 0.1) : shoulderLevel;
      const localWallLvl = roadZField ? toLvl(localRoadZ + 4.0) : wallLevel;
      const isOpenEdge = openEdgeField !== null && openEdgeField[idx] === 1;

      if (dist <= halfRoad) {
        let mat: MaterialId = MAT_ASPHALT;
        if (hasSurfaces) {
          const surf = surfaceAt(track, sField[idx], sideField[idx], wetness);
          if (surf.dirt > 0.3 && surf.puddle > 0.3) mat = MAT_MUD_PUDDLE;
          else if (surf.puddle > 0.3) mat = MAT_PUDDLE;
          else if (surf.dirt > 0.3) mat = MAT_DIRT;
        }
        heightsArr[idx] = localRoadLvl;
        matsArr[idx] = mat;
        flagsArr[idx] = FLAG_ROAD | FLAG_PROTECTED;
      } else if (dist <= hardBoundary) {
        heightsArr[idx] = localShoulderLvl;
        matsArr[idx] = MAT_SHOULDER;
        flagsArr[idx] = FLAG_SHOULDER | FLAG_PROTECTED;
      } else if (dist <= hardBoundary + 4 && !isOpenEdge) {
        // Perimeter barrier wall ring along shoulder edge (omitted on unguarded open edges)
        heightsArr[idx] = localWallLvl;
        matsArr[idx] = wallMaterial;
        flagsArr[idx] = FLAG_WALL;
      } else {
        const terr =
          track.region?.biome === 'coastal-island'
            ? coastalIslandTerrainAt(track, wx, wy, dist)
            : offroadTerrainAt(track, wx, wy, dist);
        const flag = terr.material === MAT_ROCK && terr.heightWu > ROAD_HEIGHT_WU + 1.5 ? FLAG_WALL : 0;
        heightsArr[idx] = toLvl(terr.heightWu);
        matsArr[idx] = terr.material;
        flagsArr[idx] = flag;
      }
    }
  }

  // Pass 2b: elevated bridge decks (`deck: true`) + decorative region connector bridges
  if (has3D) {
    let runStart = -1;
    let run: { x: number; y: number; z: number }[] = [];
    const flushDeckRun = (endIdx: number) => {
      if (run.length < 2) return;
      // Overlap 2 ground samples before and after the bridge so ramp transitions are seamless
      const fullRun: { x: number; y: number; z: number }[] = [];
      for (let k = 2; k >= 1; k -= 1) {
        const pre = samples[(runStart - k + sampleCount) % sampleCount];
        fullRun.push({ x: pre.x, y: pre.y, z: pre.z ?? ROAD_HEIGHT_WU });
      }
      fullRun.push(...run);
      for (let k = 0; k < 2; k += 1) {
        const post = samples[(endIdx + k) % sampleCount];
        fullRun.push({ x: post.x, y: post.y, z: post.z ?? ROAD_HEIGHT_WU });
      }
      rasterizeBridgeDeck(grid, fullRun, halfRoad + 4, 120, false);
    };
    for (let i = 0; i < segCount; i += 1) {
      const s = samples[i];
      if (s.deck) {
        if (runStart < 0) runStart = i;
        run.push({ x: s.x, y: s.y, z: s.z ?? ROAD_HEIGHT_WU });
      } else if (run.length > 0) {
        flushDeckRun(i);
        run = [];
        runStart = -1;
      }
    }
    if (run.length > 0) flushDeckRun(segCount % sampleCount);

    // Decorative connector stubs (e.g., Jembatan Laut for future Open-World stitching)
    for (const conn of track.region?.connectors ?? []) {
      if (conn.stubPoints && conn.stubPoints.length >= 2) {
        rasterizeBridgeDeck(grid, conn.stubPoints, conn.width * 0.5, 130, true);
      }
    }

    // Ensure offroad hillsides never poke above an elevated bridge deck (which would
    // hide the deck in mesher.ts where `deck <= groundH` is skipped). Underpass roads
    // (`FLAG_ROAD | FLAG_SHOULDER`) are untouched.
    for (let idx = 0; idx < totalCols; idx += 1) {
      const deckLvl = grid.deckLevels[idx];
      if (deckLvl === 0) continue;
      if ((grid.flags[idx] & (FLAG_ROAD | FLAG_SHOULDER)) !== 0) continue;
      const maxOffroadLvl = Math.max(1, deckLvl - 3);
      if (grid.heights[idx] > maxOffroadLvl) {
        grid.heights[idx] = maxOffroadLvl;
      }
    }
  }

  // Pass 3: stamp boost pads onto road columns using interpolated samples & sub-voxel steps
  for (const pad of track.boostPads) {
    const halfLen = pad.length;
    const stepS = VOXEL_XY_SIZE * 0.5;
    const steps = Math.max(4, Math.ceil((halfLen * 2) / stepS));
    for (let i = 0; i <= steps; i += 1) {
      const rawS = pad.distance - halfLen + (i / steps) * (halfLen * 2);
      const s = track.sprint ? clamp(rawS, 0, track.length) : mod(rawS, track.length);
      const samp = sampleAtDistance(track, s);
      const sampIdx = samp.index;
      const trackSamp = track.samples[sampIdx];
      const padRoadLvl = toLvl(trackSamp?.z ?? ROAD_HEIGHT_WU);
      for (let lat = pad.lateral - 14; lat <= pad.lateral + 14; lat += 1) {
        const px = samp.x + samp.nx * lat;
        const py = samp.y + samp.ny * lat;
        const cx = grid.worldToColX(px);
        const cy = grid.worldToColY(py);
        if (grid.inBoundsCol(cx, cy)) {
          if (trackSamp?.deck) {
            grid.flags[cy * colsX + cx] |= FLAG_BOOST;
          } else {
            grid.setColumnRaw(cx, cy, padRoadLvl, MAT_BOOST, FLAG_ROAD | FLAG_PROTECTED | FLAG_BOOST);
          }
        }
      }
    }
  }

  // Pass 4: deterministic Tier 2 micro-voxel prop placement
  placeTrackProps(grid, track, options.seed ?? 1);
  grid.markAllDirty();
  return grid;
}

function placeTrackProps(grid: VoxelGrid, track: Track, seed: number): void {
  const rng = mulberry32(seed + track.id.length * 997);
  const start = track.samples[0];
  grid.addProp({
    kind: 'gantry',
    x: track.startPoint.x,
    y: track.startPoint.y,
    z: grid.groundHeightForWorld(track.startPoint.x, track.startPoint.y, 100),
    yaw: track.startHeading,
    scale: 1,
    radius: 0, // overhead arch; cars pass underneath
    height: 22,
    destructible: false,
    hp: 999,
    material: MAT_STEEL,
  });

  // Tire stacks and trees/conifers along the perimeter outside the barrier ring
  const stepSamples = Math.max(4, Math.floor(track.samples.length / 40));
  const wallOffset = track.width / 2 + track.shoulder + 8;
  for (let i = 0; i < track.samples.length; i += stepSamples) {
    const s = track.samples[i];
    if (s.deck || s.tunnel) continue;
    if (Math.hypot(s.x - start.x, s.y - start.y) < 60) continue;
    for (const side of [-1, 1]) {
      const px = s.x + s.nx * wallOffset * side;
      const py = s.y + s.ny * wallOffset * side;
      if (px < 16 || py < 16 || px >= track.worldWidth - 16 || py >= track.worldHeight - 16) continue;
      const mat = grid.getMaterialAtWorld(px, py);
      if (mat === MAT_SEA || mat === MAT_POND) continue;
      const r = hash2d(Math.round(px), Math.round(py)) + rng() * 0.1;
      if (r < 0.28 && !s.openEdge) {
        grid.addProp({
          kind: 'tire-stack',
          x: px,
          y: py,
          z: grid.getHeightAtWorld(px, py),
          yaw: 0,
          scale: 1,
          radius: 4.2,
          height: 5,
          destructible: true,
          hp: 20,
          material: MAT_RUBBER,
        });
      } else if (r > 0.72) {
        const treePx = s.x + s.nx * (wallOffset + 28) * side;
        const treePy = s.y + s.ny * (wallOffset + 28) * side;
        const treeMat = grid.getMaterialAtWorld(treePx, treePy);
        if (treeMat === MAT_GRASS || treeMat === MAT_SAND) {
          grid.addProp({
            kind: track.theme === 'mountain' || track.theme === 'highland' ? 'conifer' : 'tree',
            x: treePx,
            y: treePy,
            z: grid.getHeightAtWorld(treePx, treePy),
            yaw: r * Math.PI * 2,
            scale: 0.9 + (r % 0.35),
            radius: 5.5,
            height: 18,
            destructible: true,
            hp: 45,
            material: MAT_GRASS,
          });
        }
      }
    }
  }

  if (track.id === 'pelabuhan') {
    grid.addProp({
      kind: 'lighthouse',
      x: 1670,
      y: 480,
      z: grid.getHeightAtWorld(1670, 480),
      yaw: 0,
      scale: 1,
      radius: 10,
      height: 44,
      destructible: false,
      hp: 999,
      material: MAT_CONCRETE,
    });
  }

  if (track.id === 'pulau-pantai') {
    // Mercusuar on the southern rocky point (grid C5-D5, proportional to map size)
    const lhX = Math.round(track.worldWidth * 0.51875);
    const lhY = Math.round(track.worldHeight * 0.86875);
    grid.addProp({
      kind: 'lighthouse',
      x: lhX,
      y: lhY,
      z: grid.getHeightAtWorld(lhX, lhY),
      yaw: 0,
      scale: 1.25,
      radius: 12,
      height: 54,
      destructible: false,
      hp: 999,
      material: MAT_CONCRETE,
    });

    // Scatter coastal trees, conifers on northern hills, and shoreline rocks
    for (let i = 0; i < 240; i += 1) {
      const px = track.worldWidth * 0.12 + rng() * (track.worldWidth * 0.76);
      const py = track.worldHeight * 0.08 + rng() * (track.worldHeight * 0.84);
      const cx = grid.worldToColX(px);
      const cy = grid.worldToColY(py);
      if (!grid.inBoundsCol(cx, cy)) continue;
      // Keep a strict 24-wu clearance from every road, shoulder, wall, and bridge deck
      let nearRoad = false;
      for (let oy = -12; oy <= 12 && !nearRoad; oy += 3) {
        for (let ox = -12; ox <= 12; ox += 3) {
          const ncx = cx + ox;
          const ncy = cy + oy;
          if (!grid.inBoundsCol(ncx, ncy)) continue;
          const nIdx = ncy * grid.colsX + ncx;
          if ((grid.flags[nIdx] & (FLAG_ROAD | FLAG_SHOULDER | FLAG_WALL)) !== 0 || grid.deckLevels[nIdx] > 0) {
            nearRoad = true;
            break;
          }
        }
      }
      if (nearRoad) continue;
      const mat = grid.getMaterial(cx, cy);
      if (mat !== MAT_GRASS && mat !== MAT_SAND && mat !== MAT_ROCK) continue;
      const h = grid.getHeightAtWorld(px, py);
      if (mat === MAT_ROCK && h > 16) {
        grid.addProp({
          kind: 'rock',
          x: px,
          y: py,
          z: h,
          yaw: rng() * Math.PI * 2,
          scale: 0.9 + rng() * 0.8,
          radius: 7,
          height: 8,
          destructible: false,
          hp: 999,
          material: MAT_ROCK,
        });
      } else if (mat === MAT_GRASS || mat === MAT_SAND) {
        const isHighland = py < track.worldHeight * 0.45 || h > 24;
        grid.addProp({
          kind: isHighland ? 'conifer' : 'tree',
          x: px,
          y: py,
          z: h,
          yaw: rng() * Math.PI * 2,
          scale: 0.9 + rng() * 0.45,
          radius: 5.5,
          height: 18,
          destructible: true,
          hp: 45,
          material: MAT_GRASS,
        });
      }
    }
  }
}
