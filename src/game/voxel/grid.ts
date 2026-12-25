import {
  CHUNK_SIZE,
  LEGACY_VOXEL_SCALE,
  heightWuToLevelForScale,
  levelToHeightWuForScale,
  type VoxelScale,
} from './constants';
import { MAT_AIR, type MaterialId } from './materials';
import type { DebrisBurstEvent } from './edit';

export const FLAG_ROAD = 1 << 0;
export const FLAG_PROTECTED = 1 << 1;
export const FLAG_BOOST = 1 << 2;
export const FLAG_SHOULDER = 1 << 3;
export const FLAG_RAMP = 1 << 4;
export const FLAG_WALL = 1 << 5;
/** Deck support pillar column (set by the DeckLayer builder, W7 mesher). */
export const FLAG_DECK_PILLAR = 1 << 6;

export type VoxelPropKind =
  | 'guardrail'
  | 'tire-stack'
  | 'container'
  | 'tree'
  | 'conifer'
  | 'lighthouse'
  | 'gantry'
  | 'crate'
  | 'ramp-block'
  | 'grandstand'
  | 'pit-garage'
  | 'truss-bridge'
  | 'concrete-bridge'
  | 'wooden-bridge'
  | 'fence'
  | 'rock';

export interface VoxelPropPlacement {
  id: number;
  kind: VoxelPropKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  radius: number;
  height: number;
  destructible: boolean;
  hp: number;
  material: MaterialId;
  colorHex?: string;
}

export interface PropImpactEvent {
  propId: number;
  kind: VoxelPropKind;
  x: number;
  y: number;
  z: number;
  material: MaterialId;
  destroyed: boolean;
}

export interface SparseOverlayBlock {
  lx: number;
  ly: number;
  zLevel: number;
  heightLevels: number;
  material: MaterialId;
}

export interface VoxelGridOptions {
  scale?: Partial<VoxelScale>;
  prebuiltArrays?: {
    heights: Uint8Array;
    materials: Uint8Array;
    flags: Uint8Array;
    deckLevels: Uint8Array;
  };
}

/**
 * 2-tier hybrid voxel world grid:
 * - Tier 1: flat typed arrays per XY column (height level, material, flags) for O(1) 120 Hz physics.
 * - Tier 2: sparse per-chunk 3D overlay blocks and micro-voxel destructible props.
 */
export class VoxelGrid {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly colsX: number;
  readonly colsY: number;
  readonly chunksX: number;
  readonly chunksY: number;
  readonly voxelXYSizeWu: number;
  readonly voxelZSizeWu: number;
  readonly voxelZBaseWu: number;
  readonly maxClimbStepWu: number;
  readonly scale: VoxelScale;

  readonly heights: Uint8Array;
  readonly materials: Uint8Array;
  readonly flags: Uint8Array;
  /**
   * DeckLayer (W4): height level of an elevated deck slab above this
   * column, or 0 when the column has no deck. Same level scale as heights.
   * The ground column below a deck keeps its heightfield height, so a
   * car under an overpass stays on the ground while a car on the deck
   * rides the slab (see groundHeightForWorld).
   */
  readonly deckLevels: Uint8Array;

  /** V3: terrain columns whose level was clamped at the headroom cap during voxelization. */
  clampedColumns = 0;

  readonly dirtyChunks = new Set<number>();
  readonly overlays = new Map<number, SparseOverlayBlock[]>();
  readonly props: VoxelPropPlacement[] = [];
  readonly propEvents: PropImpactEvent[] = [];
  readonly debrisQueue: DebrisBurstEvent[] = [];
  private readonly propsByChunk = new Map<number, number[]>();
  private nextPropId = 1;

  constructor(
    worldWidth: number,
    worldHeight: number,
    defaultHeightWu = 0,
    defaultMat: MaterialId = MAT_AIR,
    options: VoxelGridOptions = {},
  ) {
    this.worldWidth = worldWidth;
    this.worldHeight = worldHeight;
    this.scale = { ...LEGACY_VOXEL_SCALE, ...options.scale };
    this.voxelXYSizeWu = this.scale.xySizeWu;
    this.voxelZSizeWu = this.scale.zSizeWu;
    this.voxelZBaseWu = this.scale.zBaseWu;
    this.maxClimbStepWu = this.scale.maxClimbStepWu;
    this.colsX = Math.ceil(worldWidth / this.voxelXYSizeWu);
    this.colsY = Math.ceil(worldHeight / this.voxelXYSizeWu);
    this.chunksX = Math.ceil(this.colsX / CHUNK_SIZE);
    this.chunksY = Math.ceil(this.colsY / CHUNK_SIZE);

    const totalCols = this.colsX * this.colsY;
    const prebuilt = options.prebuiltArrays;
    this.heights = prebuilt?.heights ?? new Uint8Array(totalCols);
    this.materials = prebuilt?.materials ?? new Uint8Array(totalCols);
    this.flags = prebuilt?.flags ?? new Uint8Array(totalCols);
    this.deckLevels = prebuilt?.deckLevels ?? new Uint8Array(totalCols);

    if (!prebuilt) {
      const defaultLevel = this.heightToLevel(defaultHeightWu);
      if (defaultLevel !== 0) this.heights.fill(defaultLevel);
      if (defaultMat !== 0) this.materials.fill(defaultMat);
    }
  }

  heightToLevel(zWu: number): number {
    return heightWuToLevelForScale(zWu, this.scale);
  }

  levelToHeight(level: number): number {
    return levelToHeightWuForScale(level, this.scale);
  }

  inBoundsCol(cx: number, cy: number): boolean {
    return cx >= 0 && cy >= 0 && cx < this.colsX && cy < this.colsY;
  }

  worldToColX(wx: number): number {
    return Math.floor(wx / this.voxelXYSizeWu);
  }

  worldToColY(wy: number): number {
    return Math.floor(wy / this.voxelXYSizeWu);
  }

  colToWorldX(cx: number): number {
    return (cx + 0.5) * this.voxelXYSizeWu;
  }

  colToWorldY(cy: number): number {
    return (cy + 0.5) * this.voxelXYSizeWu;
  }

  colIndex(cx: number, cy: number): number {
    return cy * this.colsX + cx;
  }

  chunkIndexFromCol(cx: number, cy: number): number {
    const chX = Math.floor(cx / CHUNK_SIZE);
    const chY = Math.floor(cy / CHUNK_SIZE);
    return chY * this.chunksX + chX;
  }

  markColDirty(cx: number, cy: number): void {
    if (!this.inBoundsCol(cx, cy)) return;
    this.dirtyChunks.add(this.chunkIndexFromCol(cx, cy));
    // Border columns affect neighbor chunk greedy-meshing / vertex AO
    const lx = cx % CHUNK_SIZE;
    const ly = cy % CHUNK_SIZE;
    if (lx === 0 && cx > 0) this.dirtyChunks.add(this.chunkIndexFromCol(cx - 1, cy));
    if (lx === CHUNK_SIZE - 1 && cx + 1 < this.colsX) this.dirtyChunks.add(this.chunkIndexFromCol(cx + 1, cy));
    if (ly === 0 && cy > 0) this.dirtyChunks.add(this.chunkIndexFromCol(cx, cy - 1));
    if (ly === CHUNK_SIZE - 1 && cy + 1 < this.colsY) this.dirtyChunks.add(this.chunkIndexFromCol(cx, cy + 1));
  }

  markAllDirty(): void {
    const totalChunks = this.chunksX * this.chunksY;
    for (let i = 0; i < totalChunks; i += 1) {
      this.dirtyChunks.add(i);
    }
  }

  getLevel(cx: number, cy: number): number {
    if (!this.inBoundsCol(cx, cy)) return 255;
    return this.heights[cy * this.colsX + cx];
  }

  getHeightWu(cx: number, cy: number): number {
    if (!this.inBoundsCol(cx, cy)) return this.levelToHeight(255);
    return this.voxelZBaseWu + this.heights[cy * this.colsX + cx] * this.voxelZSizeWu;
  }

  getHeightAtWorld(wx: number, wy: number): number {
    return this.getHeightWu(this.worldToColX(wx), this.worldToColY(wy));
  }

  /** Deck level at a column (0 = no deck). */
  getDeckLevel(cx: number, cy: number): number {
    if (!this.inBoundsCol(cx, cy)) return 0;
    return this.deckLevels[cy * this.colsX + cx];
  }

  /** Deck height in world units at a column, or null when the column has no deck. */
  getDeckHeightWu(cx: number, cy: number): number | null {
    const level = this.getDeckLevel(cx, cy);
    return level === 0 ? null : this.levelToHeight(level);
  }

  /**
   * Drawn top level of a column: the highest surface the mesher actually
   * emits for this column (ground top, deck slab top, or sparse overlay top).
   * Vertex lz values in the mesher use exactly this level convention, and
   * the shared shader scale turns it into the same world height as
   * `levelToHeight(columnTopLevel(...))`.
   */
  columnTopLevel(cx: number, cy: number): number {
    if (!this.inBoundsCol(cx, cy)) return 255;
    const idx = cy * this.colsX + cx;
    let level = this.heights[idx];
    const deck = this.deckLevels[idx];
    if (deck > level) level = deck;
    const overlays = this.overlays.get(this.chunkIndexFromCol(cx, cy));
    if (overlays) {
      const lx = cx % CHUNK_SIZE;
      const ly = cy % CHUNK_SIZE;
      for (const overlay of overlays) {
        if (overlay.lx === lx && overlay.ly === ly) {
          level = Math.max(level, overlay.zLevel + overlay.heightLevels);
        }
      }
    }
    return level;
  }

  /** Drawn top surface height (wu) of a column; see `columnTopLevel`. */
  columnTopWu(cx: number, cy: number): number {
    return this.levelToHeight(this.columnTopLevel(cx, cy));
  }

  /** Highest drivable surface at a column: the deck slab when present, else the ground. */
  getTopHeightWu(cx: number, cy: number): number {
    return this.columnTopWu(cx, cy);
  }

  getTopHeightAtWorld(wx: number, wy: number): number {
    return this.getTopHeightWu(this.worldToColX(wx), this.worldToColY(wy));
  }

  /**
   * Deck-aware ground height for a car at elevation zHint (plan §6):
   * the highest surface (ground or deck) not more than MAX_CLIMB_STEP_WU
   * above zHint. A car on the ground under an overpass therefore stays on
   * the ground (the deck is far above zHint), while a car on the deck —
   * or falling onto it — rides the slab. Falls back to the heightfield
   * when nothing is eligible (e.g. spawned below ground).
   */
  /** Tolerance above `zHint` for selecting an elevated surface (deck) over the ground. */
  surfaceSelectToleranceWu(): number {
    // Cube grids: 1.5 levels separates "step onto the next surface" from the
    // climb-block limit, so an exactly-one-level surface is not on the edge
    // of the comparison. Legacy grids keep MAX_CLIMB_STEP_WU verbatim.
    const cubeVoxel = this.voxelXYSizeWu === this.voxelZSizeWu;
    return cubeVoxel ? this.voxelZSizeWu * 1.5 : this.maxClimbStepWu;
  }

  surfaceSourceAtWorld(wx: number, wy: number, zHint: number): 'deck' | 'ground' {
    const cx = this.worldToColX(wx);
    const cy = this.worldToColY(wy);
    const ground = this.getHeightWu(cx, cy);
    const deck = this.getDeckHeightWu(cx, cy);
    return deck !== null && deck > ground && deck <= zHint + this.surfaceSelectToleranceWu() + 1e-4
      ? 'deck'
      : 'ground';
  }

  groundHeightForWorld(wx: number, wy: number, zHint: number): number {
    const cx = this.worldToColX(wx);
    const cy = this.worldToColY(wy);
    const ground = this.getHeightWu(cx, cy);
    const deck = this.getDeckHeightWu(cx, cy);
    if (deck !== null && deck > ground && deck <= zHint + this.surfaceSelectToleranceWu() + 1e-4) return deck;
    // V2 smooth road height: on cube-voxel grids, FLAG_ROAD columns sample a
    // bilinear blend of neighboring column-center heights instead of the
    // stepped column height. Legacy anisotropic grids keep the stepped height.
    const cubeVoxel = this.voxelXYSizeWu === this.voxelZSizeWu;
    if (cubeVoxel && (this.getFlags(cx, cy) & FLAG_ROAD) !== 0) {
      const fx = wx / this.voxelXYSizeWu - 0.5;
      const fy = wy / this.voxelXYSizeWu - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const sample = (sx: number, sy: number): number =>
        this.inBoundsCol(sx, sy) ? this.getHeightWu(sx, sy) : ground;
      const h00 = sample(x0, y0);
      const h10 = sample(x0 + 1, y0);
      const h01 = sample(x0, y0 + 1);
      const h11 = sample(x0 + 1, y0 + 1);
      const bilinear = (h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty;
      // Never sink below the drawn ground top of this column (deck slabs
      // above an underpass are handled by the deck branch above).
      return Math.max(bilinear, this.levelToHeight(this.heights[cy * this.colsX + cx]));
    }
    return ground;
  }

  getMaterial(cx: number, cy: number): MaterialId {
    if (!this.inBoundsCol(cx, cy)) return MAT_AIR;
    return this.materials[cy * this.colsX + cx];
  }

  getMaterialAtWorld(wx: number, wy: number): MaterialId {
    return this.getMaterial(this.worldToColX(wx), this.worldToColY(wy));
  }

  getFlags(cx: number, cy: number): number {
    if (!this.inBoundsCol(cx, cy)) return FLAG_WALL;
    return this.flags[cy * this.colsX + cx];
  }

  getFlagsAtWorld(wx: number, wy: number): number {
    return this.getFlags(this.worldToColX(wx), this.worldToColY(wy));
  }

  setColumn(cx: number, cy: number, heightWu: number, material: MaterialId, flagMask = 0): void {
    if (!this.inBoundsCol(cx, cy)) return;
    const idx = cy * this.colsX + cx;
    this.heights[idx] = this.heightToLevel(heightWu);
    this.materials[idx] = material;
    this.flags[idx] = flagMask;
    this.markColDirty(cx, cy);
  }

  setColumnRaw(cx: number, cy: number, level: number, material: MaterialId, flagMask: number): void {
    if (!this.inBoundsCol(cx, cy)) return;
    const idx = cy * this.colsX + cx;
    this.heights[idx] = level;
    this.materials[idx] = material;
    this.flags[idx] = flagMask;
  }

  addProp(prop: Omit<VoxelPropPlacement, 'id'>): VoxelPropPlacement {
    const placed: VoxelPropPlacement = { ...prop, id: this.nextPropId++ };
    const propIdx = this.props.length;
    this.props.push(placed);
    const cx = Math.max(0, Math.min(this.colsX - 1, this.worldToColX(placed.x)));
    const cy = Math.max(0, Math.min(this.colsY - 1, this.worldToColY(placed.y)));
    const chunkIdx = this.chunkIndexFromCol(cx, cy);
    let bucket = this.propsByChunk.get(chunkIdx);
    if (!bucket) {
      bucket = [];
      this.propsByChunk.set(chunkIdx, bucket);
    }
    bucket.push(propIdx);
    this.dirtyChunks.add(chunkIdx);
    return placed;
  }

  queryPropsInRadius(wx: number, wy: number, radius: number): VoxelPropPlacement[] {
    const minCx = Math.max(0, this.worldToColX(wx - radius));
    const maxCx = Math.min(this.colsX - 1, this.worldToColX(wx + radius));
    const minCy = Math.max(0, this.worldToColY(wy - radius));
    const maxCy = Math.min(this.colsY - 1, this.worldToColY(wy + radius));

    const minChX = Math.floor(minCx / CHUNK_SIZE);
    const maxChX = Math.floor(maxCx / CHUNK_SIZE);
    const minChY = Math.floor(minCy / CHUNK_SIZE);
    const maxChY = Math.floor(maxCy / CHUNK_SIZE);

    const results: VoxelPropPlacement[] = [];
    for (let chy = minChY; chy <= maxChY; chy += 1) {
      for (let chx = minChX; chx <= maxChX; chx += 1) {
        const bucket = this.propsByChunk.get(chy * this.chunksX + chx);
        if (!bucket) continue;
        for (const idx of bucket) {
          const prop = this.props[idx];
          if (prop.hp <= 0) continue;
          const reach = radius + prop.radius;
          const dx = prop.x - wx;
          const dy = prop.y - wy;
          if (dx * dx + dy * dy <= reach * reach) {
            results.push(prop);
          }
        }
      }
    }
    return results;
  }

  addOverlayBlock(wx: number, wy: number, zWu: number, heightWu: number, material: MaterialId): void {
    const cx = this.worldToColX(wx);
    const cy = this.worldToColY(wy);
    if (!this.inBoundsCol(cx, cy)) return;
    const chunkIdx = this.chunkIndexFromCol(cx, cy);
    let list = this.overlays.get(chunkIdx);
    if (!list) {
      list = [];
      this.overlays.set(chunkIdx, list);
    }
    list.push({
      lx: cx % CHUNK_SIZE,
      ly: cy % CHUNK_SIZE,
      zLevel: this.heightToLevel(zWu),
      heightLevels: Math.max(1, Math.round(heightWu / this.voxelZSizeWu)),
      material,
    });
    this.dirtyChunks.add(chunkIdx);
  }

  /** Approximate memory footprint in bytes (Tier 1 arrays + sparse overlays + props). */
  memoryBytes(): number {
    let bytes =
      this.heights.byteLength + this.materials.byteLength + this.flags.byteLength + this.deckLevels.byteLength;
    for (const list of this.overlays.values()) {
      bytes += list.length * 24;
    }
    bytes += this.props.length * 96;
    return bytes;
  }
}
