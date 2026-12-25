import { describe, expect, it } from 'vitest';
import { getTrack } from '../src/game/track/tracks';

const PELABUHAN = getTrack('voxel-ascent');
import { VOXEL_Z_BASE, VOXEL_Z_SIZE } from '../src/game/voxel/constants';
import { VoxelGrid } from '../src/game/voxel/grid';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { MAT_GRASS } from '../src/game/voxel/materials';
import { createFarTerrain } from '../src/game/render3d/farTerrain';
import { ROAD_Y, WORLD_SCALE } from '../src/game/render3d/constants';

describe('far terrain backdrop (seamless distant hills)', () => {
  it('covers a flat grid with one terrace top per coarse cell, sunk below chunk terrain', () => {
    const grid = new VoxelGrid(512, 512, 0, MAT_GRASS);
    for (let y = 0; y < grid.colsY; y += 1) {
      for (let x = 0; x < grid.colsX; x += 1) grid.setColumnRaw(x, y, 40, MAT_GRASS, 0);
    }
    const mesh = createFarTerrain(grid, 16, 8);
    const pos = mesh.geometry.getAttribute('position');
    // 16x16 cells, 2 triangles each, no risers on flat ground
    expect(pos.count).toBe(16 * 16 * 2 * 3);

    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i += 1) maxY = Math.max(maxY, pos.getY(i));
    const expectedY = ROAD_Y + (VOXEL_Z_BASE + 40 * VOXEL_Z_SIZE - 2) * WORLD_SCALE;
    expect(maxY).toBeCloseTo(expectedY, 5);

    mesh.geometry.dispose();
    (mesh.material as { dispose: () => void }).dispose();
  });

  it('adds risers where neighboring terraces differ in height', () => {
    const grid = new VoxelGrid(512, 512, 0, MAT_GRASS);
    for (let y = 0; y < grid.colsY; y += 1) {
      for (let x = 0; x < grid.colsX; x += 1) {
        grid.setColumnRaw(x, y, Math.min(255, 16 + Math.floor(x / 2)), MAT_GRASS, 0);
      }
    }
    const mesh = createFarTerrain(grid, 16, 8);
    const pos = mesh.geometry.getAttribute('position');
    expect(pos.count).toBeGreaterThan(16 * 16 * 2 * 3);
    mesh.geometry.dispose();
    (mesh.material as { dispose: () => void }).dispose();
  });

  it('stays cheap on a real track (one static draw call for the whole horizon)', () => {
    const grid = voxelizeTrack(PELABUHAN);
    const mesh = createFarTerrain(grid, 16, 16);
    const tris = mesh.geometry.getAttribute('position').count / 3;
    expect(tris).toBeGreaterThan(0);
    expect(tris).toBeLessThan(40_000);
    expect(mesh.geometry.boundingSphere).not.toBeNull();
    mesh.geometry.dispose();
    (mesh.material as { dispose: () => void }).dispose();
  });
});
