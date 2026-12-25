import type { Track } from '../types';
import { clamp, mod } from '../utils';
import { FLAG_WALL, VoxelGrid } from './grid';
import { getMaterialDef } from './materials';

export interface CheckpointGate {
  index: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  halfWidth: number;
  s: number;
  /** Elevation of the gate surface (W6 deck-aware passing). */
  z?: number;
  /** Allowed |car z - gate z| when passing; defaults to 2 wu for legacy grids. */
  zToleranceWu?: number;
  /** Route layer at the gate (-1 underpass, 0 ground, 1 deck); enables the z check. */
  layer?: number;
  /** Optional checkpoints grant this time bonus (seconds) when passed. */
  timeBonusSec?: number;
  /** Optional checkpoints may be skipped without blocking progression. */
  optional?: boolean;
}

export interface ConnectivityResult {
  connected: boolean;
  brokenGateIndex?: number;
}

const NAV_CELL_WU = 8;

/**
 * Generates ordered checkpoint gates from a spline `Track` backbone.
 * Gate 0 always sits on the start line (and finish line on circuits).
 */
export function buildGatesFromTrack(track: Track): CheckpointGate[] {
  const sprint = Boolean(track.sprint);
  const startS = sprint ? (track.startS ?? 0) : 0;
  const endS = sprint ? (track.finishS ?? track.length) : track.length;
  const span = Math.max(100, endS - startS);
  const count = clamp(Math.round(span / 320), 8, 36);
  const gates: CheckpointGate[] = [];
  const halfWidth = track.width * 0.5 + track.shoulder;

  const sampleAt = (s: number) => {
    const samples = track.samples;
    const len = samples.length;
    const step = track.length / len;
    const dist = sprint ? clamp(s, 0, track.length - step) : mod(s, track.length);
    const idx = Math.min(len - 1, Math.floor(dist / step));
    const nextIdx = sprint ? Math.min(len - 1, idx + 1) : (idx + 1) % len;
    const a = samples[idx];
    const b = samples[nextIdx];
    const t = clamp((dist - a.dist) / step, 0, 1);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const z = a.z !== undefined || b.z !== undefined ? (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t : undefined;
    const deck = Boolean(a.deck || b.deck);
    const tx = a.tx + (b.tx - a.tx) * t;
    const ty = a.ty + (b.ty - a.ty) * t;
    const mag = Math.hypot(tx, ty) || 1;
    const ux = tx / mag;
    const uy = ty / mag;
    return { x, y, z, deck, tx: ux, ty: uy, nx: -uy, ny: ux, s: dist };
  };

  const has3D = track.samples.some((s) => s.z !== undefined || s.deck);
  for (let i = 0; i < count; i += 1) {
    const frac = sprint ? i / Math.max(1, count - 1) : i / count;
    const s = startS + frac * span;
    const pt = sampleAt(s);
    gates.push({
      index: i,
      x: pt.x,
      y: pt.y,
      ...(has3D && pt.z !== undefined ? { z: pt.z, layer: pt.deck ? 1 : 0, zToleranceWu: 6 } : {}),
      tx: pt.tx,
      ty: pt.ty,
      nx: pt.nx,
      ny: pt.ny,
      halfWidth,
      s: pt.s,
    });
  }
  return gates;
}

export function isPassingGate(
  gate: CheckpointGate,
  x: number,
  y: number,
  prevX: number,
  prevY: number,
  z?: number,
): boolean {
  const dx = x - gate.x;
  const dy = y - gate.y;
  const along = dx * gate.tx + dy * gate.ty;
  const lateral = dx * gate.nx + dy * gate.ny;
  // Deck-aware (W6, plan §8.2): a checkpoint on a deck must not trigger
  // from the road underneath it (and vice versa). The allowance grows
  // with lateral offset because the surface itself slopes across the
  // gate width (grade × offset), so a car crossing off-center on a
  // steep road legitimately differs from the center-column height.
  if (
    gate.layer !== undefined &&
    gate.z !== undefined &&
    z !== undefined &&
    Math.abs(z - gate.z) > (gate.zToleranceWu ?? 2) + Math.abs(lateral) * 0.12
  ) {
    return false;
  }
  const widthAllowance = gate.halfWidth + 12;
  // Forward plane crossings count at a wider lateral bound than proximity
  // passes: a car that swings wide mid-corner (measured excursions reach
  // ~139wu on Crownline) still crossed the gate line honestly. The wider
  // bound applies only to an actual forward crossing (prevAlong <= 0 ->
  // along >= 0), so traffic on the opposite hairpin leg — travelling
  // against this gate's tangent — can never trigger it, and the bound
  // stays well below the closest other-leg distance to any Crownline
  // gate (205wu). Proximity passes (|along| <= 24) keep the narrow bound.
  const crossingAllowance = gate.halfWidth + 76;
  if (Math.abs(along) <= 24 && Math.abs(lateral) <= widthAllowance) return true;
  if (Math.abs(lateral) > crossingAllowance) return false;

  const prevAlong = (prevX - gate.x) * gate.tx + (prevY - gate.y) * gate.ty;
  return prevAlong <= 0 && along >= 0 && Math.abs(along - prevAlong) < 80;
}

/**
 * Coarse 8-wu voxel navigation grid for connectivity validation and detour/obstacle checks.
 * Supports incremental cell updates when the voxel terrain is edited.
 */
export class VoxelNavGraph {
  readonly grid: VoxelGrid;
  readonly navW: number;
  readonly navH: number;
  readonly colsPerCell: number;
  private readonly passable: Uint8Array;
  private readonly avgHeight: Float32Array;

  constructor(grid: VoxelGrid) {
    this.grid = grid;
    this.colsPerCell = Math.max(1, Math.round(NAV_CELL_WU / grid.voxelXYSizeWu));
    this.navW = Math.ceil(grid.colsX / this.colsPerCell);
    this.navH = Math.ceil(grid.colsY / this.colsPerCell);
    this.passable = new Uint8Array(this.navW * this.navH);
    this.avgHeight = new Float32Array(this.navW * this.navH);
    this.rebuildRegion(0, 0, grid.colsX - 1, grid.colsY - 1);
  }

  invalidateWorldRect(minWx: number, minWy: number, maxWx: number, maxWy: number): void {
    const minCx = Math.max(0, this.grid.worldToColX(minWx));
    const minCy = Math.max(0, this.grid.worldToColY(minWy));
    const maxCx = Math.min(this.grid.colsX - 1, this.grid.worldToColX(maxWx));
    const maxCy = Math.min(this.grid.colsY - 1, this.grid.worldToColY(maxWy));
    this.rebuildRegion(minCx, minCy, maxCx, maxCy);
  }

  private rebuildRegion(minCx: number, minCy: number, maxCx: number, maxCy: number): void {
    const minGx = Math.max(0, Math.floor(minCx / this.colsPerCell));
    const maxGx = Math.min(this.navW - 1, Math.floor(maxCx / this.colsPerCell));
    const minGy = Math.max(0, Math.floor(minCy / this.colsPerCell));
    const maxGy = Math.min(this.navH - 1, Math.floor(maxCy / this.colsPerCell));

    for (let gy = minGy; gy <= maxGy; gy += 1) {
      const cyStart = gy * this.colsPerCell;
      const cyEnd = Math.min(this.grid.colsY, cyStart + this.colsPerCell);
      for (let gx = minGx; gx <= maxGx; gx += 1) {
        const cxStart = gx * this.colsPerCell;
        const cxEnd = Math.min(this.grid.colsX, cxStart + this.colsPerCell);
        let clearCols = 0;
        let totalCols = 0;
        let sumH = 0;

        for (let cy = cyStart; cy < cyEnd; cy += 1) {
          for (let cx = cxStart; cx < cxEnd; cx += 1) {
            totalCols += 1;
            const flags = this.grid.getFlags(cx, cy);
            const mat = getMaterialDef(this.grid.getMaterial(cx, cy));
            const h = this.grid.getHeightWu(cx, cy);
            if ((flags & FLAG_WALL) === 0 && !mat.hazard && h >= -2) {
              clearCols += 1;
              sumH += h;
            }
          }
        }

        const idx = gy * this.navW + gx;
        // Cell is passable when at least half of its columns are drivable
        this.passable[idx] = clearCols * 2 >= totalCols ? 1 : 0;
        this.avgHeight[idx] = clearCols > 0 ? sumH / clearCols : 999;
      }
    }
  }

  isCellPassable(gx: number, gy: number): boolean {
    if (gx < 0 || gy < 0 || gx >= this.navW || gy >= this.navH) return false;
    return this.passable[gy * this.navW + gx] === 1;
  }

  /**
   * Verifies via A* on the coarse nav grid that every sequential checkpoint gate
   * is reachable from the previous one (and back to Gate 0 for circuits).
   */
  validateConnectivity(gates: CheckpointGate[], sprint: boolean): ConnectivityResult {
    if (gates.length < 2) return { connected: true };
    const total = this.navW * this.navH;
    const visited = new Int32Array(total);
    let stamp = 1;

    const pairs = sprint ? gates.length - 1 : gates.length;
    for (let i = 0; i < pairs; i += 1) {
      const a = gates[i];
      const b = gates[(i + 1) % gates.length];
      if (!this.hasPath(a.x, a.y, b.x, b.y, visited, stamp++)) {
        return { connected: false, brokenGateIndex: i };
      }
    }
    return { connected: true };
  }

  private hasPath(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    visited: Int32Array,
    stamp: number,
  ): boolean {
    const startGx = clamp(Math.floor(ax / NAV_CELL_WU), 0, this.navW - 1);
    const startGy = clamp(Math.floor(ay / NAV_CELL_WU), 0, this.navH - 1);
    const goalGx = clamp(Math.floor(bx / NAV_CELL_WU), 0, this.navW - 1);
    const goalGy = clamp(Math.floor(by / NAV_CELL_WU), 0, this.navH - 1);

    if (!this.isCellPassable(startGx, startGy) || !this.isCellPassable(goalGx, goalGy)) {
      return false;
    }

    // Best-first greedy/A* queue with simple binary heap
    const startIdx = startGy * this.navW + startGx;
    const goalIdx = goalGy * this.navW + goalGx;
    if (startIdx === goalIdx) return true;

    const heapIdx: number[] = [startIdx];
    const heapCost: number[] = [Math.abs(goalGx - startGx) + Math.abs(goalGy - startGy)];
    visited[startIdx] = stamp;

    const push = (idx: number, cost: number) => {
      heapIdx.push(idx);
      heapCost.push(cost);
      let c = heapIdx.length - 1;
      while (c > 0) {
        const p = (c - 1) >> 1;
        if (heapCost[p] <= heapCost[c]) break;
        [heapIdx[p], heapIdx[c]] = [heapIdx[c], heapIdx[p]];
        [heapCost[p], heapCost[c]] = [heapCost[c], heapCost[p]];
        c = p;
      }
    };

    const pop = (): number => {
      const top = heapIdx[0];
      const lastI = heapIdx.pop()!;
      const lastC = heapCost.pop()!;
      if (heapIdx.length > 0) {
        heapIdx[0] = lastI;
        heapCost[0] = lastC;
        let p = 0;
        const len = heapIdx.length;
        while (true) {
          const l = p * 2 + 1;
          const r = l + 1;
          let smallest = p;
          if (l < len && heapCost[l] < heapCost[smallest]) smallest = l;
          if (r < len && heapCost[r] < heapCost[smallest]) smallest = r;
          if (smallest === p) break;
          [heapIdx[p], heapIdx[smallest]] = [heapIdx[smallest], heapIdx[p]];
          [heapCost[p], heapCost[smallest]] = [heapCost[smallest], heapCost[p]];
          p = smallest;
        }
      }
      return top;
    };

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ];

    let expanded = 0;
    const maxExpand = 12000;

    while (heapIdx.length > 0 && expanded < maxExpand) {
      const cur = pop();
      if (cur === goalIdx) return true;
      expanded += 1;

      const gx = cur % this.navW;
      const gy = (cur - gx) / this.navW;
      const curH = this.avgHeight[cur];

      for (const [dx, dy] of dirs) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= this.navW || ny >= this.navH) continue;
        const nIdx = ny * this.navW + nx;
        if (visited[nIdx] === stamp || this.passable[nIdx] !== 1) continue;
        if (this.avgHeight[nIdx] - curH > this.grid.maxClimbStepWu + 1.0) continue;
        visited[nIdx] = stamp;
        const hDist = Math.hypot(goalGx - nx, goalGy - ny);
        push(nIdx, hDist);
      }
    }
    return false;
  }
}

/**
 * Evaluates lateral lane candidates ahead of an AI car against the voxel grid and active props,
 * returning an obstacle-free lateral offset closest to `desiredLateral`.
 */
export function chooseClearLaneOffset(
  grid: VoxelGrid,
  samplePoint: (distance: number, lateral: number) => { x: number; y: number },
  baseS: number,
  currentZ: number,
  desiredLateral: number,
  maxLateral: number,
): number {
  const candidates = [
    desiredLateral,
    clamp(desiredLateral - maxLateral * 0.45, -maxLateral, maxLateral),
    clamp(desiredLateral + maxLateral * 0.45, -maxLateral, maxLateral),
    0,
    -maxLateral * 0.7,
    maxLateral * 0.7,
  ];

  let bestLat = desiredLateral;
  let bestPenalty = Infinity;

  for (let c = 0; c < candidates.length; c += 1) {
    const lat = clamp(candidates[c], -maxLateral, maxLateral);
    let penalty = Math.abs(lat - desiredLateral) * 0.02;

    for (const d of [32, 64, 96]) {
      const pt = samplePoint(baseS + d, lat);
      const cx = grid.worldToColX(pt.x);
      const cy = grid.worldToColY(pt.y);
      if (!grid.inBoundsCol(cx, cy)) {
        penalty += 1000;
        continue;
      }
      const flags = grid.getFlags(cx, cy);
      const mat = getMaterialDef(grid.getMaterial(cx, cy));
      const h = grid.getHeightWu(cx, cy);

      if ((flags & FLAG_WALL) !== 0 || h - currentZ > grid.maxClimbStepWu) {
        penalty += 800;
      } else if (mat.hazard || h < currentZ - 4.0) {
        penalty += 900;
      } else {
        penalty += (1 - mat.grip) * 20;
      }

      const props = grid.queryPropsInRadius(pt.x, pt.y, 7);
      if (props.length > 0) {
        for (const p of props) {
          if (p.radius > 0 && p.hp > 0) penalty += p.destructible ? 40 : 600;
        }
      }
    }

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestLat = lat;
      if (bestPenalty < 0.5 && c === 0) break; // Fast path: desired line is completely clear
    }
  }

  return bestLat;
}
