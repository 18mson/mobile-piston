import { MAT_AIR } from './materials';
import { VoxelGrid, type SparseOverlayBlock, type VoxelPropPlacement } from './grid';

const MAGIC = 0x4d505658; // 'MPVX'
const FORMAT_VERSION = 2; // v2 adds the deckLevels RLE block (W4); v1 buffers remain readable

/** Run-length encode a byte stream as [count (1..255), value] pairs. */
export function rleEncode(input: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length * 2);
  let outLen = 0;
  let i = 0;
  while (i < input.length) {
    const val = input[i];
    let run = 1;
    while (i + run < input.length && run < 255 && input[i + run] === val) {
      run += 1;
    }
    out[outLen++] = run;
    out[outLen++] = val;
    i += run;
  }
  return out.slice(0, outLen);
}

export function rleDecode(encoded: Uint8Array, expectedLength: number): Uint8Array {
  const out = new Uint8Array(expectedLength);
  let writeIdx = 0;
  for (let i = 0; i + 1 < encoded.length && writeIdx < expectedLength; i += 2) {
    const count = encoded[i];
    const value = encoded[i + 1];
    if (count === 1) {
      out[writeIdx++] = value;
      continue;
    }
    const end = Math.min(expectedLength, writeIdx + count);
    for (let k = writeIdx; k < end; k += 1) {
      out[k] = value;
    }
    writeIdx = end;
  }
  return out;
}

export interface SerializedVoxelMeta {
  overlays: Array<[number, SparseOverlayBlock[]]>;
  props: VoxelPropPlacement[];
}

/**
 * Encodes a `VoxelGrid` to a compact binary buffer using RLE compression on
 * heights, materials, and flags plus JSON metadata for sparse overlays and props.
 */
export function serializeVoxelGrid(grid: VoxelGrid): Uint8Array {
  const rleHeights = rleEncode(grid.heights);
  const rleMaterials = rleEncode(grid.materials);
  const rleFlags = rleEncode(grid.flags);
  const rleDeckLevels = rleEncode(grid.deckLevels);

  const meta: SerializedVoxelMeta = {
    overlays: [...grid.overlays.entries()],
    props: grid.props,
  };
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));

  // Header v2: magic(4) + version(4) + worldW(4) + worldH(4) + 5 lengths(20) = 36 bytes
  const headerSize = 36;
  const totalSize =
    headerSize +
    rleHeights.byteLength +
    rleMaterials.byteLength +
    rleFlags.byteLength +
    rleDeckLevels.byteLength +
    metaBytes.byteLength;
  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  view.setUint32(0, MAGIC, false);
  view.setUint32(4, FORMAT_VERSION, false);
  view.setUint32(8, grid.worldWidth, false);
  view.setUint32(12, grid.worldHeight, false);
  view.setUint32(16, rleHeights.byteLength, false);
  view.setUint32(20, rleMaterials.byteLength, false);
  view.setUint32(24, rleFlags.byteLength, false);
  view.setUint32(28, rleDeckLevels.byteLength, false);
  view.setUint32(32, metaBytes.byteLength, false);

  const out = new Uint8Array(buffer);
  let offset = headerSize;
  out.set(rleHeights, offset);
  offset += rleHeights.byteLength;
  out.set(rleMaterials, offset);
  offset += rleMaterials.byteLength;
  out.set(rleFlags, offset);
  offset += rleFlags.byteLength;
  out.set(rleDeckLevels, offset);
  offset += rleDeckLevels.byteLength;
  out.set(metaBytes, offset);
  return out;
}

export function deserializeVoxelGrid(bytes: Uint8Array): VoxelGrid {
  if (bytes.byteLength < 32) {
    throw new Error('Invalid voxel buffer: header too short');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, false);
  if (magic !== MAGIC) {
    throw new Error(`Invalid voxel magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint32(4, false);
  if (version !== 1 && version !== FORMAT_VERSION) {
    throw new Error(`Unsupported voxel format version: ${version}`);
  }

  const worldWidth = view.getUint32(8, false);
  const worldHeight = view.getUint32(12, false);
  const hLen = view.getUint32(16, false);
  const mLen = view.getUint32(20, false);
  const fLen = view.getUint32(24, false);
  const deckLen = version === 2 ? view.getUint32(28, false) : 0;
  const metaLen = view.getUint32(version === 2 ? 32 : 28, false);

  const grid = new VoxelGrid(worldWidth, worldHeight, 0, MAT_AIR);
  const totalCols = grid.colsX * grid.colsY;

  let offset = version === 2 ? 36 : 32;
  grid.heights.set(rleDecode(bytes.subarray(offset, offset + hLen), totalCols));
  offset += hLen;
  grid.materials.set(rleDecode(bytes.subarray(offset, offset + mLen), totalCols));
  offset += mLen;
  grid.flags.set(rleDecode(bytes.subarray(offset, offset + fLen), totalCols));
  offset += fLen;
  if (deckLen > 0) {
    grid.deckLevels.set(rleDecode(bytes.subarray(offset, offset + deckLen), totalCols));
    offset += deckLen;
  }

  if (metaLen > 0) {
    const metaJson = new TextDecoder().decode(bytes.subarray(offset, offset + metaLen));
    const meta = JSON.parse(metaJson) as SerializedVoxelMeta;
    for (const [chunkIdx, list] of meta.overlays ?? []) {
      grid.overlays.set(chunkIdx, list);
    }
    for (const prop of meta.props ?? []) {
      grid.addProp({
        kind: prop.kind,
        x: prop.x,
        y: prop.y,
        z: prop.z,
        yaw: prop.yaw,
        scale: prop.scale,
        radius: prop.radius,
        height: prop.height,
        destructible: prop.destructible,
        hp: prop.hp,
        material: prop.material,
        ...(prop.colorHex ? { colorHex: prop.colorHex } : {}),
      });
    }
  }

  grid.markAllDirty();
  return grid;
}
