import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS, getCar } from '../src/game/data/cars';
import { CarView } from '../src/game/render3d/cars';
import type { CarId } from '../src/game/types';

function ensureMockCanvas(): void {
  if (typeof document !== 'undefined') return;
  const noop = () => {};
  const ctx2d = new Proxy(
    {
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      measureText: () => ({ width: 20 }),
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '12px sans-serif',
      textAlign: 'center',
      textBaseline: 'middle',
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        return noop;
      },
    },
  );
  (globalThis as unknown as { document: unknown }).document = {
    createElement: () => ({ width: 256, height: 256, getContext: () => ctx2d }),
  };
}
import { buildMicroVoxelGeometryGreedy, getMicroVoxel } from '../src/game/voxel/voxObject';
import { buildMcqueenModelGrids } from '../src/game/render3d/cars/voxel/mcqueenModel';
import { buildVoxelWheelMesh, voxelWheelVisualRadius } from '../src/game/render3d/cars/voxel/wheels';
import { ROLE } from '../src/game/render3d/cars/voxel/voxelizeStations';

describe('Fase A voxel car pilot (McQueen)', () => {
  const palette = getCar('mcqueen').palette;
  const { body, spoiler, glass, wheels, mapping } = buildMcqueenModelGrids(palette);

  const filledCells = (grid: typeof body) => {
    const cells: Array<[number, number, number, number]> = [];
    for (let y = 0; y < grid.sy; y += 1) {
      for (let z = 0; z < grid.sz; z += 1) {
        for (let x = 0; x < grid.sx; x += 1) {
          const v = getMicroVoxel(grid, x, y, z);
          if (v !== 0) cells.push([x, y, z, v]);
        }
      }
    }
    return cells;
  };

  it('produces a bounded voxel body matching the loft footprint within one voxel', () => {
    const cells = filledCells(body);
    expect(cells.length).toBeGreaterThan(500);

    const lo: [number, number, number] = [Infinity, Infinity, Infinity];
    const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const [x, y, z] of cells) {
      const p: [number, number, number] = [
        mapping.minX + x * mapping.voxel,
        mapping.minY + y * mapping.voxel,
        mapping.minZ + z * mapping.voxel,
      ];
      for (let a = 0; a < 3; a += 1) {
        lo[a] = Math.min(lo[a], p[a]);
        hi[a] = Math.max(hi[a], p[a]);
      }
    }
    // OBJ model dimensions (45x32x96 @0.0646, height resampled): x [-3.1, 3.1],
    // y [0.42, 2.10], z half-width 1.45
    expect(lo[0]).toBeGreaterThanOrEqual(-3.1 - mapping.voxel);
    expect(hi[0] + mapping.voxel).toBeLessThanOrEqual(3.1 + mapping.voxel * 1.5);
    expect(lo[1]).toBeGreaterThanOrEqual(0.42 - mapping.voxel);
    expect(hi[1] + mapping.voxel).toBeLessThanOrEqual(2.1 + mapping.voxel * 1.5);
    expect(hi[2] + mapping.voxel).toBeLessThanOrEqual(1.45 + mapping.voxel * 1.5);
  });

  it('paints body, glass, stripe, lights and roof-number roles', () => {
    const roles = new Set(filledCells(body).map(([, , , v]) => v));
    expect(roles.has(ROLE.BODY)).toBe(true);
    // No eye texture: glass is a uniform transparent shell (GLASS grid) over
    // an opaque GLASS core in the body — no GLINT/DGLASS eye painting
    expect(roles.has(ROLE.GLINT)).toBe(false);
    expect(roles.has(ROLE.DGLASS)).toBe(false);
    expect(roles.has(ROLE.GLASS)).toBe(true);
    const glassRoles = new Set(filledCells(glass).map(([, , , v]) => v));
    expect(filledCells(glass).length).toBeGreaterThan(100);
    expect(glassRoles).toEqual(new Set([ROLE.GLASS]));
    expect(roles.has(ROLE.BLACK)).toBe(true);
    // Reference livery: white swoosh/hood and grey front bumper
    expect(roles.has(ROLE.WHITE)).toBe(true);
    expect(roles.has(ROLE.GREY)).toBe(true);
    expect(roles.has(ROLE.NUMBER)).toBe(true);
    // Every used role resolves to a palette hex (no unmapped role)
    for (const role of roles) {
      expect(body.palette[role - 1]).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('keeps the rear-side body clear while retaining the centered rear glass', () => {
    let centeredRearGlass = 0;
    const sideWindowRearEdge = -0.68 - mapping.voxel;
    const rearWindowZMin = -0.45 - 3 * mapping.voxel;
    const rearWindowZMax = 0.45 + 4 * mapping.voxel;
    const rearWindowTop = 2.0 - mapping.voxel;
    for (const [x, y, z] of filledCells(glass)) {
      const carX = mapping.minX + (x + 0.5) * mapping.voxel;
      const carY = mapping.minY + (y + 0.5) * mapping.voxel;
      const carZ = mapping.minZ + (z + 0.5) * mapping.voxel;
      const inWidenedRearWindow =
        carX > -1.9 && carX < -0.7 &&
        carY >= 1.62 && carY <= rearWindowTop &&
        carZ >= rearWindowZMin - mapping.voxel / 2 &&
        carZ <= rearWindowZMax + mapping.voxel / 2;
      if (carX < sideWindowRearEdge && carY >= 1.15 && Math.abs(carZ) > 0.45 && !inWidenedRearWindow) {
        throw new Error(`glass shell leaked onto rear side body at ${carX}, ${carY}, ${carZ}`);
      }
      if (carX < -0.7 && carY >= 1.62 && Math.abs(carZ) < 0.45) centeredRearGlass += 1;
    }
    expect(centeredRearGlass).toBeGreaterThan(0);
  });

  it('tapers the rear side window instead of extending its full height onto the flank', () => {
    let rearSideGlass = 0;
    const shift = mapping.voxel;
    const rearEdge = -0.68 - shift;
    const taperStart = -0.1 - shift;
    const taperSpan = taperStart - rearEdge;
    for (const [x, y, z] of filledCells(glass)) {
      const carX = mapping.minX + (x + 0.5) * mapping.voxel;
      const carY = mapping.minY + (y + 0.5) * mapping.voxel;
      const carZ = mapping.minZ + (z + 0.5) * mapping.voxel;
      if (carX < rearEdge || carX >= taperStart || Math.abs(carZ) < 0.7) continue;
      const taper = Math.max(0, Math.min(1, (taperStart - carX) / taperSpan));
      const lowerEdge = 1.62 + 0.13 * taper;
      const upperEdge = 1.94 - 0.06 * taper;
      expect(carY).toBeGreaterThanOrEqual(lowerEdge - mapping.voxel / 2);
      expect(carY).toBeLessThanOrEqual(upperEdge + mapping.voxel / 2);
      rearSideGlass += 1;
    }
    expect(rearSideGlass).toBeGreaterThan(0);
  });

  it('widens the rear window asymmetrically and lowers its top edge one voxel', () => {
    const minZ = -0.45 - 3 * mapping.voxel;
    const maxZ = 0.45 + 4 * mapping.voxel;
    const topY = 2.0 - mapping.voxel;
    const rearCells = filledCells(glass)
      .map(([x, y, z]) => ({
        x: mapping.minX + (x + 0.5) * mapping.voxel,
        y: mapping.minY + (y + 0.5) * mapping.voxel,
        z: mapping.minZ + (z + 0.5) * mapping.voxel,
      }))
      .filter((cell) => cell.x < -0.9 && cell.y >= 1.62 && cell.y <= 2.0);

    expect(Math.min(...rearCells.map((cell) => cell.z))).toBeLessThanOrEqual(minZ + mapping.voxel / 2);
    expect(Math.max(...rearCells.map((cell) => cell.z))).toBeGreaterThanOrEqual(maxZ - mapping.voxel / 2);
    expect(Math.max(...rearCells.map((cell) => cell.y))).toBeLessThanOrEqual(topY + mapping.voxel / 2);
  });

  it('keeps the A-pillar continuous between the windshield and side glass', () => {
    const occupied = (x: number, y: number, z: number) =>
      getMicroVoxel(body, x, y, z) !== 0 || getMicroVoxel(glass, x, y, z) !== 0;
    for (const [x, y, z] of filledCells(glass)) {
      const carX = mapping.minX + (x + 0.5) * mapping.voxel;
      const carY = mapping.minY + (y + 0.5) * mapping.voxel;
      const carZ = mapping.minZ + (z + 0.5) * mapping.voxel;
      const sideExposed = !occupied(x, y, z - 1) || !occupied(x, y, z + 1);
      const cabinHalf = 1.36 + (0.94 - 1.36) * Math.max(0, Math.min(1, (carY - 1.5) / 0.6));
      if (carX > 0.66 && carX < 0.85 && carY >= 1.49 && carY <= 1.94 &&
          Math.abs(carZ) > cabinHalf - 0.32 && sideExposed) {
        throw new Error(`glass covers the A-pillar edge at ${carX}, ${carY}, ${carZ}`);
      }
    }
  });

  it('does not leave red body voxels inside the windshield pane', () => {
    for (const [x, y, z, role] of filledCells(body)) {
      if (role !== ROLE.BODY) continue;
      const carX = mapping.minX + (x + 0.5) * mapping.voxel;
      const carY = mapping.minY + (y + 0.5) * mapping.voxel;
      const carZ = mapping.minZ + (z + 0.5) * mapping.voxel;
      const cabinHalf = 1.36 + (0.94 - 1.36) * Math.max(0, Math.min(1, (carY - 1.5) / 0.6));
      if (carX > 0.15 && carY >= 1.49 && carY < 1.9 &&
          Math.abs(carZ) <= cabinHalf - 0.32) {
        throw new Error(`red body voxel inside windshield pane at ${carX}, ${carY}, ${carZ}`);
      }
    }
  });

  it('builds McQueen wheels with symmetric circular cross-sections', () => {
    for (const wheel of wheels) {
      const grid = wheel.grid;
      expect(grid.sx).toBe(grid.sy);
      const depthProfile: number[] = [];
      for (let z = 0; z < grid.sz; z += 1) {
        let sliceCells = 0;
        for (let y = 0; y < grid.sy; y += 1) {
          for (let x = 0; x < grid.sx; x += 1) {
            const role = getMicroVoxel(grid, x, y, z);
            if (role !== 0) sliceCells += 1;
            expect(role).toBe(getMicroVoxel(grid, grid.sx - 1 - x, y, z));
            expect(role).toBe(getMicroVoxel(grid, x, grid.sy - 1 - y, z));
          }
        }
        depthProfile.push(sliceCells);
      }
      expect(new Set(depthProfile).size).toBeGreaterThan(1);
    }
  });

  it('places the McQueen tire bottoms on the shared ground plane', () => {
    for (const wheel of wheels) {
      expect(wheel.center[1]).toBeCloseTo((wheel.grid.sy * mapping.voxel) / 2, 6);
    }
  });

  it('keeps the spoiler as its own voxel mesh for accessory replacement', () => {
    const cells = filledCells(spoiler);
    expect(cells.length).toBeGreaterThan(20);
    const ys = cells.map(([, y]) => mapping.minY + (y + 0.5) * mapping.voxel);
    // Rear spoiler cells (model iy>=24, resampled): centers roughly y 1.68..2.07
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(1.2);
    expect(Math.max(...ys)).toBeLessThanOrEqual(2.15);
    // Four model wheels with front centers ahead of rear centers
    expect(wheels).toHaveLength(4);
    expect(wheels.filter((w) => w.front)).toHaveLength(2);
    expect(wheels.filter((w) => w.center[0] > 1)).toHaveLength(2);
  });

  it('meshes within the per-car triangle budget', () => {
    const geo = buildMicroVoxelGeometryGreedy(body, mapping.voxel);
    const tris = (geo.index?.count ?? 0) / 3;
    expect(tris).toBeGreaterThan(0);
    // OBJ model surface is stepped on every curve, so greedy merging cannot
    // collapse it like the sculpted patch car (~4.6k). 20k tris for one car
    // is still trivial for Mali-G57 alongside the terrain.
    expect(tris).toBeLessThan(25000);
    geo.dispose();
  });

  it.each(Object.keys(CARS) as CarId[])('Fase C rollout: %s builds as voxel with 4 wheels', (id) => {
    ensureMockCanvas();
    const spec = getCar(id);
    const view = new CarView(id, spec.palette, spec.number ?? 0, false);
    let voxelTris = 0;
    view.body.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material as THREE.MeshLambertMaterial;
      if (mat instanceof THREE.MeshLambertMaterial && mat.vertexColors) {
        voxelTris += (obj.geometry.getIndex()?.count ?? obj.geometry.getAttribute('position')?.count ?? 0) / 3;
      }
    });
    expect(voxelTris).toBeGreaterThan(300);
    // Presentation scale is visual only; physics colliders stay in CarSpec.
    expect(view.group.scale.x).toBe(1.5);
    expect((view as unknown as { wheels: unknown[] }).wheels).toHaveLength(4);
    // Every car carries a default roof antenna (mast, flag, tip).
    let antennaMeshes = 0;
    view.group.traverse((obj) => {
      if (obj.name === 'default-antenna' && obj instanceof THREE.Group) {
        obj.traverse((child) => {
          if (child instanceof THREE.Mesh) antennaMeshes += 1;
        });
      }
    });
    expect(antennaMeshes).toBeGreaterThanOrEqual(3);
    view.dispose();
    // First build per livery runs the loft builder (~1s for Sally/King)
  }, 30000);

  it('builds voxel wheels with the spec footprint', () => {
    const wheel = buildVoxelWheelMesh(0.62, 0.44, '#e12b26');
    const tris = (wheel.geometry.index?.count ?? 0) / 3;
    expect(tris).toBeGreaterThan(0);
    expect(tris).toBeLessThan(2500);
    wheel.geometry.computeBoundingSphere();
    const r = wheel.geometry.boundingSphere?.radius ?? 0;
    expect(r).toBeGreaterThan(voxelWheelVisualRadius(0.62) * 0.8);
    expect(r).toBeLessThan(voxelWheelVisualRadius(0.62) * 1.3);
    wheel.geometry.dispose();
    (wheel.material as { dispose: () => void }).dispose();
  });
});
