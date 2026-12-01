import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { setGlassBounds } from '../glassMaterial';
import type { CarBuildContext, LoftStation } from './types';

export const OUTLINE_COLOR = '#161c24';

let sharedToonRamp: THREE.DataTexture | null = null;

export function getToonRamp(): THREE.DataTexture {
  if (sharedToonRamp) return sharedToonRamp;
  // Four crisp cel-shading bands: deep shadow, shadow, midtone, highlight.
  const data = new Uint8Array([
    92, 92, 92, 255,
    148, 148, 148, 255,
    206, 206, 206, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedToonRamp = tex;
  return tex;
}

export function createToonMaterial(hex: string, transparent = false, opacity = 1): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({
    color: hex,
    gradientMap: getToonRamp(),
    transparent,
    opacity,
  });
}

export function addOutline(
  mesh: THREE.Mesh,
  outlineMat: THREE.Material,
  thickness = 0.065,
): void {
  const src = mesh.geometry;
  if (!src.attributes.normal) src.computeVertexNormals();
  const outGeo = src.clone();
  const pos = outGeo.attributes.position;
  const norm = outGeo.attributes.normal;
  if (pos && norm) {
    for (let i = 0; i < pos.count; i += 1) {
      pos.setXYZ(
        i,
        pos.getX(i) + norm.getX(i) * thickness,
        pos.getY(i) + norm.getY(i) * thickness,
        pos.getZ(i) + norm.getZ(i) * thickness,
      );
    }
    pos.needsUpdate = true;
  }
  mesh.add(new THREE.Mesh(outGeo, outlineMat));
}

export function addLoft(
  ctx: CarBuildContext,
  stations: LoftStation[],
  material: THREE.Material,
  outlineThickness = 0.065,
  cast = true,
): THREE.Mesh {
  // Record lower-body lofts so wheel arches clip cleanly to fender contours.
  if (stations.length >= 2 && stations[0].yBot <= 0.62) {
    ctx.hulls.push(stations);
  }

  const ringSize = 8;
  const positions: number[] = [];
  const indices: number[] = [];

  for (const s of stations) {
    const yMid = s.yBot + (s.yTop - s.yBot) * 0.56;
    const crown = s.crown ?? 0.08;
    const ring: [number, number, number][] = [
      [s.x, s.yTop + crown, 0],
      [s.x, s.yTop, -s.wTop],
      [s.x, yMid, -s.wMid],
      [s.x, s.yBot, -s.wBot],
      [s.x, s.yBot, 0],
      [s.x, s.yBot, s.wBot],
      [s.x, yMid, s.wMid],
      [s.x, s.yTop, s.wTop],
    ];
    for (const [px, py, pz] of ring) {
      positions.push(px, py, pz);
    }
  }

  for (let i = 0; i < stations.length - 1; i += 1) {
    const r0 = i * ringSize;
    const r1 = (i + 1) * ringSize;
    for (let j = 0; j < ringSize; j += 1) {
      const jNext = (j + 1) % ringSize;
      const a = r0 + j;
      const b = r0 + jNext;
      const c = r1 + j;
      const d = r1 + jNext;
      indices.push(a, b, c, b, d, c);
    }
  }

  const front = stations[0];
  const fCenterIdx = positions.length / 3;
  positions.push(front.x, (front.yBot + front.yTop) * 0.5, 0);
  for (let j = 0; j < ringSize; j += 1) {
    indices.push(fCenterIdx, j, (j + 1) % ringSize);
  }

  const last = stations[stations.length - 1];
  const lBase = (stations.length - 1) * ringSize;
  const lCenterIdx = positions.length / 3;
  positions.push(last.x, (last.yBot + last.yTop) * 0.5, 0);
  for (let j = 0; j < ringSize; j += 1) {
    indices.push(lCenterIdx, lBase + ((j + 1) % ringSize), lBase + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  ctx.body.add(mesh);
  if (outlineThickness > 0) {
    addOutline(mesh, ctx.mats.outline, outlineThickness);
  }
  return mesh;
}

function sampleStationAtX(stations: LoftStation[], x: number): LoftStation {
  if (x >= stations[0].x) return { ...stations[0], x };
  const last = stations[stations.length - 1];
  if (x <= last.x) return { ...last, x };

  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i];
    const b = stations[i + 1];
    if (x <= a.x && x >= b.x) {
      const span = Math.max(1e-5, a.x - b.x);
      const t = (a.x - x) / span;
      return {
        x,
        yBot: a.yBot + (b.yBot - a.yBot) * t,
        yTop: a.yTop + (b.yTop - a.yTop) * t,
        wBot: a.wBot + (b.wBot - a.wBot) * t,
        wMid: a.wMid + (b.wMid - a.wMid) * t,
        wTop: a.wTop + (b.wTop - a.wTop) * t,
        crown: (a.crown ?? 0.08) + ((b.crown ?? 0.08) - (a.crown ?? 0.08)) * t,
      };
    }
  }
  return { ...last, x };
}

function sliceStations(
  stations: LoftStation[],
  xFront: number,
  xBack: number,
  widen = 0,
  raiseTop = 0,
): LoftStation[] {
  const out: LoftStation[] = [];
  const pushAdjusted = (s: LoftStation) => {
    out.push({
      x: s.x,
      yBot: s.yBot,
      yTop: s.yTop + raiseTop,
      wBot: s.wBot + widen,
      wMid: s.wMid + widen,
      wTop: s.wTop + widen,
      crown: s.crown,
    });
  };
  pushAdjusted(sampleStationAtX(stations, xFront));
  for (const st of stations) {
    if (st.x < xFront - 0.01 && st.x > xBack + 0.01) {
      pushAdjusted(st);
    }
  }
  pushAdjusted(sampleStationAtX(stations, xBack));
  return out;
}

export function addGreenhouse(
  ctx: CarBuildContext,
  stations: LoftStation[],
  outlineThickness = 0.055,
): void {
  const { glass: glassMat, pillar: pillarMat } = ctx.mats;
  const spec = ctx.ghSpec;
  if (!spec || stations.length < 2) {
    addLoft(ctx, stations, glassMat, outlineThickness);
    return;
  }

  const xMax = stations[0].x;
  const xMin = stations[stations.length - 1].x;
  const totalLen = Math.max(0.2, xMax - xMin);

  let yMin = Infinity;
  let yMax = -Infinity;
  let zMax = 0;
  for (const st of stations) {
    const top = st.yTop + (st.crown ?? 0.08);
    if (st.yBot < yMin) yMin = st.yBot;
    if (top > yMax) yMax = top;
    zMax = Math.max(zMax, st.wBot, st.wMid, st.wTop);
  }
  setGlassBounds(glassMat, xMin, yMin, -zMax, xMax, yMax, zMax);

  const pillars = [...spec.splits]
    .sort((a, b) => a.at - b.at)
    .map((split) => {
      const cx = xMax - split.at * totalLen;
      const half = split.width * 0.5;
      return { xFront: cx + half, xBack: cx - half };
    })
    .filter((p) => p.xFront < xMax - 0.08 && p.xBack > xMin + 0.08);

  let cursor = xMax;
  for (const p of pillars) {
    if (cursor - p.xFront > 0.04) {
      addLoft(ctx, sliceStations(stations, cursor, p.xFront), glassMat, outlineThickness);
    }
    addLoft(ctx, sliceStations(stations, p.xFront, p.xBack, 0.024, 0.014), pillarMat, Math.min(0.038, outlineThickness));
    cursor = p.xBack;
  }
  if (cursor - xMin > 0.04) {
    addLoft(ctx, sliceStations(stations, cursor, xMin), glassMat, outlineThickness);
  }

  const f0 = stations[0];
  const f1 = stations[1];
  const rPrev = stations[stations.length - 2];
  const rLast = stations[stations.length - 1];
  for (const side of [-1, 1]) {
    addTube(
      ctx,
      [f0.x, f0.yBot + 0.03, side * (f0.wBot + 0.02)],
      [f1.x, f1.yTop, side * (f1.wTop + 0.02)],
      0.058,
      pillarMat,
    );
    addTube(
      ctx,
      [rPrev.x, rPrev.yTop, side * (rPrev.wTop + 0.02)],
      [rLast.x, rLast.yBot + 0.03, side * (rLast.wBot + 0.02)],
      0.058,
      pillarMat,
    );
    if (stations.length >= 4 && f1.x - rPrev.x > 0.2) {
      addTube(
        ctx,
        [f1.x, f1.yTop, side * (f1.wTop + 0.015)],
        [rPrev.x, rPrev.yTop, side * (rPrev.wTop + 0.015)],
        0.046,
        pillarMat,
      );
    }
  }
}

export function addBox(
  ctx: CarBuildContext,
  size: [number, number, number],
  pos: [number, number, number],
  material: THREE.Material,
  cast = true,
  receive = true,
  outline = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...pos);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  ctx.body.add(mesh);
  if (outline > 0) addOutline(mesh, ctx.mats.outline, outline);
  return mesh;
}

export function addProfile(
  ctx: CarBuildContext,
  points: [number, number][],
  width: number,
  material: THREE.Material,
  bevel = 0.08,
  cast = true,
  outline = 0.055,
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 8,
  });
  geo.translate(0, 0, -width / 2);

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  ctx.body.add(mesh);
  if (outline > 0) addOutline(mesh, ctx.mats.outline, outline);
  return mesh;
}

export function addTube(
  ctx: CarBuildContext,
  a: [number, number, number],
  b: [number, number, number],
  radius: number,
  material: THREE.Material,
  cast = true,
): THREE.Mesh {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 12), material);
  mesh.position.copy(va).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = cast;
  ctx.body.add(mesh);
  return mesh;
}

export function addRoundLamp(
  ctx: CarBuildContext,
  radius: number,
  depth: number,
  pos: [number, number, number],
  outline = 0.035,
): THREE.Mesh {
  const segments = radius >= 0.17 ? 16 : 14;
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, segments), ctx.mats.light);
  lamp.rotation.z = Math.PI / 2;
  lamp.position.set(...pos);
  addOutline(lamp, ctx.mats.outline, outline);
  ctx.body.add(lamp);
  return lamp;
}

export function addExhaustPipe(
  ctx: CarBuildContext,
  radius: number,
  length: number,
  pos: [number, number, number],
): THREE.Mesh {
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 12), ctx.mats.chrome);
  pipe.rotation.z = Math.PI / 2;
  pipe.position.set(...pos);
  ctx.body.add(pipe);
  return pipe;
}


export interface SmoothProfileOptions {
  shape: THREE.Shape;
  width: number;
  bevelSize?: number;
  bevelThickness?: number;
  bevelSegments?: number;
  curveSegments?: number;
  beltY: number;
  roofY: number;
  bottomY: number;
  tumblehome?: number;
  lowerBulge?: number;
  beltCrease?: number;
  roofDome?: number;
  frontBulgeX?: number;
  frontBulgeAmount?: number;
  rearBulgeX?: number;
  rearBulgeAmount?: number;
}

/** Normalizes and merges static BufferGeometries into a single draw call with smooth normals. */
export function mergeStaticGeometries(geos: THREE.BufferGeometry[], weld = true): THREE.BufferGeometry {
  const prepared = geos.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (nonIdx.attributes.uv) nonIdx.deleteAttribute('uv');
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    return nonIdx;
  });
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) return new THREE.BufferGeometry();
  const result = weld ? mergeVertices(merged, 1e-4) : merged;
  if (weld) merged.dispose();
  result.computeVertexNormals();
  return result;
}

/** Builds a smooth, rounded, organic car body or roof shell from a 2D side-profile THREE.Shape. */
export function buildSmoothProfileGeometry(opts: SmoothProfileOptions): THREE.BufferGeometry {
  const bevelSize = opts.bevelSize ?? opts.width * 0.1;
  const bevelThickness = opts.bevelThickness ?? opts.width * 0.1;
  const geo = new THREE.ExtrudeGeometry(opts.shape, {
    depth: opts.width,
    bevelEnabled: true,
    bevelSize,
    bevelThickness,
    bevelSegments: opts.bevelSegments ?? 4,
    curveSegments: opts.curveSegments ?? 10,
  });
  geo.translate(0, 0, -opts.width / 2);

  const halfSpan = opts.width / 2 + bevelThickness;
  const tumble = opts.tumblehome ?? 0.2;
  const bulge = opts.lowerBulge ?? 0.08;
  const crease = opts.beltCrease ?? 0.035;
  const dome = opts.roofDome ?? 0.08;
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const zNorm = Math.min(1, Math.abs(z) / Math.max(0.01, halfSpan));

    if (y > opts.beltY) {
      const t = THREE.MathUtils.clamp((y - opts.beltY) / Math.max(0.05, opts.roofY - opts.beltY), 0, 1);
      const ease = t * t * (3 - 2 * t);
      z *= 1 - tumble * ease;
    } else if (y >= opts.bottomY) {
      const t = THREE.MathUtils.clamp((y - opts.bottomY) / Math.max(0.05, opts.beltY - opts.bottomY), 0, 1);
      z *= 1 + bulge * Math.sin(Math.PI * t);
    }

    if (crease > 0) {
      const d = (y - opts.beltY) / 0.07;
      z *= 1 - crease * Math.exp(-d * d);
    }

    if (dome > 0 && y > opts.roofY - 0.24) {
      const topT = THREE.MathUtils.clamp((y - (opts.roofY - 0.24)) / 0.28, 0, 1);
      y += dome * topT * Math.cos(zNorm * Math.PI * 0.48);
    }

    if (opts.frontBulgeX != null && opts.frontBulgeAmount && x > opts.frontBulgeX) {
      const fx = THREE.MathUtils.clamp((x - opts.frontBulgeX) / 0.45, 0, 1);
      const yMid = (opts.bottomY + opts.beltY) * 0.52;
      const yFall = Math.max(0, 1 - Math.abs(y - yMid) / 0.65);
      x += opts.frontBulgeAmount * fx * Math.cos(zNorm * Math.PI * 0.48) * yFall;
    }

    if (opts.rearBulgeX != null && opts.rearBulgeAmount && x < opts.rearBulgeX) {
      const rx = THREE.MathUtils.clamp((opts.rearBulgeX - x) / 0.45, 0, 1);
      const yMid = (opts.bottomY + opts.beltY) * 0.52;
      const yFall = Math.max(0, 1 - Math.abs(y - yMid) / 0.65);
      x -= opts.rearBulgeAmount * rx * Math.cos(zNorm * Math.PI * 0.48) * yFall;
    }

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  const welded = mergeVertices(geo, 1e-4);
  geo.dispose();
  welded.computeVertexNormals();
  return welded;
}

/** Creates a curved, wrap-around rounded bumper geometry along XZ with rounded end caps. */
export function createRoundedBumperGeometry(
  endX: number,
  wrapX: number,
  halfWidth: number,
  y: number,
  radius: number,
  dir: 1 | -1,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(wrapX, y, -halfWidth),
    new THREE.Vector3(endX - dir * 0.04, y, -halfWidth * 0.72),
    new THREE.Vector3(endX, y, 0),
    new THREE.Vector3(endX - dir * 0.04, y, halfWidth * 0.72),
    new THREE.Vector3(wrapX, y, halfWidth),
  ]);
  const tube = new THREE.TubeGeometry(curve, 16, radius, 8, false);
  const capA = new THREE.SphereGeometry(radius, 8, 6);
  capA.translate(wrapX, y, -halfWidth);
  const capB = new THREE.SphereGeometry(radius, 8, 6);
  capB.translate(wrapX, y, halfWidth);
  const merged = mergeStaticGeometries([tube, capA, capB], true);
  tube.dispose();
  capA.dispose();
  capB.dispose();
  return merged;
}

/** Creates a half-torus rounded wheel-arch fender flare flared slightly outward along Z. */
export function createArchFenderGeometry(
  radius: number,
  tubeRadius: number,
  x: number,
  y: number,
  z: number,
  flareZ = 0.06,
): THREE.BufferGeometry {
  const torus = new THREE.TorusGeometry(radius, tubeRadius, 8, 12, Math.PI * 0.92);
  torus.rotateZ(Math.PI * 0.04);
  const pos = torus.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const topFactor = THREE.MathUtils.clamp(py / Math.max(0.1, radius), 0, 1);
    pos.setZ(i, pz + Math.sign(z || 1) * flareZ * topFactor);
  }
  pos.needsUpdate = true;
  torus.translate(x, y, z);
  torus.computeVertexNormals();
  return torus;
}

/** Creates a rounded-rectangle Shape centered at (0, 0) for curved window panes or badges. */
export function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw * 0.9, hh * 0.9);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/** Places a recessed round flattened-sphere headlight inside a thin bezel ring. */
export function addRoundBezelLamp(
  ctx: CarBuildContext,
  radius: number,
  pos: [number, number, number],
  bezelMat: THREE.Material,
): void {
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), ctx.mats.light);
  bulb.scale.set(0.42, 1, 1);
  bulb.position.set(pos[0], pos[1], pos[2]);
  ctx.body.add(bulb);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.04, 0.036, 8, 16), bezelMat);
  ring.rotation.y = Math.PI / 2;
  ring.position.set(pos[0] + 0.02, pos[1], pos[2]);
  addOutline(ring, ctx.mats.outline, 0.02);
  ctx.body.add(ring);
}


/** Adds crisp dark crease lines (e.g. window frames, beltlines, V-nose) via EdgesGeometry. */
export function addEdgeLines(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  thresholdAngle = 26,
  color: string = OUTLINE_COLOR,
): THREE.LineSegments {
  const edges = new THREE.EdgesGeometry(geo, thresholdAngle);
  const mat = new THREE.LineBasicMaterial({ color });
  const lines = new THREE.LineSegments(edges, mat);
  parent.add(lines);
  return lines;
}
