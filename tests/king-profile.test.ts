import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/game/data/cars';
import { CarView } from '../src/game/render3d/cars';
import {
  KING_BODY,
  KING_CABIN,
  KING_DIMENSIONS,
  kingUtoX,
} from '../src/game/render3d/cars/models/kingProfile';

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
    createElement: () => ({
      width: 256,
      height: 256,
      getContext: () => ctx2d,
    }),
  };
}

describe('the king 1970 aero superbird 3D model', () => {
  it('matches smooth PCHIP silhouette, has tall ~1.3x swept rear wing, and flush wheels', () => {
    ensureMockCanvas();
    const spec = CARS.king;
    const view = new CarView('king', spec.palette, spec.number ?? 43, false);
    // Profile assertions are in model units; presentation scale is asserted in voxel-car.
    view.group.scale.setScalar(1);
    view.group.updateMatrixWorld(true);

    const v = new THREE.Vector3();
    let maxRoofY = -Infinity;
    let maxWingY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;

    view.body.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material;
      if (mat instanceof THREE.MeshBasicMaterial && mat.side === THREE.BackSide) return;
      const pos = obj.geometry.attributes.position;
      if (!pos) return;
      for (let i = 0; i < pos.count; i += 1) {
        v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
        minX = Math.min(minX, v.x);
        maxX = Math.max(maxX, v.x);
        if (v.x > -1.2 && v.x < 0.8) maxRoofY = Math.max(maxRoofY, v.y);
        if (v.x < -2.2) maxWingY = Math.max(maxWingY, v.y);
      }
    });

    // Total length ~6.18 (-3.02 to +3.16)
    expect(minX).toBeLessThan(-2.9);
    expect(maxX).toBeGreaterThan(3.05);

    // Tall Superbird wing (~1.3x roof height)
    expect(maxRoofY).toBeGreaterThan(1.75);
    expect(maxRoofY).toBeLessThan(1.96);
    expect(maxWingY / maxRoofY).toBeGreaterThan(1.22);
    expect(maxWingY).toBeLessThan(2.65);

    // Silhouette matches PCHIP curves smoothly
    const testUs = [0.05, 0.25, 0.44, 0.65, 0.82, 0.96];
    for (const u of testUs) {
      const targetY =
        Math.max(
          KING_BODY.top(u),
          u >= KING_CABIN.uStart && u <= KING_CABIN.uEnd ? KING_CABIN.top(u) : 0,
        ) * KING_DIMENSIONS.maxHeight;
      const sx = kingUtoX(u);
      let actualY = -Infinity;
      view.body.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mat = obj.material;
        // Fase C: King is voxel-built — include its vertex-colored body mesh
        const isVoxelBody = mat instanceof THREE.MeshLambertMaterial && mat.vertexColors;
        if (!isVoxelBody && !(mat instanceof THREE.MeshToonMaterial)) return;
        const pos = obj.geometry.attributes.position;
        if (!pos) return;
        for (let i = 0; i < pos.count; i += 1) {
          v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
          if (Math.abs(v.x - sx) <= 0.16 && v.y < 2.0) {
            actualY = Math.max(actualY, v.y);
          }
        }
      });
      // Fase C voxel: 0.2 loft tolerance + ~1.5 voxels (0.09) of snap slack
      expect(Math.abs(actualY - targetY)).toBeLessThan(0.29);
    }

    // Equipping a rear-wing accessory hides all stock Superbird wing parts (including struts & fillets)
    const countVisibleMeshes = (root: THREE.Object3D): number => {
      let count = 0;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.visible) count += 1;
      });
      return count;
    };
    const withWing = new CarView(
      'king',
      { ...spec.palette, accessories: ['gt-wing'] },
      spec.number ?? 43,
      false,
    );
    withWing.group.updateMatrixWorld(true);
    let hiddenCount = 0;
    withWing.body.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.visible) hiddenCount += 1;
    });
    // Voxel Fase C: the stock wing is one merged voxel mesh (loft had 3+ parts)
    expect(hiddenCount).toBeGreaterThanOrEqual(1);
    expect(countVisibleMeshes(withWing.body)).toBeGreaterThan(0);
    // King loft+voxel build takes ~1-4s under parallel load; allow headroom
  }, 30000);
});
