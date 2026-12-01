import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/game/data/cars';
import { CarView } from '../src/game/render3d/cars';
import {
  SALLY_CROSS_SECTION,
  SALLY_DIMENSIONS,
  SALLY_SIDE_LANDMARKS,
  sallyUtoX,
} from '../src/game/render3d/cars/models/sallyProfile';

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

describe('sally fastback 3D profile verification', () => {
  it('matches traced side silhouette, top width profile, roof crown, and has no floating rear wing slab', () => {
    ensureMockCanvas();
    const spec = CARS.sally;
    const view = new CarView('sally', spec.palette, spec.number ?? 99, false);
    view.group.updateMatrixWorld(true);

    const bodyMeshes: THREE.Mesh[] = [];
    const stripeMeshes: THREE.Mesh[] = [];
    const stripeHex = new THREE.Color(spec.palette.stripe).getHex();
    view.body.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material;
      if (!(mat instanceof THREE.MeshToonMaterial)) return;
      if (mat.side === THREE.BackSide) return;
      if (mat.color.getHex() === stripeHex) stripeMeshes.push(obj);
      else bodyMeshes.push(obj);
    });

    // No floating white rear-wing slab behind the tail
    let hasFloatingRearWing = false;
    const v = new THREE.Vector3();
    for (const sm of stripeMeshes) {
      const pos = sm.geometry.attributes.position;
      if (!pos) continue;
      for (let i = 0; i < pos.count; i += 1) {
        v.fromBufferAttribute(pos, i).applyMatrix4(sm.matrixWorld);
        if (v.x < -1.8 && v.y > 1.35) hasFloatingRearWing = true;
      }
    }
    expect(hasFloatingRearWing).toBe(false);

    // Sample side silhouette and top width profile at every landmark
    const allMeshes = [...bodyMeshes, ...stripeMeshes];
    const rows: string[] = ['landmark | targetY | actualY | devL | targetW | actualW | devW'];
    const maxAllowedYDev = 0.045 * SALLY_DIMENSIONS.length;
    const maxAllowedWDev = 0.055 * SALLY_DIMENSIONS.maxHalfW;
    const failures: string[] = [];

    let actualMaxW = 0;
    for (const m of allMeshes) {
      const pos = m.geometry.attributes.position;
      if (!pos) continue;
      for (let i = 0; i < pos.count; i += 1) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        actualMaxW = Math.max(actualMaxW, Math.abs(v.z));
      }
    }

    for (const lm of SALLY_SIDE_LANDMARKS) {
      const sx = sallyUtoX(lm.u);
      const band = lm.u <= 0.02 || lm.u >= 0.98 ? 0.08 : 0.14;
      let topY = -Infinity;
      let maxW = 0;
      for (const m of allMeshes) {
        const pos = m.geometry.attributes.position;
        if (!pos) continue;
        for (let i = 0; i < pos.count; i += 1) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
          if (Math.abs(v.x - sx) <= band) {
            topY = Math.max(topY, v.y);
            maxW = Math.max(maxW, Math.abs(v.z));
          }
        }
      }
      const targetY = lm.yTop * SALLY_DIMENSIONS.maxHeight;
      const devY = Math.abs(topY - targetY);
      const targetW = lm.widthFrac * SALLY_DIMENSIONS.maxHalfW;
      const devW = Math.abs(maxW - targetW);
      rows.push(
        `${lm.name} | ${targetY.toFixed(3)} | ${topY.toFixed(3)} | ${(devY / SALLY_DIMENSIONS.length).toFixed(3)}L | ${targetW.toFixed(3)} | ${maxW.toFixed(3)} | ${(devW / SALLY_DIMENSIONS.maxHalfW).toFixed(3)}W`,
      );
      if (devY > maxAllowedYDev) {
        failures.push(`${lm.name} height dev=${devY.toFixed(3)} > ${maxAllowedYDev.toFixed(3)}`);
      }
      if (lm.u >= 0.08 && lm.u <= 0.92 && devW > maxAllowedWDev && maxW < targetW - maxAllowedWDev) {
        failures.push(`${lm.name} width=${maxW.toFixed(3)} < ${(targetW - maxAllowedWDev).toFixed(3)}`);
      }
    }

    // Roof crown check at peak (u = 0.46)
    const peakX = sallyUtoX(0.46);
    let roofCenterY = -Infinity;
    let roofEdgeY = -Infinity;
    let roofHalfW = 0;
    for (const m of bodyMeshes) {
      const pos = m.geometry.attributes.position;
      if (!pos) continue;
      for (let i = 0; i < pos.count; i += 1) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        if (Math.abs(v.x - peakX) <= 0.2 && v.y > 1.7) {
          roofHalfW = Math.max(roofHalfW, Math.abs(v.z));
          if (Math.abs(v.z) < 0.25) roofCenterY = Math.max(roofCenterY, v.y);
          if (Math.abs(v.z) > 0.65) roofEdgeY = Math.max(roofEdgeY, v.y);
        }
      }
    }
    const crownFrac = (roofCenterY - roofEdgeY) / Math.max(0.5, roofHalfW * 2);
    console.log('\n' + rows.join('\n') + `\nRoof crown frac: ${(crownFrac * 100).toFixed(2)}%`);
    expect(crownFrac).toBeGreaterThanOrEqual(SALLY_CROSS_SECTION.roofCrownFrac * 0.7);
    expect(failures).toEqual([]);
  });
});
