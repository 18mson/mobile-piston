import * as THREE from 'three';
import { buildCurvedGlassGridPane } from '../smoothBody';

export interface LinearCabinSpec {
  uStart: number;
  uEnd: number;
  beltY: number;
  top: (u: number) => number;
  halfW: (u: number) => number;
  crown: (u: number) => number;
  /** Constant inward tumblehome slope dz / dyLocal along the side glass wall (e.g. 0.23 ~ 13 deg). */
  wallSlope?: number;
}

export interface LinearCabinDims {
  maxHeight: number;
  bodyScaleY: number;
  maxHalfW: number;
}

export interface LinearCabin {
  /** Point on the cabin surface; upper arc theta in [0, PI] (0 = +Z belt, PI/2 = roof center). */
  point(u: number, theta: number, out: THREE.Vector3, offset?: number): THREE.Vector3;
  /** Point on the upper cabin surface at u and lateral zTarget (clamped inside roof edge), with outward offset. */
  pointAtZ(u: number, zTarget: number, out: THREE.Vector3, offset?: number): THREE.Vector3;
  /** Outer Z (positive side) of the cabin at car u and world height. */
  zAtHeight(u: number, yWorld: number): number;
  /** Width of the upper roof edge (before corner fillet drops onto side wall) at car u. */
  roofEdgeZ(u: number): number;
  /** Outward normal of the flat slanted side glass wall (local coords, unit length). */
  sideWallNormal(side: 1 | -1, out: THREE.Vector3): THREE.Vector3;
  /** Roof height (local Y) along the center line. */
  roofY(u: number): number;
  beltLocalY: number;
  halfWidthAtBelt(u: number): number;
  buildGeometry(): THREE.BufferGeometry;
}

const THETA_WALL = 0.54 * (Math.PI / 2);
const THETA_CORNER = 0.74 * (Math.PI / 2);

/**
 * Shared greenhouse/cabin builder with a straight slanted side wall (constant tumblehome),
 * small rounded roof-corner fillet, thin roof crown, and downward skirt inside the body.
 */
export function createLinearCabin(
  spec: LinearCabinSpec,
  dims: LinearCabinDims,
  uToX: (u: number) => number,
): LinearCabin {
  const SY = dims.bodyScaleY;
  const MAX_W = dims.maxHalfW;
  const BODY_H = dims.maxHeight;
  const toLocalY = (yFrac: number): number => (yFrac * BODY_H) / SY;
  const yB = toLocalY(spec.beltY);
  const wallSlope = spec.wallSlope ?? 0.23;

  const sec = (u: number) => {
    const yT = toLocalY(spec.top(u));
    const h = Math.max(0.01, yT - yB);
    const cornerH = Math.min(h * 0.22, 0.12);
    const wallH = Math.max(0.002, h - cornerH);
    const wBelt = spec.halfW(u) * MAX_W;
    const wRoofEdge = Math.max(0.22, wBelt - wallH * wallSlope);
    const cornerR = Math.min(cornerH * 1.15, wRoofEdge * 0.22);
    return {
      h,
      cornerH,
      wallH,
      wBelt,
      wRoofEdge,
      cornerR,
      crown: spec.crown(u),
    };
  };

  const rawPoint = (u: number, theta: number, out: THREE.Vector3): void => {
    const s = sec(u);
    const sn = Math.sin(theta);
    const cs = Math.cos(theta);

    if (sn < 0) {
      // Skirt extends inside the lower body so there is never a gap or V-groove at the belt.
      const y = yB + 0.16 * sn;
      const z = cs * (s.wBelt - 0.02 * Math.abs(sn));
      out.set(uToX(u), y, z);
      return;
    }

    const sgn = cs >= 0 ? 1 : -1;
    const th = cs >= 0 ? theta : Math.PI - theta;
    let y: number;
    let zMag: number;

    if (th <= THETA_WALL) {
      const t = th / THETA_WALL;
      y = yB + t * s.wallH;
      zMag = s.wBelt - t * (s.wBelt - s.wRoofEdge);
    } else if (th <= THETA_CORNER) {
      const phi = ((th - THETA_WALL) / (THETA_CORNER - THETA_WALL)) * (Math.PI / 2);
      y = yB + s.wallH + s.cornerH * Math.sin(phi);
      zMag = s.wRoofEdge - s.cornerR + s.cornerR * Math.cos(phi);
    } else {
      const t = (th - THETA_CORNER) / (Math.PI / 2 - THETA_CORNER);
      y = yB + s.h + s.crown * Math.sin(t * (Math.PI / 2));
      zMag = (s.wRoofEdge - s.cornerR) * (1 - t);
    }

    out.set(uToX(u), y, sgn * zMag);
  };

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();

  const point: LinearCabin['point'] = (u, theta, out, offset = 0) => {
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

  const zAtHeight: LinearCabin['zAtHeight'] = (u, yWorld) => {
    const yl = yWorld / SY;
    const s = sec(u);
    if (yl <= yB) return s.wBelt;
    if (yl <= yB + s.wallH) {
      return s.wBelt - (yl - yB) * wallSlope;
    }
    if (yl <= yB + s.h) {
      const sinPhi = Math.min(1, Math.max(0, (yl - (yB + s.wallH)) / Math.max(1e-4, s.cornerH)));
      const cosPhi = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));
      return s.wRoofEdge - s.cornerR + s.cornerR * cosPhi;
    }
    return Math.max(0, s.wRoofEdge - s.cornerR);
  };

  const sideWallNormal: LinearCabin['sideWallNormal'] = (side, out) => {
    const len = Math.hypot(wallSlope, 1);
    return out.set(0, wallSlope / len, (side * 1) / len);
  };

  const pointAtZ: LinearCabin['pointAtZ'] = (u, zTarget, out, offset = 0) => {
    const s = sec(u);
    const maxZ = s.wRoofEdge;
    const clampedZ = Math.max(-maxZ, Math.min(maxZ, zTarget));
    const absZ = Math.abs(clampedZ);
    const flatLimit = Math.max(0, s.wRoofEdge - s.cornerR);
    let theta: number;
    if (absZ <= flatLimit) {
      const t = flatLimit > 1e-4 ? 1 - absZ / flatLimit : 1;
      const thPos = THETA_CORNER + t * (Math.PI / 2 - THETA_CORNER);
      theta = clampedZ >= 0 ? thPos : Math.PI - thPos;
    } else {
      const cosPhi = Math.min(1, Math.max(0, (absZ - flatLimit) / Math.max(1e-4, s.cornerR)));
      const phi = Math.acos(cosPhi);
      const thPos = THETA_WALL + (phi / (Math.PI / 2)) * (THETA_CORNER - THETA_WALL);
      theta = clampedZ >= 0 ? thPos : Math.PI - thPos;
    }
    return point(u, theta, out, offset);
  };

  const buildGeometry: LinearCabin['buildGeometry'] = () => {
    const NS = 76;
    const NR = 64;
    const positions: number[] = [];
    const indices: number[] = [];
    const v = new THREE.Vector3();

    // Sample ring angles densely around the straight wall, corner fillet, and roof.
    const ringThetas: number[] = [];
    for (let k = 0; k < NR; k += 1) {
      ringThetas.push((k / NR) * Math.PI * 2);
    }

    for (let i = 0; i <= NS; i += 1) {
      const u = spec.uStart + ((spec.uEnd - spec.uStart) * i) / NS;
      for (let k = 0; k < NR; k += 1) {
        const th = ringThetas[k];
        // Normalize angle to [-PI, PI] for sin/cos consistency
        const normTh = th > Math.PI ? th - Math.PI * 2 : th;
        rawPoint(u, normTh, v);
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
    pointAtZ,
    zAtHeight,
    roofEdgeZ: (u) => sec(u).wRoofEdge,
    sideWallNormal,
    roofY: (u) => yB + sec(u).h + sec(u).crown,
    beltLocalY: yB,
    halfWidthAtBelt: (u) => sec(u).wBelt,
    buildGeometry,
  };
}

export interface PlanWrappedPaneSpec {
  uBot: number;
  uTop: number;
  /** World X sweep at bottom left/right corners (positive = wrap-around). */
  sweepBot: number;
  /** World X sweep at top left/right corners. */
  sweepTop: number;
  /** -1 for windshield (corners sweep backward), +1 for rear glass (corners sweep forward). */
  sweepDir: -1 | 1;
  /** Constant pillar margin inside the roof edge (world units). */
  pillarMargin: number;
  /** Car length for converting world sweep to normalized u. */
  carLength: number;
  offset?: number;
}

/**
 * Builds a windshield or rear glass pane with plan-view wrap-around curvature (sweep)
 * and constant A/C-pillar margin from bottom to top.
 */
export function buildPlanWrappedPane(
  cabin: LinearCabin,
  spec: PlanWrappedPaneSpec,
  awayFrom: THREE.Vector3,
  segU = 16,
  segV = 8,
): THREE.BufferGeometry {
  const offset = spec.offset ?? 0.012;
  return buildOutwardPane(
    segU,
    segV,
    (t, v, out) => {
      const uBase = spec.uBot + (spec.uTop - spec.uBot) * v;
      const sweepAmt = spec.sweepBot + (spec.sweepTop - spec.sweepBot) * v;
      const dx = 2 * t - 1;
      const u = uBase + (spec.sweepDir * sweepAmt * dx * dx) / spec.carLength;
      const halfSpanZ = Math.max(0.15, cabin.roofEdgeZ(u) - spec.pillarMargin);
      cabin.pointAtZ(u, dx * halfSpanZ, out, offset);
    },
    awayFrom,
  );
}

/**
 * Builds a curved glass/lens pane and flips its winding so the face normal points away from
 * `awayFrom` (a point inside the car), no matter how its u/v grid happens to be laid out.
 */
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

/** Maps a square grid onto a disc so lens panes get round/oval corners. */
export function squareToDisc(a: number, b: number): [number, number] {
  return [a * Math.sqrt(1 - (b * b) / 2), b * Math.sqrt(1 - (a * a) / 2)];
}
