import { describe, expect, it } from 'vitest';
import { getCar } from '../src/game/data/cars';
import { VoxelDebrisPool } from '../src/game/render3d/debris';
import { MAT_STEEL } from '../src/game/voxel/materials';
import {
  buildCarMicroVoxelGrid,
  buildMicroVoxelGeometry,
  createCrateGeometry,
  createTireStackGeometry,
  createVoxelTreeGeometry,
} from '../src/game/voxel/voxObject';

describe('Fase 7 micro-voxel props, car models & impact debris', () => {
  it('builds face-culled vertex-colored micro-voxel geometries for Tier 2 props', () => {
    const geos = [
      createTireStackGeometry(0.16),
      createCrateGeometry(0.22),
      createVoxelTreeGeometry(false, 0.24),
      createVoxelTreeGeometry(true, 0.25),
    ];

    for (const geo of geos) {
      const pos = geo.getAttribute('position');
      const col = geo.getAttribute('color');
      const idx = geo.getIndex();
      expect(pos).toBeDefined();
      expect(col).toBeDefined();
      expect(idx).not.toBeNull();
      expect(pos.count).toBeGreaterThan(24);
      expect(col.count).toBe(pos.count);
      expect(idx!.count % 3).toBe(0);
      geo.dispose();
    }
  });

  it('builds distinct micro-voxel car silhouettes across coupe, formula, truck, and superbird', () => {
    const mcqueen = buildMicroVoxelGeometry(buildCarMicroVoxelGrid('mcqueen', getCar('mcqueen').palette), 0.18);
    const king = buildMicroVoxelGeometry(buildCarMicroVoxelGrid('king', getCar('king').palette), 0.18);
    const mater = buildMicroVoxelGeometry(buildCarMicroVoxelGrid('mater', getCar('mater').palette), 0.18);
    const francesco = buildMicroVoxelGeometry(buildCarMicroVoxelGrid('francesco', getCar('francesco').palette), 0.18);

    king.computeBoundingBox();
    mcqueen.computeBoundingBox();
    // King has the tall superbird rear wing
    expect(king.boundingBox!.max.y).toBeGreaterThan(mcqueen.boundingBox!.max.y);
    expect(mater.getAttribute('position').count).toBeGreaterThan(100);
    expect(francesco.getAttribute('position').count).toBeGreaterThan(100);

    mcqueen.dispose();
    king.dispose();
    mater.dispose();
    francesco.dispose();
  });

  it('spawns car-paint colored micro-voxel debris bursts on collisions', () => {
    const pool = new VoxelDebrisPool(64);
    pool.spawnBurst({
      x: 500,
      y: 500,
      z: 2,
      material: MAT_STEEL,
      count: 10,
      speed: 55,
      colorHex: '#ff8f3d',
    });
    expect(pool.activeCount).toBe(10);
    pool.dispose();
  });
});
