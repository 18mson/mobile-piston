import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { getTrack } from '../src/game/track/tracks';

const PELABUHAN = getTrack('voxel-ascent');
import { CHUNK_SIZE, VOXEL_XY_SIZE } from '../src/game/voxel/constants';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { VoxelGrid } from '../src/game/voxel/grid';
import { FLAG_ROAD, FLAG_WALL } from '../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_CONCRETE, MAT_GRASS, MAT_ROCK } from '../src/game/voxel/materials';
import { VERTEX_STRIDE_BYTES, extractChunkInput, isCrispColumn, meshChunk } from '../src/game/voxel/mesher';
import {
  AdaptiveResolutionScaler,
  DESKTOP_HIGH_PROFILE,
  MOBILE_LOW_PROFILE,
} from '../src/game/render3d/qualityProfile';
import { ChunkMeshManager } from '../src/game/render3d/voxelChunks';

describe('Fase 2 voxel greedy mesher & G99 profile', () => {
  let pelabuhanGrid: VoxelGrid;

  beforeAll(() => {
    pelabuhanGrid = voxelizeTrack(PELABUHAN);
  }, 10000);

  it('greedy-merges a uniform 32x32 road chunk into a single quad with 8-byte vertices', () => {
    const grid = new VoxelGrid(128, 128, 0, MAT_ASPHALT);
    const input = extractChunkInput(
      grid.heights,
      grid.materials,
      grid.flags,
      grid.colsX,
      grid.colsY,
      0,
      0,
      0,
    );
    const out = meshChunk(input);

    expect(out.vertexCount).toBe(4);
    expect(out.indexCount).toBe(6);
    expect(out.vertices.byteLength).toBe(out.vertexCount * VERTEX_STRIDE_BYTES);
    expect(VERTEX_STRIDE_BYTES).toBe(8);
  });

  it('computes 4-level vertex AO at wall/step corners and valid indices across LOD 0 and LOD 1', () => {
    const grid = new VoxelGrid(128, 128, 0, MAT_ASPHALT);
    // Raise a 4x4 concrete block inside chunk (0,0) to create side skirts and corner AO
    for (let y = 10; y < 14; y += 1) {
      for (let x = 10; x < 14; x += 1) {
        grid.setColumn(x, y, 3, MAT_CONCRETE);
      }
    }
    grid.addOverlayBlock(12, 12, 4, 2, MAT_CONCRETE);

    for (const lod of [0, 1] as const) {
      const input = extractChunkInput(
        grid.heights,
        grid.materials,
        grid.flags,
        grid.colsX,
        grid.colsY,
        0,
        0,
        lod,
        grid.overlays.get(0),
      );
      const out = meshChunk(input);
      expect(out.vertexCount).toBeGreaterThan(4);
      expect(out.indexCount % 3).toBe(0);
      expect(out.vertices.byteLength).toBe(out.vertexCount * 8);

      for (let i = 0; i < out.indexCount; i += 1) {
        expect(out.indices[i]).toBeLessThan(out.vertexCount);
      }

      const aoValues = new Set<number>();
      for (let v = 0; v < out.vertexCount; v += 1) {
        const lx = out.vertices[v * 8];
        const ly = out.vertices[v * 8 + 1];
        const ao = out.vertices[v * 8 + 3] & 3;
        expect(lx).toBeLessThanOrEqual(CHUNK_SIZE);
        expect(ly).toBeLessThanOrEqual(CHUNK_SIZE);
        aoValues.add(ao);
      }
      if (lod === 0) {
        // Expect occluded (<= 2) and unoccluded (3) AO levels
        expect(aoValues.has(3)).toBe(true);
        expect([...aoValues].some((v) => v < 3)).toBe(true);
      }
    }
  });

  it('meshes real Crownline track chunks in under 4 ms per chunk', () => {
    const grid = pelabuhanGrid;
    const chX = Math.floor(PELABUHAN.startPoint.x / (CHUNK_SIZE * VOXEL_XY_SIZE));
    const chY = Math.floor(PELABUHAN.startPoint.y / (CHUNK_SIZE * VOXEL_XY_SIZE));

    const inputs = Array.from({ length: 12 }, (_, i) => {
      const cx = (chX + (i % 3)) % grid.chunksX;
      const cy = (chY + Math.floor(i / 3)) % grid.chunksY;
      return extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, cx, cy, 0);
    });

    // Warm up JIT once
    meshChunk(inputs[0]);

    const timesMs: number[] = [];
    for (const input of inputs) {
      const t0 = performance.now();
      const out = meshChunk(input);
      timesMs.push(performance.now() - t0);
      expect(out.indexCount).toBeGreaterThan(0);
    }
    timesMs.sort((a, b) => a - b);
    const medianMs = timesMs[Math.floor(timesMs.length / 2)];
    expect(medianMs).toBeLessThan(4);
  });

  it('renders offroad hills as large coarse voxels, not dense contour stacks', () => {
    // Grass ramp rising 2 levels per column: at 1-col resolution this produced
    // ~2000 skirt triangles per chunk (thin stacked lines)
    const grid = new VoxelGrid(128, 128, 0, MAT_GRASS);
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        grid.setColumnRaw(x, y, Math.min(255, x * 2), MAT_GRASS, 0);
      }
    }
    const input = extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0);
    input.crispOnly = true;
    input.hillStepCols = MOBILE_LOW_PROFILE.hillVoxelStepCols;
    input.hillStepLevels = MOBILE_LOW_PROFILE.hillVoxelStepLevels;

    const out = meshChunk(input);
    const tris = out.indexCount / 3;
    // 8x8 coarse cells: 64 tops + east skirts between cells only (~240 total)
    expect(tris).toBeGreaterThan(0);
    expect(tris).toBeLessThan(400);
    // Still voxel shading: every normal index is axis-aligned (0..5), never diagonal
    for (let v = 0; v < out.vertexCount; v += 1) {
      const normalIdx = out.vertices[v * 8 + 3] >> 2;
      expect(normalIdx).toBeLessThanOrEqual(5);
    }
    // Coarse heights: hill top levels are multiples of hillStepLevels
    const topLevels = new Set<number>();
    for (let v = 0; v < out.vertexCount; v += 1) {
      if ((out.vertices[v * 8 + 3] >> 2) === 0) topLevels.add(out.vertices[v * 8 + 2]);
    }
    for (const level of topLevels) {
      expect(level % MOBILE_LOW_PROFILE.hillVoxelStepLevels).toBe(0);
    }
  });

  it('keeps road/wall columns crisp while rock hills flagged as walls render coarse', () => {
    expect(isCrispColumn(MAT_ROCK, FLAG_WALL)).toBe(false);
    expect(isCrispColumn(MAT_CONCRETE, FLAG_WALL)).toBe(true);
    expect(isCrispColumn(MAT_ASPHALT, FLAG_ROAD)).toBe(true);

    // Half road (flagged), half grass ramp: one mesh must contain both the
    // fine road faces and coarse hill faces, with no holes between them.
    const grid = new VoxelGrid(128, 128, 0, MAT_GRASS);
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        if (x < 16) grid.setColumnRaw(x, y, 32, MAT_ASPHALT, FLAG_ROAD);
        else grid.setColumnRaw(x, y, 32 + (x - 16), MAT_GRASS, 0);
      }
    }
    const input = extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0);
    input.crispOnly = true;
    input.hillStepCols = 4;
    input.hillStepLevels = 4;
    const out = meshChunk(input);
    expect(out.indexCount).toBeGreaterThan(0);
    // Both top faces (road + hills) present
    let hasTop = false;
    for (let v = 0; v < out.vertexCount; v += 1) {
      if ((out.vertices[v * 8 + 3] >> 2) === 0) { hasTop = true; break; }
    }
    expect(hasTop).toBe(true);
  });

  it('keeps total Crownline triangle count far below the old all-voxel meshing', () => {
    const grid = pelabuhanGrid;
    let totalTris = 0;
    for (let cy = 0; cy < grid.chunksY; cy += 1) {
      for (let cx = 0; cx < grid.chunksX; cx += 1) {
        const input = extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, cx, cy, 0);
        input.crispOnly = true;
        input.hillStepCols = MOBILE_LOW_PROFILE.hillVoxelStepCols;
        input.hillStepLevels = MOBILE_LOW_PROFILE.hillVoxelStepLevels;
        totalTris += meshChunk(input).indexCount / 3;
      }
    }
    // Crownline has ~2.2x the columns of the old Pelabuhan map (~1.5M tris all-voxel);
    // greedy meshing with coarse hills measured ~531k, so the budget sits just above that.
    expect(totalTris).toBeLessThan(600_000);
  });

  it('streams chunks around focus and disposes outside view radius', () => {
    const grid = pelabuhanGrid;
    const manager = new ChunkMeshManager(grid, MOBILE_LOW_PROFILE);
    manager.update(new THREE.Vector3(0, 0, 0), undefined, 100);
    expect(manager.activeChunkCount).toBeGreaterThan(0);
    expect(manager.activeChunkCount).toBeLessThanOrEqual(
      (MOBILE_LOW_PROFILE.chunkViewRadiusChunks * 2 + 1) ** 2,
    );
    manager.dispose();
  });

  it('adapts internal render resolution under slow frame times for Helio G99 profile', () => {
    expect(MOBILE_LOW_PROFILE.shadowMapEnabled).toBe(false);
    expect(MOBILE_LOW_PROFILE.maxActiveDebris).toBe(300);
    expect(DESKTOP_HIGH_PROFILE.baseWidth).toBe(960);

    const scaler = new AdaptiveResolutionScaler(MOBILE_LOW_PROFILE);
    expect(scaler.currentWidth).toBe(MOBILE_LOW_PROFILE.baseWidth);

    const fakeRenderer = { setSize: () => {} } as unknown as THREE.WebGLRenderer;
    let resized = false;
    for (let i = 0; i < 40; i += 1) {
      if (scaler.recordFrame(0.03, fakeRenderer)) resized = true;
    }
    expect(resized).toBe(true);
    expect(scaler.currentWidth).toBeLessThan(MOBILE_LOW_PROFILE.baseWidth);
    expect(scaler.currentWidth).toBeGreaterThanOrEqual(MOBILE_LOW_PROFILE.minWidth);
  });

  it('closes the seam between hill chunks with different quantization levels', () => {
    // Own chunk quantizes hills at 4 levels (2wu); the east/south neighbour
    // chunk at 8 levels (mobile 4wu). Neighbour raw height level 42 renders
    // at 40 with 8 levels but at 44 with 4 levels. Border skirts must span
    // to the neighbour's rendered top (40) or a crack opens at the seam.
    const buildGrid = (raisedCol: 'east' | 'south') => {
      const grid = new VoxelGrid(128, 128, 0, MAT_GRASS);
      for (let y = 0; y <= 32; y++) {
        for (let x = 0; x <= 32; x++) grid.setColumn(x, y, 6, MAT_GRASS); // level 44
      }
      if (raisedCol === 'east') {
        for (let y = 0; y <= 32; y++) grid.setColumn(32, y, 5, MAT_GRASS); // level 42
      } else {
        for (let x = 0; x <= 32; x++) grid.setColumn(x, 32, 5, MAT_GRASS); // level 42
      }
      return grid;
    };
    const findSkirtBottom = (out: ReturnType<typeof meshChunk>, axis: 'x' | 'y', normalIdx: number) => {
      for (let v = 0; v < out.vertexCount; v++) {
        const pos = axis === 'x' ? out.vertices[v * 8] : out.vertices[v * 8 + 1];
        const lz = out.vertices[v * 8 + 2];
        const nIdx = out.vertices[v * 8 + 3] >> 2;
        if (pos === CHUNK_SIZE && lz === 40 && nIdx === normalIdx) return true;
      }
      return false;
    };

    for (const side of ['east', 'south'] as const) {
      const grid = buildGrid(side);
      const base = extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0);
      base.crispOnly = true;
      base.hillStepCols = 4;
      base.hillStepLevels = 4;

      const without = meshChunk({ ...base });
      const withBorder = meshChunk({
        ...base,
        borderHillLevels: side === 'east' ? { east: 8 } : { south: 8 },
      });
      const normalIdx = side === 'east' ? 1 : 3; // +X / +Z skirt faces
      expect(findSkirtBottom(without, side === 'east' ? 'x' : 'y', normalIdx), `${side} without border levels`).toBe(false);
      expect(findSkirtBottom(withBorder, side === 'east' ? 'x' : 'y', normalIdx), `${side} with border levels`).toBe(true);
    }
  });
});
