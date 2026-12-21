import type { VoxelScale } from '../voxel/constants';
import type { SparseOverlayBlock, VoxelPropPlacement } from '../voxel/grid';
import { voxelizeWorldPackage, type WorldMasks } from './voxelizeWorld';
import type { WorldPackage } from './worldPackage';
import type { WorldScaleProfile } from './worldScale';

export interface VoxelizeWorkerRequest {
  pkg: WorldPackage;
  masks: WorldMasks;
  profile: WorldScaleProfile;
  treeSeed?: [number, number, number][];
  propDensity?: number;
}

export type VoxelizeWorkerResponse =
  | { type: 'progress'; stage: string; fraction: number }
  | {
      type: 'done';
      colsX: number;
      colsY: number;
      worldWidth: number;
      worldHeight: number;
      scale: VoxelScale;
      heights: Uint8Array;
      materials: Uint8Array;
      flags: Uint8Array;
      deckLevels: Uint8Array;
      props: VoxelPropPlacement[];
      overlays: [number, SparseOverlayBlock[]][];
    }
  | { type: 'error'; message: string };

const ctx = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<VoxelizeWorkerRequest>) => void) | null;
  postMessage: (message: VoxelizeWorkerResponse, transfer?: Transferable[]) => void;
};

if (typeof ctx.postMessage === 'function' && !('Window' in globalThis)) {
  ctx.onmessage = (ev: MessageEvent<VoxelizeWorkerRequest>) => {
    const { pkg, masks, profile, treeSeed, propDensity } = ev.data;
    try {
      const grid = voxelizeWorldPackage(pkg, masks, {
        profile,
        treeSeed,
        propDensity,
        onProgress: (stage, fraction) => {
          ctx.postMessage({ type: 'progress', stage, fraction });
        },
      });
      ctx.postMessage(
        {
          type: 'done',
          colsX: grid.colsX,
          colsY: grid.colsY,
          worldWidth: grid.worldWidth,
          worldHeight: grid.worldHeight,
          scale: grid.scale,
          heights: grid.heights,
          materials: grid.materials,
          flags: grid.flags,
          deckLevels: grid.deckLevels,
          props: grid.props,
          overlays: Array.from(grid.overlays.entries()),
        },
        [
          grid.heights.buffer as ArrayBuffer,
          grid.materials.buffer as ArrayBuffer,
          grid.flags.buffer as ArrayBuffer,
          grid.deckLevels.buffer as ArrayBuffer,
        ],
      );
    } catch (error) {
      ctx.postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
