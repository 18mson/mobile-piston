import type { Track } from '../types';
import { clamp, hash2d, mod, mulberry32 } from '../utils';
import { buildTrack, sampleAtDistance, surfaceAt } from '../track/geometry';
import { VOXEL_ASCENT, getVoxelAscentRoute } from '../course/voxelAscent';
import { ROAD_Y, WORLD_SCALE, smoothstep } from '../render3d/constants';
import { CHUNK_SIZE, ROAD_HEIGHT_WU, VOXEL_XY_SIZE, heightWuToLevelForScale } from './constants';
import {
  DIRT_LOOP_POINTS,
  RIVER_POINTS,
  findPolylineCrossings,
  resamplePolyline,
} from '../course/openMapFeatures';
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
  MAT_RIVERBED,
  MAT_ROCK,
  MAT_RUBBER,
  MAT_SAND,
  MAT_SEA,
  MAT_SHOULDER,
  MAT_STEEL,
  MAT_ROAD_DIRT,
  MAT_TRACK,
  MAT_WOOD,
  type MaterialId,
} from './materials';


/**
 * Chunk keys whose rect intersects the Base Camp terrace zone (within
 * 430wu of any route sample with s in the fence window ± blend). Used to
 * give those chunks finer hill quantization on mobile (2wu risers) while
 * the rest of the map keeps the coarser mobile steps.
 */
export function baseCampTerraceChunkKeys(track: Track, chunksX: number, chunksY: number): Set<number> {
  const keys = new Set<number>();
  const bcS = track.startS ?? 180;
  const chunkWu = CHUNK_SIZE * VOXEL_XY_SIZE;
  const radiusWu = 430;
  const rChunks = Math.ceil(radiusWu / chunkWu);
  for (const sm of track.samples) {
    if (sm.dist < bcS - 240 || sm.dist > bcS + 800) continue;
    const scx = Math.floor(sm.x / chunkWu);
    const scy = Math.floor(sm.y / chunkWu);
    for (let cy = scy - rChunks; cy <= scy + rChunks; cy++) {
      if (cy < 0 || cy >= chunksY) continue;
      for (let cx = scx - rChunks; cx <= scx + rChunks; cx++) {
        if (cx < 0 || cx >= chunksX) continue;
        const key = cy * chunksX + cx;
        if (keys.has(key)) continue;
        const rectX = Math.max(cx * chunkWu, Math.min(sm.x, (cx + 1) * chunkWu));
        const rectY = Math.max(cy * chunkWu, Math.min(sm.y, (cy + 1) * chunkWu));
        if (Math.hypot(sm.x - rectX, sm.y - rectY) <= radiusWu) keys.add(key);
      }
    }
  }
  return keys;
}

export interface VoxelizeOptions {
  /** Wetness baked into puddle footprints during voxel generation (default 0.5). */
  wetness?: number;
  /** Seed for deterministic Tier 2 prop placement. */
  seed?: number;
  /** Open-world mode: no sprint end caps, no perimeter barrier ring, gentle drivable offroad. */
  openWorld?: boolean;
  /** Base Camp terraces in open-world mode (default true; false builds the pre-terrace field for comparisons). */
  baseCampTerraces?: boolean;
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
  openWorld = false,
  nearestRoadZWu = ROAD_HEIGHT_WU,
  terraceZoneIn = 0,
  terraceRoadZWu = nearestRoadZWu,
): { heightWu: number; material: MaterialId } {
  const roadClear = track.width / 2 + track.shoulder + 22;
  const bank = smoothstep(roadClear, roadClear + 26, distanceToRoad) * 1.3;
  if (openWorld) {
    // Open Crownline map: the whole mountain is drivable, not just the road
    // ribbon. Fields follow the nearest road elevation and fall away gently
    // with distance, so the player can leave the road at any point, roam the
    // hillside, and climb back on. No mountain wall, edge rise, or moat trench
    // around the elevated route.
    const roll =
      (fastSin(wx * 0.006 + 0.4) * 0.7 +
        fastSin(wy * 0.008 + 1.3) * 0.5 +
        fastSin((wx + wy) * 0.004) * 0.45) *
      1.6;
    const far = smoothstep(roadClear, roadClear + 180, distanceToRoad);
    const drop = 1.5 + smoothstep(roadClear, roadClear + 520, distanceToRoad) * 24;
    let heightWu = Math.max(-8, nearestRoadZWu - drop + roll * far);
    // Base Camp terraces: beyond the fence line (dist > 104wu, so the apron
    // at dist <= 104 is untouched) the field climbs 3 risers of 2wu instead
    // of falling away. Tread edges follow the contour because the step
    // phase includes the same roll distortion (treads ~26-36wu wide).
    // terraceZoneIn (0..1) is precomputed in Pass 2 from two chamfer fields
    // (distance to route vs distance to the fence-window segment), so it is
    // continuous even where the nearest route point jumps between legs.
    const terraceZone = distanceToRoad > 104 ? terraceZoneIn : 0;
    if (terraceZone > 0) {
      const contourA = Math.max(0, (distanceToRoad - 104) / 30) + roll * 0.3;
      const levels = Math.max(0, Math.min(3, Math.floor(contourA)));
      const terraceH = terraceRoadZWu - 1.5 + levels * 2;
      heightWu += (terraceH - heightWu) * terraceZone;
    }
    // Quantize field heights to 1wu steps outside the road corridor so
    // risers are uniform 1-block steps instead of 0.5wu micro-banding.
    const quantBlend = Math.max(smoothstep(roadClear + 10, roadClear + 70, distanceToRoad), terraceZone);
    if (quantBlend > 0) {
      heightWu += (Math.round(heightWu) - heightWu) * quantBlend;
    }
    // Far benches: beyond the fences (lateral > ~150wu), coarser 3wu steps
    // form 3-4 broad planted terraces descending the hillside. Suppressed
    // inside the Base Camp terrace zone (its 2wu steps would be rounded away).
    const benchBlend = smoothstep(roadClear + 90, roadClear + 230, distanceToRoad) * (1 - terraceZone) * (1 - terraceZone);
    if (benchBlend > 0) {
      const benched = Math.round(heightWu / 3) * 3;
      heightWu += (benched - heightWu) * benchBlend;
    }
    return { heightWu, material: MAT_GRASS };
  }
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
 * Rasterizes road capsules first so even the 3200x2600 Crownline world builds quickly in one pass.
 */
export function voxelizeTrack(track: Track, options: VoxelizeOptions = {}): VoxelGrid {
  const wetness = clamp(options.wetness ?? 0.5, 0, 1);
  const openWorld = options.openWorld ?? false;
  // Coastal-island 3D tracks use 1.0 wu/level vertical scale (range -16..+239 wu)
  // and maxClimbStepWu=4.0 so steep 30-45 deg ramps and high overpasses fit cleanly.
  const grid = new VoxelGrid(track.worldWidth, track.worldHeight, ROAD_HEIGHT_WU, MAT_GRASS);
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
  // In open-world mode the sweeps also carry the nearest road elevation along, so
  // offroad fields can follow the elevated route instead of collapsing to a low plain.
  const chamfer = new Uint16Array(totalCols);
  const roadZProp: Float32Array | null = openWorld && roadZField ? new Float32Array(totalCols) : null;
  // Nearest-route-s propagation alongside roadZProp, so terrace gating can
  // use along-route position far from the corridor (where sField was never
  // stamped). -1 = unreachable (border cols). The field is blurred over the
  // Base Camp bbox below: raw propagated s tears at Voronoi seams between
  // equidistant route points, which would tear the terrace zone with it.
  const terracesOn = openWorld && options.baseCampTerraces !== false;
  const bcStartS = track.startS ?? 180;
  const sProp: Float32Array | null = terracesOn ? new Float32Array(totalCols).fill(-1) : null;
  const INF_DIST = 60000;
  const orthoStep = 3;
  const diagStep = 4;
  for (let i = 0; i < totalCols; i += 1) {
    if (distSqField[i] < 1e11) {
      const dWu = Math.sqrt(distSqField[i]);
      chamfer[i] = Math.min(INF_DIST, Math.round((dWu / VOXEL_XY_SIZE) * orthoStep));
      if (roadZProp && roadZField) roadZProp[i] = roadZField[i];
      if (sProp) sProp[i] = sField[i];
    } else {
      chamfer[i] = INF_DIST;
    }
  }
  for (let cy = 1; cy < colsY - 1; cy += 1) {
    const row = cy * colsX;
    const prevRow = row - colsX;
    for (let cx = 1; cx < colsX - 1; cx += 1) {
      const i = row + cx;
      let best = chamfer[i];
      let bestIdx = i;
      const cLeft = chamfer[i - 1] + orthoStep;
      if (cLeft < best) { best = cLeft; bestIdx = i - 1; }
      const cUp = chamfer[prevRow + cx] + orthoStep;
      if (cUp < best) { best = cUp; bestIdx = prevRow + cx; }
      const cUpLeft = chamfer[prevRow + cx - 1] + diagStep;
      if (cUpLeft < best) { best = cUpLeft; bestIdx = prevRow + cx - 1; }
      const cUpRight = chamfer[prevRow + cx + 1] + diagStep;
      if (cUpRight < best) { best = cUpRight; bestIdx = prevRow + cx + 1; }
      chamfer[i] = best;
      if (roadZProp && bestIdx !== i) roadZProp[i] = roadZProp[bestIdx];
      if (sProp && bestIdx !== i) sProp[i] = sProp[bestIdx];
    }
  }
  for (let cy = colsY - 2; cy >= 1; cy -= 1) {
    const row = cy * colsX;
    const nextRow = row + colsX;
    for (let cx = colsX - 2; cx >= 1; cx -= 1) {
      const i = row + cx;
      let best = chamfer[i];
      let bestIdx = i;
      const cRight = chamfer[i + 1] + orthoStep;
      if (cRight < best) { best = cRight; bestIdx = i + 1; }
      const cDown = chamfer[nextRow + cx] + orthoStep;
      if (cDown < best) { best = cDown; bestIdx = nextRow + cx; }
      const cDownLeft = chamfer[nextRow + cx - 1] + diagStep;
      if (cDownLeft < best) { best = cDownLeft; bestIdx = nextRow + cx - 1; }
      const cDownRight = chamfer[nextRow + cx + 1] + diagStep;
      if (cDownRight < best) { best = cDownRight; bestIdx = nextRow + cx + 1; }
      chamfer[i] = best;
      if (roadZProp && bestIdx !== i) roadZProp[i] = roadZProp[bestIdx];
      if (sProp && bestIdx !== i) sProp[i] = sProp[bestIdx];
    }
  }

  // Blur propagated s over the Base Camp bbox (separable box blur, valid
  // cols only): Voronoi seams where the nearest route point jumps between
  // equidistant samples become gradual ramps instead of tears in the
  // terrace zone factor.
  if (sProp) {
    let bx0 = colsX, bx1 = -1, by0 = colsY, by1 = -1;
    for (const sm of samples) {
      if (sm.dist < bcStartS - 300 || sm.dist > bcStartS + 900) continue;
      bx0 = Math.min(bx0, sm.x); bx1 = Math.max(bx1, sm.x);
      by0 = Math.min(by0, sm.y); by1 = Math.max(by1, sm.y);
    }
    const expandCols = Math.ceil(500 / VOXEL_XY_SIZE);
    const ccx0 = Math.max(1, Math.floor(bx0 / VOXEL_XY_SIZE) - expandCols);
    const ccx1 = Math.min(colsX - 2, Math.ceil(bx1 / VOXEL_XY_SIZE) + expandCols);
    const ccy0 = Math.max(1, Math.floor(by0 / VOXEL_XY_SIZE) - expandCols);
    const ccy1 = Math.min(colsY - 2, Math.ceil(by1 / VOXEL_XY_SIZE) + expandCols);
    if (ccx1 > ccx0 && ccy1 > ccy0) {
      const bw = ccx1 - ccx0 + 1;
      const bh = ccy1 - ccy0 + 1;
      let src = new Float32Array(bw * bh);
      for (let cy = ccy0; cy <= ccy1; cy++) {
        src.set(sProp.subarray(cy * colsX + ccx0, cy * colsX + ccx1 + 1), (cy - ccy0) * bw);
      }
      // Separable box blur (radius 40 cols = 80wu, valid cols only) via
      // sliding-window sums for values and valid counts.
      const blurR = 40;
      const tmpSum = new Float32Array(bw * bh);
      const tmpCnt = new Float32Array(bw * bh);
      const outSum = new Float32Array(bw * bh);
      const outCnt = new Float32Array(bw * bh);
      for (let y = 0; y < bh; y++) {
        const row = y * bw;
        let sum = 0;
        let cnt = 0;
        for (let x = -blurR; x <= blurR; x++) {
          if (x < 0 || x >= bw) continue;
          const v = src[row + x];
          if (v >= 0) { sum += v; cnt++; }
        }
        for (let x = 0; x < bw; x++) {
          tmpSum[row + x] = sum;
          tmpCnt[row + x] = cnt;
          const xo = x - blurR;
          const xn = x + blurR + 1;
          if (xo >= 0) {
            const v = src[row + xo];
            if (v >= 0) { sum -= v; cnt--; }
          }
          if (xn < bw) {
            const v = src[row + xn];
            if (v >= 0) { sum += v; cnt++; }
          }
        }
      }
      for (let x = 0; x < bw; x++) {
        let sum = 0;
        let cnt = 0;
        for (let y = -blurR; y <= blurR; y++) {
          if (y < 0 || y >= bh) continue;
          const c = tmpCnt[y * bw + x];
          if (c > 0) { sum += tmpSum[y * bw + x]; cnt += c; }
        }
        for (let y = 0; y < bh; y++) {
          outSum[y * bw + x] = sum;
          outCnt[y * bw + x] = cnt;
          const yo = y - blurR;
          const yn = y + blurR + 1;
          if (yo >= 0) {
            const c = tmpCnt[yo * bw + x];
            if (c > 0) { sum -= tmpSum[yo * bw + x]; cnt -= c; }
          }
          if (yn < bh) {
            const c = tmpCnt[yn * bw + x];
            if (c > 0) { sum += tmpSum[yn * bw + x]; cnt += c; }
          }
        }
      }
      for (let i = 0; i < bw * bh; i++) {
        src[i] = outCnt[i] > 0 ? outSum[i] / outCnt[i] : -1;
      }
      for (let cy = ccy0; cy <= ccy1; cy++) {
        sProp.set(src.subarray((cy - ccy0) * bw, (cy - ccy0) * bw + bw), cy * colsX + ccx0);
      }
    }
  }

  // Blurred road elevation for terrace treads only: roadZProp tears at the
  // same Voronoi seams (competing samples at different elevations), which
  // would otherwise add a spurious jump on top of each 2wu riser. The
  // corridor/apron keep the unblurred field, so they are unchanged.
  const roadZBlur: Float32Array | null = terracesOn && roadZProp ? new Float32Array(roadZProp) : null;
  if (roadZBlur && roadZProp) {
    let bx0 = colsX, bx1 = -1, by0 = colsY, by1 = -1;
    for (const sm of samples) {
      if (sm.dist < bcStartS - 300 || sm.dist > bcStartS + 900) continue;
      bx0 = Math.min(bx0, sm.x); bx1 = Math.max(bx1, sm.x);
      by0 = Math.min(by0, sm.y); by1 = Math.max(by1, sm.y);
    }
    const expandCols = Math.ceil(500 / VOXEL_XY_SIZE);
    const ccx0 = Math.max(1, Math.floor(bx0 / VOXEL_XY_SIZE) - expandCols);
    const ccx1 = Math.min(colsX - 2, Math.ceil(bx1 / VOXEL_XY_SIZE) + expandCols);
    const ccy0 = Math.max(1, Math.floor(by0 / VOXEL_XY_SIZE) - expandCols);
    const ccy1 = Math.min(colsY - 2, Math.ceil(by1 / VOXEL_XY_SIZE) + expandCols);
    if (ccx1 > ccx0 && ccy1 > ccy0) {
      const bw = ccx1 - ccx0 + 1;
      const bh = ccy1 - ccy0 + 1;
      const blurR = 40;
      const tmp = new Float32Array(bw * bh);
      for (let y = 0; y < bh; y++) {
        const srcRow = (ccy0 + y) * colsX + ccx0;
        const row = y * bw;
        let sum = 0;
        for (let x = -blurR; x <= blurR; x++) {
          if (x < 0 || x >= bw) continue;
          sum += roadZProp[srcRow + x];
        }
        for (let x = 0; x < bw; x++) {
          tmp[row + x] = sum;
          const xo = x - blurR;
          const xn = x + blurR + 1;
          if (xo >= 0) sum -= roadZProp[srcRow + xo];
          if (xn < bw) sum += roadZProp[srcRow + xn];
        }
      }
      for (let x = 0; x < bw; x++) {
        let sum = 0;
        let cnt = 0;
        for (let y = -blurR; y <= blurR; y++) {
          if (y < 0 || y >= bh) continue;
          sum += tmp[y * bw + x];
          cnt++;
        }
        for (let y = 0; y < bh; y++) {
          const grow = (ccy0 + y) * colsX + ccx0 + x;
          const xwin = Math.min(bw, x + blurR + 1) - Math.max(0, x - blurR);
          roadZBlur[grow] = sum / (cnt * xwin);
          const yo = y - blurR;
          const yn = y + blurR + 1;
          if (yo >= 0) { sum -= tmp[yo * bw + x]; cnt--; }
          if (yn < bh) { sum += tmp[yn * bw + x]; cnt++; }
        }
      }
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

      // Sprint end caps (skipped in open-world mode: the map continues past the route)
      if (track.sprint && !openWorld && dist <= hardBoundary + 6) {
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

      const baseCampEnd = (track.startS ?? 0) + 700;
      const inBaseCamp =
        openWorld &&
        (sField[idx] < baseCampEnd - 80 ||
          (sField[idx] < baseCampEnd && hash2d(Math.round(sField[idx] / 8), Math.round(sideField[idx])) < (baseCampEnd - sField[idx]) / 80));
      if (dist <= halfRoad) {
        let mat: MaterialId = MAT_ASPHALT;
        if (inBaseCamp) {
          // Dirt-road sector at Base Camp: pale dirt with darker twin tire lines.
          const lat = Math.abs(sideField[idx]);
          mat = lat >= 6 && lat <= 17 ? MAT_TRACK : MAT_ROAD_DIRT;
        }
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
        matsArr[idx] = inBaseCamp ? MAT_ROAD_DIRT : MAT_SHOULDER;
        flagsArr[idx] = FLAG_SHOULDER | FLAG_PROTECTED;
      } else if (!openWorld && dist <= hardBoundary + 4 && !isOpenEdge) {
        // Perimeter barrier wall ring along shoulder edge (omitted on unguarded open edges
        // and entirely in open-world mode, where the road edge is just a bank)
        heightsArr[idx] = localWallLvl;
        matsArr[idx] = wallMaterial;
        flagsArr[idx] = FLAG_WALL;
      } else {
        // Terrace zone factor: full inside the fence window (s in
        // [bcStartS-120, bcStartS+680]), ramping over 120wu past its ends
        // (on the blurred s field) and fading laterally over 260->360wu.
        let terraceZoneIn = 0;
        if (sProp && dist > 104 && sProp[idx] >= 0) {
          const sHere = sProp[idx];
          const zoneS =
            smoothstep(bcStartS - 240, bcStartS - 120, sHere) *
            (1 - smoothstep(bcStartS + 680, bcStartS + 800, sHere));
          terraceZoneIn = zoneS * (1 - smoothstep(260, 360, dist));
        }
        const terr = offroadTerrainAt(
          track,
          wx,
          wy,
          dist,
          openWorld,
          roadZProp ? roadZProp[idx] : ROAD_HEIGHT_WU,
          terraceZoneIn,
          roadZBlur ? roadZBlur[idx] : undefined,
        );
        const flag = !openWorld && terr.material === MAT_ROCK && terr.heightWu > ROAD_HEIGHT_WU + 1.5 ? FLAG_WALL : 0;
        heightsArr[idx] = toLvl(terr.heightWu);
        matsArr[idx] = terr.material;
        flagsArr[idx] = flag;
      }
    }
  }

  // Open-world diorama features: carved river, dirt loop, wooden bridges, fences.
  // Stamped after the route ribbon so protected road columns always win.
  if (openWorld) stampOpenMapFeatures(grid, track);

  // Terrace slope limit: clamp heights on terrace-affected columns to a
  // 3wu-per-column Lipschitz envelope anchored on unaffected columns, so
  // risers + roll + zone blends + feature stamps can never combine into a
  // >3wu step between neighbours (the car's climb limit). Unaffected
  // columns (corridor/apron included) are anchors and never change.
  if (terracesOn && sProp) {
    // Limiter mask is wider than the terrace zone itself: feature stamps
    // (loop/river) sample heights from terraced ground and can push a
    // fringe column (where the terrace blend already faded out) over a
    // neighbour limit. Any column the limiter might need to touch counts
    // as affected; clamping only moves columns that actually violate.
    const zoneAt = (idx: number): number => {
      if (sProp[idx] < 0) return 0;
      const dWu = distSqField[idx] < 1e11 ? Math.sqrt(distSqField[idx]) : (chamfer[idx] * VOXEL_XY_SIZE) / orthoStep;
      if (dWu <= 104 || dWu > 430) return 0;
      const sHere = sProp[idx];
      return sHere >= bcStartS - 340 && sHere <= bcStartS + 900 ? 1 : 0;
    };
    let bx0 = colsX, bx1 = -1, by0 = colsY, by1 = -1;
    for (const sm of samples) {
      if (sm.dist < bcStartS - 300 || sm.dist > bcStartS + 900) continue;
      bx0 = Math.min(bx0, sm.x); bx1 = Math.max(bx1, sm.x);
      by0 = Math.min(by0, sm.y); by1 = Math.max(by1, sm.y);
    }
    const expandCols = Math.ceil(500 / VOXEL_XY_SIZE);
    const cx0 = Math.max(1, Math.floor(bx0 / VOXEL_XY_SIZE) - expandCols);
    const cx1 = Math.min(colsX - 2, Math.ceil(bx1 / VOXEL_XY_SIZE) + expandCols);
    const cy0 = Math.max(1, Math.floor(by0 / VOXEL_XY_SIZE) - expandCols);
    const cy1 = Math.min(colsY - 2, Math.ceil(by1 / VOXEL_XY_SIZE) + expandCols);
    if (cx1 > cx0 && cy1 > cy0) {
      const bw = cx1 - cx0 + 1;
      const bh = cy1 - cy0 + 1;
      const affected = new Uint8Array(bw * bh);
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          if (zoneAt(cy * colsX + cx) > 0) affected[(cy - cy0) * bw + (cx - cx0)] = 1;
        }
      }
      const STEP_LVL = Math.max(1, Math.round(3 / grid.voxelZSizeWu)); // 3wu in height levels
      // Damped relaxation: move each affected column at most 1 level per
      // sweep toward the range allowed by all current neighbours (anchors
      // fixed). Columns whose neighbours are mutually inconsistent (next
      // to a pre-existing cliff) are skipped, so the limiter never creates
      // a new step against an anchor; consistent areas converge to a
      // 3wu-Lipschitz surface.
      for (let iter = 0; iter < 200; iter++) {
        let changed = false;
        const forward = iter % 2 === 0;
        for (let row = 0; row < bh; row++) {
          const cy = forward ? cy0 + row : cy1 - row;
          for (let col = 0; col < bw; col++) {
            const cx = forward ? cx0 + col : cx1 - col;
            const li = (cy - cy0) * bw + (cx - cx0);
            if (!affected[li]) continue;
            const gi = cy * colsX + cx;
            let lo = -Infinity;
            let hi = Infinity;
            if (cx > 0) {
              lo = Math.max(lo, heightsArr[gi - 1] - STEP_LVL);
              hi = Math.min(hi, heightsArr[gi - 1] + STEP_LVL);
            }
            if (cx < colsX - 1) {
              lo = Math.max(lo, heightsArr[gi + 1] - STEP_LVL);
              hi = Math.min(hi, heightsArr[gi + 1] + STEP_LVL);
            }
            if (cy > 0) {
              lo = Math.max(lo, heightsArr[gi - colsX] - STEP_LVL);
              hi = Math.min(hi, heightsArr[gi - colsX] + STEP_LVL);
            }
            if (cy < colsY - 1) {
              lo = Math.max(lo, heightsArr[gi + colsX] - STEP_LVL);
              hi = Math.min(hi, heightsArr[gi + colsX] + STEP_LVL);
            }
            if (lo > hi) continue;
            const cur = heightsArr[gi];
            if (cur < lo) { heightsArr[gi] = Math.min(255, cur + 1); changed = true; }
            else if (cur > hi) { heightsArr[gi] = Math.max(0, cur - 1); changed = true; }
          }
        }
        if (!changed) break;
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
  placeTrackProps(grid, track, options.seed ?? 1, openWorld);
  grid.markAllDirty();
  return grid;
}

/**
 * Stamps the open-map diorama features into a finished terrain grid:
 * a meandering river carved below its banks, a smooth closed dirt loop that
 * rides bank height over the water, wooden bridges at loop/river crossings,
 * and fence runs along parts of the loop. Route/shoulder/deck columns are
 * never touched, so the race ribbon stays intact where features cross it.
 */
function stampOpenMapFeatures(grid: VoxelGrid, track: Track): void {
  const toLvl = (z: number) => grid.heightToLevel(z);
  const colsX = grid.colsX;
  const protectedMask = FLAG_ROAD | FLAG_SHOULDER | FLAG_PROTECTED;
  const isProtected = (idx: number) => (grid.flags[idx] & protectedMask) !== 0 || grid.deckLevels[idx] > 0;

  // Distance-to-polyline stamp field: for every column within `radiusWu` of
  // the polyline, keep the closest point's distance and interpolated height
  // value. Disc stamps per sample would let far samples overwrite the
  // centerline material, so the closest segment must win.
  const stampPolyline = (
    points: readonly { x: number; y: number }[],
    heights: readonly number[],
    closed: boolean,
    radiusWu: number,
    apply: (colX: number, colY: number, idx: number, dist: number, value: number) => void,
  ): void => {
    const best = new Map<number, { d: number; value: number }>();
    const segCount = closed ? points.length : points.length - 1;
    for (let i = 0; i < segCount; i += 1) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const segX = b.x - a.x;
      const segY = b.y - a.y;
      const segLenSq = segX * segX + segY * segY || 1;
      const valueA = heights[i];
      const valueB = heights[(i + 1) % heights.length];
      const minCx = Math.max(0, Math.floor((Math.min(a.x, b.x) - radiusWu) / VOXEL_XY_SIZE));
      const maxCx = Math.min(colsX - 1, Math.floor((Math.max(a.x, b.x) + radiusWu) / VOXEL_XY_SIZE));
      const minCy = Math.max(0, Math.floor((Math.min(a.y, b.y) - radiusWu) / VOXEL_XY_SIZE));
      const maxCy = Math.min(grid.colsY - 1, Math.floor((Math.max(a.y, b.y) + radiusWu) / VOXEL_XY_SIZE));
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const wy = (cy + 0.5) * VOXEL_XY_SIZE;
        const row = cy * colsX;
        for (let cx = minCx; cx <= maxCx; cx += 1) {
          const wx = (cx + 0.5) * VOXEL_XY_SIZE;
          const rawT = ((wx - a.x) * segX + (wy - a.y) * segY) / segLenSq;
          const tt = Math.min(1, Math.max(0, rawT));
          const d = Math.hypot(wx - (a.x + segX * tt), wy - (a.y + segY * tt));
          if (d > radiusWu) continue;
          const idx = row + cx;
          const prev = best.get(idx);
          if (!prev || d < prev.d) {
            best.set(idx, { d, value: valueA + (valueB - valueA) * tt });
          }
        }
      }
    }
    for (const [idx, entry] of best) {
      const cx = idx % colsX;
      const cy = Math.floor(idx / colsX);
      apply(cx, cy, idx, entry.d, entry.value);
    }
  };

  const river = resamplePolyline(RIVER_POINTS, 8, false);
  const loop = resamplePolyline(DIRT_LOOP_POINTS, 8, true);

  // Carve the river: bed sits ~3.2wu below the higher bank, water inside 22wu.
  const bankH = river.map((p) => {
    const nx = -p.ty;
    const ny = p.tx;
    return Math.max(
      grid.getHeightAtWorld(p.x + nx * 40, p.y + ny * 40),
      grid.getHeightAtWorld(p.x - nx * 40, p.y - ny * 40),
    );
  });
  stampPolyline(river, bankH, false, 34, (_cx, _cy, idx, d, bank) => {
    if (isProtected(idx)) return;
    const origH = grid.getHeightWu(_cx, _cy);
    const bedH = bank - 3.2;
    const t = smoothstep(34, 22, d);
    grid.heights[idx] = toLvl(origH + (bedH - origH) * t);
    grid.materials[idx] = d < 22 ? MAT_POND : MAT_RIVERBED;
    grid.flags[idx] = 0;
  });

  // Dirt loop heights: bank height over the water, terrain height elsewhere,
  // smoothed along the loop so the ribbon drives smoothly.
  let loopH = loop.map((p) => {
    const mat = grid.getMaterialAtWorld(p.x, p.y);
    if (mat === MAT_POND || mat === MAT_RIVERBED) {
      const nx = -p.ty;
      const ny = p.tx;
      return Math.max(
        grid.getHeightAtWorld(p.x + nx * 38, p.y + ny * 38),
        grid.getHeightAtWorld(p.x - nx * 38, p.y - ny * 38),
      );
    }
    return grid.getHeightAtWorld(p.x, p.y);
  });
  for (let pass = 0; pass < 2; pass += 1) {
    const smoothed = new Array<number>(loopH.length);
    for (let i = 0; i < loopH.length; i += 1) {
      let sum = 0;
      let count = 0;
      for (let k = -6; k <= 6; k += 1) {
        sum += loopH[(i + k + loopH.length) % loopH.length];
        count += 1;
      }
      smoothed[i] = sum / count;
    }
    loopH = smoothed;
  }
  stampPolyline(loop, loopH, true, 27, (_cx, _cy, idx, d, loopHeight) => {
    if (isProtected(idx)) return;
    const origH = grid.getHeightWu(_cx, _cy);
    const t = smoothstep(17, 27, d);
    grid.heights[idx] = toLvl(loopHeight + (origH - loopHeight) * t);
    if (d < 20) {
      grid.materials[idx] = MAT_DIRT;
      grid.flags[idx] = 0;
    }
  });

  // Wooden bridges where the loop crosses the river.
  const crossings = findPolylineCrossings(loop, river);
  for (const crossing of crossings) {
    grid.addProp({
      kind: 'wooden-bridge',
      x: crossing.x,
      y: crossing.y,
      z: loopH[crossing.loopIndex] - 0.6,
      yaw: crossing.loopAngle,
      scale: 112,
      radius: 0,
      height: 12,
      destructible: false,
      hp: 999,
      material: MAT_WOOD,
    });
  }

  // Fence runs along the loop's outer bank, skipping bridge approaches.
  for (let i = 0; i < loop.length; i += 4) {
    if (hash2d(i * 7, 1234) > 0.72) continue;
    const p = loop[i];
    let nearCrossing = false;
    for (const c of crossings) {
      if (Math.hypot(p.x - c.x, p.y - c.y) < 85) {
        nearCrossing = true;
        break;
      }
    }
    if (nearCrossing) continue;
    const nx = -p.ty;
    const ny = p.tx;
    const fx = p.x + nx * 26;
    const fy = p.y + ny * 26;
    if (fx < 20 || fy < 20 || fx >= grid.worldWidth - 20 || fy >= grid.worldHeight - 20) continue;
    if (grid.getMaterialAtWorld(fx, fy) !== MAT_GRASS) continue;
    const fcx = grid.worldToColX(fx);
    const fcy = grid.worldToColY(fy);
    if ((grid.flags[fcy * colsX + fcx] & protectedMask) !== 0) continue;
    grid.addProp({
      kind: 'fence',
      x: fx,
      y: fy,
      z: grid.getHeightAtWorld(fx, fy) - 0.4,
      yaw: Math.atan2(p.ty, p.tx),
      scale: 1,
      radius: 0,
      height: 5,
      destructible: true,
      hp: 8,
      material: MAT_WOOD,
    });
  }

  // Fence runs along both road edges through Base Camp. Lateral 84wu sits on
  // grass outside the 74wu road+shoulder corridor, never on the road itself.
  const fenceStartS = Math.max(0, (track.startS ?? 0) - 120);
  const fenceEndS = (track.startS ?? 0) + 680;
  for (let i = 0; i < track.samples.length; i += 7) {
    const s = track.samples[i];
    if (s.dist < fenceStartS || s.dist > fenceEndS) continue;
    for (const side of [-1, 1] as const) {
      const fx = s.x + s.nx * 84 * side;
      const fy = s.y + s.ny * 84 * side;
      if (fx < 20 || fy < 20 || fx >= grid.worldWidth - 20 || fy >= grid.worldHeight - 20) continue;
      if (Math.hypot(fx - track.samples[0].x, fy - track.samples[0].y) < 90) continue;
      if (grid.getMaterialAtWorld(fx, fy) !== MAT_GRASS) continue;
      let nearLoop = false;
      for (let li = 0; li < loop.length; li += 4) {
        if (Math.hypot(loop[li].x - fx, loop[li].y - fy) < 70) {
          nearLoop = true;
          break;
        }
      }
      if (nearLoop) continue;
      grid.addProp({
        kind: 'fence',
        x: fx,
        y: fy,
        z: grid.getHeightAtWorld(fx, fy) - 0.4,
        yaw: Math.atan2(s.ty, s.tx),
        scale: 1,
        radius: 0,
        height: 5,
        destructible: true,
        hp: 8,
        material: MAT_WOOD,
      });
    }
  }
}

/**
 * Protected drivable surfaces for prop placement: a colliding prop
 * (radius > 0) must never sit on a road surface — its own route, the other
 * Crownline branch, or the dirt loop — with a margin of one car width
 * (14wu) beyond the surface edge. Uses each road's real width (Crownline
 * roads are 112wu wide; the loop's dirt surface is d<20 from its stamp).
 */
const CAR_WIDTH_WU = 14;
let cachedSurfacePolylines: {
  main: Array<{ x: number; y: number }>;
  quarry: Array<{ x: number; y: number }>;
  loop: Array<{ x: number; y: number }>;
} | null = null;

function protectedSurfacePolylines() {
  if (cachedSurfacePolylines) return cachedSurfacePolylines;
  const build = (routeId: 'main-ascent' | 'quarry-cut') => {
    const route = getVoxelAscentRoute(routeId);
    // Same geometry inputs as courseRouteToTrack (samples depend only on
    // control points); replicated here to avoid an import cycle.
    const t = buildTrack({
      id: 'voxel-ascent',
      name: '',
      subtitle: '',
      theme: 'mountain',
      worldWidth: VOXEL_ASCENT.worldWidth,
      worldHeight: VOXEL_ASCENT.worldHeight,
      width: 112,
      shoulder: 18,
      points: route.controlPoints.map((p) => ({ ...p })),
      sprint: { runway: 180, runout: 80 },
      gridSlots: [],
      boostPadFractions: [],
      attract: { fraction: 0, offsetX: 0, offsetY: 0 },
    });
    return t.samples.map((s) => ({ x: s.x, y: s.y }));
  };
  cachedSurfacePolylines = {
    main: build('main-ascent'),
    quarry: build('quarry-cut'),
    loop: resamplePolyline(DIRT_LOOP_POINTS, 8, true).map((p) => ({ x: p.x, y: p.y })),
  };
  return cachedSurfacePolylines;
}

function polylineDistanceSq(x: number, y: number, pts: ReadonlyArray<{ x: number; y: number }>, closed: boolean): number {
  let best = Infinity;
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len2 = abx * abx + aby * aby || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / len2));
    const dx = x - (a.x + abx * t);
    const dy = y - (a.y + aby * t);
    const d2 = dx * dx + dy * dy;
    if (d2 < best) best = d2;
  }
  return best;
}

function isOnProtectedSurface(
  x: number,
  y: number,
  ownSamples: ReadonlyArray<{ x: number; y: number }>,
  ownHalfWidthWu: number,
): boolean {
  const surfaces = protectedSurfacePolylines();
  const carHalfMargin = CAR_WIDTH_WU;
  const ownLimit = ownHalfWidthWu + carHalfMargin;
  if (polylineDistanceSq(x, y, ownSamples, false) <= ownLimit * ownLimit) return true;
  const roadLimit = 56 + carHalfMargin; // Crownline roads: 112wu wide
  if (polylineDistanceSq(x, y, surfaces.main, false) <= roadLimit * roadLimit) return true;
  if (polylineDistanceSq(x, y, surfaces.quarry, false) <= roadLimit * roadLimit) return true;
  const loopLimit = 20 + carHalfMargin; // dirt surface halfwidth 20 (stamp d<20)
  return polylineDistanceSq(x, y, surfaces.loop, true) <= loopLimit * loopLimit;
}

function placeTrackProps(grid: VoxelGrid, track: Track, seed: number, openWorld = false): void {
  const rng = mulberry32(seed + track.id.length * 997);
  const start = track.samples[0];
  // Crownline has its own start tower and finish gate. The legacy generated
  // gantry used a different local-axis convention and could put a post inside
  // the launch lane, so course tracks must not receive that old start prop.
  if (String(track.id) !== 'voxel-ascent' && !openWorld) {
    grid.addProp({
      kind: 'gantry',
      x: track.startPoint.x,
      y: track.startPoint.y,
      z: grid.groundHeightForWorld(track.startPoint.x, track.startPoint.y, 100),
      yaw: track.startHeading,
      scale: 1,
      radius: 0,
      height: 22,
      destructible: false,
      hp: 999,
      material: MAT_STEEL,
    });
  }

  // Tire stacks and trees/conifers along the perimeter outside the barrier ring.
  // In open-world mode tire stacks are skipped (they read as a corridor edge);
  // the trees stay as scattered diorama vegetation the player can drive between.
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
      const r = hash2d(Math.round(px), Math.round(py));
      if (r < 0.28 && !s.openEdge && !openWorld && !isOnProtectedSurface(px, py, track.samples, track.width / 2)) {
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
        if (
          (treeMat === MAT_GRASS || treeMat === MAT_SAND) &&
          !isOnProtectedSurface(treePx, treePy, track.samples, track.width / 2)
        ) {
          const nearBaseCamp = openWorld && s.dist < (track.startS ?? 0) + 900;
          grid.addProp({
            kind: nearBaseCamp ? 'tree' : 'conifer',
            x: treePx,
            y: treePy,
            z: grid.getHeightAtWorld(treePx, treePy),
            yaw: r * Math.PI * 2,
            scale: nearBaseCamp ? 2.2 + (r % 0.9) : 0.9 + (r % 0.35),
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

  // Open-world scatter: broadleaf trees, conifers, rocks, and bushes across
  // the whole map, kept clear of roads, the dirt loop, the river, and steep
  // ground so the diorama reads as inhabited terrain the player can roam.
  if (openWorld) {
    const startColX = grid.worldToColX(track.startPoint.x);
    const startColY = grid.worldToColY(track.startPoint.y);
    for (let attempt = 0; attempt < 800; attempt += 1) {
      const px = 40 + rng() * (track.worldWidth - 80);
      const py = 40 + rng() * (track.worldHeight - 80);
      if (Math.hypot(px - start.x, py - start.y) < 110) continue;
      if (Math.hypot(px - track.startPoint.x, py - track.startPoint.y) < 110) continue;
      const cx = grid.worldToColX(px);
      const cy = grid.worldToColY(py);
      if (!grid.inBoundsCol(cx, cy)) continue;
      if (grid.getMaterial(cx, cy) !== MAT_GRASS) continue;
      let clear = true;
      for (let oy = -5; oy <= 5 && clear; oy += 1) {
        for (let ox = -5; ox <= 5 && clear; ox += 1) {
          const ncx = cx + ox;
          const ncy = cy + oy;
          if (!grid.inBoundsCol(ncx, ncy)) continue;
          const nIdx = ncy * grid.colsX + ncx;
          if (
            (grid.flags[nIdx] & (FLAG_ROAD | FLAG_SHOULDER | FLAG_WALL)) !== 0 ||
            grid.deckLevels[nIdx] > 0 ||
            grid.getMaterial(ncx, ncy) === MAT_POND ||
            grid.getMaterial(ncx, ncy) === MAT_DIRT ||
            Math.abs(ncx - startColX) + Math.abs(ncy - startColY) < 2
          ) {
            clear = false;
          }
        }
      }
      if (!clear) continue;
      const h = grid.getHeightAtWorld(px, py);
      let steep = false;
      for (const [ox, oy] of [[2, 0], [-2, 0], [0, 2], [0, -2]] as const) {
        const nx2 = cx + ox;
        const ny2 = cy + oy;
        if (grid.inBoundsCol(nx2, ny2) && Math.abs(grid.getHeightWu(nx2, ny2) - h) > 3.5) steep = true;
      }
      if (steep) continue;
      // Never place a colliding prop on a protected road/loop surface (own
      // route, the other Crownline branch, or the dirt loop, plus margin).
      if (isOnProtectedSurface(px, py, track.samples, track.width / 2)) continue;
      // Variety is a pure function of position (hash), not sequential RNG:
      // a rejection inside the terrace zone must not shift later placements.
      const ix = Math.round(px);
      const iy = Math.round(py);
      const r = hash2d(ix, iy, 101);
      const yaw = hash2d(ix, iy, 202) * Math.PI * 2;
      const jitter = hash2d(ix, iy, 303);
      if (r < 0.42) {
        grid.addProp({ kind: 'tree', x: px, y: py, z: h, yaw, scale: 1.1 + jitter * 0.7, radius: 5.5, height: 18, destructible: true, hp: 45, material: MAT_GRASS });
      } else if (r < 0.6) {
        grid.addProp({ kind: 'conifer', x: px, y: py, z: h, yaw, scale: 1.0 + jitter * 0.6, radius: 5.5, height: 18, destructible: true, hp: 45, material: MAT_GRASS });
      } else if (r < 0.8) {
        grid.addProp({ kind: 'rock', x: px, y: py, z: h, yaw, scale: 1.8 + jitter * 3.0, radius: 7, height: 8, destructible: false, hp: 999, material: MAT_ROCK });
      } else {
        // Bush: a small broadleaf canopy reads as a shrub at map scale.
        grid.addProp({ kind: 'tree', x: px, y: py, z: h, yaw, scale: 0.38 + jitter * 0.2, radius: 3.5, height: 6, destructible: true, hp: 12, material: MAT_GRASS });
      }
    }

    // Base Camp clusters: groups of large broadleaf trees (about 2x roadside
    // scale) with rocks and bushes, all clear of the road corridor.
    const canPlaceCluster = (px: number, py: number): number | null => {
      if (px < 40 || py < 40 || px >= track.worldWidth - 40 || py >= track.worldHeight - 40) return null;
      if (Math.hypot(px - start.x, py - start.y) < 110) return null;
      const cx = grid.worldToColX(px);
      const cy = grid.worldToColY(py);
      if (!grid.inBoundsCol(cx, cy) || grid.getMaterial(cx, cy) !== MAT_GRASS) return null;
      for (let oy = -5; oy <= 5; oy += 1) {
        for (let ox = -5; ox <= 5; ox += 1) {
          const ncx = cx + ox;
          const ncy = cy + oy;
          if (!grid.inBoundsCol(ncx, ncy)) continue;
          const nIdx = ncy * grid.colsX + ncx;
          if (
            (grid.flags[nIdx] & (FLAG_ROAD | FLAG_SHOULDER | FLAG_WALL)) !== 0 ||
            grid.deckLevels[nIdx] > 0 ||
            grid.getMaterial(ncx, ncy) === MAT_POND ||
            grid.getMaterial(ncx, ncy) === MAT_DIRT
          ) {
            return null;
          }
        }
      }
      const h = grid.getHeightAtWorld(px, py);
      for (const [ox, oy] of [[2, 0], [-2, 0], [0, 2], [0, -2]] as const) {
        const ncx = cx + ox;
        const ncy = cy + oy;
        if (grid.inBoundsCol(ncx, ncy) && Math.abs(grid.getHeightWu(ncx, ncy) - h) > 3.5) return null;
      }
      if (isOnProtectedSurface(px, py, track.samples, track.width / 2)) return null;
      return h;
    };
    for (let c = 0; c < 26; c += 1) {
      const sAlong = Math.max(0, (track.startS ?? 0) - 80 + rng() * 880);
      const pt = sampleAtDistance(track, sAlong);
      const side = rng() < 0.5 ? -1 : 1;
      const lat = 105 + rng() * 190;
      const ccx = pt.x + pt.nx * side * lat;
      const ccy = pt.y + pt.ny * side * lat;
      const treeCount = 3 + Math.floor(rng() * 4);
      for (let k = 0; k < treeCount; k += 1) {
        const ang = rng() * Math.PI * 2;
        const rad = rng() * 55;
        const px = ccx + Math.cos(ang) * rad;
        const py = ccy + Math.sin(ang) * rad;
        const h = canPlaceCluster(px, py);
        if (h === null) continue;
        grid.addProp({ kind: 'tree', x: px, y: py, z: h, yaw: hash2d(Math.round(px), Math.round(py), 404) * Math.PI * 2, scale: 2.2 + hash2d(Math.round(px), Math.round(py), 405) * 1.0, radius: 7, height: 26, destructible: true, hp: 45, material: MAT_GRASS });
      }
      for (let k = 0; k < 2; k += 1) {
        const px = ccx + (rng() - 0.5) * 130;
        const py = ccy + (rng() - 0.5) * 130;
        const h = canPlaceCluster(px, py);
        if (h !== null) {
          grid.addProp({ kind: 'rock', x: px, y: py, z: h, yaw: hash2d(Math.round(px), Math.round(py), 406) * Math.PI * 2, scale: 2.8 + hash2d(Math.round(px), Math.round(py), 407) * 3.2, radius: 8, height: 10, destructible: false, hp: 999, material: MAT_ROCK });
        }
      }
      for (let k = 0; k < 3; k += 1) {
        const px = ccx + (rng() - 0.5) * 120;
        const py = ccy + (rng() - 0.5) * 120;
        const h = canPlaceCluster(px, py);
        if (h !== null) {
          grid.addProp({ kind: 'tree', x: px, y: py, z: h, yaw: hash2d(Math.round(px), Math.round(py), 408) * Math.PI * 2, scale: 0.5 + hash2d(Math.round(px), Math.round(py), 409) * 0.3, radius: 4, height: 7, destructible: true, hp: 12, material: MAT_GRASS });
        }
      }
    }
  }

}
