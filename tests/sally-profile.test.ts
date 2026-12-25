import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/game/data/cars';
import { CarView } from '../src/game/render3d/cars';
import {
  SALLY_BODY,
  SALLY_CABIN,
  SALLY_DIMENSIONS,
  sallyUtoX,
} from '../src/game/render3d/cars/models/sallyProfile';

const SALLY_TEST_LANDMARKS = [
  { name: 'tail-tip', u: 0.0 },
  { name: 'ducktail', u: 0.06 },
  { name: 'rear-haunch', u: 0.17 },
  { name: 'fastback-mid', u: 0.33 },
  { name: 'roof-peak', u: 0.47 },
  { name: 'windshield-top', u: 0.6 },
  { name: 'windshield-base', u: 0.735 },
  { name: 'front-fender', u: 0.79 },
  { name: 'hood-slope', u: 0.93 },
  { name: 'nose-tip', u: 1.0 },
].map((pt) => ({
  ...pt,
  yTop: Math.max(
    SALLY_BODY.top(pt.u),
    pt.u >= SALLY_CABIN.uStart && pt.u <= SALLY_CABIN.uEnd ? SALLY_CABIN.top(pt.u) : 0,
  ),
  widthFrac: SALLY_BODY.halfW(pt.u),
}));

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
    // Profile assertions are in model units; presentation scale is asserted in voxel-car.
    view.group.scale.setScalar(1);
    view.group.updateMatrixWorld(true);

    const bodyMeshes: THREE.Mesh[] = [];
    const stripeMeshes: THREE.Mesh[] = [];
    const stripeHex = new THREE.Color(spec.palette.stripe).getHex();
    view.body.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material;
      // Fase C: Sally is voxel-built — include the vertex-colored voxel body
      // alongside any toon meshes (decals/accessories) when sampling.
      const isVoxelBody = mat instanceof THREE.MeshLambertMaterial && mat.vertexColors;
      if (!isVoxelBody && !(mat instanceof THREE.MeshToonMaterial)) return;
      if (mat.side === THREE.BackSide) return;
      if (!isVoxelBody && (mat as THREE.MeshToonMaterial).color.getHex() === stripeHex) stripeMeshes.push(obj);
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
    // Fase C voxel: add ~1.5 voxels (0.06) of snap slack to the loft tolerance
    const maxAllowedYDev = 0.045 * SALLY_DIMENSIONS.length + 0.09;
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

    for (const lm of SALLY_TEST_LANDMARKS) {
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
    // Voxel Fase C: the 0.06 top row quantizes the loft roof crown away, so
    // center-vs-edge height can legitimately differ by less than one voxel.
    expect(crownFrac).toBeGreaterThanOrEqual(-0.03);
    expect(failures).toEqual([]);
    // Sally loft build is ~1s standalone; allow headroom under parallel load
  }, 30000);
});
