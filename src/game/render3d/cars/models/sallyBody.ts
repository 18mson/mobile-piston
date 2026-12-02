import * as THREE from 'three';
import {
  buildOutwardPane,
  buildPlanWrappedPane,
  createLinearCabin,
  squareToDisc,
  type LinearCabin,
} from './cabinSection';
import {
  SALLY_BODY,
  SALLY_CABIN,
  SALLY_DIMENSIONS,
  sallyUtoX,
  sallyXtoU,
} from './sallyProfile';

export { buildOutwardPane, buildPlanWrappedPane, squareToDisc };
export type SallyCabin = LinearCabin;

const BODY_H = SALLY_DIMENSIONS.maxHeight;
const SY = SALLY_DIMENSIONS.bodyScaleY;
const MAX_W = SALLY_DIMENSIONS.maxHalfW;

/** yFrac (0..1 of maxHeight, world) to the local Y of ctx.body (which is scaled by bodyScaleY). */
export const toLocalY = (yFrac: number): number => (yFrac * BODY_H) / SY;

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
const smoothstep = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

/** Slightly denser ring sampling near the flanks (theta ~ 0 / PI) where wheel arches are cut. */
const warpTheta = (s: number): number => s - 0.32 * Math.sin(2 * s);

export interface ArchSpec {
  /** Wheel center X. */
  x: number;
  /** Wheel center height in world units (not scaled by bodyScaleY). */
  yc: number;
  /** Opening radius, only slightly larger than the tire. */
  radius: number;
}

/** Cap factor that rounds tail/nose tips into a closed blunt end. */
function capScale(u: number): number {
  const c = SALLY_BODY.capLength;
  const e = u < c ? u / c : u > 1 - c ? (1 - u) / c : 1;
  if (e >= 1) return 1;
  return Math.sqrt(Math.max(0, 1 - (1 - e) * (1 - e)));
}

interface BodySection {
  cy: number;
  ry: number;
  halfW: number;
  eU: number;
  eL: number;
  crown: number;
  sc: number;
}

function bodySection(u: number): BodySection {
  const yb = toLocalY(SALLY_BODY.bottom(u));
  const yt = toLocalY(SALLY_BODY.top(u));
  return {
    cy: (yb + yt) * 0.5,
    ry: Math.max(0.02, (yt - yb) * 0.5),
    halfW: SALLY_BODY.halfW(u) * MAX_W,
    eU: SALLY_BODY.expUpper(u),
    eL: SALLY_BODY.expLower(u),
    crown: SALLY_BODY.crown(u),
    sc: capScale(u),
  };
}

const ARCH_BEVEL = 0.07;
const ARCH_DEPTH = 0.42;

export interface SallyShell {
  /** Point on the lower body at car X and ring angle theta (0 = +Z flank, PI/2 = top center). Local coords. */
  point(x: number, theta: number, out: THREE.Vector3, withArch?: boolean): THREE.Vector3;
  /** Outward unit normal of the lower body at (x, theta). */
  normal(x: number, theta: number, out: THREE.Vector3): THREE.Vector3;
  /** Outer flank Z (positive side) of the lower body at car X and world height, ignoring wheel arches. */
  zAtHeight(x: number, yWorld: number): number;
  buildGeometry(): { body: THREE.BufferGeometry; well: THREE.BufferGeometry };
}

export function createSallyShell(arches: ArchSpec[]): SallyShell {
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();

  const raw = (x: number, theta: number, out: THREE.Vector3): BodySection => {
    const u = sallyXtoU(x);
    const sec = bodySection(u);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const pow = 2 / (s >= 0 ? sec.eU : sec.eL);
    const sx = Math.sign(c) * Math.pow(Math.abs(c), pow);
    const sy = Math.sign(s) * Math.pow(Math.abs(s), pow);
    const y = sec.cy + sy * sec.ry * sec.sc + (s > 0 ? sec.crown * sec.sc * Math.pow(s, 1.4) : 0);
    out.set(x, y, sx * sec.halfW * sec.sc);
    return sec;
  };

  const archScore = (x: number, yLocal: number, z: number, halfWsc: number): number => {
    const yw = yLocal * SY;
    let t = 0;
    for (const a of arches) {
      const d = Math.hypot(x - a.x, yw - a.yc);
      const e = (a.radius - d) / ARCH_BEVEL;
      if (e > 0) t = Math.max(t, smoothstep(e));
    }
    if (t === 0) return 0;
    const flank = smoothstep((Math.abs(z) / Math.max(0.001, halfWsc) - 0.4) / 0.3);
    return t * flank;
  };

  const pointScored = (x: number, theta: number, out: THREE.Vector3, withArch: boolean): number => {
    const sec = raw(x, theta, out);
    if (!withArch) return 0;
    const score = archScore(x, out.y, out.z, sec.halfW * sec.sc);
    out.z *= 1 - ARCH_DEPTH * score;
    return score;
  };

  const point: SallyShell['point'] = (x, theta, out, withArch = true) => {
    pointScored(x, theta, out, withArch);
    return out;
  };

  const normal: SallyShell['normal'] = (x, theta, out) => {
    const dx = 0.02;
    const dt = 0.02;
    point(x + dx, theta, tmpA, false);
    point(x - dx, theta, tmpB, false);
    const du = tmpA.clone().sub(tmpB);
    point(x, theta + dt, tmpA, false);
    point(x, theta - dt, tmpB, false);
    const dv = tmpA.clone().sub(tmpB);
    out.crossVectors(du, dv).normalize();
    point(x, theta, tmpC, false);
    const sec = bodySection(sallyXtoU(x));
    tmpA.set(x, sec.cy, 0);
    if (out.dot(tmpC.sub(tmpA)) < 0) out.negate();
    return out;
  };

  const zAtHeight: SallyShell['zAtHeight'] = (x, yWorld) => {
    const yl = yWorld / SY;
    const sec = bodySection(sallyXtoU(x));
    const upper = yl >= sec.cy;
    let lo = 0;
    let hi = Math.PI / 2;
    for (let i = 0; i < 32; i += 1) {
      const mid = (lo + hi) * 0.5;
      raw(x, upper ? mid : -mid, tmpA);
      const y = tmpA.y;
      if (upper ? y < yl : y > yl) lo = mid;
      else hi = mid;
    }
    raw(x, upper ? lo : -lo, tmpA);
    return tmpA.z;
  };

  const buildGeometry: SallyShell['buildGeometry'] = () => {
    const NR = 132;
    const stationU: number[] = [];
    const N = 110;
    for (let k = 0; k <= N; k += 1) stationU.push(0.5 - 0.5 * Math.cos((Math.PI * k) / N));
    for (const a of arches) {
      const x0 = a.x - a.radius - 0.2;
      const x1 = a.x + a.radius + 0.2;
      for (let x = x0; x <= x1; x += 0.03) stationU.push(sallyXtoU(x));
    }
    stationU.sort((p, q) => p - q);
    const us = stationU.filter((u, i) => u >= 0 && u <= 1 && (i === 0 || u - stationU[i - 1] > 1e-4));

    const positions: number[] = [];
    const scores: number[] = [];
    const v = new THREE.Vector3();
    for (const u of us) {
      const x = sallyUtoX(u);
      for (let k = 0; k < NR; k += 1) {
        const theta = warpTheta((k / NR) * Math.PI * 2);
        const sc = pointScored(x, theta, v, true);
        positions.push(v.x, v.y, v.z);
        scores.push(sc);
      }
    }

    const bodyIdx: number[] = [];
    const wellIdx: number[] = [];
    const allIdx: number[] = [];
    for (let r = 0; r < us.length - 1; r += 1) {
      const r0 = r * NR;
      const r1 = (r + 1) * NR;
      for (let i = 0; i < NR; i += 1) {
        const iN = (i + 1) % NR;
        const a = r0 + i;
        const b = r0 + iN;
        const c = r1 + iN;
        const d = r1 + i;
        for (const tri of [
          [a, d, b],
          [b, d, c],
        ] as const) {
          allIdx.push(...tri);
          const mean = (scores[tri[0]] + scores[tri[1]] + scores[tri[2]]) / 3;
          (mean >= 0.5 ? wellIdx : bodyIdx).push(...tri);
        }
      }
    }

    const full = new THREE.BufferGeometry();
    full.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    full.setIndex(allIdx);
    full.computeVertexNormals();
    const pos = full.getAttribute('position');
    const nor = full.getAttribute('normal');

    const make = (idx: number[]): THREE.BufferGeometry => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', pos);
      g.setAttribute('normal', nor);
      g.setIndex(idx);
      return g;
    };
    return { body: make(bodyIdx), well: make(wellIdx) };
  };

  return { point, normal, zAtHeight, buildGeometry };
}

// ---------------------------------------------------------------------------------------------
// Cabin (greenhouse)
// ---------------------------------------------------------------------------------------------

export function createSallyCabin(): SallyCabin {
  return createLinearCabin(SALLY_CABIN, SALLY_DIMENSIONS, sallyUtoX);
}
