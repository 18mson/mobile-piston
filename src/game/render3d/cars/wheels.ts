import * as THREE from 'three';
import { addEdgeLines, addOutline, createToonMaterial } from './primitives';
import type { CarBuildContext, LoftStation, WheelSpec } from './types';

export interface WheelArchDescriptor {
  centerX: number;
  centerY: number;
  centerZ: number;
  wheelOuterZ: number;
  innerRadius: number;
  lipWidth: number;
  depth: number;
  flare: number;
  topTuck: number;
  aLow: number;
  aHigh: number;
  yBot: number;
  yTop: number;
  yScale: number;
  front: boolean;
}

function hullAt(
  hulls: LoftStation[][],
  x: number,
): { yBot: number; yTop: number; wBot: number; wMid: number; wTop: number } | null {
  let best: { yBot: number; yTop: number; wBot: number; wMid: number; wTop: number } | null = null;
  for (const st of hulls) {
    for (let i = 0; i < st.length - 1; i += 1) {
      const a = st[i];
      const b = st[i + 1];
      const hi = Math.max(a.x, b.x);
      const lo = Math.min(a.x, b.x);
      if (x > hi || x < lo) continue;
      const t = (x - a.x) / (b.x - a.x || 1);
      const lerp = (u: number, v: number) => u + (v - u) * t;
      const cur = {
        yBot: lerp(a.yBot, b.yBot),
        yTop: lerp(a.yTop, b.yTop),
        wBot: lerp(a.wBot, b.wBot),
        wMid: lerp(a.wMid, b.wMid),
        wTop: lerp(a.wTop, b.wTop),
      };
      if (!best || cur.wMid > best.wMid) best = cur;
    }
  }
  return best;
}

function hullXRange(hulls: LoftStation[][]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const st of hulls) {
    for (const s of st) {
      lo = Math.min(lo, s.x);
      hi = Math.max(hi, s.x);
    }
  }
  return [lo, hi];
}

function localWallZ(hulls: LoftStation[][], x: number, fallback: number): number {
  const [lo, hi] = hullXRange(hulls);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return fallback;
  const cx = THREE.MathUtils.clamp(x, lo, hi);
  const h = hullAt(hulls, cx);
  return h ? Math.max(h.wMid, h.wBot) : fallback;
}

export function computeWheelArchDescriptor(
  ctx: CarBuildContext,
  spec: WheelSpec,
  front: boolean,
): { r: number; wx: number; wz: number; sgn: number; arch: WheelArchDescriptor | null } {
  const { radius, width, x, z } = spec;
  const ySc = ctx.body.scale.y;
  let r = radius;
  let wx = x;
  let wz = z;
  const sgn = z >= 0 ? 1 : -1;
  let arch: WheelArchDescriptor | null = null;

  if (!ctx.openWheel && ctx.hulls.length > 0) {
    // Push closed-body axles toward the corners and clamp radius to fit beneath the fender top.
    const [lo, hi] = hullXRange(ctx.hulls);
    const margin = radius * 0.8 + 0.2;
    wx = THREE.MathUtils.clamp(x * 1.1, lo + margin, hi - margin);

    const hull = hullAt(ctx.hulls, wx);
    if (hull) {
      const wellK = 1.22;
      const topG = hull.yTop * ySc;
      const targetR = radius * 0.84;
      const maxR = (topG - 0.14) / (0.95 + wellK);
      r = Math.max(targetR * 0.76, Math.min(targetR, maxR));
      const cy = r * 0.95;
      const wall = Math.max(hull.wMid, hull.wBot);
      const wallOffset = spec.wallOffset ?? 0.1;
      const wheelOuterZ = wall + wallOffset;
      wz = sgn * (wheelOuterZ - width / 2);

      const innerRadius = r * wellK;
      const dLow = THREE.MathUtils.clamp(hull.yBot * ySc - cy, -innerRadius * 0.98, innerRadius * 0.98);
      const dHigh = THREE.MathUtils.clamp(topG - 0.03 - cy, dLow + 0.2, innerRadius);
      arch = {
        centerX: wx,
        centerY: cy,
        centerZ: wall,
        wheelOuterZ,
        innerRadius,
        lipWidth: spec.lipWidth ?? 0.22,
        depth: 0.68,
        flare: spec.archFlare ?? 0.045,
        topTuck: spec.archTopTuck ?? 0,
        aLow: Math.asin(dLow / innerRadius),
        aHigh: Math.asin(Math.min(1, dHigh / innerRadius)),
        yBot: hull.yBot * ySc,
        yTop: topG,
        yScale: ySc,
        front,
      };
    }
  }

  return { r, wx, wz, sgn, arch };
}

function buildContouredLipGeometry(
  ctx: CarBuildContext,
  arch: WheelArchDescriptor,
  sgn: number,
  from: number,
  to: number,
): THREE.BufferGeometry {
  const segs = 22;
  const rings = 6;
  const positions: number[] = [];
  const indices: number[] = [];
  const peakZ = arch.wheelOuterZ + arch.flare;
  const rimZ = arch.wheelOuterZ + arch.flare * 0.66;

  for (let i = 0; i <= segs; i += 1) {
    const theta = THREE.MathUtils.lerp(from, to, i / segs);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    for (let j = 0; j <= rings; j += 1) {
      const u = j / rings;
      const rad = arch.innerRadius + u * arch.lipWidth;
      const vx = arch.centerX + rad * cosT;
      const rawY = arch.centerY + rad * sinT;
      const vy = THREE.MathUtils.clamp(rawY, arch.yBot, arch.yTop) / arch.yScale;
      const yFrac = arch.topTuck > 0 ? THREE.MathUtils.clamp((rawY - arch.centerY) / (arch.yTop - arch.centerY || 1), 0, 1) : 0;
      const tuck = arch.topTuck * yFrac * yFrac;
      const bodyZ = localWallZ(ctx.hulls, vx, arch.centerZ) - 0.025 - tuck;

      // Smooth rounded fender pod: rim sits outside wheelOuterZ, peaks at u=0.25, blends tangentially into bodyZ at u=1
      const localPeakZ = peakZ - tuck * 0.55;
      let worldZ: number;
      if (u <= 0.25) {
        const t = u / 0.25;
        worldZ = THREE.MathUtils.lerp(rimZ, localPeakZ, Math.sin((t * Math.PI) / 2));
      } else {
        const t = (u - 0.25) / 0.75;
        const smooth = t * t * (3 - 2 * t);
        worldZ = THREE.MathUtils.lerp(localPeakZ, bodyZ, smooth);
      }
      positions.push(vx, vy, sgn * worldZ);
    }
  }

  const stride = rings + 1;
  for (let i = 0; i < segs; i += 1) {
    for (let j = 0; j < rings; j += 1) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      if (sgn > 0) {
        indices.push(a, d, b, b, d, c);
      } else {
        indices.push(a, b, d, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildContouredWellGeometry(
  ctx: CarBuildContext,
  arch: WheelArchDescriptor,
  sgn: number,
): THREE.BufferGeometry {
  const segs = 22;
  const from = arch.aLow;
  const to = Math.PI - arch.aLow;
  const positions: number[] = [];
  const indices: number[] = [];
  const zOuter = sgn * (arch.wheelOuterZ + 0.03);

  for (let i = 0; i <= segs; i += 1) {
    const theta = THREE.MathUtils.lerp(from, to, i / segs);
    const vx = arch.centerX + arch.innerRadius * Math.cos(theta);
    const vy = (arch.centerY + arch.innerRadius * Math.sin(theta)) / arch.yScale;
    const baseZ = localWallZ(ctx.hulls, vx, arch.centerZ);
    const zInner = sgn * (baseZ - arch.depth);
    positions.push(vx, vy, zOuter, vx, vy, zInner);
  }

  // Center vertex on the back wall of the wheel well
  const backCenterIdx = positions.length / 3;
  positions.push(
    arch.centerX,
    arch.centerY / arch.yScale,
    sgn * (arch.centerZ - arch.depth),
  );

  for (let i = 0; i < segs; i += 1) {
    const o0 = i * 2;
    const i0 = i * 2 + 1;
    const o1 = (i + 1) * 2;
    const i1 = (i + 1) * 2 + 1;
    // Inward-facing tunnel wall (visible from outside through the arch opening)
    if (sgn > 0) {
      indices.push(o0, i0, o1, o1, i0, i1);
      indices.push(i0, backCenterIdx, i1);
    } else {
      indices.push(o0, o1, i0, o1, i1, i0);
      indices.push(i0, i1, backCenterIdx);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function addWheelWell(ctx: CarBuildContext, arch: WheelArchDescriptor, sgn: number): void {
  const wellGeo = buildContouredWellGeometry(ctx, arch, sgn);
  const well = new THREE.Mesh(wellGeo, ctx.mats.well);
  addOutline(well, ctx.mats.outline, 0.022);
  ctx.body.add(well);

  const lipMat = !arch.front && ctx.mats.rearLip ? ctx.mats.rearLip : ctx.mats.lip;
  const lipGeo = buildContouredLipGeometry(ctx, arch, sgn, arch.aLow, Math.PI - arch.aLow);
  const lip = new THREE.Mesh(lipGeo, lipMat);
  addOutline(lip, ctx.mats.outline, 0.028);
  addEdgeLines(lip, lipGeo, 32);
  ctx.body.add(lip);
}

function attachRim(
  ctx: CarBuildContext,
  tire: THREE.Mesh,
  r: number,
  width: number,
  rimColor: string,
  whitewall: boolean,
): void {
  const rimRadius = r * 0.58;
  const rimWidth = width + 0.06;
  const rimOverride = ctx.palette.rim;
  const effectiveRimColor = rimOverride?.color ?? rimColor;
  const rimStyle = rimOverride?.style ?? 'disc';

  const makeDiscGeo = (radius: number, depth: number, radialSegments = 16) => {
    const geo = new THREE.CylinderGeometry(radius, radius, depth, radialSegments);
    geo.rotateX(Math.PI / 2);
    return geo;
  };

  if (rimStyle === 'spoke') {
    tire.add(new THREE.Mesh(makeDiscGeo(rimRadius * 0.96, rimWidth * 0.85), createToonMaterial('#2e3742')));

    const spokeMat = createToonMaterial(effectiveRimColor);
    const spokeGeo = new THREE.BoxGeometry(rimRadius * 1.88, Math.max(0.06, rimRadius * 0.24), rimWidth * 1.02);
    for (let i = 0; i < 3; i += 1) {
      const spoke = new THREE.Mesh(spokeGeo, spokeMat);
      spoke.rotation.z = (i * Math.PI) / 3;
      tire.add(spoke);
    }
    tire.add(new THREE.Mesh(makeDiscGeo(rimRadius * 0.36, rimWidth + 0.04, 12), createToonMaterial('#3a4350')));
    return;
  }

  if (rimStyle === 'dish') {
    const dishRadius = Math.min(r * 0.66, whitewall ? r * 0.72 : r * 0.68);
    const dish = new THREE.Mesh(makeDiscGeo(dishRadius, rimWidth), createToonMaterial(effectiveRimColor));
    dish.castShadow = true;
    tire.add(dish);
    tire.add(new THREE.Mesh(makeDiscGeo(dishRadius * 0.72, rimWidth + 0.015), createToonMaterial('#222933')));
    tire.add(new THREE.Mesh(makeDiscGeo(dishRadius * 0.34, rimWidth + 0.03, 12), createToonMaterial(effectiveRimColor)));
    return;
  }

  const rim = new THREE.Mesh(makeDiscGeo(rimRadius, rimWidth), createToonMaterial(effectiveRimColor));
  rim.castShadow = true;
  tire.add(rim);
  const capGeo = new THREE.SphereGeometry(rimRadius * 0.38, 10, 6);
  capGeo.scale(1, 1, 0.35);
  const capMat = createToonMaterial('#3a4350');
  for (const side of [-1, 1]) {
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.z = side * (rimWidth * 0.5 + 0.01);
    tire.add(cap);
  }
}

export function addWheel(
  ctx: CarBuildContext,
  spec: WheelSpec,
  front: boolean,
): void {
  const { width, rimColor, whitewall = false } = spec;
  const { r, wx, wz, sgn, arch } = spec.fixedPlacement
    ? { r: spec.radius, wx: spec.x, wz: spec.z, sgn: spec.z >= 0 ? 1 : -1, arch: null }
    : computeWheelArchDescriptor(ctx, spec, front);

  const pivot = new THREE.Group();
  pivot.position.set(wx, r * 0.95, wz);

  const tireGeo = new THREE.CylinderGeometry(r, r, width, 24);
  tireGeo.rotateX(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, createToonMaterial(ctx.palette.wheel));
  tire.castShadow = true;
  addOutline(tire, ctx.mats.outline, 0.05);
  pivot.add(tire);

  if (whitewall) {
    const wallGeo = new THREE.CylinderGeometry(r * 0.78, r * 0.78, width + 0.03, 20);
    wallGeo.rotateX(Math.PI / 2);
    tire.add(new THREE.Mesh(wallGeo, createToonMaterial('#ece6d8')));
  }

  attachRim(ctx, tire, r, width, rimColor, whitewall);
  ctx.group.add(pivot);
  ctx.wheels.push({ pivot, mesh: tire, front });

  if (arch) {
    addWheelWell(ctx, arch, sgn);
  }
}

export function addAxlePair(ctx: CarBuildContext, front: WheelSpec, rear: WheelSpec): void {
  for (const side of [-1, 1]) {
    addWheel(ctx, { ...front, z: side * front.z }, true);
    addWheel(ctx, { ...rear, z: side * rear.z }, false);
  }
}
