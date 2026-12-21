import { clamp, hash2d } from '../utils';
import { ROAD_HEIGHT_WU, VOXEL_XY_SIZE, heightWuToLevel, levelToHeightWu } from './constants';
import {
  FLAG_PROTECTED,
  FLAG_ROAD,
  FLAG_WALL,
  VoxelGrid,
  type VoxelPropPlacement,
} from './grid';
import {
  MAT_CONCRETE,
  MAT_DIRT,
  MAT_GRASS,
  MAT_SHOULDER,
  getMaterialDef,
  type MaterialId,
} from './materials';

export const MAX_VOXEL_EDITS_PER_TICK = 512;

export interface DebrisBurstEvent {
  x: number;
  y: number;
  z: number;
  material: MaterialId;
  count: number;
  speed: number;
  colorHex?: string;
}

export interface ColumnDelta {
  idx: number;
  cx: number;
  cy: number;
  prevH: number;
  prevM: number;
  prevF: number;
  nextH: number;
  nextM: number;
  nextF: number;
}

export interface EditBatchResult {
  editedCols: number;
  minWx: number;
  minWy: number;
  maxWx: number;
  maxWy: number;
  deltas: ColumnDelta[];
}

/**
 * Undo/redo history stack over `ColumnDelta` batches for the Build Editor (Fase 6)
 * and deterministic edit replay.
 */
export class VoxelEditHistory {
  private undoStack: ColumnDelta[][] = [];
  private redoStack: ColumnDelta[][] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = 64) {
    this.maxEntries = maxEntries;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  record(deltas: ColumnDelta[]): void {
    if (deltas.length === 0) return;
    this.undoStack.push(deltas);
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  undo(grid: VoxelGrid): ColumnDelta[] | null {
    const batch = this.undoStack.pop();
    if (!batch) return null;
    for (let i = batch.length - 1; i >= 0; i -= 1) {
      const d = batch[i];
      grid.heights[d.idx] = d.prevH;
      grid.materials[d.idx] = d.prevM;
      grid.flags[d.idx] = d.prevF;
      grid.markColDirty(d.cx, d.cy);
    }
    this.redoStack.push(batch);
    return batch;
  }

  redo(grid: VoxelGrid): ColumnDelta[] | null {
    const batch = this.redoStack.pop();
    if (!batch) return null;
    for (let i = 0; i < batch.length; i += 1) {
      const d = batch[i];
      grid.heights[d.idx] = d.nextH;
      grid.materials[d.idx] = d.nextM;
      grid.flags[d.idx] = d.nextF;
      grid.markColDirty(d.cx, d.cy);
    }
    this.undoStack.push(batch);
    return batch;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}

function emptyBatchResult(): EditBatchResult {
  return {
    editedCols: 0,
    minWx: Infinity,
    minWy: Infinity,
    maxWx: -Infinity,
    maxWy: -Infinity,
    deltas: [],
  };
}

function applyColumnDelta(
  grid: VoxelGrid,
  cx: number,
  cy: number,
  nextH: number,
  nextM: number,
  nextF: number,
  res: EditBatchResult,
  recordDeltas: boolean,
): boolean {
  const idx = cy * grid.colsX + cx;
  const prevH = grid.heights[idx];
  const prevM = grid.materials[idx];
  const prevF = grid.flags[idx];
  if (prevH === nextH && prevM === nextM && prevF === nextF) return false;

  grid.heights[idx] = nextH;
  grid.materials[idx] = nextM;
  grid.flags[idx] = nextF;
  grid.markColDirty(cx, cy);

  const wx = grid.colToWorldX(cx);
  const wy = grid.colToWorldY(cy);
  if (wx < res.minWx) res.minWx = wx;
  if (wy < res.minWy) res.minWy = wy;
  if (wx > res.maxWx) res.maxWx = wx;
  if (wy > res.maxWy) res.maxWy = wy;
  res.editedCols += 1;

  if (recordDeltas) {
    res.deltas.push({ idx, cx, cy, prevH, prevM, prevF, nextH, nextM, nextF });
  }
  return true;
}

/**
 * Breaks destructible wall columns around `(wx, wy)` on high-speed impacts,
 * clearing `FLAG_WALL` and lowering elevation so shortcuts can open.
 */
export function breakWallColumns(
  grid: VoxelGrid,
  wx: number,
  wy: number,
  radiusWu: number,
  maxCols = MAX_VOXEL_EDITS_PER_TICK,
  recordDeltas = false,
): { result: EditBatchResult; brokenMaterial: MaterialId } {
  const res = emptyBatchResult();
  const minCx = Math.max(0, grid.worldToColX(wx - radiusWu));
  const maxCx = Math.min(grid.colsX - 1, grid.worldToColX(wx + radiusWu));
  const minCy = Math.max(0, grid.worldToColY(wy - radiusWu));
  const maxCy = Math.min(grid.colsY - 1, grid.worldToColY(wy + radiusWu));
  const rSq = radiusWu * radiusWu;
  const shoulderLevel = heightWuToLevel(ROAD_HEIGHT_WU);
  let brokenMaterial: MaterialId = MAT_CONCRETE;

  for (let cy = minCy; cy <= maxCy && res.editedCols < maxCols; cy += 1) {
    const colWy = grid.colToWorldY(cy);
    for (let cx = minCx; cx <= maxCx && res.editedCols < maxCols; cx += 1) {
      const colWx = grid.colToWorldX(cx);
      const dx = colWx - wx;
      const dy = colWy - wy;
      if (dx * dx + dy * dy > rSq) continue;

      const flags = grid.getFlags(cx, cy);
      if ((flags & FLAG_WALL) === 0 || (flags & FLAG_PROTECTED) !== 0) continue;

      const matId = grid.getMaterial(cx, cy);
      const mat = getMaterialDef(matId);
      if (!mat.destructible) continue;

      brokenMaterial = matId;
      const nextF = flags & ~FLAG_WALL;
      applyColumnDelta(grid, cx, cy, shoulderLevel, MAT_SHOULDER, nextF, res, recordDeltas);
    }
  }

  return { result: res, brokenMaterial };
}

/**
 * Carves an explosion crater (and shatters surrounding destructible walls/props)
 * while enforcing a safe floor height on `FLAG_PROTECTED` road columns so the track remains drivable.
 */
export function carveExplosionCrater(
  grid: VoxelGrid,
  wx: number,
  wy: number,
  radiusWu: number,
  depthWu: number,
  maxCols = MAX_VOXEL_EDITS_PER_TICK,
  recordDeltas = false,
): { result: EditBatchResult; brokenMaterial: MaterialId; damagedProps: VoxelPropPlacement[] } {
  const res = emptyBatchResult();
  const minCx = Math.max(0, grid.worldToColX(wx - radiusWu));
  const maxCx = Math.min(grid.colsX - 1, grid.worldToColX(wx + radiusWu));
  const minCy = Math.max(0, grid.worldToColY(wy - radiusWu));
  const maxCy = Math.min(grid.colsY - 1, grid.worldToColY(wy + radiusWu));
  const rSq = radiusWu * radiusWu;
  const protectedMinLevel = heightWuToLevel(ROAD_HEIGHT_WU - 0.5);
  const absoluteMinLevel = heightWuToLevel(-4.0);
  let brokenMaterial: MaterialId = MAT_DIRT;

  for (let cy = minCy; cy <= maxCy && res.editedCols < maxCols; cy += 1) {
    const colWy = grid.colToWorldY(cy);
    for (let cx = minCx; cx <= maxCx && res.editedCols < maxCols; cx += 1) {
      const colWx = grid.colToWorldX(cx);
      const dx = colWx - wx;
      const dy = colWy - wy;
      const dSq = dx * dx + dy * dy;
      if (dSq > rSq) continue;

      const idx = cy * grid.colsX + cx;
      const flags = grid.flags[idx];
      const matId = grid.materials[idx];
      const mat = getMaterialDef(matId);
      const curWu = levelToHeightWu(grid.heights[idx]);
      const falloff = 1 - Math.sqrt(dSq) / Math.max(1, radiusWu);

      if ((flags & FLAG_WALL) !== 0 && (flags & FLAG_PROTECTED) === 0 && mat.destructible) {
        brokenMaterial = matId;
        const targetLevel = heightWuToLevel(ROAD_HEIGHT_WU);
        applyColumnDelta(grid, cx, cy, targetLevel, MAT_SHOULDER, flags & ~FLAG_WALL, res, recordDeltas);
        continue;
      }

      if (mat.hazard) continue;
      const craterDepth = depthWu * falloff;
      const minAllowed = (flags & FLAG_PROTECTED) !== 0 ? protectedMinLevel : absoluteMinLevel;
      const nextLevel = Math.max(minAllowed, heightWuToLevel(curWu - craterDepth));
      const nextMat =
        (flags & FLAG_ROAD) !== 0
          ? falloff > 0.35
            ? MAT_DIRT
            : matId
          : mat.destructible && falloff > 0.4
            ? MAT_DIRT
            : matId;

      if (nextLevel !== grid.heights[idx] || nextMat !== matId) {
        applyColumnDelta(grid, cx, cy, nextLevel, nextMat, flags, res, recordDeltas);
      }
    }
  }

  // Damage nearby destructible Tier 2 props
  const damagedProps: VoxelPropPlacement[] = [];
  const props = grid.queryPropsInRadius(wx, wy, radiusWu + 4);
  for (const prop of props) {
    if (!prop.destructible || prop.hp <= 0) continue;
    prop.hp -= 50;
    const destroyed = prop.hp <= 0;
    grid.propEvents.push({
      propId: prop.id,
      kind: prop.kind,
      x: prop.x,
      y: prop.y,
      z: prop.z,
      material: prop.material,
      destroyed,
    });
    damagedProps.push(prop);
  }

  return { result: res, brokenMaterial, damagedProps };
}

/**
 * Applies a circular terrain height/material brush (used by Build Editor Fase 6).
 */
export function applyTerrainBrush(
  grid: VoxelGrid,
  wx: number,
  wy: number,
  radiusWu: number,
  targetHeightWu: number | null,
  heightDeltaWu: number,
  material: MaterialId | null,
  flagMask: number | null,
  maxCols = MAX_VOXEL_EDITS_PER_TICK,
): EditBatchResult {
  const res = emptyBatchResult();
  const minCx = Math.max(0, grid.worldToColX(wx - radiusWu));
  const maxCx = Math.min(grid.colsX - 1, grid.worldToColX(wx + radiusWu));
  const minCy = Math.max(0, grid.worldToColY(wy - radiusWu));
  const maxCy = Math.min(grid.colsY - 1, grid.worldToColY(wy + radiusWu));
  const rSq = radiusWu * radiusWu;

  // Collect inside-circle columns and sort center-outward so capped edits always apply at the brush center
  const cells: { cx: number; cy: number; dSq: number }[] = [];
  for (let cy = minCy; cy <= maxCy; cy += 1) {
    const colWy = grid.colToWorldY(cy);
    for (let cx = minCx; cx <= maxCx; cx += 1) {
      const colWx = grid.colToWorldX(cx);
      const dx = colWx - wx;
      const dy = colWy - wy;
      const dSq = dx * dx + dy * dy;
      if (dSq <= rSq) cells.push({ cx, cy, dSq });
    }
  }
  if (cells.length > maxCols) {
    cells.sort((a, b) => a.dSq - b.dSq);
  }

  for (let i = 0; i < cells.length && res.editedCols < maxCols; i += 1) {
    const { cx, cy, dSq } = cells[i];
    const idx = cy * grid.colsX + cx;
    const curH = levelToHeightWu(grid.heights[idx]);
    const falloff = 1 - Math.sqrt(dSq) / Math.max(1, radiusWu);
    const nextH =
      targetHeightWu !== null
        ? heightWuToLevel(targetHeightWu)
        : heightWuToLevel(curH + heightDeltaWu * (0.4 + 0.6 * falloff));
    const nextM = material !== null ? material : grid.materials[idx];
    const nextF = flagMask !== null ? flagMask : grid.flags[idx];
    applyColumnDelta(grid, cx, cy, nextH, nextM, nextF, res, true);
  }

  return res;
}

/**
 * Light deterministic surface wear on grass/shoulder under hard nitro/drifts.
 */
export function scorchTireColumn(grid: VoxelGrid, wx: number, wy: number): void {
  const cx = grid.worldToColX(wx);
  const cy = grid.worldToColY(wy);
  if (!grid.inBoundsCol(cx, cy)) return;
  const idx = cy * grid.colsX + cx;
  const mat = grid.materials[idx];
  if (mat === MAT_GRASS && hash2d(cx, cy) > 0.35) {
    grid.materials[idx] = MAT_DIRT;
    grid.markColDirty(cx, cy);
  }
}

export function clampEditRadius(radiusWu: number): number {
  return clamp(radiusWu, VOXEL_XY_SIZE, 64);
}
