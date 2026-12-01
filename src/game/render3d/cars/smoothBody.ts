import * as THREE from 'three';
import { setGlassBounds } from '../glassMaterial';
import { GREENHOUSE } from '../greenhouse';
import {
  addEdgeLines,
  addOutline,
  buildSmoothProfileGeometry,
  createRoundedRectShape,
  createToonMaterial,
  mergeStaticGeometries,
} from './primitives';
import type { CarBuildContext, LoftStation } from './types';

export interface SmoothCarShellOptions {
  bodyStations: LoftStation[];
  greenhouseStations: LoftStation[];
  roofStations: LoftStation[];
  roofMat: THREE.Material;
  roundness?: 'boxy' | 'soft' | 'organic';
  lowerBulge?: number;
  tumblehome?: number;
  roofDome?: number;
  frontBulgeAmount?: number;
  rearBulgeAmount?: number;
  splitWindshield?: boolean;
  rearWindow?: boolean;
  /** Optional extra geometries merged into lowerBodyGeos (e.g. vents, skirts). */
  extraLowerBodyGeos?: THREE.BufferGeometry[];
  /** Optional extra geometries merged into roofGeos. */
  extraRoofGeos?: THREE.BufferGeometry[];
}

function addMergedMesh(
  ctx: CarBuildContext,
  geos: THREE.BufferGeometry[],
  mat: THREE.Material,
  options: { cast?: boolean; weld?: boolean; outline?: number; edgesDeg?: number } = {},
): THREE.Mesh | null {
  if (geos.length === 0) return null;
  const merged = mergeStaticGeometries(geos, options.weld ?? true);
  for (const g of geos) g.dispose();
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = options.cast ?? true;
  mesh.receiveShadow = true;
  ctx.body.add(mesh);
  if (options.outline && options.outline > 0) {
    addOutline(mesh, ctx.mats.outline, options.outline);
  }
  if (options.edgesDeg != null) {
    addEdgeLines(mesh, merged, options.edgesDeg);
  }
  return mesh;
}

function interpolateStations(
  stations: LoftStation[],
  tNorm: number,
): { x: number; yBot: number; yTop: number; wBot: number; wMid: number; wTop: number } {
  const f = THREE.MathUtils.clamp(tNorm, 0, 1) * (stations.length - 1);
  const i0 = Math.min(stations.length - 2, Math.floor(f));
  const i1 = i0 + 1;
  const a = stations[i0];
  const b = stations[i1];
  const u = f - i0;
  return {
    x: THREE.MathUtils.lerp(a.x, b.x, u),
    yBot: THREE.MathUtils.lerp(a.yBot, b.yBot, u),
    yTop: THREE.MathUtils.lerp(a.yTop, b.yTop, u),
    wBot: THREE.MathUtils.lerp(a.wBot, b.wBot, u),
    wMid: THREE.MathUtils.lerp(a.wMid, b.wMid, u),
    wTop: THREE.MathUtils.lerp(a.wTop, b.wTop, u),
  };
}

function sampleBodyStations(
  stations: LoftStation[],
  x: number,
): { yBot: number; yTop: number; wBot: number; wMid: number; wTop: number } {
  if (x >= stations[0].x) return stations[0];
  const last = stations[stations.length - 1];
  if (x <= last.x) return last;
  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i];
    const b = stations[i + 1];
    if (x <= a.x && x >= b.x) {
      const span = Math.max(0.001, a.x - b.x);
      const u = (a.x - x) / span;
      return {
        yBot: THREE.MathUtils.lerp(a.yBot, b.yBot, u),
        yTop: THREE.MathUtils.lerp(a.yTop, b.yTop, u),
        wBot: THREE.MathUtils.lerp(a.wBot, b.wBot, u),
        wMid: THREE.MathUtils.lerp(a.wMid, b.wMid, u),
        wTop: THREE.MathUtils.lerp(a.wTop, b.wTop, u),
      };
    }
  }
  return last;
}

function addRoundedQuadHole(
  shape: THREE.Shape,
  xBL: number,
  yB: number,
  xBR: number,
  xTR: number,
  yT: number,
  xTL: number,
  r: number,
): void {
  const path = new THREE.Path();
  const rx = Math.min(r, (xBR - xBL) * 0.25, (xTR - xTL) * 0.25, (yT - yB) * 0.35);
  path.moveTo(xBL + rx, yB);
  for (let k = 1; k <= 6; k += 1) {
    path.lineTo(THREE.MathUtils.lerp(xBL + rx, xBR - rx, k / 6), yB);
  }
  path.quadraticCurveTo(xBR, yB, THREE.MathUtils.lerp(xBR, xTR, 0.22), yB + rx);
  path.lineTo(THREE.MathUtils.lerp(xBR, xTR, 0.78), yT - rx);
  path.quadraticCurveTo(xTR, yT, xTR - rx, yT);
  for (let k = 1; k <= 6; k += 1) {
    path.lineTo(THREE.MathUtils.lerp(xTR - rx, xTL + rx, k / 6), yT);
  }
  path.quadraticCurveTo(xTL, yT, THREE.MathUtils.lerp(xTL, xBL, 0.22), yT - rx);
  path.lineTo(THREE.MathUtils.lerp(xTL, xBL, 0.78), yB + rx);
  path.quadraticCurveTo(xBL, yB, xBL + rx, yB);
  shape.holes.push(path);
}

/** Builds a subdivided, smoothly curved glass pane grid with rounded corner pull-in and smooth vertex normals. */
export function buildCurvedGlassGridPane(
  segU: number,
  segV: number,
  surfacePoint: (u: number, v: number, target: THREE.Vector3) => void,
  flipWinding = false,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let j = 0; j <= segV; j += 1) {
    const vRaw = j / segV;
    for (let i = 0; i <= segU; i += 1) {
      const uRaw = i / segU;
      // Gently round the 4 corners of the grid so the pane fits inside rounded window frames
      const du = Math.max(0, Math.abs(uRaw - 0.5) - 0.38) / 0.12;
      const dv = Math.max(0, Math.abs(vRaw - 0.5) - 0.34) / 0.16;
      const cornerPull = Math.min(1, du * dv) * 0.04;
      const u = THREE.MathUtils.lerp(uRaw, 0.5, cornerPull);
      const v = THREE.MathUtils.lerp(vRaw, 0.5, cornerPull);
      surfacePoint(u, v, tmp);
      positions.push(tmp.x, tmp.y, tmp.z);
    }
  }

  const stride = segU + 1;
  for (let j = 0; j < segV; j += 1) {
    for (let i = 0; i < segU; i += 1) {
      const a = j * stride + i;
      const b = j * stride + (i + 1);
      const c = (j + 1) * stride + (i + 1);
      const d = (j + 1) * stride + i;
      if (flipWinding) {
        indices.push(a, b, d, b, c, d);
      } else {
        indices.push(a, d, b, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Shared smooth organic body + punched-hole cabin + recessed glass + roof builder.
 * Preserves each car's exact silhouette, dimensions, wheel-well hulls, and dynamic glass glint.
 */
export function buildSmoothCarShell(ctx: CarBuildContext, opts: SmoothCarShellOptions): void {
  const { mats, palette } = ctx;
  const { bodyStations, greenhouseStations, roofStations } = opts;

  ctx.hulls.push(bodyStations);

  const cabinColor = new THREE.Color(palette.body).offsetHSL(0, -0.02, 0.055);
  const cabinMat = createToonMaterial(`#${cabinColor.getHexString()}`);

  const lowerBodyGeos: THREE.BufferGeometry[] = [...(opts.extraLowerBodyGeos ?? [])];
  const cabinGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [...(opts.extraRoofGeos ?? [])];
  const glassGeos: THREE.BufferGeometry[] = [];

  // 1. Lower body from side-profile THREE.Shape (flat-sided for 'boxy', curved for 'soft'/'organic')
  const isBoxy = opts.roundness === 'boxy';
  const frontS = bodyStations[0];
  const rearS = bodyStations[bodyStations.length - 1];
  const minYBot = Math.min(...bodyStations.map((s) => s.yBot));
  const maxYTop = Math.max(...bodyStations.map((s) => s.yTop));
  const maxHalfW = Math.max(...bodyStations.map((s) => s.wMid));
  const bevel = isBoxy ? 0.03 : THREE.MathUtils.clamp(maxHalfW * 0.075, 0.09, 0.13);
  const coreWidth = Math.max(0.8, (maxHalfW - bevel) * 2);

  const insetX = (x: number): number => {
    if (x >= frontS.x - 0.05) return x - bevel;
    if (x <= rearS.x + 0.05) return x + bevel;
    return x;
  };
  const insetYBot = (y: number): number => y + (isBoxy ? bevel : bevel * 0.75);
  const insetYTop = (y: number): number => y - (isBoxy ? bevel : bevel * 0.75);

  const lowerShape = new THREE.Shape();
  if (isBoxy) {
    lowerShape.moveTo(insetX(rearS.x), insetYBot(rearS.yBot));
    for (let i = bodyStations.length - 2; i >= 0; i -= 1) {
      lowerShape.lineTo(insetX(bodyStations[i].x), insetYBot(bodyStations[i].yBot));
    }
    for (let i = 0; i < bodyStations.length; i += 1) {
      lowerShape.lineTo(insetX(bodyStations[i].x), insetYTop(bodyStations[i].yTop));
    }
    lowerShape.closePath();
  } else {
    lowerShape.moveTo(insetX(rearS.x) + 0.12, insetYBot(rearS.yBot));
    for (let i = bodyStations.length - 2; i >= 0; i -= 1) {
      const s = bodyStations[i];
      const next = bodyStations[Math.max(0, i - 1)];
      const mx = (insetX(s.x) + insetX(next.x)) * 0.5;
      const my = (insetYBot(s.yBot) + insetYBot(next.yBot)) * 0.5;
      lowerShape.quadraticCurveTo(insetX(s.x), insetYBot(s.yBot), mx, my);
    }
    lowerShape.quadraticCurveTo(
      insetX(frontS.x),
      (insetYBot(frontS.yBot) + insetYTop(frontS.yTop)) * 0.5,
      insetX(frontS.x) - 0.06,
      insetYTop(frontS.yTop),
    );
    for (let i = 1; i < bodyStations.length; i += 1) {
      const s = bodyStations[i];
      const prev = bodyStations[i - 1];
      const mx = (insetX(s.x) + insetX(prev.x)) * 0.5;
      const my = (insetYTop(s.yTop) + insetYTop(prev.yTop)) * 0.5;
      lowerShape.quadraticCurveTo(insetX(prev.x), insetYTop(prev.yTop), mx, my);
    }
    lowerShape.quadraticCurveTo(
      insetX(rearS.x),
      insetYTop(rearS.yTop),
      insetX(rearS.x),
      (insetYTop(rearS.yTop) + insetYBot(rearS.yBot)) * 0.5,
    );
    lowerShape.quadraticCurveTo(insetX(rearS.x), insetYBot(rearS.yBot), insetX(rearS.x) + 0.12, insetYBot(rearS.yBot));
  }

  const lowerGeo = buildSmoothProfileGeometry({
    shape: lowerShape,
    width: coreWidth,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: isBoxy ? 2 : 4,
    curveSegments: isBoxy ? 4 : 10,
    bottomY: minYBot,
    beltY: maxYTop - 0.04,
    roofY: maxYTop + 0.05,
    tumblehome: isBoxy ? 0.01 : 0.03,
    lowerBulge: isBoxy ? 0 : (opts.lowerBulge ?? 0.025),
    beltCrease: isBoxy ? 0 : 0.02,
    roofDome: isBoxy ? 0 : 0.015,
    frontBulgeX: frontS.x - 0.35,
    frontBulgeAmount: isBoxy ? 0 : (opts.frontBulgeAmount ?? 0.02),
    rearBulgeX: rearS.x + 0.35,
    rearBulgeAmount: isBoxy ? 0 : (opts.rearBulgeAmount ?? 0.02),
  });

  // Contour Z along X to match each car's station width (nose/tail taper) while keeping full fender width for wheel-well lips
  const lPos = lowerGeo.attributes.position;
  for (let i = 0; i < lPos.count; i += 1) {
    const vx = lPos.getX(i);
    const vz = lPos.getZ(i);
    const st = sampleBodyStations(bodyStations, vx);
    const targetHalfW = Math.max(st.wMid, st.wBot);
    const scaleZ = Math.min(1.01, targetHalfW / Math.max(0.1, maxHalfW));
    lPos.setZ(i, vz * scaleZ);
  }
  lPos.needsUpdate = true;
  lowerGeo.computeVertexNormals();
  lowerBodyGeos.push(lowerGeo);

  // 2. Separate upper cabin with REAL slanted punched window holes & recessed glass
  const gh0 = greenhouseStations[0];
  const ghTopF = greenhouseStations[1] ?? gh0;
  const ghTopR = greenhouseStations[greenhouseStations.length - 2] ?? ghTopF;
  const ghEnd = greenhouseStations[greenhouseStations.length - 1];

  const cabBotY = Math.min(gh0.yBot, ghEnd.yBot);
  const cabTopY = Math.max(ghTopF.yTop, ghTopR.yTop);
  const cabH = Math.max(0.35, cabTopY - cabBotY);
  const cabBotW = Math.max(gh0.wBot, ghTopF.wBot);
  const cabTopW = Math.min(ghTopF.wTop, ghTopR.wTop);

  const ghSpec = GREENHOUSE[ctx.carId];
  // GREENHOUSE[carId].splits[].at is 0..1 from front to rear; convert to 0..1 from rear to front
  const splitFracs = ghSpec ? [...ghSpec.splits.map((s) => 1 - s.at)].sort((a, b) => a - b) : [];
  const tBot = 0.06;
  const tTop = 0.93;
  const winYBot = cabBotY + cabH * tBot;
  const winYTop = cabBotY + cabH * tTop;
  const xRearBot = THREE.MathUtils.lerp(ghEnd.x, ghTopR.x, tBot) + 0.055;
  const xFrontBot = THREE.MathUtils.lerp(gh0.x, ghTopF.x, tBot) - 0.055;
  const xRearTop = THREE.MathUtils.lerp(ghEnd.x, ghTopR.x, tTop) + 0.048;
  const xFrontTop = THREE.MathUtils.lerp(gh0.x, ghTopF.x, tTop) - 0.048;
  const segFracs = [0, ...splitFracs, 1];

  const makeSideWall = (side: -1 | 1): THREE.BufferGeometry => {
    const wall = new THREE.Shape();
    wall.moveTo(ghEnd.x, cabBotY);
    wall.lineTo(gh0.x, cabBotY);
    wall.quadraticCurveTo((gh0.x + ghTopF.x) * 0.5, (cabBotY + cabTopY) * 0.5, ghTopF.x, cabTopY);
    wall.quadraticCurveTo((ghTopF.x + ghTopR.x) * 0.5, cabTopY + 0.02, ghTopR.x, cabTopY);
    wall.quadraticCurveTo((ghTopR.x + ghEnd.x) * 0.5, (cabBotY + cabTopY) * 0.5, ghEnd.x, cabBotY);

    for (let si = 0; si < segFracs.length - 1; si += 1) {
      const f0 = segFracs[si];
      const f1 = segFracs[si + 1];
      const pad0 = si === 0 ? 0 : 0.025;
      const pad1 = si === segFracs.length - 2 ? 0 : 0.025;
      const xBL = THREE.MathUtils.lerp(xRearBot, xFrontBot, f0) + pad0;
      const xBR = THREE.MathUtils.lerp(xRearBot, xFrontBot, f1) - pad1;
      const xTL = THREE.MathUtils.lerp(xRearTop, xFrontTop, f0) + pad0;
      const xTR = THREE.MathUtils.lerp(xRearTop, xFrontTop, f1) - pad1;
      if (xBR - xBL < 0.18 || xTR - xTL < 0.14) continue;

      addRoundedQuadHole(wall, xBL, winYBot, xBR, xTR, winYTop, xTL, 0.06);

      const pane = buildCurvedGlassGridPane(
        isBoxy ? 2 : 10,
        isBoxy ? 2 : 6,
        (u, v, out) => {
          const px = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(xBL - 0.015, xBR + 0.015, u),
            THREE.MathUtils.lerp(xTL - 0.015, xTR + 0.015, u),
            v,
          );
          const py =
            THREE.MathUtils.lerp(winYBot - 0.01, winYTop + 0.01, v) +
            (isBoxy ? 0 : 0.015 * Math.sin(Math.PI * u) * v);
          const t = THREE.MathUtils.clamp((py - cabBotY) / cabH, 0, 1);
          const dome = isBoxy ? 0 : 0.028 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
          const zInset = THREE.MathUtils.lerp(cabBotW - 0.026, cabTopW - 0.026, t * t * (3 - 2 * t)) + dome;
          out.set(px, py, side * zInset);
        },
        side > 0,
      );
      glassGeos.push(pane);
    }

    const geo = new THREE.ExtrudeGeometry(wall, {
      depth: 0.09,
      bevelEnabled: true,
      bevelSize: 0.008,
      bevelThickness: 0.008,
      bevelSegments: 2,
      curveSegments: 8,
    });
    geo.translate(0, 0, -0.045);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const t = THREE.MathUtils.clamp((py - cabBotY) / cabH, 0, 1);
      const zOff = THREE.MathUtils.lerp(cabBotW, cabTopW, t * t * (3 - 2 * t));
      pos.setZ(i, side * zOff + pz);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  };
  cabinGeos.push(makeSideWall(-1), makeSideWall(1));

  // Front windshield frame & subdivided wraparound glass
  const frontWBot = gh0.wBot;
  const frontWTop = ghTopF.wTop;
  const frontFrame = new THREE.Shape();
  frontFrame.moveTo(-frontWBot, cabBotY);
  for (let k = 1; k <= 8; k += 1) {
    frontFrame.lineTo(THREE.MathUtils.lerp(-frontWBot, frontWBot, k / 8), cabBotY);
  }
  frontFrame.quadraticCurveTo((frontWBot + frontWTop) * 0.5, (cabBotY + cabTopY) * 0.5, frontWTop, cabTopY);
  frontFrame.quadraticCurveTo(0, cabTopY + 0.02, -frontWTop, cabTopY);
  frontFrame.quadraticCurveTo(-(frontWBot + frontWTop) * 0.5, (cabBotY + cabTopY) * 0.5, -frontWBot, cabBotY);

  const fwWBot = frontWBot * 0.94;
  const fwWTop = frontWTop * 0.93;
  const fwH = cabH * 0.8;
  const fwY = cabBotY + cabH * 0.5;
  if (opts.splitWindshield) {
    const gap = 0.028;
    for (const side of [-1, 1]) {
      const z0 = side < 0 ? -fwWBot : gap;
      const z1 = side < 0 ? -gap : fwWBot;
      const z2 = side < 0 ? -gap : fwWTop;
      const z3 = side < 0 ? -fwWTop : gap;
      addRoundedQuadHole(frontFrame, z0, winYBot, z1, z2, winYTop, z3, 0.05);
    }
  } else {
    addRoundedQuadHole(frontFrame, -fwWBot, winYBot, fwWBot, fwWTop, winYTop, -fwWTop, 0.06);
  }

  const frontGeo = new THREE.ExtrudeGeometry(frontFrame, {
    depth: 0.07,
    bevelEnabled: true,
    bevelSize: 0.006,
    bevelThickness: 0.006,
    bevelSegments: 2,
    curveSegments: 8,
  });
  frontGeo.translate(0, 0, -0.035);
  frontGeo.rotateY(Math.PI / 2);
  const fPos = frontGeo.attributes.position;
  for (let i = 0; i < fPos.count; i += 1) {
    const px = fPos.getX(i);
    const py = fPos.getY(i);
    const pz = fPos.getZ(i);
    const t = THREE.MathUtils.clamp((py - cabBotY) / cabH, 0, 1);
    const curveX =
      THREE.MathUtils.lerp(gh0.x, ghTopF.x, t) + (isBoxy ? 0 : 0.085 * Math.cos((pz / frontWBot) * Math.PI * 0.48));
    fPos.setX(i, curveX + px);
  }
  fPos.needsUpdate = true;
  frontGeo.computeVertexNormals();
  cabinGeos.push(frontGeo);

  // Recessed subdivided wraparound front glass pane(s) (flat for 'boxy')
  const fwPaneCount = opts.splitWindshield ? [-1, 1] : [0];
  for (const sgn of fwPaneCount) {
    const gap = 0.028;
    const z0 = sgn === 0 ? -fwWBot - 0.015 : sgn < 0 ? -fwWBot - 0.015 : gap - 0.01;
    const z1 = sgn === 0 ? fwWBot + 0.015 : sgn < 0 ? -gap + 0.01 : fwWBot + 0.015;
    const z2 = sgn === 0 ? fwWTop + 0.015 : sgn < 0 ? -gap + 0.01 : fwWTop + 0.015;
    const z3 = sgn === 0 ? -fwWTop - 0.015 : sgn < 0 ? -fwWTop - 0.015 : gap - 0.01;
    const fwPane = buildCurvedGlassGridPane(isBoxy ? 2 : 12, isBoxy ? 2 : 8, (u, v, out) => {
      const pz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(z0, z1, u), THREE.MathUtils.lerp(z3, z2, u), v);
      const py =
        THREE.MathUtils.lerp(winYBot - 0.01, winYTop + 0.01, v) +
        (isBoxy ? 0 : 0.018 * Math.sin(Math.PI * u) * (v > 0.5 ? 1 : -0.4));
      const t = THREE.MathUtils.clamp((py - cabBotY) / cabH, 0, 1);
      const wrap = isBoxy ? 0 : 0.085 * Math.cos((pz / frontWBot) * Math.PI * 0.48);
      const dome = isBoxy ? 0 : 0.048 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      const px = THREE.MathUtils.lerp(gh0.x, ghTopF.x, t) - 0.024 + wrap + dome;
      out.set(px, py, pz);
    });
    glassGeos.push(fwPane);
  }

  // Rear window frame & subdivided wraparound glass
  if (opts.rearWindow !== false) {
    const rearWBot = ghEnd.wBot;
    const rearWTop = ghTopR.wTop;
    const rearFrame = new THREE.Shape();
    rearFrame.moveTo(-rearWBot, cabBotY);
    for (let k = 1; k <= 8; k += 1) {
      rearFrame.lineTo(THREE.MathUtils.lerp(-rearWBot, rearWBot, k / 8), cabBotY);
    }
    rearFrame.quadraticCurveTo((rearWBot + rearWTop) * 0.5, (cabBotY + cabTopY) * 0.5, rearWTop, cabTopY);
    rearFrame.quadraticCurveTo(0, cabTopY + 0.02, -rearWTop, cabTopY);
    rearFrame.quadraticCurveTo(-(rearWBot + rearWTop) * 0.5, (cabBotY + cabTopY) * 0.5, -rearWBot, cabBotY);

    const rwWBot = rearWBot * 0.92;
    const rwWTop = rearWTop * 0.91;
    addRoundedQuadHole(rearFrame, -rwWBot, winYBot, rwWBot, rwWTop, winYTop, -rwWTop, 0.05);

    const rearGeo = new THREE.ExtrudeGeometry(rearFrame, {
      depth: 0.07,
      bevelEnabled: true,
      bevelSize: 0.006,
      bevelThickness: 0.006,
      bevelSegments: 2,
      curveSegments: 8,
    });
    rearGeo.translate(0, 0, -0.035);
    rearGeo.rotateY(Math.PI / 2);
    const rPos = rearGeo.attributes.position;
    for (let i = 0; i < rPos.count; i += 1) {
      const px = rPos.getX(i);
      const py = rPos.getY(i);
      const pz = rPos.getZ(i);
      const t = THREE.MathUtils.clamp((py - cabBotY) / cabH, 0, 1);
      const curveX =
        THREE.MathUtils.lerp(ghEnd.x, ghTopR.x, t) - (isBoxy ? 0 : 0.095 * Math.cos((pz / rearWBot) * Math.PI * 0.48));
      rPos.setX(i, curveX + px);
    }
    rPos.needsUpdate = true;
    rearGeo.computeVertexNormals();
    cabinGeos.push(rearGeo);

    const rwPane = buildCurvedGlassGridPane(
      isBoxy ? 2 : 12,
      isBoxy ? 2 : 8,
      (u, v, out) => {
        const pz = THREE.MathUtils.lerp(
          THREE.MathUtils.lerp(-rwWBot - 0.015, rwWBot + 0.015, u),
          THREE.MathUtils.lerp(-rwWTop - 0.015, rwWTop + 0.015, u),
          v,
        );
        const py =
          THREE.MathUtils.lerp(winYBot - 0.01, winYTop + 0.01, v) +
          (isBoxy ? 0 : 0.018 * Math.sin(Math.PI * u) * (v > 0.5 ? 1 : -0.4));
        const t = THREE.MathUtils.clamp((py - cabBotY) / cabH, 0, 1);
        const wrap = isBoxy ? 0 : -0.095 * Math.cos((pz / rearWBot) * Math.PI * 0.48);
        const dome = isBoxy ? 0 : -0.055 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        const px = THREE.MathUtils.lerp(ghEnd.x, ghTopR.x, t) + 0.024 + wrap + dome;
        out.set(px, py, pz);
      },
      true,
    );
    glassGeos.push(rwPane);
  }

  // 3. Thin domed smooth roof cap integrated flush with cabin top (flat for 'boxy')
  const rFront = roofStations[0];
  const rRear = roofStations[roofStations.length - 1];
  const rMinY = Math.min(...roofStations.map((s) => s.yBot));
  const rMaxY = Math.max(...roofStations.map((s) => s.yTop));
  const rHalfW = Math.min(cabTopW, Math.max(...roofStations.map((s) => s.wMid)));
  const roofBevel = isBoxy ? 0.02 : 0.025;
  const roofShape = new THREE.Shape();
  const rFX = Math.min(rFront.x - roofBevel, ghTopF.x - 0.02);
  const rRX = Math.max(rRear.x + roofBevel, ghTopR.x + 0.02);
  const rBY = cabTopY - 0.035;
  const rTY = Math.min(rMaxY - 0.025, cabTopY + (isBoxy ? 0.03 : 0.038));
  roofShape.moveTo(rRX, rBY);
  roofShape.lineTo(rFX, rBY);
  if (isBoxy) {
    roofShape.lineTo(rFX - 0.02, rTY);
    roofShape.lineTo(rRX + 0.02, rTY);
    roofShape.closePath();
  } else {
    roofShape.quadraticCurveTo(rFX + 0.02, (rBY + rTY) * 0.5, rFX - 0.04, rTY);
    const rMid = interpolateStations(roofStations, 0.5);
    roofShape.quadraticCurveTo(rMid.x, rTY + 0.015, rRX + 0.04, rTY);
    roofShape.quadraticCurveTo(rRX - 0.02, (rBY + rTY) * 0.5, rRX, rBY);
  }

  const roofCapGeo = buildSmoothProfileGeometry({
    shape: roofShape,
    width: Math.max(0.5, (rHalfW - roofBevel) * 2),
    bevelSize: roofBevel,
    bevelThickness: roofBevel,
    bevelSegments: isBoxy ? 2 : 3,
    curveSegments: isBoxy ? 4 : 8,
    bottomY: rMinY,
    beltY: (rMinY + rMaxY) * 0.5,
    roofY: rTY + roofBevel,
    tumblehome: isBoxy ? 0.01 : 0.05,
    lowerBulge: 0,
    beltCrease: 0,
    roofDome: isBoxy ? 0 : Math.min(opts.roofDome ?? 0.03, 0.035),
  });

  const mergeRoofWithCabin = opts.roofMat === mats.body && (opts.extraRoofGeos?.length ?? 0) === 0;
  if (mergeRoofWithCabin) {
    cabinGeos.push(roofCapGeo);
  } else {
    roofGeos.push(roofCapGeo);
  }

  void fwH;
  void fwY;

  // Merge static geometry per material + apply 1-px dark pixel-art outline (never on glass/decals)
  addMergedMesh(ctx, lowerBodyGeos, mats.body, {
    cast: true,
    weld: true,
    outline: 0.045,
    edgesDeg: isBoxy ? 32 : undefined,
  });
  addMergedMesh(ctx, cabinGeos, cabinMat, {
    cast: true,
    weld: true,
    outline: 0.036,
    edgesDeg: isBoxy ? 32 : undefined,
  });
  if (roofGeos.length > 0) {
    addMergedMesh(ctx, roofGeos, opts.roofMat, { cast: true, weld: true, outline: 0.038 });
  }
  addMergedMesh(ctx, glassGeos, mats.glass, { cast: false, weld: false });

  setGlassBounds(ctx.mats.glass, ghEnd.x, cabBotY, -cabBotW, gh0.x, cabTopY, cabBotW);
}

/** Places smooth spherical side mirrors on curved stalks. */
export function addRoundedSideMirrors(
  ctx: CarBuildContext,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
): void {
  const geos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const stalk = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x, y - 0.03, side * (z - 0.1)),
      new THREE.Vector3(x, y + 0.05, side * (z + 0.1)),
    ]);
    geos.push(new THREE.TubeGeometry(stalk, 4, 0.032, 6, false));
    const head = new THREE.SphereGeometry(0.12, 10, 8);
    head.scale(0.55, 0.82, 1.1);
    head.translate(x - 0.02, y + 0.06, side * (z + 0.13));
    geos.push(head);
  }
  const merged = mergeStaticGeometries(geos, true);
  for (const g of geos) g.dispose();
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  addOutline(mesh, ctx.mats.outline, 0.025);
  ctx.body.add(mesh);
}

/** Places rounded beveled taillights on both rear corners and registers them for braking. */
export function addRoundedTaillights(
  ctx: CarBuildContext,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
): void {
  const shape = createRoundedRectShape(width, height, Math.min(width, height) * 0.35);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.07,
    bevelEnabled: true,
    bevelSize: 0.02,
    bevelThickness: 0.02,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.rotateY(Math.PI / 2);
  for (const side of [-1, 1]) {
    const tail = new THREE.Mesh(geo.clone(), ctx.mats.tail);
    tail.position.set(x, y, side * z);
    addOutline(tail, ctx.mats.outline, 0.022);
    ctx.body.add(tail);
    ctx.brakeLights.push(tail);
  }
  geo.dispose();
}

/** Adds small domed hubcaps with outline onto wheels. */
export function addDomedHubcaps(
  ctx: CarBuildContext,
  frontX: number,
  rearX: number,
  frontY: number,
  rearY: number,
  frontZ: number,
  rearZ: number,
  mat: THREE.Material,
): void {
  const geos: THREE.BufferGeometry[] = [];
  for (const [wx, wy, wz] of [
    [frontX, frontY, frontZ],
    [rearX, rearY, rearZ],
  ] as const) {
    for (const side of [-1, 1]) {
      const cap = new THREE.SphereGeometry(0.16, 10, 6);
      cap.scale(1, 1, 0.45);
      cap.translate(wx, wy / ctx.body.scale.y, side * wz);
      geos.push(cap);
    }
  }
  const merged = mergeStaticGeometries(geos, true);
  for (const g of geos) g.dispose();
  const mesh = new THREE.Mesh(merged, mat);
  addOutline(mesh, ctx.mats.outline, 0.018);
  ctx.body.add(mesh);
}
