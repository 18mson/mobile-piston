import { clamp, hash2d, lerp } from '../utils';
import { FLAG_PROTECTED, FLAG_ROAD, FLAG_SHOULDER, VoxelGrid } from '../voxel/grid';
import {
  MAT_ASPHALT,
  MAT_DIRT,
  MAT_GRASS,
  MAT_POND,
  MAT_RIVERBED,
  MAT_ROCK,
  MAT_SAND,
  MAT_SHOULDER,
  MAT_SNOW,
} from '../voxel/materials';
import type { WorldPackage } from './worldPackage';
import { buildDeckLayer } from './deckLayer';
import { placeWorldLandmarks } from './placeLandmarks';
import { mergeDegreeTwoChains } from './graphCuration';
import { roadWidthWuForSurface, voxelScaleForProfile, type WorldScaleProfile } from './worldScale';
import { elevationScaleForPxToWu } from './elevationPlan';
import {
  buildMacroField,
  buildRidgeField,
  sampleMacroField,
  solveRoadProfile,
  MAX_TERRAIN_LEVEL,
} from './terrainGen';

/**
 * W3: voxelize a WorldPackage from its masks (plan §9.3).
 *
 * One mask pixel = one voxel column when manifest.pxToWu == VOXEL_XY_SIZE;
 * otherwise masks are nearest-neighbor resampled to the grid pitch.
 * Heightmap: seeded low-frequency noise base, NW mountain from the
 * mountain mask (90 wu terraced falloff), rivers carved -3 wu, and road
 * corridors flattened along the curated graph (Laplacian-smoothed node
 * heights with per-surface grade clamps, blended 18 px into terrain).
 * Bridge decks are NOT built here — DeckLayer is W4; here a road corridor
 * over water simply follows the smoothed profile (solid causeway).
 *
 * `masks` are decoded 0/1 (any nonzero = on) rasters at reference size;
 * decoding PNGs into this shape is the caller's job (boot loader, tests).
 */
export interface WorldMasks {
  width: number;
  height: number;
  asphalt: Uint8Array;
  dirt: Uint8Array;
  water: Uint8Array;
  waterUpper?: Uint8Array;
  mountain?: Uint8Array;
}

const MOUNTAIN_HEIGHT_WU = 90;
const MOUNTAIN_FALLOFF_REF_PX = 200;
const TERRACE_STEP_WU = 3;
const SNOW_LINE_WU = 55;
const RIVER_CARVE_WU = 3;
const SHOULDER_REF_PX = 5;
const SAND_REF_PX = 5;
const BLEND_REF_PX = 18;
const GRADE_ASPHALT = 0.04;
const GRADE_DIRT = 0.06;
const SAMPLE_STEP_GRID_PX = 4;

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/** Chamfer distance (1 / sqrt2, two-pass) into `out`. Source = mask==0, or mask!=0 when invertSource. */
export function chamferDistance(mask: Uint8Array, w: number, h: number, out: Float32Array, invertSource: boolean): void {
  const INF = 1e9;
  const SQRT2 = Math.SQRT2;
  for (let i = 0; i < out.length; i += 1) {
    const isSource = invertSource ? mask[i] !== 0 : mask[i] === 0;
    out[i] = isSource ? 0 : INF;
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      let best = out[i];
      if (x > 0) best = Math.min(best, out[i - 1] + 1);
      if (y > 0) {
        const up = i - w;
        best = Math.min(best, out[up] + 1);
        if (x > 0) best = Math.min(best, out[up - 1] + SQRT2);
        if (x + 1 < w) best = Math.min(best, out[up + 1] + SQRT2);
      }
      out[i] = best;
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = row + x;
      let best = out[i];
      if (x + 1 < w) best = Math.min(best, out[i + 1] + 1);
      if (y + 1 < h) {
        const down = i + w;
        best = Math.min(best, out[down] + 1);
        if (x + 1 < w) best = Math.min(best, out[down + 1] + SQRT2);
        if (x > 0) best = Math.min(best, out[down - 1] + SQRT2);
      }
      out[i] = best;
    }
  }
}

/** Seeded bilinear value noise sampled from a coarse lattice. */
function makeValueNoise(seed: number, cellPx: number, gw: number, gh: number): Float32Array {
  const cellsX = Math.floor(gw / cellPx) + 2;
  const cellsY = Math.floor(gh / cellPx) + 2;
  const lattice = new Float32Array(cellsX * cellsY);
  for (let cy = 0; cy < cellsY; cy += 1) {
    for (let cx = 0; cx < cellsX; cx += 1) {
      lattice[cy * cellsX + cx] = hash2d(cx, cy, seed) * 2 - 1;
    }
  }
  return lattice;
}

function sampleLattice(lattice: Float32Array, cellsX: number, cellPx: number, x: number, y: number): number {
  const fx = x / cellPx;
  const fy = y / cellPx;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = smooth01(fx - ix);
  const ty = smooth01(fy - iy);
  const a = lattice[iy * cellsX + ix];
  const b = lattice[iy * cellsX + ix + 1];
  const c = lattice[(iy + 1) * cellsX + ix];
  const d = lattice[(iy + 1) * cellsX + ix + 1];
  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}

function resampleMask(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src;
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
    const srcRow = sy * sw;
    const dstRow = y * dw;
    for (let x = 0; x < dw; x += 1) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
      out[dstRow + x] = src[srcRow + sx] ? 1 : 0;
    }
  }
  return out;
}

const ROAD_SURFACE_ASPHALT = 1;
const ROAD_SURFACE_DIRT = 2;

/**
 * V1 profile road rasterization: roads come from graph polylines buffered by
 * the profile road widths, not from mask thickness. Degree-2 chains are
 * merged first so the temporary skeleton graph rasterizes as continuous
 * corridors. Dirt is stamped first; asphalt wins at crossings.
 */
function rasterGraphRoadCorridors(
  pkg: WorldPackage,
  gw: number,
  gh: number,
  profile: WorldScaleProfile,
): { roadMask: Uint8Array; surface: Uint8Array } {
  const total = gw * gh;
  const roadMask = new Uint8Array(total);
  const surface = new Uint8Array(total);
  const graph = mergeDegreeTwoChains(pkg.graph);
  const toGridX = (px: number): number => (px * gw) / pkg.manifest.refWidthPx;
  const toGridY = (py: number): number => (py * gh) / pkg.manifest.refHeightPx;

  const stamp = (cx: number, cy: number, radiusCols: number, value: number): void => {
    const r = Math.max(1, Math.ceil(radiusCols));
    const x0 = Math.max(0, cx - r);
    const x1 = Math.min(gw - 1, cx + r);
    const y0 = Math.max(0, cy - r);
    const y1 = Math.min(gh - 1, cy + r);
    const r2 = r * r;
    for (let y = y0; y <= y1; y += 1) {
      const dy = y - cy;
      const row = y * gw;
      for (let x = x0; x <= x1; x += 1) {
        const dx = x - cx;
        if (dx * dx + dy * dy > r2) continue;
        const idx = row + x;
        roadMask[idx] = 1;
        surface[idx] = value;
      }
    }
  };

  const rasterEdge = (edge: (typeof graph.edges)[number]): void => {
    if (edge.points.length < 2) return;
    const points = edge.points.map((p) => ({ x: toGridX(p.x), y: toGridY(p.y) }));
    const cumulative = [0];
    for (let i = 0; i + 1 < points.length; i += 1) {
      cumulative.push(cumulative[i] + Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y));
    }
    const totalLen = cumulative[cumulative.length - 1];
    if (totalLen <= 0) return;
    const widthWu = roadWidthWuForSurface(profile, edge.surface);
    const radiusCols = Math.max(1, (widthWu / 2) / profile.voxelWu);
    const value = edge.surface === 'asphalt' ? ROAD_SURFACE_ASPHALT : ROAD_SURFACE_DIRT;
    const steps = Math.max(1, Math.ceil(totalLen));
    let seg = 0;
    for (let s = 0; s <= steps; s += 1) {
      const arc = (totalLen / steps) * s;
      while (seg + 1 < cumulative.length && cumulative[seg + 1] < arc) seg += 1;
      const a = points[seg];
      const b = points[Math.min(seg + 1, points.length - 1)];
      const segLen = Math.max(1e-6, cumulative[seg + 1] - cumulative[seg]);
      const t = clamp((arc - cumulative[seg]) / segLen, 0, 1);
      const cx = Math.round(a.x + (b.x - a.x) * t);
      const cy = Math.round(a.y + (b.y - a.y) * t);
      if (cx >= 0 && cy >= 0 && cx < gw && cy < gh) stamp(cx, cy, radiusCols, value);
    }
  };

  for (const edge of graph.edges) if (edge.surface === 'dirt') rasterEdge(edge);
  for (const edge of graph.edges) if (edge.surface === 'asphalt') rasterEdge(edge);
  return { roadMask, surface };
}

export function voxelizeWorldPackage(
  pkg: WorldPackage,
  masks: WorldMasks,
  options?: {
    treeSeed?: [number, number, number][];
    propDensity?: number;
    profile?: WorldScaleProfile;
    onProgress?: (stage: string, fraction: number) => void;
  },
): VoxelGrid {
  const manifest = pkg.manifest;
  const profile = options?.profile;
  const voxelScale = profile ? voxelScaleForProfile(profile) : undefined;
  const gridVoxelXyWu = voxelScale?.xySizeWu ?? 2;
  const scale = manifest.pxToWu / gridVoxelXyWu;
  const gw = Math.max(1, Math.round(manifest.refWidthPx * scale));
  const gh = Math.max(1, Math.round(manifest.refHeightPx * scale));
  const total = gw * gh;
  options?.onProgress?.('masks', 0.05);

  const asphalt = resampleMask(masks.asphalt, masks.width, masks.height, gw, gh);
  const dirt = resampleMask(masks.dirt, masks.width, masks.height, gw, gh);
  const water = resampleMask(masks.water, masks.width, masks.height, gw, gh);
  const waterUpper = masks.waterUpper
    ? resampleMask(masks.waterUpper, masks.width, masks.height, gw, gh)
    : new Uint8Array(total);
  const mountain = masks.mountain
    ? resampleMask(masks.mountain, masks.width, masks.height, gw, gh)
    : new Uint8Array(total);
  const waterAll = new Uint8Array(total);
  let roadMask: Uint8Array = new Uint8Array(total);
  let roadSurface: Uint8Array | null = null;
  for (let i = 0; i < total; i += 1) {
    waterAll[i] = water[i] || waterUpper[i] ? 1 : 0;
    roadMask[i] = asphalt[i] || dirt[i] ? 1 : 0;
  }
  if (profile && profile.id !== 'S') {
    const raster = rasterGraphRoadCorridors(pkg, gw, gh, profile);
    roadMask = raster.roadMask;
    roadSurface = raster.surface;
  }
  options?.onProgress?.('terrain', 0.18);

  const grid = new VoxelGrid(gw * gridVoxelXyWu, gh * gridVoxelXyWu, 0, MAT_GRASS, {
    scale: voxelScale,
  });

  // ---- terrain: V3 elevation plan (macro IDW + ridged noise) when the
  // package carries one, else the legacy seeded-noise base + mountain mask.
  const terrain = new Float32Array(total);
  const plan = pkg.elevation ?? null;
  const planScale = elevationScaleForPxToWu(profile ? profile.pxToWu : manifest.pxToWu);
  const macroField = plan ? buildMacroField(plan, manifest.refWidthPx, manifest.refHeightPx) : null;
  const ridgeField = plan ? buildRidgeField(plan, manifest.refWidthPx, manifest.refHeightPx) : null;
  // Early road distance (grid cols): drives ridge amplitude away from
  // roads here and the corridor blend below (reused, not recomputed).
  const roadDist = new Float32Array(total);
  chamferDistance(roadMask, gw, gh, roadDist, true);

  const coarse = makeValueNoise(manifest.seed, 96, gw, gh);
  const coarseCellsX = Math.floor(gw / 96) + 2;
  const fine = makeValueNoise(manifest.seed ^ 0x5f3759df, 28, gw, gh);
  const fineCellsX = Math.floor(gw / 28) + 2;

  const scratch = new Float32Array(total);
  chamferDistance(mountain, gw, gh, scratch, false);
  const falloffPx = Math.max(1, MOUNTAIN_FALLOFF_REF_PX * scale);
  const mountainPeakWu = profile ? profile.mountainPeakWu * profile.heightScale : MOUNTAIN_HEIGHT_WU;
  const terraceStepWu = profile && profile.id !== 'S' ? profile.voxelWu * profile.terraceLevels : TERRACE_STEP_WU;
  const ridgeAmpWu = plan ? plan.ridgeNoise.amplitudeWu * planScale : 0;
  const ridgeFullDistCols = Math.max(1, 150 * scale);
  for (let y = 0; y < gh; y += 1) {
    const row = y * gw;
    const refY = y / scale;
    for (let x = 0; x < gw; x += 1) {
      const idx = row + x;
      const texture =
        sampleLattice(coarse, coarseCellsX, 96, x, y) * 1.3 + sampleLattice(fine, fineCellsX, 28, x, y) * 0.45;
      let height: number;
      if (macroField && plan && ridgeField) {
        const refX = x / scale;
        const macro = sampleMacroField(macroField, refX, refY) * planScale;
        const ridge =
          ridgeAmpWu *
          sampleMacroField(ridgeField, refX, refY) *
          smooth01(roadDist[idx] / ridgeFullDistCols);
        height = macro + ridge + texture * 0.3;
      } else {
        height = texture;
      }
      if (mountain[idx]) {
        const raised = mountainPeakWu * smooth01(scratch[idx] / falloffPx);
        const terraced = Math.round(raised / terraceStepWu) * terraceStepWu;
        if (terraced > height) height = terraced;
      }
      terrain[idx] = height;
    }
  }
  options?.onProgress?.('mountain', 0.32);

  const dtWater = new Float32Array(total);
  chamferDistance(waterAll, gw, gh, dtWater, false);
  const riverCarveWu = profile && profile.id !== 'S' ? Math.max(RIVER_CARVE_WU, profile.voxelWu) : RIVER_CARVE_WU;
  for (let i = 0; i < total; i += 1) {
    if (waterAll[i]) terrain[i] -= riverCarveWu * clamp(dtWater[i] / 3, 0, 1);
  }
  options?.onProgress?.('roads', 0.45);

  // ---- road corridor heights from the graph ----
  const roadH = new Float32Array(total);
  // roadDist currently holds the early distance-to-road field; reset it
  // for the nearest-road-sample propagation below.
  roadDist.fill(Infinity);
  let hasRoadSamples = false;
  const nodes = pkg.graph.nodes;
  const nodeIndex = new Map<string, number>();
  nodes.forEach((node, i) => nodeIndex.set(node.id, i));
  if (nodes.length > 0 && pkg.graph.edges.length > 0) {
    const toGridX = (px: number): number => (px * gw) / manifest.refWidthPx;
    const toGridY = (py: number): number => (py * gh) / manifest.refHeightPx;
    interface EdgeWork {
      a: number;
      b: number;
      layer: number;
      lenGrid: number;
      points: { x: number; y: number }[];
    }
    const edgeWorks: EdgeWork[] = [];
    for (const edge of pkg.graph.edges) {
      const a = nodeIndex.get(edge.a);
      const b = nodeIndex.get(edge.b);
      if (a === undefined || b === undefined) continue;
      const points = edge.points.map((p) => ({ x: toGridX(p.x), y: toGridY(p.y) }));
      let lenGrid = 0;
      for (let i = 0; i + 1 < points.length; i += 1) {
        lenGrid += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
      }
      edgeWorks.push({ a, b, layer: edge.layer, lenGrid, points });
    }
    // Grade-limited profile: plan node elevations (by name) seed the
    // solver where present, terrain elsewhere; Laplacian smoothing plus
    // iterative endpoint adjustment enforces the per-surface limits.
    const solved = solveRoadProfile(
      pkg.graph,
      plan,
      planScale,
      manifest.pxToWu,
      (xPx, yPx) => {
        // With an elevation plan, road-profile seeds come from the smooth
        // macro field only (anchors + river). Seeding from the finished
        // terrain would import ridge/mask ruggedness into the drivable
        // profile as walls between switchback legs; the rugged terrain
        // is instead cut/filled to meet the designed profile.
        if (macroField && plan) {
          return sampleMacroField(macroField, xPx, yPx) * planScale;
        }
        const gx = clamp(Math.round(toGridX(xPx)), 0, gw - 1);
        const gy = clamp(Math.round(toGridY(yPx)), 0, gh - 1);
        return terrain[gy * gw + gx];
      },
      // Plan limits (asphalt 8%, dirt 12%) and lighter smoothing apply
      // on M/L; S keeps the legacy 4%/6% constants and 48 smoothing
      // passes so production terrain behavior is unchanged.
      profile && profile.id !== 'S' && plan
        ? { asphalt: 0.08, dirt: 0.12, smoothingIters: 24 }
        : { asphalt: GRADE_ASPHALT, dirt: GRADE_DIRT, smoothingIters: 48 },
    );
    const nodeH = solved.nodeHeightsWu;
    for (const violation of solved.gradeViolations) {
      console.warn(
        `[voxelizeWorldPackage] road grade violation on ${violation.edgeId}: ` +
          `${violation.gradePercent}% > ${violation.limitPercent}% after profile solve`,
      );
    }
    // Rasterize samples every <=4 grid px along edges, then propagate
    // nearest-sample height over the whole grid (chamfer Voronoi).
    // Layer-1 deck edges do not write the heightfield: under a deck the
    // heightfield must stay the underpass surface (the slab lives in
    // deckLevels), otherwise crossings read as vertical walls. Within
    // the heightfield, underpass (layer -1) samples win their corridor
    // over same-plan approach roads (first sample per column wins, so
    // rasterize lowest layer first).
    const rasterOrder = [...edgeWorks].sort((a, b) => a.layer - b.layer);
    for (const work of rasterOrder) {
      if (work.layer > 0) continue;
      const ha = nodeH[work.a];
      const hb = nodeH[work.b];
      const steps = Math.max(1, Math.ceil(work.lenGrid / SAMPLE_STEP_GRID_PX));
      let accumulated = 0;
      const cumulative: number[] = [0];
      for (let i = 0; i + 1 < work.points.length; i += 1) {
        accumulated += Math.hypot(work.points[i + 1].x - work.points[i].x, work.points[i + 1].y - work.points[i].y);
        cumulative.push(accumulated);
      }
      const totalLen = accumulated || 1;
      for (let s = 0; s <= steps; s += 1) {
        const arc = (work.lenGrid / steps) * s;
        const frac = clamp(arc / totalLen, 0, 1);
        const target = arc;
        let seg = 0;
        while (seg + 1 < cumulative.length && cumulative[seg + 1] < target) seg += 1;
        const segLen = Math.max(1e-6, cumulative[seg + 1] - cumulative[seg]);
        const t = clamp((target - cumulative[seg]) / segLen, 0, 1);
        const pa = work.points[seg];
        const pb = work.points[Math.min(seg + 1, work.points.length - 1)];
        const x = Math.min(gw - 1, Math.max(0, Math.round(pa.x + (pb.x - pa.x) * t)));
        const y = Math.min(gh - 1, Math.max(0, Math.round(pa.y + (pb.y - pa.y) * t)));
        const idx = y * gw + x;
        if (roadDist[idx] > 0) {
          roadDist[idx] = 0;
          roadH[idx] = lerp(ha, hb, frac);
          hasRoadSamples = true;
        }
      }
    }
    if (hasRoadSamples) {
      const SQRT2 = Math.SQRT2;
      const relax = (i: number, j: number, cost: number): void => {
        if (roadDist[j] === Infinity) return;
        const candidate = roadDist[j] + cost;
        if (candidate < roadDist[i] - 1e-9) {
          roadDist[i] = candidate;
          roadH[i] = roadH[j];
        }
      };
      for (let y = 0; y < gh; y += 1) {
        const row = y * gw;
        for (let x = 0; x < gw; x += 1) {
          const i = row + x;
          if (x > 0) relax(i, i - 1, 1);
          if (y > 0) {
            relax(i, i - gw, 1);
            if (x > 0) relax(i, i - gw - 1, SQRT2);
            if (x + 1 < gw) relax(i, i - gw + 1, SQRT2);
          }
        }
      }
      for (let y = gh - 1; y >= 0; y -= 1) {
        const row = y * gw;
        for (let x = gw - 1; x >= 0; x -= 1) {
          const i = row + x;
          if (x + 1 < gw) relax(i, i + 1, 1);
          if (y + 1 < gh) {
            relax(i, i + gw, 1);
            if (x + 1 < gw) relax(i, i + gw + 1, SQRT2);
            if (x > 0) relax(i, i + gw - 1, SQRT2);
          }
        }
      }
    }
  }

  // Distance to nearest road pixel (for corridor blend + shoulder ring).
  const distToRoad = scratch;
  chamferDistance(roadMask, gw, gh, distToRoad, true);
  // Distance to nearest water pixel (sand ring); reuse roadDist storage.
  const distToWater = roadDist;
  chamferDistance(waterAll, gw, gh, distToWater, true);

  // V3: soften nearest-sample Voronoi steps in the road corridor. Where
  // two roads pass close in plan at different heights (switchback legs,
  // deck/underpass crossings), nearest-sample propagation leaves a
  // one-column wall the car cannot climb. A few in-place smoothing
  // passes inside the corridor/blend radius spread the step over
  // ~10 columns while leaving the designed profile intact elsewhere.
  if (plan && hasRoadSamples && profile && profile.id !== 'S') {
    const smoothRadius = Math.max(1, Math.round(plan.cutFill.blendPx * scale));
    for (let iter = 0; iter < 10; iter += 1) {
      for (let y = 0; y < gh; y += 1) {
        const row = y * gw;
        for (let x = 0; x < gw; x += 1) {
          const i = row + x;
          if (distToRoad[i] > smoothRadius) continue;
          let sum = roadH[i];
          let count = 1;
          if (x > 0 && distToRoad[i - 1] <= smoothRadius) {
            sum += roadH[i - 1];
            count += 1;
          }
          if (x + 1 < gw && distToRoad[i + 1] <= smoothRadius) {
            sum += roadH[i + 1];
            count += 1;
          }
          if (y > 0 && distToRoad[i - gw] <= smoothRadius) {
            sum += roadH[i - gw];
            count += 1;
          }
          if (y + 1 < gh && distToRoad[i + gw] <= smoothRadius) {
            sum += roadH[i + gw];
            count += 1;
          }
          roadH[i] = sum / count;
        }
      }
    }
    // (No taper: measured GS10 without taper is the drivability baseline;
    // taper variants flipped hairpin loop outcomes without fixing the
    // contact Δ, which is dominated by quantization on steep grades.)
  }

  const blendPx = Math.max(1, Math.round((plan ? plan.cutFill.blendPx : BLEND_REF_PX) * scale));
  const shoulderPx = Math.max(1, Math.round(SHOULDER_REF_PX * scale));
  const sandPx = Math.max(1, Math.round(SAND_REF_PX * scale));
  const snowLineWu = profile && profile.id !== 'S' ? Math.max(SNOW_LINE_WU, mountainPeakWu * 0.55) : SNOW_LINE_WU;
  // Cut & fill limits (plan wu, profile-scaled): the corridor profile may
  // cut into a slope or fill a hollow by at most these amounts. Note the
  // clamped offset leaves a steep bank face where |roadH-terrain| exceeds
  // the limit (one measured 8.8 wu contact artifact at the D6 approach);
  // removing the clamp instead broke grand-tour completion (bank-face
  // grinding at the west hairpin), so the clamp stays as the lesser evil.
  const maxCutWu = plan ? plan.cutFill.maxCutWu * planScale : Infinity;
  const maxFillWu = plan ? plan.cutFill.maxFillWu * planScale : Infinity;
  const corridorHeightAt = (i: number): number =>
    terrain[i] + clamp(roadH[i] - terrain[i], -maxCutWu, maxFillWu);
  options?.onProgress?.('materials', 0.68);

  let clampedColumns = 0;
  for (let i = 0; i < total; i += 1) {
    let height = terrain[i];
    let material: number;
    let flags = 0;
    const isRoad = roadMask[i] !== 0;
    if (isRoad) {
      // The drivable surface is exactly the grade-solved profile; the
      // cut/fill clamp only shapes the blend hillside beside the road
      // (clamping the road itself would make it ride the terrain slope).
      if (hasRoadSamples) height = roadH[i];
      if (roadSurface) {
        material = roadSurface[i] === ROAD_SURFACE_ASPHALT ? MAT_ASPHALT : MAT_DIRT;
      } else if (asphalt[i]) {
        material = MAT_ASPHALT;
      } else {
        material = MAT_DIRT;
      }
      flags = FLAG_ROAD | FLAG_PROTECTED;
    } else {
      if (hasRoadSamples && distToRoad[i] < blendPx) {
        const t = smooth01(distToRoad[i] / blendPx);
        height = lerp(corridorHeightAt(i), terrain[i], t);
      }
      if (waterAll[i]) {
        material = dtWater[i] >= 3 ? MAT_POND : MAT_RIVERBED;
      } else if (distToRoad[i] > 0 && distToRoad[i] <= shoulderPx) {
        material = MAT_SHOULDER;
        flags = FLAG_SHOULDER | FLAG_PROTECTED;
      } else if (distToWater[i] > 0 && distToWater[i] <= sandPx) {
        material = MAT_SAND;
      } else if (mountain[i]) {
        material = height >= snowLineWu ? MAT_SNOW : MAT_ROCK;
      } else {
        material = MAT_GRASS;
      }
    }
    const level = grid.heightToLevel(height);
    // Headroom cap 245 applies to cube-voxel profiles (M/L, z voxel
    // 4 wu -> level 245 is 932 wu); the legacy S anisotropic grid
    // (0.5 wu levels) keeps its own 255 saturation.
    const levelCap = grid.voxelZSizeWu >= 2 ? MAX_TERRAIN_LEVEL : 255;
    if (level > levelCap) {
      clampedColumns += 1;
      grid.heights[i] = levelCap;
    } else {
      grid.heights[i] = level;
    }
    grid.materials[i] = material;
    grid.flags[i] = flags;
  }
  grid.clampedColumns = clampedColumns;
  if (clampedColumns > 0) {
    console.warn(
      `[voxelizeWorldPackage] ${clampedColumns} terrain columns clamped at level ${MAX_TERRAIN_LEVEL} (Uint8 headroom)`,
    );
  }

  // DeckLayer (W4): elevated slabs + ramps above the heightfield. The
  // ground columns under decks keep their heights (underpasses stay open).
  options?.onProgress?.('decks', 0.82);
  const deckWarnings = buildDeckLayer(grid, pkg, profile);
  for (const warning of deckWarnings) {
    console.warn(
      `[voxelizeWorldPackage] deck ${warning.deckId} ${warning.side} grade ${(warning.grade * 100).toFixed(1)}% > 8% ` +
        `(zDeck ${warning.zDeckWu} wu, ground ${warning.groundWu.toFixed(1)} wu, ramp ${warning.rampWu.toFixed(0)} wu)`,
    );
  }

  // Landmarks, trees and rocks (W8) sit on the finished terrain.
  options?.onProgress?.('landmarks', 0.9);
  placeWorldLandmarks(grid, pkg, { treeSeed: options?.treeSeed, propDensity: options?.propDensity, profile });

  options?.onProgress?.('done', 1);
  grid.markAllDirty();
  return grid;
}
