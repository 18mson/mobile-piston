import * as THREE from 'three';
import { buildCurvedGlassGridPane } from '../smoothBody';
import {
  KING_BODY,
  KING_CABIN,
  KING_DIMENSIONS,
  kingUtoX,
  kingXtoU,
} from './kingProfile';

const BODY_H = KING_DIMENSIONS.maxHeight;
const SY = KING_DIMENSIONS.bodyScaleY;
const MAX_W = KING_DIMENSIONS.maxHalfW;

/** yFrac (0..1 of maxHeight, world) to the local Y of ctx.body (which is scaled by bodyScaleY). */
export const toLocalY = (yFrac: number): number => (yFrac * BODY_H) / SY;

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
const smoothstep = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

const warpTheta = (s: number): number => s - 0.32 * Math.sin(2 * s);

export interface KingArchSpec {
  x: number;
  yc: number;
  radius: number;
}

function capScale(u: number): number {
  const c = KING_BODY.capLength;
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
  const yb = toLocalY(KING_BODY.bottom(u));
  const yt = toLocalY(KING_BODY.top(u));
  return {
    cy: (yb + yt) * 0.5,
    ry: Math.max(0.02, (yt - yb) * 0.5),
    halfW: KING_BODY.halfW(u) * MAX_W,
    eU: KING_BODY.expUpper(u),
    eL: KING_BODY.expLower(u),
    crown: KING_BODY.crown(u),
    sc: capScale(u),
  };
}

const ARCH_BEVEL = 0.065;
const ARCH_DEPTH = 0.42;

export interface KingShell {
  point(x: number, theta: number, out: THREE.Vector3, withArch?: boolean): THREE.Vector3;
  normal(x: number, theta: number, out: THREE.Vector3): THREE.Vector3;
  zAtHeight(x: number, yWorld: number): number;
  buildGeometry(): { body: THREE.BufferGeometry; well: THREE.BufferGeometry };
}

export function createKingShell(arches: KingArchSpec[]): KingShell {
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();

  const raw = (x: number, theta: number, out: THREE.Vector3): BodySection => {
    const u = kingXtoU(x);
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

  const point: KingShell['point'] = (x, theta, out, withArch = true) => {
    pointScored(x, theta, out, withArch);
    return out;
  };

  const normal: KingShell['normal'] = (x, theta, out) => {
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
    const sec = bodySection(kingXtoU(x));
    tmpA.set(x, sec.cy, 0);
    if (out.dot(tmpC.sub(tmpA)) < 0) out.negate();
    return out;
  };

  const zAtHeight: KingShell['zAtHeight'] = (x, yWorld) => {
    const yl = yWorld / SY;
    const sec = bodySection(kingXtoU(x));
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

  const buildGeometry: KingShell['buildGeometry'] = () => {
    const NR = 132;
    const stationU: number[] = [];
    const N = 120;
    for (let k = 0; k <= N; k += 1) stationU.push(0.5 - 0.5 * Math.cos((Math.PI * k) / N));
    for (const a of arches) {
      const x0 = a.x - a.radius - 0.2;
      const x1 = a.x + a.radius + 0.2;
      for (let x = x0; x <= x1; x += 0.03) stationU.push(kingXtoU(x));
    }
    stationU.sort((p, q) => p - q);
    const us = stationU.filter((u, i) => u >= 0 && u <= 1 && (i === 0 || u - stationU[i - 1] > 1e-4));

    const positions: number[] = [];
    const scores: number[] = [];
    const v = new THREE.Vector3();
    for (const u of us) {
      const x = kingUtoX(u);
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

export interface KingCabin {
  point(u: number, theta: number, out: THREE.Vector3, offset?: number): THREE.Vector3;
  zAtHeight(u: number, yWorld: number): number;
  roofY(u: number): number;
  beltLocalY: number;
  halfWidthAtBelt(u: number): number;
  buildGeometry(): THREE.BufferGeometry;
}

export function createKingCabin(): KingCabin {
  const E = KING_CABIN.exponent;
  const pow = 2 / E;
  const yB = toLocalY(KING_CABIN.beltY);

  const sec = (u: number) => {
    const yT = toLocalY(KING_CABIN.top(u));
    return {
      h: Math.max(0.004, yT - yB),
      w: KING_CABIN.halfW(u) * MAX_W,
      crown: KING_CABIN.crown(u),
    };
  };

  const rawPoint = (u: number, theta: number, out: THREE.Vector3): void => {
    const s = sec(u);
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    const sx = Math.sign(c) * Math.pow(Math.abs(c), pow);
    let y: number;
    if (sn >= 0) y = yB + s.h * Math.pow(sn, pow) + s.crown * Math.pow(sn, 1.4);
    else y = yB + 0.16 * sn;
    out.set(kingUtoX(u), y, sx * s.w);
  };

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();

  const point: KingCabin['point'] = (u, theta, out, offset = 0) => {
    rawPoint(u, theta, out);
    if (offset !== 0) {
      const dt = 0.01;
      rawPoint(u, theta + dt, a);
      rawPoint(u, theta - dt, b);
      const ty = a.y - b.y;
      const tz = a.z - b.z;
      const len = Math.hypot(ty, tz) || 1;
      out.y += (-tz / len) * offset;
      out.z += (ty / len) * offset;
    }
    return out;
  };

  const zAtHeight: KingCabin['zAtHeight'] = (u, yWorld) => {
    const yl = Math.max(yB + 0.001, yWorld / SY);
    let lo = 0;
    let hi = Math.PI / 2;
    for (let i = 0; i < 32; i += 1) {
      const mid = (lo + hi) * 0.5;
      rawPoint(u, mid, a);
      if (a.y < yl) lo = mid;
      else hi = mid;
    }
    rawPoint(u, lo, a);
    return a.z;
  };

  const buildGeometry: KingCabin['buildGeometry'] = () => {
    const NS = 76;
    const NR = 56;
    const positions: number[] = [];
    const indices: number[] = [];
    const v = new THREE.Vector3();
    for (let i = 0; i <= NS; i += 1) {
      const u = KING_CABIN.uStart + ((KING_CABIN.uEnd - KING_CABIN.uStart) * i) / NS;
      for (let k = 0; k < NR; k += 1) {
        rawPoint(u, warpTheta((k / NR) * Math.PI * 2), v);
        positions.push(v.x, v.y, v.z);
      }
    }
    for (let r = 0; r < NS; r += 1) {
      const r0 = r * NR;
      const r1 = (r + 1) * NR;
      for (let i = 0; i < NR; i += 1) {
        const iN = (i + 1) % NR;
        indices.push(r0 + i, r1 + i, r0 + iN, r0 + iN, r1 + i, r1 + iN);
      }
    }
    for (const [ring, flip] of [
      [0, false],
      [NS, true],
    ] as const) {
      const ci = positions.length / 3;
      let cx = 0;
      let cy = 0;
      for (let k = 0; k < NR; k += 1) {
        cx += positions[(ring * NR + k) * 3];
        cy += positions[(ring * NR + k) * 3 + 1];
      }
      positions.push(cx / NR, cy / NR, 0);
      for (let k = 0; k < NR; k += 1) {
        const p = ring * NR + k;
        const q = ring * NR + ((k + 1) % NR);
        if (flip) indices.push(ci, q, p);
        else indices.push(ci, p, q);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  return {
    point,
    zAtHeight,
    roofY: (u) => yB + sec(u).h + sec(u).crown,
    beltLocalY: yB,
    halfWidthAtBelt: (u) => sec(u).w,
    buildGeometry,
  };
}

export function buildOutwardPane(
  segU: number,
  segV: number,
  fn: (u: number, v: number, out: THREE.Vector3) => void,
  awayFrom: THREE.Vector3,
): THREE.BufferGeometry {
  let geo = buildCurvedGlassGridPane(segU, segV, fn, false);
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const mid = Math.floor((segV / 2) * (segU + 1) + segU / 2);
  const p = new THREE.Vector3().fromBufferAttribute(pos, mid);
  const n = new THREE.Vector3().fromBufferAttribute(nor, mid);
  if (n.dot(p.sub(awayFrom)) < 0) {
    geo.dispose();
    geo = buildCurvedGlassGridPane(segU, segV, fn, true);
  }
  return geo;
}

export function squareToDisc(a: number, b: number): [number, number] {
  return [a * Math.sqrt(1 - (b * b) / 2), b * Math.sqrt(1 - (a * a) / 2)];
}
