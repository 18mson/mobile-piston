import type { Track, TrackId } from '../types';
import { nearestOnTrack } from '../track/geometry';
import { clamp } from '../utils';
import { ROAD_HEIGHT_WU, VOXEL_XY_SIZE, heightWuToLevel, levelToHeightWu } from './constants';
import { createStarterWorkspace, encodeCustomTrackEntry, type CustomTrackEntry } from './customTrack';
import {
  MAX_VOXEL_EDITS_PER_TICK,
  VoxelEditHistory,
  applyTerrainBrush,
  type ColumnDelta,
} from './edit';
import { FLAG_BOOST, FLAG_ROAD, FLAG_WALL, VoxelGrid, type VoxelPropKind } from './grid';
import {
  MAT_ASPHALT,
  MAT_BOOST,
  MAT_CONCRETE,
  MAT_DIRT,
  MAT_GRASS,
  MAT_ICE,
  MAT_PUDDLE,
  MAT_RUBBER,
  MAT_SAND,
  MAT_WOOD,
  type MaterialId,
} from './materials';
import { VoxelNavGraph, type CheckpointGate, type ConnectivityResult } from './nav';
import { VoxelWorldQuery } from './voxelWorldQuery';

export type EditorToolMode = 'raise' | 'lower' | 'flatten' | 'ramp' | 'paint' | 'prop' | 'gate';

export type EditorPaintKind =
  | 'asphalt'
  | 'dirt'
  | 'puddle'
  | 'ice'
  | 'sand'
  | 'boost'
  | 'grass'
  | 'wall';

export type EditorPropToolKind = 'tire-stack' | 'crate' | 'tree' | 'conifer' | 'erase';

export interface EditorPaintSpec {
  material: MaterialId;
  flags: number;
  heightWu: number | null;
}

export const EDITOR_PAINT_SPECS: Record<EditorPaintKind, EditorPaintSpec> = {
  asphalt: { material: MAT_ASPHALT, flags: FLAG_ROAD, heightWu: ROAD_HEIGHT_WU },
  dirt: { material: MAT_DIRT, flags: FLAG_ROAD, heightWu: ROAD_HEIGHT_WU },
  puddle: { material: MAT_PUDDLE, flags: FLAG_ROAD, heightWu: ROAD_HEIGHT_WU },
  ice: { material: MAT_ICE, flags: FLAG_ROAD, heightWu: ROAD_HEIGHT_WU },
  sand: { material: MAT_SAND, flags: FLAG_ROAD, heightWu: ROAD_HEIGHT_WU },
  boost: { material: MAT_BOOST, flags: FLAG_ROAD | FLAG_BOOST, heightWu: ROAD_HEIGHT_WU },
  grass: { material: MAT_GRASS, flags: 0, heightWu: null },
  wall: { material: MAT_CONCRETE, flags: FLAG_WALL, heightWu: ROAD_HEIGHT_WU + 4.5 },
};

/**
 * Pure TypeScript controller for Mode Build & Track Editor.
 * Manages brushes, ramp sculpting, material painting, props, checkpoint gates,
 * undo/redo history, and live A* connectivity checks.
 */
export class VoxelEditorController {
  readonly track: Track;
  readonly grid: VoxelGrid;
  readonly history = new VoxelEditHistory(64);
  readonly navGraph: VoxelNavGraph;
  gates: CheckpointGate[];
  customId: string;
  trackName: string;
  baseTrackId: TrackId;
  createdAt?: number;
  bestMs: number | null = null;

  tool: EditorToolMode = 'paint';
  paintKind: EditorPaintKind = 'asphalt';
  propKind: EditorPropToolKind = 'tire-stack';
  brushRadiusWu = 18;
  rampStrokeStep = 0;

  constructor(
    track: Track,
    grid: VoxelGrid,
    gates: CheckpointGate[],
    meta?: { id?: string; name?: string; baseTrackId?: TrackId; createdAt?: number; bestMs?: number | null },
  ) {
    this.track = track;
    this.grid = grid;
    this.gates = gates.map((g, i) => ({ ...g, index: i }));
    this.navGraph = new VoxelNavGraph(grid);
    this.customId = meta?.id ?? `custom-${Date.now()}`;
    this.trackName = meta?.name ?? 'SIRKUIT KUSTOM';
    this.baseTrackId = meta?.baseTrackId ?? track.id;
    this.createdAt = meta?.createdAt;
    this.bestMs = meta?.bestMs ?? null;
  }

  static createBlank(name = 'SIRKUIT KUSTOM'): VoxelEditorController {
    const ws = createStarterWorkspace();
    return new VoxelEditorController(ws.track, ws.grid, ws.gates, {
      name,
      baseTrackId: ws.track.id,
    });
  }

  setBrushRadius(radiusWu: number): void {
    this.brushRadiusWu = clamp(radiusWu, 6, 40);
  }

  beginStroke(): void {
    this.rampStrokeStep = 0;
  }

  /**
   * Applies the active editor tool at world coordinate `(wx, wy)` with heading `yaw`.
   * Returns true if any column, prop, or gate changed.
   */
  applyAt(wx: number, wy: number, yaw = 0): boolean {
    if (wx < 0 || wy < 0 || wx >= this.grid.worldWidth || wy >= this.grid.worldHeight) {
      return false;
    }

    if (this.tool === 'prop') {
      return this.applyPropTool(wx, wy, yaw);
    }

    if (this.tool === 'gate') {
      return this.applyGateTool(wx, wy, yaw);
    }

    let batch;
    if (this.tool === 'raise') {
      batch = applyTerrainBrush(
        this.grid,
        wx,
        wy,
        this.brushRadiusWu,
        null,
        1.0,
        null,
        null,
        MAX_VOXEL_EDITS_PER_TICK,
      );
    } else if (this.tool === 'lower') {
      batch = applyTerrainBrush(
        this.grid,
        wx,
        wy,
        this.brushRadiusWu,
        null,
        -1.0,
        null,
        null,
        MAX_VOXEL_EDITS_PER_TICK,
      );
    } else if (this.tool === 'flatten') {
      batch = applyTerrainBrush(
        this.grid,
        wx,
        wy,
        this.brushRadiusWu,
        ROAD_HEIGHT_WU,
        0,
        null,
        null,
        MAX_VOXEL_EDITS_PER_TICK,
      );
    } else if (this.tool === 'ramp') {
      this.rampStrokeStep = Math.min(12, this.rampStrokeStep + 1);
      const targetH = ROAD_HEIGHT_WU + this.rampStrokeStep * 0.5;
      batch = applyTerrainBrush(
        this.grid,
        wx,
        wy,
        this.brushRadiusWu,
        targetH,
        0,
        MAT_WOOD,
        FLAG_ROAD,
        MAX_VOXEL_EDITS_PER_TICK,
      );
    } else {
      const spec = EDITOR_PAINT_SPECS[this.paintKind];
      batch = applyTerrainBrush(
        this.grid,
        wx,
        wy,
        this.brushRadiusWu,
        spec.heightWu,
        0,
        spec.material,
        spec.flags,
        MAX_VOXEL_EDITS_PER_TICK,
      );
    }

    if (batch.editedCols > 0) {
      this.history.record(batch.deltas);
      this.navGraph.invalidateWorldRect(
        batch.minWx - VOXEL_XY_SIZE,
        batch.minWy - VOXEL_XY_SIZE,
        batch.maxWx + VOXEL_XY_SIZE,
        batch.maxWy + VOXEL_XY_SIZE,
      );
      return true;
    }
    return false;
  }

  private applyPropTool(wx: number, wy: number, yaw: number): boolean {
    if (this.propKind === 'erase') {
      const nearby = this.grid.queryPropsInRadius(wx, wy, Math.max(10, this.brushRadiusWu));
      let removed = false;
      for (const prop of nearby) {
        if (prop.kind === 'gantry') continue;
        prop.hp = 0;
        this.grid.propEvents.push({
          propId: prop.id,
          kind: prop.kind,
          x: prop.x,
          y: prop.y,
          z: prop.z,
          material: prop.material,
          destroyed: true,
        });
        removed = true;
      }
      return removed;
    }

    // Prevent stacking duplicate props at the exact same spot
    const existing = this.grid.queryPropsInRadius(wx, wy, 4);
    if (existing.some((p) => p.hp > 0 && p.kind !== 'gantry')) return false;

    const kind: VoxelPropKind = this.propKind;
    const mat =
      kind === 'tire-stack' ? MAT_RUBBER : kind === 'crate' ? MAT_WOOD : MAT_GRASS;
    const z = this.grid.getHeightAtWorld(wx, wy);
    this.grid.addProp({
      kind,
      x: wx,
      y: wy,
      z,
      yaw,
      scale: 1,
      radius: kind === 'tire-stack' ? 4.2 : 5.0,
      height: kind === 'tire-stack' ? 5 : kind === 'crate' ? 6 : 18,
      destructible: true,
      hp: kind === 'tire-stack' ? 20 : 35,
      material: mat,
    });
    this.grid.propEvents.push({
      propId: -1,
      kind,
      x: wx,
      y: wy,
      z,
      material: mat,
      destroyed: true, // triggers rebuildProps in VoxelWorld3D
    });
    return true;
  }

  private applyGateTool(wx: number, wy: number, yaw: number): boolean {
    // Clicking near an existing non-start gate removes it; otherwise inserts a new gate before Gate 0/end
    for (let i = 1; i < this.gates.length; i += 1) {
      const g = this.gates[i];
      if (Math.hypot(g.x - wx, g.y - wy) < 28) {
        if (this.gates.length <= 3) return false; // keep at least 3 gates
        this.gates.splice(i, 1);
        this.reindexGates();
        return true;
      }
    }

    // Anchor the gate to the nearest road point so its progress `s` and
    // orientation follow the route (appending after the finish gate with a
    // distance-chained `s` breaks sprint tracks, where the clicked point is
    // usually near the start).
    const hit = nearestOnTrack(this.track, wx, wy, this.grid.getHeightAtWorld(wx, wy));
    const useHitTangent = Math.abs(yaw) < 1e-9 || hit.distance <= this.track.width;
    const tx = useHitTangent ? hit.tx : Math.cos(yaw);
    const ty = useHitTangent ? hit.ty : Math.sin(yaw);
    const nextGate: CheckpointGate = {
      index: this.gates.length,
      x: wx,
      y: wy,
      tx,
      ty,
      nx: -ty,
      ny: tx,
      halfWidth: this.track.width * 0.5 + this.track.shoulder,
      s: hit.s,
    };
    // Insert in progress order, keeping the start gate fixed at index 0.
    let insertAt = this.gates.length;
    for (let i = 1; i < this.gates.length; i += 1) {
      if (this.gates[i].s > hit.s) {
        insertAt = i;
        break;
      }
    }
    this.gates.splice(insertAt, 0, nextGate);
    this.reindexGates();
    return true;
  }

  private reindexGates(): void {
    for (let i = 0; i < this.gates.length; i += 1) {
      this.gates[i].index = i;
    }
  }

  private invalidateDeltas(deltas: ColumnDelta[]): void {
    let minWx = Infinity;
    let minWy = Infinity;
    let maxWx = -Infinity;
    let maxWy = -Infinity;
    for (const d of deltas) {
      const wx = this.grid.colToWorldX(d.cx);
      const wy = this.grid.colToWorldY(d.cy);
      if (wx < minWx) minWx = wx;
      if (wy < minWy) minWy = wy;
      if (wx > maxWx) maxWx = wx;
      if (wy > maxWy) maxWy = wy;
    }
    if (Number.isFinite(minWx)) {
      this.navGraph.invalidateWorldRect(minWx, minWy, maxWx, maxWy);
    }
  }

  undo(): boolean {
    const deltas = this.history.undo(this.grid);
    if (!deltas) return false;
    this.invalidateDeltas(deltas);
    return true;
  }

  redo(): boolean {
    const deltas = this.history.redo(this.grid);
    if (!deltas) return false;
    this.invalidateDeltas(deltas);
    return true;
  }

  validate(): ConnectivityResult {
    return this.navGraph.validateConnectivity(this.gates, Boolean(this.track.sprint));
  }

  toWorldQuery(): VoxelWorldQuery {
    return new VoxelWorldQuery(this.track, this.grid, this.gates);
  }

  exportEntry(): CustomTrackEntry {
    return encodeCustomTrackEntry(
      this.customId,
      this.trackName,
      this.baseTrackId,
      Boolean(this.track.sprint),
      this.grid,
      this.gates,
      this.createdAt,
      this.bestMs,
    );
  }

  /** Helper to adjust a single column cleanly without touching road protection. */
  setColumnHeight(cx: number, cy: number, heightWu: number): void {
    if (!this.grid.inBoundsCol(cx, cy)) return;
    const idx = cy * this.grid.colsX + cx;
    const prevH = this.grid.heights[idx];
    const nextH = heightWuToLevel(heightWu);
    if (prevH === nextH) return;
    const prevM = this.grid.materials[idx];
    const prevF = this.grid.flags[idx];
    this.grid.heights[idx] = nextH;
    this.grid.markColDirty(cx, cy);
    this.history.record([{ idx, cx, cy, prevH, prevM, prevF, nextH, nextM: prevM, nextF: prevF }]);
    const wx = this.grid.colToWorldX(cx);
    const wy = this.grid.colToWorldY(cy);
    this.navGraph.invalidateWorldRect(wx, wy, wx, wy);
    void levelToHeightWu(nextH);
  }
}
