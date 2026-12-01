import * as THREE from 'three';
import { setGlassBounds } from '../../glassMaterial';
import { loftSuperellipseBody, type SuperellipseStation } from '../loftBody';
import {
  OUTLINE_COLOR,
  addBox,
  addOutline,
  createToonMaterial,
  mergeStaticGeometries,
} from '../primitives';
import { addRoundedSideMirrors, addRoundedTaillights, buildCurvedGlassGridPane } from '../smoothBody';
import { addFlames, addHoodVinyl, addRoofNumber, addSideVinyls } from '../trimAndDecals';
import type { CarBuildContext, LoftStation } from '../types';
import { addAxlePair } from '../wheels';
import {
  SALLY_CROSS_SECTION,
  SALLY_DIMENSIONS,
  SALLY_SIDE_LANDMARKS,
  sallyUtoX,
} from './sallyProfile';

const toLocalY = (yFrac: number): number =>
  (yFrac * SALLY_DIMENSIONS.maxHeight) / SALLY_DIMENSIONS.bodyScaleY;

/** Rebuilds Sally (Carrera Coupe #99) from traced Porsche 996 fastback lofted superellipse cross-sections. */
export function buildSally(ctx: CarBuildContext): void {
  const { mats, palette } = ctx;
  const maxW = SALLY_DIMENSIONS.maxHalfW;
  const expLower = SALLY_CROSS_SECTION.lowerExponent;

  // 1. Register hull envelope for wheel-arch fender pods & wheel placement
  const hullStations: LoftStation[] = SALLY_SIDE_LANDMARKS.map((lm) => {
    const beltY = lm.u >= 0.2 && lm.u <= 0.65 ? toLocalY(0.62) : toLocalY(lm.yTop);
    const halfW = lm.widthFrac * maxW;
    return {
      x: sallyUtoX(lm.u),
      yBot: toLocalY(lm.yBot),
      yTop: beltY,
      wBot: halfW * 0.9,
      wMid: halfW,
      wTop: halfW * 0.88,
      crown: 0.06,
    };
  }).reverse();
  ctx.hulls.push(hullStations);

  // 2. Lower body loft (12 stations along X, superellipse cross-sections, rounded nose/tail tips)
  const lowerStations: SuperellipseStation[] = [
    { x: sallyUtoX(0.01), yBot: toLocalY(0.24), yTop: toLocalY(0.42), halfW: 0.7 * maxW, exponent: 2.4, crown: 0.04 },
    { x: sallyUtoX(0.06), yBot: toLocalY(0.22), yTop: toLocalY(0.56), halfW: 0.84 * maxW, exponent: 2.5, crown: 0.05 },
    { x: sallyUtoX(0.16), yBot: toLocalY(0.2), yTop: toLocalY(0.62), halfW: 1.0 * maxW, exponent: expLower, crown: 0.06, shoulder: 0.04 },
    { x: sallyUtoX(0.28), yBot: toLocalY(0.17), yTop: toLocalY(0.62), halfW: 0.95 * maxW, exponent: expLower, crown: 0.05, shoulder: 0.045 },
    { x: sallyUtoX(0.46), yBot: toLocalY(0.14), yTop: toLocalY(0.62), halfW: 0.92 * maxW, exponent: expLower, crown: 0.04, shoulder: 0.045 },
    { x: sallyUtoX(0.62), yBot: toLocalY(0.14), yTop: toLocalY(0.62), halfW: 0.92 * maxW, exponent: expLower, crown: 0.04, shoulder: 0.045 },
    { x: sallyUtoX(0.74), yBot: toLocalY(0.17), yTop: toLocalY(0.61), halfW: 0.94 * maxW, exponent: expLower, crown: 0.04, shoulder: 0.04 },
    { x: sallyUtoX(0.83), yBot: toLocalY(0.2), yTop: toLocalY(0.61), halfW: 0.96 * maxW, exponent: expLower, crown: 0.05, shoulder: 0.04 },
    { x: sallyUtoX(0.93), yBot: toLocalY(0.21), yTop: toLocalY(0.5), halfW: 0.82 * maxW, exponent: 2.5, crown: 0.04 },
    { x: sallyUtoX(0.985), yBot: toLocalY(0.23), yTop: toLocalY(0.4), halfW: 0.58 * maxW, exponent: 2.35, crown: 0.03 },
  ];

  // Integrated flush ducktail lip on the rear deck
  const ducktailGeo = loftSuperellipseBody(
    [
      { x: sallyUtoX(0.05), yBot: toLocalY(0.48), yTop: toLocalY(0.56), halfW: 0.88, exponent: 2.5, crown: 0.02 },
      { x: sallyUtoX(0.09), yBot: toLocalY(0.48), yTop: toLocalY(0.56), halfW: 0.98, exponent: 2.5, crown: 0.02 },
      { x: sallyUtoX(0.14), yBot: toLocalY(0.48), yTop: toLocalY(0.55), halfW: 1.04, exponent: 2.5, crown: 0.02 },
    ],
    { ringSegments: 14, closeEnds: true, tipExtension: 0.03 },
  );

  const lowerMerged = mergeStaticGeometries([
    loftSuperellipseBody(lowerStations, { ringSegments: 22, closeEnds: true, tipExtension: 0.07 }),
    ducktailGeo,
  ]);
  const lowerMesh = new THREE.Mesh(lowerMerged, mats.body);
  lowerMesh.castShadow = true;
  lowerMesh.receiveShadow = true;
  addOutline(lowerMesh, mats.outline, 0.044);
  ctx.body.add(lowerMesh);

  // Dark underbody chassis/sill strip so underside has no empty gap
  addBox(ctx, [4.35, 0.1, 2.35], [0, toLocalY(0.18), 0], mats.darkTrim, true, true, 0.022);

  // 3. Fastback greenhouse loft (tumblehome: wider at beltline, narrower at roof so side glass slopes outward)
  const expGh = SALLY_CROSS_SECTION.greenhouseExponent;
  const ghBeltW = SALLY_CROSS_SECTION.greenhouseBeltWidthFrac * maxW;
  const ghRoofW = SALLY_CROSS_SECTION.greenhouseRoofWidthFrac * maxW;
  const ghSpec: Array<[number, number, number, number, number, number]> = [
    [0.15, 0.52, 0.6, ghBeltW * 0.88, ghRoofW * 0.82, 0.02],
    [0.24, 0.54, 0.72, ghBeltW * 1.04, ghRoofW * 0.9, 0.04],
    [0.34, 0.54, 0.84, ghBeltW * 1.12, ghRoofW * 0.94, 0.06],
    [0.46, 0.54, 0.955, ghBeltW * 1.14, ghRoofW * 0.98, 0.1],
    [0.6, 0.54, 0.91, ghBeltW * 1.12, ghRoofW * 0.94, 0.085],
    [0.74, 0.55, 0.62, ghBeltW * 1.08, ghRoofW * 1.05, 0.02],
  ];
  const ghStations: SuperellipseStation[] = ghSpec.map(([u, yBot, yTop, halfW, topHalfW, crown]) => ({
    x: sallyUtoX(u),
    yBot: toLocalY(yBot),
    yTop: toLocalY(yTop),
    halfW,
    topHalfW,
    exponent: expGh,
    crown,
  }));

  const ghGeo = loftSuperellipseBody(ghStations, { ringSegments: 20, closeEnds: true, tipExtension: 0.05 });
  const cabinColor = new THREE.Color(palette.body).offsetHSL(0, -0.02, 0.045);
  const cabinMat = createToonMaterial(`#${cabinColor.getHexString()}`);
  const ghMesh = new THREE.Mesh(ghGeo, cabinMat);
  ghMesh.castShadow = true;
  ghMesh.receiveShadow = true;
  addOutline(ghMesh, mats.outline, 0.036);
  ctx.body.add(ghMesh);

  // 4. Curved glass panes sitting flush along the fastback cabin surface
  const glassGeos: THREE.BufferGeometry[] = [];
  const xWsBot = sallyUtoX(0.73);
  const xWsTop = sallyUtoX(0.61);
  const yWsBot = toLocalY(0.63);
  const yWsTop = toLocalY(0.9);
  const wWsBot = ghBeltW * 0.86;
  const wWsTop = ghRoofW * 0.9;

  // Wraparound windshield
  glassGeos.push(
    buildCurvedGlassGridPane(12, 8, (u, v, out) => {
      const pz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(-wWsBot, wWsBot, u), THREE.MathUtils.lerp(-wWsTop, wWsTop, u), v);
      const py = THREE.MathUtils.lerp(yWsBot, yWsTop, v) + 0.03 * Math.sin(Math.PI * u) * v;
      const wrap = 0.095 * Math.cos((pz / wWsBot) * Math.PI * 0.48);
      const dome = 0.055 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      const px = THREE.MathUtils.lerp(xWsBot, xWsTop, v) - 0.015 + wrap + dome;
      out.set(px, py, pz);
    }),
  );

  // Fastback rear glass (stops at mid-fastback below the roof number, sleek C-pillar margin)
  const wRwTop = ghRoofW * 0.78;
  const wRwBot = ghBeltW * 0.68;
  const ghFastbackCurve = (uCar: number): { yTop: number; crown: number } => {
    const pts: Array<[number, number, number]> = [
      [0.15, 0.6, 0.02],
      [0.24, 0.72, 0.04],
      [0.34, 0.84, 0.06],
      [0.46, 0.955, 0.1],
    ];
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [u0, y0, c0] = pts[i];
      const [u1, y1, c1] = pts[i + 1];
      if (uCar <= u1 || i === pts.length - 2) {
        const t = THREE.MathUtils.clamp((uCar - u0) / (u1 - u0), 0, 1);
        return {
          yTop: toLocalY(THREE.MathUtils.lerp(y0, y1, t)),
          crown: THREE.MathUtils.lerp(c0, c1, t),
        };
      }
    }
    return { yTop: toLocalY(0.84), crown: 0.06 };
  };
  glassGeos.push(
    buildCurvedGlassGridPane(
      12,
      8,
      (u, v, out) => {
        const uCar = THREE.MathUtils.lerp(0.19, 0.325, v);
        const { yTop, crown } = ghFastbackCurve(uCar);
        const pz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(-wRwBot, wRwBot, u), THREE.MathUtils.lerp(-wRwTop, wRwTop, u), v);
        const arch = Math.sin(Math.PI * u);
        const py = yTop + crown * arch + 0.018 - 0.038 * Math.pow(Math.abs(u - 0.5) * 2, 2);
        const dome = -0.028 * arch * Math.sin(Math.PI * v);
        const wrap = -0.032 * Math.cos((pz / wRwBot) * Math.PI * 0.48);
        const px = sallyUtoX(uCar) - 0.032 + wrap + dome;
        out.set(px, py, pz);
      },
      true,
    ),
  );

  // Helper: exact outer Z of ghMesh at normalized car X (uCar) and height (yFrac)
  const ghSurfaceZ = (uCar: number, yFrac: number): number => {
    let yBot = 0.54;
    let yTop = 0.84;
    let halfW = ghBeltW * 1.12;
    let topHalfW = ghRoofW * 0.94;
    for (let i = 0; i < ghSpec.length - 1; i += 1) {
      const [u0, b0, t0, w0, tw0] = ghSpec[i];
      const [u1, b1, t1, w1, tw1] = ghSpec[i + 1];
      if (uCar <= u1 || i === ghSpec.length - 2) {
        const t = THREE.MathUtils.clamp((uCar - u0) / (u1 - u0), 0, 1);
        yBot = THREE.MathUtils.lerp(b0, b1, t);
        yTop = THREE.MathUtils.lerp(t0, t1, t);
        halfW = THREE.MathUtils.lerp(w0, w1, t);
        topHalfW = THREE.MathUtils.lerp(tw0, tw1, t);
        break;
      }
    }
    const yMid = (yBot + yTop) * 0.5;
    const halfH = Math.max(0.02, (yTop - yBot) * 0.5);
    const yNorm = THREE.MathUtils.clamp((yFrac - yMid) / halfH, -0.92, 0.92);
    const topFrac = THREE.MathUtils.clamp((yNorm + 1) * 0.5, 0, 1);
    const wAtY = THREE.MathUtils.lerp(halfW, topHalfW, topFrac);
    return wAtY * Math.pow(1 - Math.pow(Math.abs(yNorm), expGh), 1 / expGh);
  };

  // Side door window + small triangular rear quarter window per side
  for (const side of [-1, 1] as const) {
    // Front door window
    glassGeos.push(
      buildCurvedGlassGridPane(
        10,
        6,
        (u, v, out) => {
          const uCar = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.45, 0.69, u), THREE.MathUtils.lerp(0.45, 0.58, u), v);
          const yFrac = THREE.MathUtils.lerp(0.62, 0.89, v);
          const py = toLocalY(yFrac) + 0.015 * Math.sin(Math.PI * u) * v;
          const dome = 0.016 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
          const pz = ghSurfaceZ(uCar, yFrac) + 0.02 + dome;
          out.set(sallyUtoX(uCar), py, side * pz);
        },
        side > 0,
      ),
    );
    // Triangular fastback rear quarter window sitting cleanly outside ghMesh with thin C-pillar
    glassGeos.push(
      buildCurvedGlassGridPane(
        8,
        5,
        (u, v, out) => {
          const uCar = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.21, 0.42, u), THREE.MathUtils.lerp(0.32, 0.42, u), v);
          const yFrac = THREE.MathUtils.lerp(0.62, 0.84 - (1 - u) * 0.14, v);
          const py = toLocalY(yFrac);
          const dome = 0.014 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
          const pz = ghSurfaceZ(uCar, yFrac) + 0.02 + dome;
          out.set(sallyUtoX(uCar), py, side * pz);
        },
        side > 0,
      ),
    );
  }

  const glassMesh = new THREE.Mesh(mergeStaticGeometries(glassGeos, false), mats.glass);
  glassMesh.castShadow = false;
  glassMesh.receiveShadow = true;
  ctx.body.add(glassMesh);
  setGlassBounds(ctx.mats.glass, sallyUtoX(0.16), yWsBot, -ghBeltW, sallyUtoX(0.74), toLocalY(0.95), ghBeltW);

  // 5. Curved surface-hugging Porsche 996 headlights (flush on hood & fender, no sunken inner edge)
  const amberMat = createToonMaterial('#f59e0b');
  const hoodSurfacePoint = (uCar: number, zFrac: number, side: number, out: THREE.Vector3): void => {
    const t = THREE.MathUtils.clamp((uCar - 0.83) / (0.93 - 0.83), 0, 1);
    const yTop = THREE.MathUtils.lerp(0.61, 0.5, t);
    const yBot = THREE.MathUtils.lerp(0.2, 0.21, t);
    const halfW = THREE.MathUtils.lerp(0.96 * maxW, 0.82 * maxW, t);
    const crown = THREE.MathUtils.lerp(0.05, 0.04, t);
    const yMid = (yBot + yTop) * 0.5;
    const halfH = (yTop - yBot) * 0.5;
    const yNorm = Math.pow(Math.max(0, 1 - Math.pow(THREE.MathUtils.clamp(zFrac, 0, 0.96), expLower)), 1 / expLower);
    const py = toLocalY(yMid + halfH * yNorm) + crown * Math.cos(zFrac * Math.PI * 0.5) + 0.02;
    out.set(sallyUtoX(uCar) + 0.015, py, side * zFrac * halfW);
  };

  for (const side of [-1, 1]) {
    const mainLensGeo = buildCurvedGlassGridPane(
      10,
      6,
      (u, v, out) => {
        const zFrac = THREE.MathUtils.lerp(0.42, 0.74, u);
        const uFront = THREE.MathUtils.lerp(0.945, 0.915, u);
        const uBack = THREE.MathUtils.lerp(0.91, 0.865, u);
        const uCar = THREE.MathUtils.lerp(uFront, uBack, v);
        hoodSurfacePoint(uCar, zFrac, side, out);
      },
      side < 0,
    );
    const mainLensMesh = new THREE.Mesh(mainLensGeo, mats.light);
    addOutline(mainLensMesh, mats.outline, 0.014);
    ctx.body.add(mainLensMesh);

    const amberGeo = buildCurvedGlassGridPane(
      5,
      6,
      (u, v, out) => {
        const zFrac = THREE.MathUtils.lerp(0.74, 0.91, u);
        const uFront = THREE.MathUtils.lerp(0.915, 0.89, u);
        const uBack = THREE.MathUtils.lerp(0.865, 0.855, u);
        const uCar = THREE.MathUtils.lerp(uFront, uBack, v);
        hoodSurfacePoint(uCar, zFrac, side, out);
      },
      side < 0,
    );
    const amberMesh = new THREE.Mesh(amberGeo, amberMat);
    addOutline(amberMesh, mats.outline, 0.014);
    ctx.body.add(amberMesh);

    // Small door handle bump
    const handle = addBox(ctx, [0.16, 0.05, 0.05], [sallyUtoX(0.42), toLocalY(0.53), side * (0.93 * maxW)], mats.body, false, false, 0.014);
    handle.castShadow = false;
  }

  addRoundedTaillights(ctx, sallyUtoX(0.01), toLocalY(0.43), 0.8, 0.44, 0.14);
  addRoundedSideMirrors(ctx, sallyUtoX(0.68), toLocalY(0.63), ghBeltW * 1.04, mats.body);

  // Panel crease lines (door cut, hood shut line)
  const creasePts: number[] = [];
  for (const side of [-1, 1]) {
    const zDoor = side * (0.94 * maxW);
    creasePts.push(
      sallyUtoX(0.64), toLocalY(0.24), zDoor,
      sallyUtoX(0.64), toLocalY(0.58), zDoor,
      sallyUtoX(0.64), toLocalY(0.58), zDoor,
      sallyUtoX(0.36), toLocalY(0.58), zDoor,
      sallyUtoX(0.36), toLocalY(0.58), zDoor,
      sallyUtoX(0.38), toLocalY(0.24), zDoor,
    );
  }
  const creaseGeo = new THREE.BufferGeometry();
  creaseGeo.setAttribute('position', new THREE.Float32BufferAttribute(creasePts, 3));
  ctx.body.add(new THREE.LineSegments(creaseGeo, new THREE.LineBasicMaterial({ color: OUTLINE_COLOR })));

  // 6. Decals, wheels, and flames
  addSideVinyls(ctx, 0.0, toLocalY(0.41), 0.93 * maxW, 1.38, 0.48);
  addHoodVinyl(ctx, sallyUtoX(0.84), toLocalY(0.6), 1.25, 1.25);
  addRoofNumber(ctx, sallyUtoX(0.45), toLocalY(1.0), 0, '#15222a');

  addAxlePair(
    ctx,
    { radius: 0.58, width: 0.4, x: 5.15 * 0.3, z: 3.3 / 2 - 0.28, rimColor: '#d6dde4', wallOffset: 0.05, lipWidth: 0.12, archFlare: 0.032, archTopTuck: 0.14 },
    { radius: 0.62, width: 0.46, x: -5.15 * 0.29, z: 3.3 / 2 - 0.28, rimColor: '#d6dde4', wallOffset: 0.05, lipWidth: 0.12, archFlare: 0.032, archTopTuck: 0.14 },
  );
  addFlames(ctx, -5.15 / 2 - 0.22, 0);
}
