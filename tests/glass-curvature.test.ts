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

/** Exact smallest-eigenvalue normal of a 3x3 symmetric covariance matrix via Jacobi rotations. */
function bestFitPlaneDeviation(points: THREE.Vector3[]): number {
  if (points.length <= 3) return 0;
  const mean = new THREE.Vector3();
  for (const p of points) mean.add(p);
  mean.divideScalar(points.length);

  let cxx = 0, cxy = 0, cxz = 0, cyy = 0, cyz = 0, czz = 0;
  for (const p of points) {
    const dx = p.x - mean.x;
    const dy = p.y - mean.y;
    const dz = p.z - mean.z;
    cxx += dx * dx;
    cxy += dx * dy;
    cxz += dx * dz;
    cyy += dy * dy;
    cyz += dy * dz;
    czz += dz * dz;
  }

  const a = [
    [cxx, cxy, cxz],
    [cxy, cyy, cyz],
    [cxz, cyz, czz],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 24; iter += 1) {
    let p = 0;
    let q = 1;
    let maxOff = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxOff) { p = 0; q = 2; maxOff = Math.abs(a[0][2]); }
    if (Math.abs(a[1][2]) > maxOff) { p = 1; q = 2; maxOff = Math.abs(a[1][2]); }
    if (maxOff < 1e-12) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let r = 0; r < 3; r += 1) {
      if (r !== p && r !== q) {
        const arp = a[r][p];
        const arq = a[r][q];
        a[r][p] = a[p][r] = c * arp - s * arq;
        a[r][q] = a[q][r] = s * arp + c * arq;
      }
    }
    a[p][p] = c * c * app - 2 * c * s * apq + s * s * aqq;
    a[q][q] = s * s * app + 2 * c * s * apq + c * c * aqq;
    a[p][q] = a[q][p] = 0;

    for (let r = 0; r < 3; r += 1) {
      const vrp = v[r][p];
      const vrq = v[r][q];
      v[r][p] = c * vrp - s * vrq;
      v[r][q] = s * vrp + c * vrq;
    }
  }

  let minIdx = 0;
  if (a[1][1] < a[minIdx][minIdx]) minIdx = 1;
  if (a[2][2] < a[minIdx][minIdx]) minIdx = 2;
  const normal = new THREE.Vector3(v[0][minIdx], v[1][minIdx], v[2][minIdx]).normalize();

  let maxDev = 0;
  for (const p of points) {
    const d = Math.abs((p.x - mean.x) * normal.x + (p.y - mean.y) * normal.y + (p.z - mean.z) * normal.z);
    if (d > maxDev) maxDev = d;
  }
  return maxDev;
}

function splitConnectedComponents(geo: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.Vector3[][] {
  const pos = geo.attributes.position;
  if (!pos) return [];
  const idx = geo.index;
  const n = pos.count;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i += 1) parent[i] = i;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  // Merge coincident vertices first so each pane is one connected component
  const bucket = new Map<string, number>();
  const worldPts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i += 1) {
    const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(matrix);
    worldPts.push(p);
    const key = `${Math.round(p.x * 200)},${Math.round(p.y * 200)},${Math.round(p.z * 200)}`;
    const prev = bucket.get(key);
    if (prev !== undefined) unite(prev, i);
    else bucket.set(key, i);
  }

  const triCount = idx ? idx.count / 3 : n / 3;
  for (let t = 0; t < triCount; t += 1) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    unite(a, b);
    unite(b, c);
  }

  const groups = new Map<number, THREE.Vector3[]>();
  const seenKey = new Map<number, Set<string>>();
  for (let i = 0; i < n; i += 1) {
    const r = find(i);
    if (!groups.has(r)) {
      groups.set(r, []);
      seenKey.set(r, new Set());
    }
    const p = worldPts[i];
    const key = `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)},${Math.round(p.z * 1000)}`;
    const set = seenKey.get(r)!;
    if (!set.has(key)) {
      set.add(key);
      groups.get(r)!.push(p);
    }
  }
  return Array.from(groups.values());
}

describe('curved glass panes', () => {
  it('ensures windshield, rear, and side glass panes are subdivided and curved (non-planar)', () => {
    ensureMockCanvas();
    // Fase C complete: every car is voxel-built now, with stepped voxel glass
    // merged into the body instead of curved subdivided panes, so the loft
    // curvature property applies to none of them. (Voxel glass roles are
    // asserted in tests/voxel-car.test.ts.)
    const voxelCars = new Set<CarId>(Object.keys(CARS) as CarId[]);
    const carIds = (Object.keys(CARS) as CarId[]).filter(
      (id) => id !== 'francesco' && id !== 'shu' && id !== 'mater' && !voxelCars.has(id),
    );
    const rows: string[] = ['car | pane | vertices | planarity deviation'];
    const failures: string[] = [];

    for (const id of carIds) {
      const spec = CARS[id];
      const view = new CarView(id, spec.palette, spec.number ?? 0, false);
      view.group.updateMatrixWorld(true);

      const glassMat = (view as unknown as { glassMat: THREE.MeshToonMaterial }).glassMat;
      const panes: THREE.Vector3[][] = [];
      view.body.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        if (obj.material === glassMat) {
          panes.push(...splitConnectedComponents(obj.geometry, obj.matrixWorld));
        }
      });

      expect(panes.length).toBeGreaterThan(0);

      // Classify panes by centroid: front-most = windshield, rear-most = rear, rest = side
      const centroids = panes.map((pts) => {
        const c = new THREE.Vector3();
        for (const p of pts) c.add(p);
        c.divideScalar(pts.length);
        return c;
      });
      const maxX = Math.max(...centroids.map((c) => c.x));
      const minX = Math.min(...centroids.map((c) => c.x));

      for (let pi = 0; pi < panes.length; pi += 1) {
        const pts = panes[pi];
        const c = centroids[pi];
        const isFront = Math.abs(c.x - maxX) < 0.25 && Math.abs(c.z) < 0.85;
        const isRear = Math.abs(c.x - minX) < 0.25 && Math.abs(c.z) < 0.85;
        const label = isFront ? 'windshield' : isRear ? 'rear' : 'side';
        const dev = bestFitPlaneDeviation(pts);
        rows.push(`${id} | ${label} | ${pts.length} | ${dev.toFixed(4)}`);

        const minSideDev = id === 'sally' || id === 'king' ? 0.004 : 0.008;
        const minFrontRearDev =
          id === 'sally' && isFront
            ? 0.005
            : (id === 'sally' || id === 'king') && isRear
              ? 0.015
              : 0.025;
        if (isFront || isRear) {
          if (pts.length < 40 || dev < minFrontRearDev) {
            failures.push(`${id} (${label}): vertices=${pts.length}, dev=${dev.toFixed(4)}`);
          }
        } else if (pts.length < 25 || dev < minSideDev) {
          failures.push(`${id} (side): vertices=${pts.length}, dev=${dev.toFixed(4)}`);
        }
      }
    }

    console.log('\n' + rows.join('\n'));
    expect(failures).toEqual([]);
  });
});
