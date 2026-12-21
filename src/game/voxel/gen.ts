import { ALPINE_CROSSROADS_ID, type Track } from '../types';
import type { OpenWorldMap, OpenWorldRoute } from '../world/openWorldMap';
import { OPEN_WORLD_BLOCKOUT } from '../world/openWorldMap';
import { clamp, hash2d, mod, mulberry32 } from '../utils';
import { sampleAtDistance, surfaceAt } from '../track/geometry';
import { POND, ROAD_Y, WORLD_SCALE, coastYAt, smoothstep } from '../render3d/constants';
import { ROAD_HEIGHT_WU, VOXEL_XY_SIZE, heightWuToLevel } from './constants';
import {
  FLAG_BOOST,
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

// W3: mask-based world voxelization (plan §9.3) lives with the world data.
export { voxelizeWorldPackage, type WorldMasks } from '../world/voxelizeWorld';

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
 * Deterministically converts a spline `Track` into a 2-tier `VoxelGrid`.
 * Rasterizes road capsules first so even 4800x3200 Touge Haruna builds quickly in one pass.
 */
export function voxelizeTrack(track: Track, options: VoxelizeOptions = {}): VoxelGrid {
  if (track.id === ALPINE_CROSSROADS_ID) {
    return voxelizeOpenWorldMap(OPEN_WORLD_BLOCKOUT);
  }
  const wetness = clamp(options.wetness ?? 0.5, 0, 1);
  const grid = new VoxelGrid(track.worldWidth, track.worldHeight, ROAD_HEIGHT_WU, MAT_GRASS);
  const colsX = grid.colsX;
  const colsY = grid.colsY;
  const totalCols = colsX * colsY;

  const distSqField = new Float32Array(totalCols);
  distSqField.fill(1e12);
  const sField = new Float32Array(totalCols);
  const sideField = new Float32Array(totalCols);

  const halfRoad = track.width / 2;
  const hardBoundary = halfRoad + track.shoulder;
  const corridorRadius = hardBoundary + 8;
  const corridorSq = corridorRadius * corridorRadius;

  const samples = track.samples;
  const sampleCount = samples.length;
  const segCount = track.sprint ? sampleCount - 1 : sampleCount;
  const sampleStep = track.length / sampleCount;

  // Pass 1: rasterize tight road+shoulder+wall capsules into distance/s/side scratch fields
  for (let i = 0; i < segCount; i += 1) {
    const a = samples[i];
    const b = samples[(i + 1) % sampleCount];
    const segX = b.x - a.x;
    const segY = b.y - a.y;
    const segLenSq = segX * segX + segY * segY || 1;
    const segLen = Math.sqrt(segLenSq);
    const tx = segX / segLen;
    const ty = segY / segLen;
    const nx = -ty;
    const ny = tx;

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

  const roadLevel = heightWuToLevel(ROAD_HEIGHT_WU);
  const shoulderLevel = heightWuToLevel(ROAD_HEIGHT_WU - 0.1);
  const wallLevel = heightWuToLevel(ROAD_HEIGHT_WU + 4.0);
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

      if (dist <= halfRoad) {
        let mat: MaterialId = MAT_ASPHALT;
        if (hasSurfaces) {
          const surf = surfaceAt(track, sField[idx], sideField[idx], wetness);
          if (surf.dirt > 0.3 && surf.puddle > 0.3) mat = MAT_MUD_PUDDLE;
          else if (surf.puddle > 0.3) mat = MAT_PUDDLE;
          else if (surf.dirt > 0.3) mat = MAT_DIRT;
        }
        heightsArr[idx] = roadLevel;
        matsArr[idx] = mat;
        flagsArr[idx] = FLAG_ROAD | FLAG_PROTECTED;
      } else if (dist <= hardBoundary) {
        heightsArr[idx] = shoulderLevel;
        matsArr[idx] = MAT_SHOULDER;
        flagsArr[idx] = FLAG_SHOULDER | FLAG_PROTECTED;
      } else if (dist <= hardBoundary + 4) {
        // Perimeter barrier wall ring along shoulder edge
        heightsArr[idx] = wallLevel;
        matsArr[idx] = wallMaterial;
        flagsArr[idx] = FLAG_WALL;
      } else {
        const terr = offroadTerrainAt(track, wx, wy, dist);
        const flag = terr.material === MAT_ROCK && terr.heightWu > ROAD_HEIGHT_WU + 1.5 ? FLAG_WALL : 0;
        heightsArr[idx] = heightWuToLevel(terr.heightWu);
        matsArr[idx] = terr.material;
        flagsArr[idx] = flag;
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
      for (let lat = pad.lateral - 14; lat <= pad.lateral + 14; lat += 1) {
        const px = samp.x + samp.nx * lat;
        const py = samp.y + samp.ny * lat;
        const cx = grid.worldToColX(px);
        const cy = grid.worldToColY(py);
        if (grid.inBoundsCol(cx, cy)) {
          grid.setColumnRaw(cx, cy, roadLevel, MAT_BOOST, FLAG_ROAD | FLAG_PROTECTED | FLAG_BOOST);
        }
      }
    }
  }

  // Pass 4: deterministic Tier 2 micro-voxel prop placement
  placeTrackProps(grid, track, options.seed ?? 1);
  grid.markAllDirty();
  return grid;
}

/**
 * Rasterizes open-world route segments into the shared voxel grid.
 * Unlike track voxelization, route segments have no implicit enclosing wall,
 * so players can leave the road and drive across the terrain.
 */
export function voxelizeOpenWorldMap(map: OpenWorldMap): VoxelGrid {
  const grid = new VoxelGrid(map.width, map.height, ROAD_HEIGHT_WU, MAT_GRASS);
  const totalCols = grid.colsX * grid.colsY;
  const routeDistanceSq = new Float32Array(totalCols);
  routeDistanceSq.fill(Infinity);

  // A low-amplitude, broad ground roll gives the first blockout some relief
  // without creating impassable voxel steps beside the routes.
  for (let cy = 0; cy < grid.colsY; cy += 1) {
    const wy = (cy + 0.5) * VOXEL_XY_SIZE;
    for (let cx = 0; cx < grid.colsX; cx += 1) {
      const wx = (cx + 0.5) * VOXEL_XY_SIZE;
      const height = 0.7 + fastSin(wx * 0.0022) * 1.0 + fastSin(wy * 0.0028 + 0.7) * 0.8;
      grid.heights[cy * grid.colsX + cx] = heightWuToLevel(height);
    }
  }

  const shoulderWidth = 14;
  for (const route of map.routes) {
    rasterizeOpenWorldRoute(grid, route, routeDistanceSq, shoulderWidth);
  }

  grid.markAllDirty();
  return grid;
}

function rasterizeOpenWorldRoute(
  grid: VoxelGrid,
  route: OpenWorldRoute,
  routeDistanceSq: Float32Array,
  shoulderWidth: number,
): void {
  const roadRadius = route.width / 2;
  const outerRadius = roadRadius + shoulderWidth;
  const points = route.points;

  for (let segment = 0; segment < points.length - 1; segment += 1) {
    const a = points[segment];
    const b = points[segment + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dy * dy || 1;
    const minCx = Math.max(0, Math.floor((Math.min(a.x, b.x) - outerRadius) / VOXEL_XY_SIZE));
    const maxCx = Math.min(grid.colsX - 1, Math.floor((Math.max(a.x, b.x) + outerRadius) / VOXEL_XY_SIZE));
    const minCy = Math.max(0, Math.floor((Math.min(a.y, b.y) - outerRadius) / VOXEL_XY_SIZE));
    const maxCy = Math.min(grid.colsY - 1, Math.floor((Math.max(a.y, b.y) + outerRadius) / VOXEL_XY_SIZE));

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      const wy = (cy + 0.5) * VOXEL_XY_SIZE;
      const row = cy * grid.colsX;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const wx = (cx + 0.5) * VOXEL_XY_SIZE;
        const t = clamp(((wx - a.x) * dx + (wy - a.y) * dy) / lenSq, 0, 1);
        const nearestX = a.x + dx * t;
        const nearestY = a.y + dy * t;
        const distSq = (wx - nearestX) ** 2 + (wy - nearestY) ** 2;
        if (distSq > outerRadius * outerRadius) continue;

        const index = row + cx;
        if (distSq >= routeDistanceSq[index]) continue;
        routeDistanceSq[index] = distSq;
        grid.heights[index] = heightWuToLevel(a.z + dz * t);
        if (distSq <= roadRadius * roadRadius) {
          grid.materials[index] = route.surface === 'asphalt' ? MAT_ASPHALT : MAT_DIRT;
          grid.flags[index] = FLAG_ROAD | FLAG_PROTECTED;
        } else {
          grid.materials[index] = MAT_SHOULDER;
          grid.flags[index] = FLAG_SHOULDER | FLAG_PROTECTED;
        }
      }
    }
  }
}

function placeTrackProps(grid: VoxelGrid, track: Track, seed: number): void {
  const rng = mulberry32(seed + track.id.length * 997);
  const start = track.samples[0];
  grid.addProp({
    kind: 'gantry',
    x: track.startPoint.x,
    y: track.startPoint.y,
    z: ROAD_HEIGHT_WU,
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
    if (Math.hypot(s.x - start.x, s.y - start.y) < 60) continue;
    for (const side of [-1, 1]) {
      const px = s.x + s.nx * wallOffset * side;
      const py = s.y + s.ny * wallOffset * side;
      if (px < 16 || py < 16 || px >= track.worldWidth - 16 || py >= track.worldHeight - 16) continue;
      const mat = grid.getMaterialAtWorld(px, py);
      if (mat === MAT_SEA || mat === MAT_POND) continue;
      const r = hash2d(Math.round(px), Math.round(py)) + rng() * 0.1;
      if (r < 0.28) {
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
}
