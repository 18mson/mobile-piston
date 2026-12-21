/**
 * V3 terrain generation (plan §3.2): data-driven macro elevation from the
 * package elevation plan (IDW anchors + river profile with waterfall
 * drops), ridged multi-octave noise whose amplitude grows away from
 * roads, an iterative grade-limited road profile solver over the graph,
 * and the Uint8 headroom report.
 *
 * Everything is deterministic: noise comes from `hash2d` lattices seeded
 * by the plan, and the macro field is a pure function of the plan.
 * Elevations enter in L-scale wu and are scaled by the caller.
 */
import { clamp, hash2d, lerp } from '../utils';
import type { ElevationPlan } from './elevationPlan';
import { planNodeElevationWu } from './elevationPlan';
import type { RoadGraph } from './worldPackage';

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

interface Pt {
  x: number;
  y: number;
}

function distSqToSegment(px: number, py: number, a: Pt, b: Pt): { d2: number; t: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby || 1;
  const t = clamp(((px - a.x) * abx + (py - a.y) * aby) / lenSq, 0, 1);
  const dx = px - (a.x + abx * t);
  const dy = py - (a.y + aby * t);
  return { d2: dx * dx + dy * dy, t };
}

/** IDW macro elevation (L-wu) at a reference pixel, before river blending. */
export function macroElevationAtPx(plan: ElevationPlan, x: number, y: number): number {
  let weightSum = 0;
  let valueSum = 0;
  let nearest: { zWu: number; dist: number; radiusPx: number } | null = null;
  for (const anchor of plan.anchors) {
    const dx = x - anchor.x;
    const dy = y - anchor.y;
    const d2 = dx * dx + dy * dy;
    const d = Math.sqrt(d2);
    if (!nearest || d / anchor.radiusPx < nearest.dist / nearest.radiusPx) {
      nearest = { zWu: anchor.zWu, dist: d, radiusPx: anchor.radiusPx };
    }
    if (d2 >= anchor.radiusPx * anchor.radiusPx) continue;
    const falloff = 1 - (d / anchor.radiusPx) ** 2;
    const w = falloff / (d2 + 2500);
    weightSum += w;
    valueSum += w * anchor.zWu;
  }
  if (weightSum <= 0) {
    // Outside every anchor radius: fade the nearest anchor's elevation
    // to the valley base over its radius instead of dropping to zero in
    // one step (compact-support IDW cliff at the boundary).
    if (!nearest) return 0;
    const t = smooth01((nearest.dist - nearest.radiusPx) / (nearest.radiusPx * 0.8));
    return nearest.zWu * (1 - t);
  }
  return valueSum / weightSum;
}

interface RiverSample {
  zWu: number;
  distPx: number;
}

/**
 * Nearest river-profile elevation. Profile point zWu values are the
 * pre-drop (upstream) elevations; waterfall drops subtract downstream.
 */
function riverSampleAtPx(plan: ElevationPlan, x: number, y: number): RiverSample {
  const points = plan.riverProfile.points;
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i += 1) {
    cumulative.push(cumulative[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  let bestD2 = Infinity;
  let bestArc = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const { d2, t } = distSqToSegment(x, y, points[i], points[i + 1]);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestArc = cumulative[i] + t * (cumulative[i + 1] - cumulative[i]);
    }
  }
  let seg = 0;
  while (seg + 1 < cumulative.length && cumulative[seg + 1] < bestArc) seg += 1;
  const segLen = Math.max(1e-6, cumulative[Math.min(seg + 1, cumulative.length - 1)] - cumulative[seg]);
  const zWu = lerp(
    points[seg].zWu,
    points[Math.min(seg + 1, points.length - 1)].zWu,
    clamp((bestArc - cumulative[seg]) / segLen, 0, 1),
  );
  let dropTotal = 0;
  for (const drop of plan.riverProfile.drops) {
    let dropArc = Infinity;
    let dropBest = Infinity;
    for (let i = 0; i + 1 < points.length; i += 1) {
      const { d2, t } = distSqToSegment(drop.x, drop.y, points[i], points[i + 1]);
      if (d2 < dropBest) {
        dropBest = d2;
        dropArc = cumulative[i] + t * (cumulative[i + 1] - cumulative[i]);
      }
    }
    if (bestArc > dropArc) dropTotal += drop.heightWu;
  }
  return { zWu: zWu - dropTotal, distPx: Math.sqrt(bestD2) };
}

/**
 * Coarse macro field over the reference image (L-wu). Sampling this
 * bilinearly per column is far cheaper than per-column IDW + river
 * nearest-segment work, and the field is smooth at this resolution
 * except across waterfall steps, which sit inside the river channel.
 */
export interface MacroField {
  cellPx: number;
  colsX: number;
  colsY: number;
  values: Float32Array;
}

export const MACRO_FIELD_CELL_PX = 8;
export const RIVER_BLEND_PX = 90;

export function buildMacroField(plan: ElevationPlan, refW: number, refH: number): MacroField {
  const cellPx = MACRO_FIELD_CELL_PX;
  const colsX = Math.floor(refW / cellPx) + 2;
  const colsY = Math.floor(refH / cellPx) + 2;
  const values = new Float32Array(colsX * colsY);
  for (let cy = 0; cy < colsY; cy += 1) {
    for (let cx = 0; cx < colsX; cx += 1) {
      const x = cx * cellPx;
      const y = cy * cellPx;
      let value = macroElevationAtPx(plan, x, y);
      const river = riverSampleAtPx(plan, x, y);
      const t = smooth01(1 - river.distPx / RIVER_BLEND_PX);
      if (t > 0) value = lerp(value, river.zWu, t);
      values[cy * colsX + cx] = value;
    }
  }
  return { cellPx, colsX, colsY, values };
}

export function sampleMacroField(field: MacroField, xPx: number, yPx: number): number {
  const fx = clamp(xPx / field.cellPx, 0, field.colsX - 1.001);
  const fy = clamp(yPx / field.cellPx, 0, field.colsY - 1.001);
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const a = field.values[iy * field.colsX + ix];
  const b = field.values[iy * field.colsX + ix + 1];
  const c = field.values[(iy + 1) * field.colsX + ix];
  const d = field.values[(iy + 1) * field.colsX + ix + 1];
  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}

function latticeNoise(x: number, y: number, cellPx: number, seed: number): number {
  const fx = x / cellPx;
  const fy = y / cellPx;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = smooth01(fx - ix);
  const ty = smooth01(fy - iy);
  const a = hash2d(ix, iy, seed) * 2 - 1;
  const b = hash2d(ix + 1, iy, seed) * 2 - 1;
  const c = hash2d(ix, iy + 1, seed) * 2 - 1;
  const d = hash2d(ix + 1, iy + 1, seed) * 2 - 1;
  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}

/** Ridged multi-octave noise in [-1, 1]-ish range, deterministic per plan seed. */
export function ridgeNoiseAtPx(plan: ElevationPlan, xPx: number, yPx: number): number {
  const { scalePx, octaves, seed } = plan.ridgeNoise;
  let sum = 0;
  let weight = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    const cell = scalePx / 2 ** octave;
    const amp = 1 / 2 ** octave;
    const noise = latticeNoise(xPx, yPx, cell, seed + octave * 7919);
    const ridged = 1 - Math.abs(noise);
    sum += (ridged * ridged * 2 - 1) * amp;
    weight += amp;
  }
  return weight > 0 ? sum / weight : 0;
}

/** Coarse ridge-noise lattice (cell 4 ref px) sampled bilinearly per column. */
export function buildRidgeField(plan: ElevationPlan, refW: number, refH: number): MacroField {
  const cellPx = 4;
  const colsX = Math.floor(refW / cellPx) + 2;
  const colsY = Math.floor(refH / cellPx) + 2;
  const values = new Float32Array(colsX * colsY);
  for (let cy = 0; cy < colsY; cy += 1) {
    for (let cx = 0; cx < colsX; cx += 1) {
      values[cy * colsX + cx] = ridgeNoiseAtPx(plan, cx * cellPx, cy * cellPx);
    }
  }
  return { cellPx, colsX, colsY, values };
}

export interface RoadProfileResult {
  /** Node heights in profile wu, indexed like graph.nodes. */
  nodeHeightsWu: Float32Array;
  /** Edges still violating their grade limit after iteration (ids + grade). */
  gradeViolations: { edgeId: string; gradePercent: number; limitPercent: number }[];
}

/**
 * Grade-limited road profile over the graph. Node seeds come from the
 * elevation plan (by name) or the caller-supplied terrain sampler; a few
 * Laplacian smoothing passes then iterative endpoint adjustment enforces
 * |dz| <= grade * length per edge (asphalt 8%, dirt 12% at profile scale;
 * the historical 4%/6% voxelize constants are applied by the caller when
 * it passes stricter limits). Remaining violations are reported instead
 * of silently clamped: fixing them needs new anchors (lengthened
 * hairpins), which is data work for the elevation overlay loop.
 */
export function solveRoadProfile(
  graph: RoadGraph,
  plan: ElevationPlan | null,
  scale: number,
  pxToWu: number,
  terrainAtPx: (xPx: number, yPx: number) => number,
  limits: { asphalt: number; dirt: number; smoothingIters?: number },
): RoadProfileResult {
  const nodes = graph.nodes;
  const nodeIndex = new Map<string, number>();
  nodes.forEach((node, i) => nodeIndex.set(node.id, i));
  const nodeH = new Float32Array(nodes.length);
  nodes.forEach((node, i) => {
    const planned = plan ? planNodeElevationWu(plan, graph, node.id) : undefined;
    nodeH[i] = planned !== undefined ? planned * scale : terrainAtPx(node.x, node.y);
  });

  const neighbors: number[][] = nodes.map(() => []);
  interface Work {
    id: string;
    a: number;
    b: number;
    grade: number;
    lenWu: number;
  }
  const works: Work[] = [];
  for (const edge of graph.edges) {
    const a = nodeIndex.get(edge.a);
    const b = nodeIndex.get(edge.b);
    if (a === undefined || b === undefined) continue;
    neighbors[a].push(b);
    neighbors[b].push(a);
    let lenPx = 0;
    for (let i = 0; i + 1 < edge.points.length; i += 1) {
      lenPx += Math.hypot(edge.points[i + 1].x - edge.points[i].x, edge.points[i + 1].y - edge.points[i].y);
    }
    works.push({
      id: edge.id,
      a,
      b,
      grade: edge.surface === 'asphalt' ? limits.asphalt : limits.dirt,
      lenWu: lenPx * pxToWu,
    });
  }

  // With an authored plan the macro field is already smooth; heavy
  // Laplacian washing would erase the intended climb grades (touge
  // needs long stretches above 3%), so smooth lightly and let the
  // grade passes below do the feasibility work.
  const smoothingIters = limits.smoothingIters ?? (plan ? 24 : 48);
  for (let iter = 0; iter < smoothingIters; iter += 1) {
    for (let i = 0; i < nodes.length; i += 1) {
      const nb = neighbors[i];
      if (nb.length === 0) continue;
      let sum = 0;
      for (const j of nb) sum += nodeH[j];
      nodeH[i] += 0.3 * (sum / nb.length - nodeH[i]);
    }
  }
  for (let pass = 0; pass < 48; pass += 1) {
    for (const work of works) {
      const maxDelta = work.grade * work.lenWu * 0.999;
      const diff = nodeH[work.b] - nodeH[work.a];
      if (Math.abs(diff) <= maxDelta) continue;
      const excess = (Math.abs(diff) - maxDelta) / 2;
      const sign = Math.sign(diff);
      nodeH[work.a] += sign * excess;
      nodeH[work.b] -= sign * excess;
    }
  }

  const gradeViolations: RoadProfileResult['gradeViolations'] = [];
  for (const work of works) {
    if (work.lenWu <= 0) continue;
    const grade = Math.abs(nodeH[work.b] - nodeH[work.a]) / work.lenWu;
    if (grade > work.grade * 1.001) {
      gradeViolations.push({
        edgeId: work.id,
        gradePercent: Number((grade * 100).toFixed(2)),
        limitPercent: work.grade * 100,
      });
    }
  }
  return { nodeHeightsWu: nodeH, gradeViolations };
}

/**
 * Uint8 headroom accounting (V3): levels above this cap are clamped and
 * counted. L grid: zBase -48 wu, voxel 4 wu -> level 245 is 932 wu.
 */
export const MAX_TERRAIN_LEVEL = 245;

export function countClampedLevels(heights: Uint8Array, cap = MAX_TERRAIN_LEVEL): number {
  let clamped = 0;
  for (let i = 0; i < heights.length; i += 1) {
    if (heights[i] >= cap) clamped += 1;
  }
  return clamped;
}
