import * as THREE from 'three';

export interface SuperellipseStation {
  x: number;
  yBot: number;
  yTop: number;
  halfW: number;
  topHalfW?: number;
  exponent?: number;
  crown?: number;
  shoulder?: number;
}

export interface LoftBodyOptions {
  ringSegments?: number;
  closeEnds?: boolean;
  tipExtension?: number;
}

function sampleRingPoint(
  st: SuperellipseStation,
  theta: number,
  scale = 1,
): [number, number] {
  const exp = st.exponent ?? 2.6;
  const pow = 2 / exp;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const sx = Math.sign(cosT) * Math.pow(Math.abs(cosT), pow);
  const sy = Math.sign(sinT) * Math.pow(Math.abs(sinT), pow);

  const cy = (st.yBot + st.yTop) * 0.5;
  const ry = Math.max(0.02, (st.yTop - st.yBot) * 0.5) * scale;
  const crown = (st.crown ?? 0) * scale;
  const shoulder = st.shoulder ?? 0;

  const y = cy + sy * ry + (sinT > 0 ? crown * Math.pow(sinT, 1.4) : 0);
  const shoulderBoost = shoulder > 0 ? 1 + shoulder * Math.exp(-Math.pow((sinT - 0.32) / 0.38, 2)) : 1;
  const topFrac = Math.max(0, Math.min(1, (sy + 1) * 0.5));
  const wAtY = st.topHalfW !== undefined ? THREE.MathUtils.lerp(st.halfW, st.topHalfW, topFrac) : st.halfW;
  const z = sx * wAtY * scale * shoulderBoost;
  return [y, z];
}

/**
 * Reusable lofted superellipse body builder.
 * Connects consecutive cross-section stations into a smooth closed mesh with rounded smoothstep tips.
 */
export function loftSuperellipseBody(
  stations: SuperellipseStation[],
  opts: LoftBodyOptions = {},
): THREE.BufferGeometry {
  const segs = opts.ringSegments ?? 20;
  const closeEnds = opts.closeEnds ?? true;
  const tipExt = opts.tipExtension ?? 0.08;

  const rings: { x: number; pts: [number, number][] }[] = [];

  if (closeEnds && stations.length >= 2) {
    const tail = stations[0];
    const dir = tail.x < stations[stations.length - 1].x ? -1 : 1;
    for (const [dx, sc] of [
      [dir * tipExt, 0.25],
      [dir * tipExt * 0.45, 0.7],
    ] as const) {
      const pts: [number, number][] = [];
      for (let i = 0; i < segs; i += 1) {
        pts.push(sampleRingPoint(tail, (i / segs) * Math.PI * 2, sc));
      }
      rings.push({ x: tail.x + dx, pts });
    }
  }

  for (const st of stations) {
    const pts: [number, number][] = [];
    for (let i = 0; i < segs; i += 1) {
      pts.push(sampleRingPoint(st, (i / segs) * Math.PI * 2, 1));
    }
    rings.push({ x: st.x, pts });
  }

  if (closeEnds && stations.length >= 2) {
    const nose = stations[stations.length - 1];
    const dir = nose.x > stations[0].x ? 1 : -1;
    for (const [dx, sc] of [
      [dir * tipExt * 0.45, 0.7],
      [dir * tipExt, 0.25],
    ] as const) {
      const pts: [number, number][] = [];
      for (let i = 0; i < segs; i += 1) {
        pts.push(sampleRingPoint(nose, (i / segs) * Math.PI * 2, sc));
      }
      rings.push({ x: nose.x + dx, pts });
    }
  }

  const positions: number[] = [];
  const indices: number[] = [];

  for (const r of rings) {
    for (const [y, z] of r.pts) {
      positions.push(r.x, y, z);
    }
  }

  const forwardX = stations[stations.length - 1].x >= stations[0].x;
  for (let r = 0; r < rings.length - 1; r += 1) {
    const r0 = r * segs;
    const r1 = (r + 1) * segs;
    for (let i = 0; i < segs; i += 1) {
      const iNext = (i + 1) % segs;
      const a = r0 + i;
      const b = r0 + iNext;
      const c = r1 + iNext;
      const d = r1 + i;
      if (forwardX) {
        indices.push(a, d, b, b, d, c);
      } else {
        indices.push(a, b, d, b, c, d);
      }
    }
  }

  if (closeEnds && rings.length >= 2) {
    const first = rings[0];
    const last = rings[rings.length - 1];
    const dirTail = forwardX ? -1 : 1;
    const tailTipIdx = positions.length / 3;
    const firstCenterY = (stations[0].yBot + stations[0].yTop) * 0.5;
    positions.push(first.x + dirTail * tipExt * 0.25, firstCenterY, 0);

    const noseTipIdx = positions.length / 3;
    const lastCenterY = (stations[stations.length - 1].yBot + stations[stations.length - 1].yTop) * 0.5;
    positions.push(last.x - dirTail * tipExt * 0.25, lastCenterY, 0);

    const lastBase = (rings.length - 1) * segs;
    for (let i = 0; i < segs; i += 1) {
      const iNext = (i + 1) % segs;
      if (forwardX) {
        indices.push(tailTipIdx, i, iNext);
        indices.push(noseTipIdx, lastBase + iNext, lastBase + i);
      } else {
        indices.push(tailTipIdx, iNext, i);
        indices.push(noseTipIdx, lastBase + i, lastBase + iNext);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
