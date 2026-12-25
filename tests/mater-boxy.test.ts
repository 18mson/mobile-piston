import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/game/data/cars';
import { CarView } from '../src/game/render3d/cars';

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

describe('mater boxy cab & flush bed junction', () => {
  it('has a level underside, zero cab-to-bed gap/notch, and flat cab sides', () => {
    ensureMockCanvas();
    const spec = CARS.mater;
    const view = new CarView('mater', spec.palette, spec.number ?? 51, false);
    // Profile assertions are in model units; presentation scale is asserted in voxel-car.
    view.group.scale.setScalar(1);
    view.group.updateMatrixWorld(true);

    const bodyMeshes: THREE.Mesh[] = [];
    view.body.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material;
      // Fase C: Mater is voxel-built — include its vertex-colored body mesh
      const isVoxelBody = mat instanceof THREE.MeshLambertMaterial && mat.vertexColors;
      if (!isVoxelBody && !(mat instanceof THREE.MeshToonMaterial)) return;
      if (mat.side === THREE.BackSide) return;
      bodyMeshes.push(obj);
    });

    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    const sampleColumn = (xCenter: number, band = 0.08) => {
      let minY = Infinity;
      let maxY = -Infinity;
      let maxHalfW = 0;
      for (const m of bodyMeshes) {
        const pos = m.geometry.attributes.position;
        if (!pos) continue;
        const idx = m.geometry.index;
        const triCount = idx ? idx.count / 3 : pos.count / 3;
        for (let t = 0; t < triCount; t += 1) {
          const ia = idx ? idx.getX(t * 3) : t * 3;
          const ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
          const ic = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
          va.fromBufferAttribute(pos, ia).applyMatrix4(m.matrixWorld);
          vb.fromBufferAttribute(pos, ib).applyMatrix4(m.matrixWorld);
          vc.fromBufferAttribute(pos, ic).applyMatrix4(m.matrixWorld);
          const triMinX = Math.min(va.x, vb.x, vc.x);
          const triMaxX = Math.max(va.x, vb.x, vc.x);
          if (triMaxX < xCenter - band || triMinX > xCenter + band) continue;
          for (const p of [va, vb, vc]) {
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
            if (p.y >= 0.65 && p.y <= 1.38) {
              maxHalfW = Math.max(maxHalfW, Math.abs(p.z));
            }
          }
        }
      }
      return { minY, maxY, maxHalfW };
    };

    // 1. Check underside sill & cab-to-bed junction (x = -1.2 to +1.0)
    const sillYs: number[] = [];
    for (let x = -1.2; x <= 1.0; x += 0.2) {
      const col = sampleColumn(x, 0.12);
      sillYs.push(col.minY);
      expect(col.minY).toBeLessThanOrEqual(0.56);
      expect(col.maxY).toBeGreaterThanOrEqual(1.1);
    }
    // Voxel Fase C: sill snaps to 0.06 grid rows, allow two rows of variation
    expect(Math.max(...sillYs) - Math.min(...sillYs)).toBeLessThan(0.13);

    // 2. Check flat cab door sides along x in [-0.45, 0.95]
    const cabHalfWidths: number[] = [];
    for (let x = -0.45; x <= 0.95; x += 0.2) {
      const col = sampleColumn(x, 0.08);
      cabHalfWidths.push(col.maxHalfW);
    }
    const minW = Math.min(...cabHalfWidths);
    const maxW = Math.max(...cabHalfWidths);
    const widthVariation = maxW - minW;

    console.log(
      `\nMater boxy check: maxSillY=${Math.max(...sillYs).toFixed(3)}, cabHalfW=[${minW.toFixed(3)}, ${maxW.toFixed(3)}], variation=${widthVariation.toFixed(4)}`,
    );
    // Voxel Fase C: cab half-width snaps to 0.06 columns
    expect(widthVariation).toBeLessThan(0.13);
  });
});
