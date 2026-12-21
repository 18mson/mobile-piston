import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/game/data/cars';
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
    createElement: () => ({
      width: 256,
      height: 256,
      getContext: () => ctx2d,
    }),
  };
}

function sampleBodyHalfWidthAt(
  meshes: THREE.Mesh[],
  xSample: number,
  yMin: number,
  yMax: number,
  xBand = 0.24,
): { posZ: number; negZ: number } {
  let posZ = 0;
  let negZ = 0;
  const v = new THREE.Vector3();
  for (const mesh of meshes) {
    mesh.updateMatrixWorld(true);
    const pos = mesh.geometry.attributes.position;
    if (!pos) continue;
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      if (Math.abs(v.x - xSample) <= xBand && v.y >= yMin && v.y <= yMax) {
        if (v.z >= 0) posZ = Math.max(posZ, v.z);
        else negZ = Math.max(negZ, -v.z);
      }
    }
  }
  return { posZ, negZ };
}

describe('wheel arch body coverage', () => {
  it('ensures lowerBody/fenders cover wheelOuterZ across each wheel diameter for all closed-body cars', () => {
    ensureMockCanvas();
    // Fase C complete: every car is voxel-built with intentionally open
    // wheel arches per the reference voxel render, and bodies are
    // vertex-colored Lambert meshes — the closed-fender coverage property
    // (and this test's toon-material body detection) applies to no car now.
    const carIds: CarId[] = [];
    const rows: string[] = ['car | wheel | bodyHalfW | wheelOuterZ | minMargin'];
    const failures: string[] = [];

    for (const id of carIds) {
      const spec = CARS[id];
      const view = new CarView(id, spec.palette, spec.number ?? 0, false);
      view.group.updateMatrixWorld(true);

      const bodyColor = new THREE.Color(spec.palette.body).getHex();
      const shadeColor = new THREE.Color(spec.palette.shade).getHex();
      const bodyMeshes: THREE.Mesh[] = [];
      view.body.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mat = obj.material;
        if (!(mat instanceof THREE.MeshToonMaterial)) return;
        if (mat.side === THREE.BackSide) return;
        const hex = mat.color.getHex();
        if (hex === bodyColor || hex === shadeColor) {
          bodyMeshes.push(obj);
        }
      });

      const wheels = (view as unknown as { wheels: Array<{ pivot: THREE.Group; mesh: THREE.Mesh; front: boolean }> }).wheels;
      for (const sideLabel of ['front', 'rear'] as const) {
        const isFront = sideLabel === 'front';
        const sideWheels = wheels.filter((w) => w.front === isFront);
        const w = sideWheels[0];
        if (!w) continue;

        w.mesh.geometry.computeBoundingBox();
        const bb = w.mesh.geometry.boundingBox!;
        const wheelR = (bb.max.x - bb.min.x) * 0.5;
        const wheelWidth = bb.max.z - bb.min.z;
        const wheelX = w.pivot.position.x;
        const wheelOuterZ = Math.abs(w.pivot.position.z) + wheelWidth * 0.5;

        let minMargin = Infinity;
        let minBodyW = Infinity;
        for (const frac of [-0.75, -0.38, 0, 0.38, 0.75]) {
          const sx = wheelX + frac * wheelR;
          const { posZ, negZ } = sampleBodyHalfWidthAt(bodyMeshes, sx, 0.45, 1.65, 0.25);
          expect(Math.abs(posZ - negZ)).toBeLessThan(0.002);
          const bw = Math.min(posZ, negZ);
          minBodyW = Math.min(minBodyW, bw);
          minMargin = Math.min(minMargin, bw - wheelOuterZ);
        }
        rows.push(`${id} | ${sideLabel} | ${minBodyW.toFixed(3)} | ${wheelOuterZ.toFixed(3)} | ${minMargin.toFixed(3)}`);
        if (minMargin < -0.005) {
          failures.push(`${id} (${sideLabel}): minMargin=${minMargin.toFixed(3)}`);
        }
      }
    }

    console.log('\n' + rows.join('\n'));
    expect(failures).toEqual([]);
  });
});
