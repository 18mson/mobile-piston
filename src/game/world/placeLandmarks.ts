import { clamp, mulberry32 } from '../utils';
import { FLAG_ROAD, type VoxelGrid, type VoxelPropKind } from '../voxel/grid';
import { MAT_CONCRETE, MAT_GRASS, MAT_ROCK, MAT_SAND, MAT_SNOW, MAT_STEEL, MAT_WOOD } from '../voxel/materials';
import type { WorldPackage } from './worldPackage';
import { chamferDistance } from './voxelizeWorld';
import { roadWidthWuForSurface, type WorldScaleProfile } from './worldScale';

/**
 * Landmark + vegetation placement (W8, plan §9.4/§11): authored landmarks
 * from landmarks.json become props (grandstands, pit garage, gantry,
 * truss/concrete bridges, jump ramps); trees come from the seed canopy
 * detections plus seeded procedural scatter that keeps clear of road
 * corridors (distance-to-road from a grid chamfer DT); rocks scatter
 * near roadsides (destructible) and on mountain flanks (permanent).
 */
export interface LandmarkPlacementOptions {
  /** Detected tree canopies [xPx, yPx, diameterPx] from trees_seed.json. */
  treeSeed?: [number, number, number][];
  proceduralTrees?: number;
  rocks?: number;
  /** Scales procedural scatter counts (low-end devices); seed trees always placed. */
  propDensity?: number;
  /** Active V1 scale profile; road clearances use profile widths when set. */
  profile?: WorldScaleProfile;
}

export interface LandmarkPlacementResult {
  landmarks: number;
  trees: number;
  rocks: number;
}

export function placeWorldLandmarks(
  grid: VoxelGrid,
  pkg: WorldPackage,
  options: LandmarkPlacementOptions = {},
): LandmarkPlacementResult {
  const factor = pkg.manifest.pxToWu;
  const rng = mulberry32((pkg.manifest.seed ^ 0x51ab3) >>> 0);
  let landmarks = 0;

  for (const landmark of pkg.landmarks) {
    const x = landmark.x * factor;
    const y = landmark.y * factor;
    const z = grid.getTopHeightAtWorld(x, y);
    const yaw = ((landmark.yawDeg ?? 0) * Math.PI) / 180;
    const base = { x, y, z, yaw };
    switch (landmark.kind) {
      case 'grandstand':
        grid.addProp({ ...base, kind: 'grandstand', scale: 1, radius: 40, height: 58, destructible: false, hp: 999, material: MAT_CONCRETE });
        landmarks += 1;
        break;
      case 'pit-garage':
        grid.addProp({ ...base, kind: 'pit-garage', scale: 1, radius: 35, height: 36, destructible: false, hp: 999, material: MAT_CONCRETE });
        landmarks += 1;
        break;
      case 'gantry':
        grid.addProp({ ...base, kind: 'gantry', scale: 1, radius: 0, height: 22, destructible: false, hp: 999, material: MAT_STEEL });
        landmarks += 1;
        break;
      case 'truss-bridge':
      case 'bridge': {
        const deck = landmark.deckId ? pkg.decks.find((d) => d.id === landmark.deckId) : undefined;
        if (!deck) console.warn(`[placeLandmarks] bridge landmark ${landmark.id}: deckId "${landmark.deckId}" not found, using default span`);
        const spanWu = deck ? (deck.toS - deck.fromS) * factor : 160;
        grid.addProp({
          ...base,
          kind: landmark.kind === 'bridge' ? 'concrete-bridge' : 'truss-bridge',
          scale: spanWu,
          radius: 0,
          height: landmark.kind === 'bridge' ? 5 : 14,
          destructible: false,
          hp: 999,
          material: landmark.kind === 'bridge' ? MAT_CONCRETE : MAT_STEEL,
        });
        landmarks += 1;
        break;
      }
      case 'jump':
        // Visual-only for now: launch physics for ramp wedges does not
        // exist yet, and a solid collider on the racing line stalls AI
        // (radius 0 = no prop collision, like gantry/truss landmarks).
        grid.addProp({ ...base, kind: 'ramp-block', scale: 1, radius: 0, height: 6, destructible: false, hp: 999, material: MAT_WOOD });
        landmarks += 1;
        break;
      default:
        console.warn(`[placeLandmarks] unknown landmark kind "${landmark.kind}" (${landmark.id}), skipped`);
        break;
    }
  }

  // Distance (wu) from every column to the nearest road column.
  const roadMask = new Uint8Array(grid.colsX * grid.colsY);
  for (let i = 0; i < roadMask.length; i += 1) {
    roadMask[i] = (grid.flags[i] & FLAG_ROAD) !== 0 ? 1 : 0;
  }
  const distToRoadCols = new Float32Array(grid.colsX * grid.colsY);
  chamferDistance(roadMask, grid.colsX, grid.colsY, distToRoadCols, true);
  const distToRoadWu = (x: number, y: number): number => {
    const cx = clamp(grid.worldToColX(x), 0, grid.colsX - 1);
    const cy = clamp(grid.worldToColY(y), 0, grid.colsY - 1);
    return distToRoadCols[cy * grid.colsX + cx] * grid.voxelXYSizeWu;
  };

  // Graph-corridor clearance: connectors can run over grass (faint tracks,
  // bridge gaps) where the grid DT alone would happily plant a tree on the
  // racing line. Bucket edge segments spatially; query only needs to know
  // whether clearance beats the threshold.
  interface Seg {
    ax: number;
    ay: number;
    bx: number;
    by: number;
    halfW: number;
  }
  const segs: Seg[] = [];
  const segBuckets = new Map<string, number[]>();
  const SEG_CELL = 256;
  const SEG_EXPAND = 170;
  for (const edge of pkg.graph.edges) {
    const halfW =
      options.profile && options.profile.id !== 'S'
        ? roadWidthWuForSurface(options.profile, edge.surface) / 2
        : (edge.widthPx * factor) / 2;
    for (let i = 0; i + 1 < edge.points.length; i += 1) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const seg: Seg = { ax: a.x * factor, ay: a.y * factor, bx: b.x * factor, by: b.y * factor, halfW };
      const segIndex = segs.length;
      segs.push(seg);
      const minCx = Math.floor((Math.min(seg.ax, seg.bx) - SEG_EXPAND) / SEG_CELL);
      const maxCx = Math.floor((Math.max(seg.ax, seg.bx) + SEG_EXPAND) / SEG_CELL);
      const minCy = Math.floor((Math.min(seg.ay, seg.by) - SEG_EXPAND) / SEG_CELL);
      const maxCy = Math.floor((Math.max(seg.ay, seg.by) + SEG_EXPAND) / SEG_CELL);
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        for (let cx = minCx; cx <= maxCx; cx += 1) {
          const key = `${cx},${cy}`;
          if (!segBuckets.has(key)) segBuckets.set(key, []);
          segBuckets.get(key)!.push(segIndex);
        }
      }
    }
  }
  const graphClearanceWu = (x: number, y: number): number => {
    const bucket = segBuckets.get(`${Math.floor(x / SEG_CELL)},${Math.floor(y / SEG_CELL)}`);
    if (!bucket) return Infinity;
    let best = Infinity;
    for (const segIndex of bucket) {
      const seg = segs[segIndex];
      const abx = seg.bx - seg.ax;
      const aby = seg.by - seg.ay;
      const lenSq = abx * abx + aby * aby || 1;
      const t = clamp(((x - seg.ax) * abx + (y - seg.ay) * aby) / lenSq, 0, 1);
      const d = Math.hypot(x - (seg.ax + abx * t), y - (seg.ay + aby * t)) - seg.halfW;
      if (d < best) best = d;
    }
    return best;
  };

  let trees = 0;
  const placeTree = (x: number, y: number, kind: VoxelPropKind, scale: number): boolean => {
    const cx = grid.worldToColX(x);
    const cy = grid.worldToColY(y);
    if (cx < 0 || cy < 0 || cx >= grid.colsX || cy >= grid.colsY) return false;
    const mat = grid.getMaterial(cx, cy);
    if (mat !== MAT_GRASS && mat !== MAT_ROCK && mat !== MAT_SAND) return false; // grass / rock / sand only
    if (distToRoadWu(x, y) < 24) return false;
    if (graphClearanceWu(x, y) < 24) return false;
    grid.addProp({
      kind,
      x,
      y,
      z: grid.getTopHeightAtWorld(x, y),
      yaw: rng() * Math.PI * 2,
      scale,
      radius: 4.5,
      height: Math.round(18 * scale),
      destructible: true,
      hp: 45,
      material: MAT_WOOD,
    });
    trees += 1;
    return true;
  };

  const seedTrees = options.treeSeed ?? [];
  for (const [sx, sy, diam] of seedTrees) {
    const kind: VoxelPropKind = diam >= 18 ? 'tree' : 'conifer';
    placeTree(sx * factor, sy * factor, kind, clamp((diam * factor) / 26, 0.6, 2.0));
  }
  // Count only seeds that actually placed: a rejected seed must not turn
  // into a procedural backfill (which would break propDensity 0).
  const seedPlaced = trees;

  const density = clamp(options.propDensity ?? 1, 0, 1);
  const treeTarget = Math.round((options.proceduralTrees ?? 850) * density);
  let attempts = 0;
  while (trees < seedPlaced + treeTarget && attempts < 9000) {
    attempts += 1;
    let px: number;
    let py: number;
    if (seedTrees.length > 0 && rng() < 0.55) {
      const seed = seedTrees[Math.floor(rng() * seedTrees.length)];
      px = seed[0] + (rng() + rng() - 1) * 90;
      py = seed[1] + (rng() + rng() - 1) * 90;
    } else {
      px = rng() * pkg.manifest.refWidthPx;
      py = rng() * pkg.manifest.refHeightPx;
    }
    const x = px * factor;
    const y = py * factor;
    const cx = grid.worldToColX(x);
    const cy = grid.worldToColY(y);
    if (cx < 0 || cy < 0 || cx >= grid.colsX || cy >= grid.colsY) continue;
    const mat = grid.getMaterial(cx, cy);
    const kind: VoxelPropKind = mat === MAT_ROCK || rng() < 0.35 ? 'conifer' : 'tree';
    placeTree(x, y, kind, 0.8 + rng() * 0.7);
  }

  let rocks = 0;
  const rockTarget = Math.round((options.rocks ?? 140) * density);
  const edges = pkg.graph.edges;
  let rockAttempts = 0;
  while (rocks < rockTarget && rockAttempts < rockTarget * 30 + 200) {
    rockAttempts += 1;
    let x = 0;
    let y = 0;
    let destructible = true;
    let scale = 2 + rng() * 3;
    if (edges.length > 0 && rng() < 0.6) {
      // Roadside boulder: offset from a random edge point, past the shoulder.
      const edge = edges[Math.floor(rng() * edges.length)];
      const pts = edge.points;
      const segIdx = Math.floor(rng() * Math.max(1, pts.length - 1));
      const a = pts[segIdx];
      const b = pts[Math.min(segIdx + 1, pts.length - 1)];
      const t = rng();
      const px = (a.x + (b.x - a.x) * t) * factor;
      const py = (a.y + (b.y - a.y) * t) * factor;
      const dx = (b.x - a.x) * factor;
      const dy = (b.y - a.y) * factor;
      const len = Math.hypot(dx, dy) || 1;
      const side = rng() < 0.5 ? -1 : 1;
      const offset =
        (options.profile && options.profile.id !== 'S'
          ? roadWidthWuForSurface(options.profile, edge.surface) / 2
          : (edge.widthPx * factor) / 2) +
        14 +
        rng() * 36;
      x = px + (-dy / len) * offset * side;
      y = py + (dx / len) * offset * side;
    } else {
      // Mountain flank boulder: resample until a rock/snow cell is hit.
      let found = false;
      for (let tries = 0; tries < 40 && !found; tries += 1) {
        const cx = Math.floor(rng() * grid.colsX);
        const cy = Math.floor(rng() * grid.colsY);
        const mat = grid.getMaterial(cx, cy);
        if (mat === MAT_ROCK || mat === MAT_SNOW) {
          x = (cx + 0.5) * grid.voxelXYSizeWu;
          y = (cy + 0.5) * grid.voxelXYSizeWu;
          found = true;
        }
      }
      if (!found) continue;
      destructible = false;
      scale = 3 + rng() * 3;
    }
    const cx = grid.worldToColX(x!);
    const cy = grid.worldToColY(y!);
    if (cx < 0 || cy < 0 || cx >= grid.colsX || cy >= grid.colsY) continue;
    const mat = grid.getMaterial(cx, cy);
    if (mat === 1 || mat === 3 || mat === 10 || mat === 9) continue; // not on road/water
    if (distToRoadWu(x!, y!) < 10) continue;
    grid.addProp({
      kind: 'rock',
      x: x!,
      y: y!,
      z: grid.getTopHeightAtWorld(x!, y!),
      yaw: rng() * Math.PI * 2,
      scale,
      radius: Math.round(scale * 1.8),
      height: Math.round(scale * 1.5),
      destructible,
      hp: destructible ? 15 : 999,
      material: MAT_ROCK,
    });
    rocks += 1;
  }

  return { landmarks, trees, rocks };
}
