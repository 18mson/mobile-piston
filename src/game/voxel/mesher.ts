import { CHUNK_SIZE } from './constants';
import { FLAG_BOOST, FLAG_DECK_PILLAR, FLAG_PROTECTED, FLAG_ROAD, FLAG_SHOULDER, FLAG_WALL, type SparseOverlayBlock } from './grid';
import { MATERIAL_COUNT, MAT_AIR, MAT_ASPHALT, MAT_BOOST, MAT_CONCRETE, MAT_DECK, MAT_DEBUG_MAGENTA, MAT_DIRT, MAT_GRASS, MAT_POND, MAT_PUDDLE, MAT_RIVERBED, MAT_ROCK, MAT_SAND, MAT_SEA, MAT_SHOULDER, MAT_SNOW, MAT_STEEL, MAT_WOOD, getMaterialDef } from './materials';

/**
 * Regional grass tint (W11 "warna per area"): subtle per-cell brightness
 * variation plus a deep-jungle shift in the south-east and a pale alpine
 * shift in the north-west, matching the reference palette zones.
 * Pure function of world column coordinates; grass only.
 */
export function worldAreaTint(
  colsX: number,
  colsY: number,
  colX: number,
  colY: number,
  mat: number,
): [number, number, number] {
  if (mat !== MAT_GRASS) return [1, 1, 1];
  const clamp01 = (t: number): number => Math.max(0, Math.min(1, t));
  const smooth = (t: number): number => {
    const c = clamp01(t);
    return c * c * (3 - 2 * c);
  };
  const u = colsX > 0 ? colX / colsX : 0;
  const v = colsY > 0 ? colY / colsY : 0;
  const cellX = Math.floor(colX / 8);
  const cellY = Math.floor(colY / 8);
  const hash = Math.abs(Math.sin(cellX * 127.1 + cellY * 311.7) * 43758.5453) % 1;
  const bright = 0.92 + 0.16 * hash;
  const se = smooth((u - 0.5) / 0.15) * smooth((v - 0.4) / 0.15);
  const nw = clamp01(1 - u * 2.4) * clamp01(1 - v * 2.0);
  return [
    bright * (1 - 0.18 * se + 0.06 * nw),
    bright * (1 + 0.05 * se + 0.02 * nw),
    bright * (1 - 0.22 * se + 0.05 * nw),
  ];
}

/**
 * Packed 8-byte vertex stride:
 *   byte 0: lx (0..32)
 *   byte 1: ly (0..32)
 *   byte 2: lz (0..255)
 *   byte 3: (normalIdx << 2) | aoLevel   (normalIdx: 0=+Y, 1=+X, 2=-X, 3=+Z, 4=-Z, 5=-Y; aoLevel: 0..3)
 *   byte 4: r (0..255)
 *   byte 5: g (0..255)
 *   byte 6: b (0..255)
 *   byte 7: matFlags (bit 0: wettable road, bit 1: boost pad, bit 2: water, bits 3..7: material grain id)
 */
export const VERTEX_STRIDE_BYTES = 8;

export interface ChunkMeshInput {
  chunkX: number;
  chunkY: number;
  colsX: number;
  colsY: number;
  lod: 0 | 1;
  /** Padded (CHUNK_SIZE + 2) x (CHUNK_SIZE + 2) window of heights for border AO & face culling */
  heights: Uint8Array;
  materials: Uint8Array;
  flags: Uint8Array;
  /** Optional padded deckLevels window (W7); absent = flat heightfield chunk. */
  deckLevels?: Uint8Array;
  overlays?: SparseOverlayBlock[];
  /**
   * When true, the packed mesher splits the chunk by column type:
   * crisp columns (road/shoulder/wall/boost/water, plus every column in a
   * mixed hill cell) are meshed at full 1-column resolution, while pure
   * offroad cells are meshed as large coarse voxels (`hillStepCols` wide,
   * heights quantized to `hillStepLevels`). Hills stay visibly voxel-blocky
   * but their 0.5 wu contour stacks — the dense lines and thousands of
   * skirt triangles per chunk — disappear.
   */
  crispOnly?: boolean;
  /** Hill cell size in columns (e.g. 4 = 8 wu blocks on mobile-low). */
  hillStepCols?: number;
  /** Hill height quantization in levels (e.g. 4 levels = 2 wu vertical steps). */
  hillStepLevels?: number;
  /**
   * Hill quantization (levels) of the neighbouring chunks across the east
   * (+X) and south (+Z) borders. Pure-neighbour border skirts span to the
   * neighbour's rendered top (quantized with these levels) so a finer
   * chunk next to a coarser one leaves no crack at the seam.
   */
  borderHillLevels?: { east?: number; south?: number };
  /** V2 cube-voxel palette + stronger AO contrast (M/L grids only). */
  cubePalette?: boolean;
  /** Extra levels added to deck-edge tops (legacy curb lip; 0 on cube grids). */
  deckLipLevels?: number;
}

/** Flags that keep a column on the crisp voxel path (sharp edges, AO, shader effects). */
export const CRISP_COLUMN_FLAGS = FLAG_ROAD | FLAG_SHOULDER | FLAG_PROTECTED | FLAG_BOOST;

export function isCrispColumn(material: number, flags: number): boolean {
  if ((flags & CRISP_COLUMN_FLAGS) !== 0) return true;
  // FLAG_WALL alone is also stamped on impassable offroad rock faces during
  // track generation; those are hills, not walls. Only built wall materials
  // (perimeter ring, editor walls) stay crisp so they keep vertical faces.
  if ((flags & FLAG_WALL) !== 0) {
    return material === MAT_CONCRETE || material === MAT_STEEL || material === MAT_WOOD;
  }
  return material === MAT_BOOST || material === MAT_SEA || material === MAT_POND || material === MAT_PUDDLE;
}

export interface ChunkMeshOutput {
  chunkX: number;
  chunkY: number;
  lod: 0 | 1;
  /** Interleaved 8-byte/vertex buffer ready for zero-copy Worker transfer */
  vertices: Uint8Array;
  indices: Uint16Array | Uint32Array;
  vertexCount: number;
  indexCount: number;
}

const PAD_SIZE = CHUNK_SIZE + 2;

const PALETTE_RGB = new Uint8Array(MATERIAL_COUNT * 3);
const PALETTE_FLAGS = new Uint8Array(MATERIAL_COUNT);

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

for (let id = 0; id < MATERIAL_COUNT; id += 1) {
  const def = getMaterialDef(id);
  const [r, g, b] = hexToRgb(def.color);
  PALETTE_RGB[id * 3] = r;
  PALETTE_RGB[id * 3 + 1] = g;
  PALETTE_RGB[id * 3 + 2] = b;

  const isWettable = id === MAT_ASPHALT || id === 2 || id === 3 ? 1 : 0; // asphalt, shoulder, dirt
  const isBoost = id === MAT_BOOST ? 2 : 0;
  const isWater = id === MAT_SEA || id === MAT_POND || id === MAT_PUDDLE ? 4 : 0;
  const grainTag = (id & 31) << 3;
  PALETTE_FLAGS[id] = isWettable | isBoost | isWater | grainTag;
}

/** V2 reference-inspired palette used only for cube-voxel profile grids. */
const V2_PALETTE_RGB = new Uint8Array(PALETTE_RGB);
const V2_PALETTE_OVERRIDES: Record<number, string> = {
  [MAT_ASPHALT]: '#394047',
  [MAT_SHOULDER]: '#7d7465',
  [MAT_GRASS]: '#6cbf2e',
  [MAT_SAND]: '#dec98f',
  [MAT_ROCK]: '#79818a',
  [MAT_POND]: '#4293b8',
  [MAT_RIVERBED]: '#8d7c5e',
  [MAT_SNOW]: '#f4f7fa',
  [MAT_DECK]: '#9aa0a6',
};
for (const [idText, hex] of Object.entries(V2_PALETTE_OVERRIDES)) {
  const id = Number(idText);
  const [r, g, b] = hexToRgb(hex);
  V2_PALETTE_RGB[id * 3] = r;
  V2_PALETTE_RGB[id * 3 + 1] = g;
  V2_PALETTE_RGB[id * 3 + 2] = b;
}

/**
 * Extracts a padded `(CHUNK_SIZE + 2)^2` window from the full grid so the mesher
 * has zero reference to the full `VoxelGrid` and can run cleanly inside a Web Worker.
 */
export function extractChunkInput(
  heights: Uint8Array,
  materials: Uint8Array,
  flags: Uint8Array,
  colsX: number,
  colsY: number,
  chunkX: number,
  chunkY: number,
  lod: 0 | 1 = 0,
  overlays?: SparseOverlayBlock[],
  deckLevels?: Uint8Array,
  debugMagenta = false,
): ChunkMeshInput {
  const winH = new Uint8Array(PAD_SIZE * PAD_SIZE);
  const winM = new Uint8Array(PAD_SIZE * PAD_SIZE);
  const winF = new Uint8Array(PAD_SIZE * PAD_SIZE);
  const winD = deckLevels ? new Uint8Array(PAD_SIZE * PAD_SIZE) : undefined;
  const baseCx = chunkX * CHUNK_SIZE - 1;
  const baseCy = chunkY * CHUNK_SIZE - 1;

  for (let py = 0; py < PAD_SIZE; py += 1) {
    const gy = Math.max(0, Math.min(colsY - 1, baseCy + py));
    const dstRow = py * PAD_SIZE;
    const srcRow = gy * colsX;
    for (let px = 0; px < PAD_SIZE; px += 1) {
      const gx = Math.max(0, Math.min(colsX - 1, baseCx + px));
      const srcIdx = srcRow + gx;
      const dstIdx = dstRow + px;
      winH[dstIdx] = heights[srcIdx];
      // Debug only: recolour corridor columns in the render window so any
      // voxel top poking through the road ribbon shows up magenta.
      winM[dstIdx] = debugMagenta && (flags[srcIdx] & (FLAG_ROAD | FLAG_SHOULDER)) !== 0 ? MAT_DEBUG_MAGENTA : materials[srcIdx];
      winF[dstIdx] = flags[srcIdx];
      if (winD && deckLevels) winD[dstIdx] = deckLevels[srcIdx];
    }
  }

  return {
    chunkX,
    chunkY,
    colsX,
    colsY,
    lod,
    heights: winH,
    materials: winM,
    flags: winF,
    deckLevels: winD,
    overlays,
  };
}

function cornerAo(side1Higher: boolean, side2Higher: boolean, diagHigher: boolean): number {
  if (side1Higher && side2Higher) return 0;
  const occ = (side1Higher ? 1 : 0) + (side2Higher ? 1 : 0) + (diagHigher ? 1 : 0);
  return 3 - occ;
}

// Reusable scratch buffers (safe in single-threaded main loop and dedicated Web Worker)
const MAX_CELLS = CHUNK_SIZE * CHUNK_SIZE;
const SCRATCH_TOP_KEY = new Int32Array(MAX_CELLS);
const SCRATCH_TOP_AO = new Uint8Array(MAX_CELLS);
const SCRATCH_TOP_H = new Uint8Array(MAX_CELLS);
const SCRATCH_TOP_M = new Uint8Array(MAX_CELLS);
const SCRATCH_TOP_BOOST = new Uint8Array(MAX_CELLS);
const SCRATCH_VISITED = new Uint8Array(MAX_CELLS);
let scratchVerts = new Uint8Array(4096 * VERTEX_STRIDE_BYTES);
let scratchIndices = new Uint32Array(8192);

/**
 * Greedy meshes a chunk into 8-byte packed vertices + indexed triangles with 4-level vertex AO.
 * Pure TypeScript with zero Three.js/DOM dependencies.
 */
export function meshChunk(input: ChunkMeshInput): ChunkMeshOutput {
  const step = input.lod === 1 ? 2 : 1;
  const gridDim = CHUNK_SIZE / step;
  const maxLocalX = Math.max(0, Math.min(CHUNK_SIZE, input.colsX - input.chunkX * CHUNK_SIZE));
  const maxLocalY = Math.max(0, Math.min(CHUNK_SIZE, input.colsY - input.chunkY * CHUNK_SIZE));

  if (maxLocalX === 0 || maxLocalY === 0) {
    return {
      chunkX: input.chunkX,
      chunkY: input.chunkY,
      lod: input.lod,
      vertices: new Uint8Array(0),
      indices: new Uint16Array(0),
      vertexCount: 0,
      indexCount: 0,
    };
  }

  const heights = input.heights;
  const materials = input.materials;
  const flags = input.flags;

  // Hill cells (hillStepCols x hillStepCols columns) that contain a crisp
  // column. The coarse hill pass skips mixed cells, so the fine voxel pass
  // must draw every column inside them to avoid holes at the corridor edge.
  const hillStep = input.crispOnly && input.hillStepCols && input.hillStepCols > 1 ? Math.round(input.hillStepCols) : 0;
  const hillLevels = input.crispOnly && input.hillStepLevels && input.hillStepLevels > 0 ? Math.round(input.hillStepLevels) : 0;
  let mixedCells: Uint8Array | null = null;
  let mixedDimX = 0;
  if (hillStep > 0) {
    mixedDimX = Math.ceil(CHUNK_SIZE / hillStep);
    mixedCells = new Uint8Array(mixedDimX * Math.ceil(CHUNK_SIZE / hillStep));
    for (let ly = 0; ly < maxLocalY; ly += 1) {
      const rowOff = (ly + 1) * PAD_SIZE + 1;
      for (let lx = 0; lx < maxLocalX; lx += 1) {
        const pIdx = rowOff + lx;
        if (isCrispColumn(materials[pIdx], flags[pIdx])) {
          mixedCells[Math.floor(ly / hillStep) * mixedDimX + Math.floor(lx / hillStep)] = 1;
        }
      }
    }
  }
  const drawnByVoxelPass = (lx: number, ly: number, mat: number, colFlags: number): boolean => {
    if (!input.crispOnly) return true;
    if (isCrispColumn(mat, colFlags)) return true;
    if (!mixedCells || lx < 0 || ly < 0 || lx >= CHUNK_SIZE || ly >= CHUNK_SIZE) return false;
    return mixedCells[Math.floor(ly / hillStep) * mixedDimX + Math.floor(lx / hillStep)] === 1;
  };

  let vertCap = scratchVerts.byteLength / VERTEX_STRIDE_BYTES;
  let verts = scratchVerts;
  let vertCount = 0;

  let idxCap = scratchIndices.length;
  let indices = scratchIndices;
  let idxCount = 0;

  const ensureVerts = (extra: number) => {
    if (vertCount + extra <= vertCap) return;
    while (vertCount + extra > vertCap) vertCap *= 2;
    const next = new Uint8Array(vertCap * VERTEX_STRIDE_BYTES);
    next.set(verts.subarray(0, vertCount * VERTEX_STRIDE_BYTES));
    verts = next;
    scratchVerts = next;
  };

  const ensureIndices = (extra: number) => {
    if (idxCount + extra <= idxCap) return;
    while (idxCount + extra > idxCap) idxCap *= 2;
    const next = new Uint32Array(idxCap);
    next.set(indices.subarray(0, idxCount));
    indices = next;
    scratchIndices = next;
  };

  const pushVertex = (
    lx: number,
    ly: number,
    lz: number,
    normalIdx: number,
    ao: number,
    mat: number,
    extraBoost: boolean,
    tint?: readonly [number, number, number],
  ): number => {
    ensureVerts(1);
    const vIdx = vertCount++;
    const byteOffset = vIdx * VERTEX_STRIDE_BYTES;
    verts[byteOffset] = lx;
    verts[byteOffset + 1] = ly;
    verts[byteOffset + 2] = lz;
    const aoOut = input.cubePalette ? (ao <= 0 ? 0 : ao === 1 ? 0 : 3) : ao;
    verts[byteOffset + 3] = ((normalIdx & 7) << 2) | (aoOut & 3);
    const palette = input.cubePalette ? V2_PALETTE_RGB : PALETTE_RGB;
    const rgbOff = mat * 3;
    if (tint) {
      verts[byteOffset + 4] = Math.max(0, Math.min(255, Math.round(palette[rgbOff] * tint[0])));
      verts[byteOffset + 5] = Math.max(0, Math.min(255, Math.round(palette[rgbOff + 1] * tint[1])));
      verts[byteOffset + 6] = Math.max(0, Math.min(255, Math.round(palette[rgbOff + 2] * tint[2])));
    } else if (normalIdx >= 1 && normalIdx <= 4 && (mat === MAT_GRASS || mat === MAT_DIRT)) {
      // Vertical risers are soil, not shaded grass: bright warm brown so
      // sun-averted faces (ambient-only lighting) still read as earth banks
      // instead of near-black contour lines.
      verts[byteOffset + 4] = 210;
      verts[byteOffset + 5] = 168;
      verts[byteOffset + 6] = 110;
    } else {
      verts[byteOffset + 4] = palette[rgbOff];
      verts[byteOffset + 5] = palette[rgbOff + 1];
      verts[byteOffset + 6] = palette[rgbOff + 2];
    }
    verts[byteOffset + 7] = PALETTE_FLAGS[mat] | (extraBoost ? 2 : 0);
    return vIdx;
  };

  const pushQuad = (
    v0: number,
    v1: number,
    v2: number,
    v3: number,
    flipDiag: boolean,
  ) => {
    ensureIndices(6);
    if (!flipDiag) {
      indices[idxCount++] = v0;
      indices[idxCount++] = v3;
      indices[idxCount++] = v2;
      indices[idxCount++] = v0;
      indices[idxCount++] = v2;
      indices[idxCount++] = v1;
    } else {
      indices[idxCount++] = v1;
      indices[idxCount++] = v0;
      indices[idxCount++] = v3;
      indices[idxCount++] = v1;
      indices[idxCount++] = v3;
      indices[idxCount++] = v2;
    }
  };

  // Precompute top-face keys for greedy 2D merging
  const cellCount = gridDim * gridDim;
  const topKey = SCRATCH_TOP_KEY;
  const topAoPack = SCRATCH_TOP_AO;
  const topH = SCRATCH_TOP_H;
  const topM = SCRATCH_TOP_M;
  const topBoost = SCRATCH_TOP_BOOST;
  SCRATCH_VISITED.fill(0, 0, cellCount);
  const visited = SCRATCH_VISITED;

  for (let gy = 0; gy < gridDim; gy += 1) {
    const ly = gy * step;
    const rowOff = (ly + 1) * PAD_SIZE + 1;
    for (let gx = 0; gx < gridDim; gx += 1) {
      const lx = gx * step;
      const cIdx = gy * gridDim + gx;
      if (lx >= maxLocalX || ly >= maxLocalY) {
        topKey[cIdx] = -1;
        continue;
      }
      const pIdx = rowOff + lx;
      const h = heights[pIdx];
      const m = materials[pIdx];
      if (m === MAT_AIR || !drawnByVoxelPass(lx, ly, m, flags[pIdx])) {
        topKey[cIdx] = -1;
        continue;
      }
      const boost = (flags[pIdx] & FLAG_BOOST) !== 0 ? 1 : 0;
      let ao0 = 3;
      let ao1 = 3;
      let ao2 = 3;
      let ao3 = 3;
      if (input.lod === 0) {
        const hW = heights[pIdx - 1] > h;
        const hE = heights[pIdx + 1] > h;
        const hN = heights[pIdx - PAD_SIZE] > h;
        const hS = heights[pIdx + PAD_SIZE] > h;
        ao0 = cornerAo(hW, hN, heights[pIdx - PAD_SIZE - 1] > h);
        ao1 = cornerAo(hE, hN, heights[pIdx - PAD_SIZE + 1] > h);
        ao2 = cornerAo(hE, hS, heights[pIdx + PAD_SIZE + 1] > h);
        ao3 = cornerAo(hW, hS, heights[pIdx + PAD_SIZE - 1] > h);
        // Soften the dark foot line where a top face meets a higher riser:
        // grass/dirt corner AO never drops below 2 here (the long-shadow
        // bake below can still shade whole quads).
        if (m === MAT_GRASS || m === MAT_DIRT) {
          ao0 = Math.max(ao0, 2);
          ao1 = Math.max(ao1, 2);
          ao2 = Math.max(ao2, 2);
          ao3 = Math.max(ao3, 2);
        }
        // Long baked shadows (W11): higher terrain toward the sun azimuth
        // (+x/+z in grid space) shades this face for its whole quad.
        for (const d of [3, 6, 10, 15]) {
          const sx = lx + Math.round(d * 0.77);
          const sy = ly + Math.round(d * 0.63);
          if (sx < -1 || sy < -1 || sx > CHUNK_SIZE || sy > CHUNK_SIZE) continue;
          if (heights[(sy + 1) * PAD_SIZE + (sx + 1)] > h + d * 1.15) {
            ao0 = 0;
            ao1 = 0;
            ao2 = 0;
            ao3 = 0;
            break;
          }
        }
      }
      // Road tops stay uniformly lit so elevation-level steps do not band
      // across the ribbon as alternating AO stripes.
      if ((flags[pIdx] & FLAG_ROAD) !== 0) {
        ao0 = 3;
        ao1 = 3;
        ao2 = 3;
        ao3 = 3;
      }
      const aoByte = ao0 | (ao1 << 2) | (ao2 << 4) | (ao3 << 6);
      topH[cIdx] = h;
      topM[cIdx] = m;
      topBoost[cIdx] = boost;
      topAoPack[cIdx] = aoByte;
      // Uniform AO (all 3) merges across wide flat roads; varying AO merges only when identical
      topKey[cIdx] = (h << 17) | (m << 9) | (boost << 8) | aoByte;
    }
  }

  // Pass 1: Greedy merge top faces (+Y)
  for (let gy = 0; gy < gridDim; gy += 1) {
    for (let gx = 0; gx < gridDim; gx += 1) {
      const startIdx = gy * gridDim + gx;
      if (visited[startIdx]) continue;
      const key = topKey[startIdx];
      if (key < 0) continue;

      let w = 1;
      while (gx + w < gridDim) {
        const nextIdx = gy * gridDim + (gx + w);
        if (visited[nextIdx] || topKey[nextIdx] !== key) break;
        w += 1;
      }

      let hSpan = 1;
      outer: while (gy + hSpan < gridDim) {
        const rowOff = (gy + hSpan) * gridDim;
        for (let dx = 0; dx < w; dx += 1) {
          const idx = rowOff + gx + dx;
          if (visited[idx] || topKey[idx] !== key) break outer;
        }
        hSpan += 1;
      }

      for (let dy = 0; dy < hSpan; dy += 1) {
        const rowOff = (gy + dy) * gridDim;
        for (let dx = 0; dx < w; dx += 1) {
          visited[rowOff + gx + dx] = 1;
        }
      }

      const lx0 = gx * step;
      const ly0 = gy * step;
      const lx1 = Math.min(maxLocalX, (gx + w) * step);
      const ly1 = Math.min(maxLocalY, (gy + hSpan) * step);
      const lz = topH[startIdx];
      const mat = topM[startIdx];
      const boost = topBoost[startIdx] === 1;
      const aoByte = topAoPack[startIdx];
      const ao0 = aoByte & 3;
      const ao1 = (aoByte >> 2) & 3;
      const ao2 = (aoByte >> 4) & 3;
      const ao3 = (aoByte >> 6) & 3;

      const tint = input.deckLevels
        ? worldAreaTint(input.colsX, input.colsY, input.chunkX * CHUNK_SIZE + lx0, input.chunkY * CHUNK_SIZE + ly0, mat)
        : undefined;
      const v0 = pushVertex(lx0, ly0, lz, 0, ao0, mat, boost, tint);
      const v1 = pushVertex(lx1, ly0, lz, 0, ao1, mat, boost, tint);
      const v2 = pushVertex(lx1, ly1, lz, 0, ao2, mat, boost, tint);
      const v3 = pushVertex(lx0, ly1, lz, 0, ao3, mat, boost, tint);
      pushQuad(v0, v1, v2, v3, ao0 + ao2 < ao1 + ao3);
    }
  }

  // Pass 2: Greedy-merged vertical skirts where a column is higher than its cardinal neighbor
  // Horizontal sweeps for +Z / -Z faces
  for (let gy = 0; gy < gridDim; gy += 1) {
    const ly = gy * step;
    if (ly >= maxLocalY) break;
    const rowOff = (ly + 1) * PAD_SIZE + 1;
    for (const dir of [-1, 1] as const) {
      const normalIdx = dir === 1 ? 3 : 4;
      const faceLy = dir === 1 ? Math.min(maxLocalY, ly + step) : ly;
      const nbDelta = dir * step * PAD_SIZE;
      let gx = 0;
      while (gx < gridDim) {
        const lx = gx * step;
        if (lx >= maxLocalX) break;
        const pIdx = rowOff + lx;
        const myH = heights[pIdx];
        const myM = materials[pIdx];
        const nbH = heights[pIdx + nbDelta];
        // Skirts facing a coarse hill cell are drawn by the hill pass instead
        const nbDrawn = hillStep === 0 || drawnByVoxelPass(lx, ly + dir * step, materials[pIdx + nbDelta], flags[pIdx + nbDelta]);
        if (myM === MAT_AIR || myH <= nbH || !drawnByVoxelPass(lx, ly, myM, flags[pIdx]) || !nbDrawn) {
          gx += 1;
          continue;
        }
        let span = 1;
        while (gx + span < gridDim) {
          const nlx = (gx + span) * step;
          if (nlx >= maxLocalX) break;
          const npIdx = rowOff + nlx;
          if (heights[npIdx] !== myH || materials[npIdx] !== myM || heights[npIdx + nbDelta] !== nbH) break;
          if (hillStep > 0 && !drawnByVoxelPass(nlx, ly + dir * step, materials[npIdx + nbDelta], flags[npIdx + nbDelta])) break;
          span += 1;
        }
        const lx0 = lx;
        const lx1 = Math.min(maxLocalX, (gx + span) * step);
        // Gentle bottom-edge AO (2 of 3): a hard crease here read as a dark
        // contour line along every terrace foot.
        const botAo = 2;
        const topAo = 3;
        const v0 = pushVertex(lx0, faceLy, myH, normalIdx, topAo, myM, false);
        const v1 = pushVertex(lx1, faceLy, myH, normalIdx, topAo, myM, false);
        const v2 = pushVertex(lx1, faceLy, nbH, normalIdx, botAo, myM, false);
        const v3 = pushVertex(lx0, faceLy, nbH, normalIdx, botAo, myM, false);
        if (dir === 1) {
          pushQuad(v0, v1, v2, v3, false);
        } else {
          // Reverse winding for -Z
          ensureIndices(6);
          indices[idxCount++] = v0;
          indices[idxCount++] = v1;
          indices[idxCount++] = v2;
          indices[idxCount++] = v0;
          indices[idxCount++] = v2;
          indices[idxCount++] = v3;
        }
        gx += span;
      }
    }
  }

  // Vertical sweeps for +X / -X faces
  for (let gx = 0; gx < gridDim; gx += 1) {
    const lx = gx * step;
    if (lx >= maxLocalX) break;
    for (const dir of [-1, 1] as const) {
      const normalIdx = dir === 1 ? 1 : 2;
      const faceLx = dir === 1 ? Math.min(maxLocalX, lx + step) : lx;
      const nbDelta = dir * step;
      let gy = 0;
      while (gy < gridDim) {
        const ly = gy * step;
        if (ly >= maxLocalY) break;
        const pIdx = (ly + 1) * PAD_SIZE + (lx + 1);
        const myH = heights[pIdx];
        const myM = materials[pIdx];
        const nbH = heights[pIdx + nbDelta];
        const nbDrawn = hillStep === 0 || drawnByVoxelPass(lx + dir * step, ly, materials[pIdx + nbDelta], flags[pIdx + nbDelta]);
        if (myM === MAT_AIR || myH <= nbH || !drawnByVoxelPass(lx, ly, myM, flags[pIdx]) || !nbDrawn) {
          gy += 1;
          continue;
        }
        let span = 1;
        while (gy + span < gridDim) {
          const nly = (gy + span) * step;
          if (nly >= maxLocalY) break;
          const npIdx = (nly + 1) * PAD_SIZE + (lx + 1);
          if (heights[npIdx] !== myH || materials[npIdx] !== myM || heights[npIdx + nbDelta] !== nbH) break;
          if (hillStep > 0 && !drawnByVoxelPass(lx + dir * step, nly, materials[npIdx + nbDelta], flags[npIdx + nbDelta])) break;
          span += 1;
        }
        const ly0 = ly;
        const ly1 = Math.min(maxLocalY, (gy + span) * step);
        const botAo = 2;
        const topAo = 3;
        const v0 = pushVertex(faceLx, ly0, myH, normalIdx, topAo, myM, false);
        const v1 = pushVertex(faceLx, ly1, myH, normalIdx, topAo, myM, false);
        const v2 = pushVertex(faceLx, ly1, nbH, normalIdx, botAo, myM, false);
        const v3 = pushVertex(faceLx, ly0, nbH, normalIdx, botAo, myM, false);
        if (dir === -1) {
          pushQuad(v0, v1, v2, v3, false);
        } else {
          // Reverse winding for +X
          ensureIndices(6);
          indices[idxCount++] = v0;
          indices[idxCount++] = v1;
          indices[idxCount++] = v2;
          indices[idxCount++] = v0;
          indices[idxCount++] = v2;
          indices[idxCount++] = v3;
        }
        gy += span;
      }
    }
  }

  // DeckLayer pass (W7): elevated slabs where deckLevels rise above the
  // heightfield — top face, side skirts down to the neighbor surface, a
  // +2-level rail lip on slab edge columns, and support pillars on
  // FLAG_DECK_PILLAR columns. Per-column (no greedy merge) by design:
  // deck footprints are a small fraction of the world.
  if (input.deckLevels) {
    const deckLevels = input.deckLevels;
    const deckBotAo = input.lod === 0 ? 1 : 2;
    const emitDeckSkirt = (
      face: '+x' | '-x' | '+z' | '-z',
      fixed: number,
      a0: number,
      a1: number,
      hi: number,
      lo: number,
      mat: number,
    ) => {
      if (hi <= lo) return;
      let v0: number, v1: number, v2: number, v3: number;
      if (face === '+z' || face === '-z') {
        const nrm = face === '+z' ? 3 : 4;
        v0 = pushVertex(a0, fixed, hi, nrm, 3, mat, false);
        v1 = pushVertex(a1, fixed, hi, nrm, 3, mat, false);
        v2 = pushVertex(a1, fixed, lo, nrm, deckBotAo, mat, false);
        v3 = pushVertex(a0, fixed, lo, nrm, deckBotAo, mat, false);
        if (face === '+z') {
          pushQuad(v0, v1, v2, v3, false);
        } else {
          ensureIndices(6);
          indices[idxCount++] = v0; indices[idxCount++] = v1; indices[idxCount++] = v2;
          indices[idxCount++] = v0; indices[idxCount++] = v2; indices[idxCount++] = v3;
        }
      } else {
        const nrm = face === '+x' ? 1 : 2;
        v0 = pushVertex(fixed, a0, hi, nrm, 3, mat, false);
        v1 = pushVertex(fixed, a1, hi, nrm, 3, mat, false);
        v2 = pushVertex(fixed, a1, lo, nrm, deckBotAo, mat, false);
        v3 = pushVertex(fixed, a0, lo, nrm, deckBotAo, mat, false);
        if (face === '-x') {
          pushQuad(v0, v1, v2, v3, false);
        } else {
          ensureIndices(6);
          indices[idxCount++] = v0; indices[idxCount++] = v1; indices[idxCount++] = v2;
          indices[idxCount++] = v0; indices[idxCount++] = v2; indices[idxCount++] = v3;
        }
      }
    };
    const topLevelAt = (pIdx: number): number => {
      const deck = deckLevels[pIdx];
      const ground = heights[pIdx];
      if (deck <= ground) return ground;
      const isEdge =
        deckLevels[pIdx - 1] === 0 || deckLevels[pIdx + 1] === 0 ||
        deckLevels[pIdx - PAD_SIZE] === 0 || deckLevels[pIdx + PAD_SIZE] === 0;
      return isEdge ? Math.min(255, deck + (input.deckLipLevels ?? 2)) : deck;
    };
    for (let gy = 0; gy < gridDim; gy += 1) {
      const ly = gy * step;
      if (ly >= maxLocalY) break;
      const rowOff = (ly + 1) * PAD_SIZE + 1;
      for (let gx = 0; gx < gridDim; gx += 1) {
        const lx = gx * step;
        if (lx >= maxLocalX) break;
        const pIdx = rowOff + lx;
        const deck = deckLevels[pIdx];
        const groundH = heights[pIdx];
        if (deck === 0 || deck <= groundH) continue;
        if (!drawnByVoxelPass(lx, ly, materials[pIdx], flags[pIdx])) continue;
        const myTop = topLevelAt(pIdx);
        const lx1 = Math.min(maxLocalX, lx + step);
        const ly1 = Math.min(maxLocalY, ly + step);
        const isDeckEdge =
          deckLevels[pIdx - 1] === 0 || deckLevels[pIdx + 1] === 0 ||
          deckLevels[pIdx - PAD_SIZE] === 0 || deckLevels[pIdx + PAD_SIZE] === 0;
        const deckTopMat = isDeckEdge ? MAT_DECK : MAT_ASPHALT;
        const tv0 = pushVertex(lx, ly, myTop, 0, 3, deckTopMat, false);
        const tv1 = pushVertex(lx1, ly, myTop, 0, 3, deckTopMat, false);
        const tv2 = pushVertex(lx1, ly1, myTop, 0, 3, deckTopMat, false);
        const tv3 = pushVertex(lx, ly1, myTop, 0, 3, deckTopMat, false);
        pushQuad(tv0, tv1, tv2, tv3, false);
        // Underside (-Y) of the elevated bridge slab so it is solid when viewed from below.
        const slabBot = Math.max(groundH, deck - 6);
        if (slabBot > groundH) {
          const bv0 = pushVertex(lx, ly, slabBot, 5, 1, MAT_CONCRETE, false);
          const bv1 = pushVertex(lx1, ly, slabBot, 5, 1, MAT_CONCRETE, false);
          const bv2 = pushVertex(lx1, ly1, slabBot, 5, 1, MAT_CONCRETE, false);
          const bv3 = pushVertex(lx, ly1, slabBot, 5, 1, MAT_CONCRETE, false);
          ensureIndices(6);
          indices[idxCount++] = bv0; indices[idxCount++] = bv1; indices[idxCount++] = bv2;
          indices[idxCount++] = bv0; indices[idxCount++] = bv2; indices[idxCount++] = bv3;
        }
        // Skirts toward each neighbor whose surface top is lower.
        // Next to open air (neighbor has no deck), drop only the slab thickness
        // (6 levels = 3 wu) so space under bridges stays open; only FLAG_DECK_PILLAR
        // columns extend down to the ground/seafloor.
        const edgeLo = (nIdx: number): number => {
          if (deckLevels[nIdx] === 0) return slabBot;
          return Math.max(slabBot, topLevelAt(nIdx));
        };
        if (myTop > topLevelAt(pIdx - 1)) emitDeckSkirt('-x', lx, ly, ly1, myTop, edgeLo(pIdx - 1), MAT_DECK);
        if (myTop > topLevelAt(pIdx + 1)) emitDeckSkirt('+x', lx1, ly, ly1, myTop, edgeLo(pIdx + 1), MAT_DECK);
        if (myTop > topLevelAt(pIdx - PAD_SIZE)) emitDeckSkirt('-z', ly, lx, lx1, myTop, edgeLo(pIdx - PAD_SIZE), MAT_DECK);
        if (myTop > topLevelAt(pIdx + PAD_SIZE)) emitDeckSkirt('+z', ly1, lx, lx1, myTop, edgeLo(pIdx + PAD_SIZE), MAT_DECK);
        // Support pillar box under flagged columns.
        if ((flags[pIdx] & FLAG_DECK_PILLAR) !== 0 && deck > groundH + (input.cubePalette ? 1 : 4)) {
          emitDeckSkirt('-x', lx, ly, ly1, deck, groundH, MAT_CONCRETE);
          emitDeckSkirt('+x', lx1, ly, ly1, deck, groundH, MAT_CONCRETE);
          emitDeckSkirt('-z', ly, lx, lx1, deck, groundH, MAT_CONCRETE);
          emitDeckSkirt('+z', ly1, lx, lx1, deck, groundH, MAT_CONCRETE);
        }
      }
    }
  }

  // Pass 2b: Coarse voxel hills. Pure offroad cells (no crisp/air column) are
  // meshed as single large blocks: hillStepCols wide, heights quantized to
  // hillStepLevels. Mixed cells stay on the fine pass above; the boundary
  // between them gets per-column segmented skirts from this side, while the
  // fine pass skips its own skirts facing hill cells (see nbDrawn checks).
  if (hillStep > 0 && hillLevels > 0) {
    const at = (lx: number, ly: number): number => (ly + 1) * PAD_SIZE + (lx + 1);
    const quantize = (level: number): number => Math.max(0, Math.min(255, Math.round(level / hillLevels) * hillLevels));
    const quantizeWith = (levels: number, level: number): number =>
      Math.max(0, Math.min(255, Math.round(level / Math.max(1, levels)) * Math.max(1, levels)));
    // Hill risers get no AO gradient: a dark bottom edge on every terrace
    // is what read as dense contour lines from a distance.
    const botAo = 3;

    const emitSkirt = (face: '+x' | '-x' | '+z' | '-z', fixed: number, a0: number, a1: number, hi: number, lo: number, mat: number) => {
      if (hi <= lo) return;
      let v0: number, v1: number, v2: number, v3: number;
      if (face === '+z' || face === '-z') {
        const n = face === '+z' ? 3 : 4;
        v0 = pushVertex(a0, fixed, hi, n, 3, mat, false);
        v1 = pushVertex(a1, fixed, hi, n, 3, mat, false);
        v2 = pushVertex(a1, fixed, lo, n, botAo, mat, false);
        v3 = pushVertex(a0, fixed, lo, n, botAo, mat, false);
        if (face === '+z') {
          pushQuad(v0, v1, v2, v3, false);
        } else {
          ensureIndices(6);
          indices[idxCount++] = v0; indices[idxCount++] = v1; indices[idxCount++] = v2;
          indices[idxCount++] = v0; indices[idxCount++] = v2; indices[idxCount++] = v3;
        }
      } else {
        const n = face === '+x' ? 1 : 2;
        v0 = pushVertex(fixed, a0, hi, n, 3, mat, false);
        v1 = pushVertex(fixed, a1, hi, n, 3, mat, false);
        v2 = pushVertex(fixed, a1, lo, n, botAo, mat, false);
        v3 = pushVertex(fixed, a0, lo, n, botAo, mat, false);
        if (face === '-x') {
          pushQuad(v0, v1, v2, v3, false);
        } else {
          ensureIndices(6);
          indices[idxCount++] = v0; indices[idxCount++] = v1; indices[idxCount++] = v2;
          indices[idxCount++] = v0; indices[idxCount++] = v2; indices[idxCount++] = v3;
        }
      }
    };

    const rangePure = (x0: number, y0: number, x1: number, y1: number): boolean => {
      for (let cy = y0; cy < y1; cy += 1) {
        for (let cx = x0; cx < x1; cx += 1) {
          const pIdx = at(cx, cy);
          const m = materials[pIdx];
          if (m === MAT_AIR || isCrispColumn(m, flags[pIdx])) return false;
        }
      }
      return true;
    };

    // Skirt between this cell top and a neighbor whose top varies per column
    // (mixed fine-pass cell): one segment per column along the shared edge.
    const emitSegmentedSkirt = (
      fixed: number,
      from: number,
      to: number,
      top: number,
      topMat: number,
      neighborHeights: (i: number) => number,
      neighborMats: (i: number) => number,
      posFace: '+x' | '-x' | '+z' | '-z',
      negFace: '+x' | '-x' | '+z' | '-z',
    ) => {
      for (let i = from; i < to; i += 1) {
        const hn = neighborHeights(i);
        if (hn === top) continue;
        const hi = Math.max(top, hn);
        const lo = Math.min(top, hn);
        emitSkirt(top > hn ? negFace : posFace, fixed, i, i + 1, hi, lo, hn > top ? neighborMats(i) : topMat);
      }
    };

    for (let y0 = 0; y0 < maxLocalY; y0 += hillStep) {
      const y1 = Math.min(maxLocalY, y0 + hillStep);
      for (let x0 = 0; x0 < maxLocalX; x0 += hillStep) {
        const x1 = Math.min(maxLocalX, x0 + hillStep);
        if (!rangePure(x0, y0, x1, y1)) continue;

        const top = quantize(heights[at(x0, y0)]);
        const mat = materials[at(x0, y0)];
        const tv0 = pushVertex(x0, y0, top, 0, 3, mat, false);
        const tv1 = pushVertex(x1, y0, top, 0, 3, mat, false);
        const tv2 = pushVertex(x1, y1, top, 0, 3, mat, false);
        const tv3 = pushVertex(x0, y1, top, 0, 3, mat, false);
        pushQuad(tv0, tv1, tv2, tv3, false);

        // East edge (+X side)
        if (x1 < maxLocalX) {
          const nx1 = Math.min(maxLocalX, x1 + hillStep);
          if (rangePure(x1, y0, nx1, y1)) {
            const nbTop = quantize(heights[at(x1, y0)]);
            if (nbTop !== top) {
              emitSkirt(top > nbTop ? '+x' : '-x', x1, y0, y1, Math.max(top, nbTop), Math.min(top, nbTop), top > nbTop ? mat : materials[at(x1, y0)]);
            }
          } else {
            emitSegmentedSkirt(x1, y0, y1, top, mat, (cy) => heights[at(x1, cy)], (cy) => materials[at(x1, cy)], '-x', '+x');
          }
        } else if (input.chunkX * CHUNK_SIZE + maxLocalX < input.colsX) {
          // Chunk border: neighbor cell sample column lives in the padded window
          let borderMixed = false;
          for (let cy = y0; cy < y1; cy += 1) {
            const pIdx = at(x1, cy);
            if (materials[pIdx] === MAT_AIR || isCrispColumn(materials[pIdx], flags[pIdx])) { borderMixed = true; break; }
          }
          if (!borderMixed) {
            const nbTop = quantizeWith(input.borderHillLevels?.east ?? hillLevels, heights[at(x1, y0)]);
            if (nbTop !== top) {
              emitSkirt(top > nbTop ? '+x' : '-x', x1, y0, y1, Math.max(top, nbTop), Math.min(top, nbTop), top > nbTop ? mat : materials[at(x1, y0)]);
            }
          } else {
            emitSegmentedSkirt(x1, y0, y1, top, mat, (cy) => heights[at(x1, cy)], (cy) => materials[at(x1, cy)], '-x', '+x');
          }
        }

        // West edge: only against a mixed neighbor (pure neighbors emit from their east side)
        const westMixed = x0 > 0
          ? !rangePure(Math.max(0, x0 - hillStep), y0, x0, y1)
          : input.chunkX > 0 && (() => {
              for (let cy = y0; cy < y1; cy += 1) {
                const pIdx = at(-1, cy);
                if (materials[pIdx] === MAT_AIR || isCrispColumn(materials[pIdx], flags[pIdx])) return true;
              }
              return false;
            })();
        if (westMixed) {
          // Neighbor is west of this cell: passing negFace as the "top wins" face
          emitSegmentedSkirt(x0, y0, y1, top, mat, (cy) => heights[at(x0 - 1, cy)], (cy) => materials[at(x0 - 1, cy)], '+x', '-x');
        }

        // South edge (+Z side), mirror of east
        if (y1 < maxLocalY) {
          const ny1 = Math.min(maxLocalY, y1 + hillStep);
          if (rangePure(x0, y1, x1, ny1)) {
            const nbTop = quantize(heights[at(x0, y1)]);
            if (nbTop !== top) {
              emitSkirt(top > nbTop ? '+z' : '-z', y1, x0, x1, Math.max(top, nbTop), Math.min(top, nbTop), top > nbTop ? mat : materials[at(x0, y1)]);
            }
          } else {
            emitSegmentedSkirt(y1, x0, x1, top, mat, (cx) => heights[at(cx, y1)], (cx) => materials[at(cx, y1)], '-z', '+z');
          }
        } else if (input.chunkY * CHUNK_SIZE + maxLocalY < input.colsY) {
          let borderMixed = false;
          for (let cx = x0; cx < x1; cx += 1) {
            const pIdx = at(cx, y1);
            if (materials[pIdx] === MAT_AIR || isCrispColumn(materials[pIdx], flags[pIdx])) { borderMixed = true; break; }
          }
          if (!borderMixed) {
            const nbTop = quantizeWith(input.borderHillLevels?.south ?? hillLevels, heights[at(x0, y1)]);
            if (nbTop !== top) {
              emitSkirt(top > nbTop ? '+z' : '-z', y1, x0, x1, Math.max(top, nbTop), Math.min(top, nbTop), top > nbTop ? mat : materials[at(x0, y1)]);
            }
          } else {
            emitSegmentedSkirt(y1, x0, x1, top, mat, (cx) => heights[at(cx, y1)], (cx) => materials[at(cx, y1)], '-z', '+z');
          }
        }

        // North edge against a mixed neighbor
        const northMixed = y0 > 0
          ? !rangePure(x0, Math.max(0, y0 - hillStep), x1, y0)
          : input.chunkY > 0 && (() => {
              for (let cx = x0; cx < x1; cx += 1) {
                const pIdx = at(cx, -1);
                if (materials[pIdx] === MAT_AIR || isCrispColumn(materials[pIdx], flags[pIdx])) return true;
              }
              return false;
            })();
        if (northMixed) {
          emitSegmentedSkirt(y0, x0, x1, top, mat, (cx) => heights[at(cx, y0 - 1)], (cx) => materials[at(cx, y0 - 1)], '+z', '-z');
        }
      }
    }
  }

  // Pass 3: Sparse 3D overlay blocks (bridges, stacked walls, editor blocks)
  if (input.overlays && input.overlays.length > 0 && input.lod === 0) {
    for (const blk of input.overlays) {
      if (blk.material === MAT_AIR) continue;
      const x0 = blk.lx;
      const y0 = blk.ly;
      const x1 = x0 + 1;
      const y1 = y0 + 1;
      const z0 = blk.zLevel;
      const z1 = Math.min(255, blk.zLevel + blk.heightLevels);
      const m = blk.material;

      // Top (+Y)
      const tv0 = pushVertex(x0, y0, z1, 0, 3, m, false);
      const tv1 = pushVertex(x1, y0, z1, 0, 3, m, false);
      const tv2 = pushVertex(x1, y1, z1, 0, 3, m, false);
      const tv3 = pushVertex(x0, y1, z1, 0, 3, m, false);
      pushQuad(tv0, tv1, tv2, tv3, false);

      // +Z
      const pz0 = pushVertex(x0, y1, z1, 3, 3, m, false);
      const pz1 = pushVertex(x1, y1, z1, 3, 3, m, false);
      const pz2 = pushVertex(x1, y1, z0, 3, 2, m, false);
      const pz3 = pushVertex(x0, y1, z0, 3, 2, m, false);
      pushQuad(pz0, pz1, pz2, pz3, false);

      // -Z
      const nz0 = pushVertex(x0, y0, z1, 4, 3, m, false);
      const nz1 = pushVertex(x1, y0, z1, 4, 3, m, false);
      const nz2 = pushVertex(x1, y0, z0, 4, 2, m, false);
      const nz3 = pushVertex(x0, y0, z0, 4, 2, m, false);
      ensureIndices(6);
      indices[idxCount++] = nz0;
      indices[idxCount++] = nz1;
      indices[idxCount++] = nz2;
      indices[idxCount++] = nz0;
      indices[idxCount++] = nz2;
      indices[idxCount++] = nz3;

      // +X
      const px0 = pushVertex(x1, y0, z1, 1, 3, m, false);
      const px1 = pushVertex(x1, y1, z1, 1, 3, m, false);
      const px2 = pushVertex(x1, y1, z0, 1, 2, m, false);
      const px3 = pushVertex(x1, y0, z0, 1, 2, m, false);
      ensureIndices(6);
      indices[idxCount++] = px0;
      indices[idxCount++] = px1;
      indices[idxCount++] = px2;
      indices[idxCount++] = px0;
      indices[idxCount++] = px2;
      indices[idxCount++] = px3;

      // -X
      const nx0 = pushVertex(x0, y0, z1, 2, 3, m, false);
      const nx1 = pushVertex(x0, y1, z1, 2, 3, m, false);
      const nx2 = pushVertex(x0, y1, z0, 2, 2, m, false);
      const nx3 = pushVertex(x0, y0, z0, 2, 2, m, false);
      pushQuad(nx0, nx1, nx2, nx3, false);
    }
  }

  const finalVerts = verts.slice(0, vertCount * VERTEX_STRIDE_BYTES);
  const finalIndices =
    vertCount <= 65535 ? new Uint16Array(indices.subarray(0, idxCount)) : indices.slice(0, idxCount);

  return {
    chunkX: input.chunkX,
    chunkY: input.chunkY,
    lod: input.lod,
    vertices: finalVerts,
    indices: finalIndices,
    vertexCount: vertCount,
    indexCount: idxCount,
  };
}

