import * as THREE from 'three';
import { setGlassBounds } from '../../glassMaterial';
import { loftSuperellipseBody } from '../loftBody';
import { OUTLINE_COLOR, addBox, addOutline, createToonMaterial, mergeStaticGeometries } from '../primitives';
import { addRoundedSideMirrors } from '../smoothBody';
import { addFlames, addHoodVinyl, addRoofNumber, addSideVinyls } from '../trimAndDecals';
import type { CarBuildContext } from '../types';
import { addAxlePair } from '../wheels';
import {
  buildOutwardPane,
  buildPlanWrappedPane,
  createSallyCabin,
  createSallyShell,
  squareToDisc,
  toLocalY,
  type ArchSpec,
  type SallyShell,
} from './sallyBody';
import { SALLY_DIMENSIONS, sallyUtoX } from './sallyProfile';

const SY = SALLY_DIMENSIONS.bodyScaleY;
const MAX_W = SALLY_DIMENSIONS.maxHalfW;
const lerp = THREE.MathUtils.lerp;

/** Wheels sit fully inside the body: arch opening is only slightly larger than the tire. */
const FRONT_WHEEL = { x: 1.7, radius: 0.5, width: 0.4 } as const;
const REAR_WHEEL = { x: -1.64, radius: 0.53, width: 0.46 } as const;
const ARCH_CLEARANCE = 0.06;

interface LensSpec {
  /** Car X of the lens center. */
  x: number;
  /** Ring angle of the lens center (0 = flank, PI/2 = top center). */
  theta: number;
  /** Semi-axes in meters along X and around the body surface. */
  ax: number;
  aq: number;
  /** Rotation of the oval in the (x, surface) plane. */
  rot: number;
  offset: number;
}

/** Oval pane that hugs the lower body surface (headlights, taillights, intakes). */
function buildLensPane(shell: SallyShell, spec: LensSpec, side: 1 | -1, seg = 10): THREE.BufferGeometry {
  const n = new THREE.Vector3();
  const cosR = Math.cos(spec.rot);
  const sinR = Math.sin(spec.rot);
  const R_THETA = 0.9;
  const ref = new THREE.Vector3(0, toLocalY(0.4), 0);
  return buildOutwardPane(
    seg,
    seg,
    (u, v, out) => {
      const [dx, dy] = squareToDisc(u * 2 - 1, v * 2 - 1);
      const ex = spec.ax * dx;
      const eq = spec.aq * dy;
      const p = ex * cosR - eq * sinR;
      const q = ex * sinR + eq * cosR;
      const x = spec.x + p;
      const theta = spec.theta + q / R_THETA;
      const th = side > 0 ? theta : Math.PI - theta;
      shell.point(x, th, out, false);
      shell.normal(x, th, n);
      out.addScaledVector(n, spec.offset);
    },
    ref,
  );
}

/** Rebuilds Sally (Carrera Coupe #99): smooth Porsche 996-style fastback with flush wheel arches. */
export function buildSally(ctx: CarBuildContext): void {
  const { mats, palette } = ctx;

  // 1. Lower body shell with real wheel-arch openings cut into the flanks (nothing bolted on outside).
  const arches: ArchSpec[] = [FRONT_WHEEL, REAR_WHEEL].map((w) => ({
    x: w.x,
    yc: w.radius * 0.95,
    radius: w.radius + ARCH_CLEARANCE,
  }));
  const shell = createSallyShell(arches);
  const { body: bodyGeo, well: wellGeo } = shell.buildGeometry();

  const bodyMesh = new THREE.Mesh(bodyGeo, mats.body);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  addOutline(bodyMesh, mats.outline, 0.044);
  ctx.body.add(bodyMesh);

  const wellMesh = new THREE.Mesh(wellGeo, mats.well);
  wellMesh.receiveShadow = true;
  ctx.body.add(wellMesh);

  // 2. Greenhouse: one smooth arc over the roof, flush side walls that lean in gently above the belt.
  const cabin = createSallyCabin();
  const cabinColor = new THREE.Color(palette.body).offsetHSL(0, -0.02, 0.045);
  const cabinMat = createToonMaterial(`#${cabinColor.getHexString()}`);
  const ghMesh = new THREE.Mesh(cabin.buildGeometry(), cabinMat);
  ghMesh.castShadow = true;
  ghMesh.receiveShadow = true;
  addOutline(ghMesh, mats.outline, 0.036);
  ctx.body.add(ghMesh);

  // 3. Decals that project onto the body (added before lamps so they only land on paint).
  addSideVinyls(ctx, 0.0, toLocalY(0.41), 0.93 * MAX_W, 1.38, 0.48);
  addHoodVinyl(ctx, sallyUtoX(0.855), toLocalY(0.6), 1.2, 1.2);
  addRoofNumber(ctx, sallyUtoX(0.45), toLocalY(1.0), 0, '#15222a');

  // 4. Glass panes computed from the cabin surface so they are always flush (no bent pillars).
  const awayFrom = new THREE.Vector3(0, cabin.beltLocalY - 0.2, 0);
  const glassGeos: THREE.BufferGeometry[] = [];

  glassGeos.push(
    buildPlanWrappedPane(
      cabin,
      {
        uBot: 0.722,
        uTop: 0.580,
        sweepBot: 0.16,
        sweepTop: 0,
        sweepDir: -1,
        pillarMargin: 0.075,
        carLength: SALLY_DIMENSIONS.length,
      },
      awayFrom,
    ),
  );
  glassGeos.push(
    buildPlanWrappedPane(
      cabin,
      {
        uBot: 0.135,
        uTop: 0.265,
        sweepBot: 0.10,
        sweepTop: 0.05,
        sweepDir: 1,
        pillarMargin: 0.08,
        carLength: SALLY_DIMENSIONS.length,
      },
      awayFrom,
    ),
  );

  const wallN = new THREE.Vector3();
  const sidePane = (
    side: 1 | -1,
    rearBot: number,
    rearTop: number,
    frontBot: number,
    frontTop: number,
    yBotFrac: number,
    topK: number,
  ): THREE.BufferGeometry => {
    cabin.sideWallNormal(side, wallN);
    return buildOutwardPane(
      10,
      2,
      (t, v, out) => {
        const uRear = lerp(rearBot, rearTop, v);
        const uFront = lerp(frontBot, frontTop, v);
        const u = lerp(uRear, uFront, t);
        const yBotW = yBotFrac * SALLY_DIMENSIONS.maxHeight;
        const topLocal = cabin.beltLocalY + (cabin.roofY(u) - cabin.beltLocalY) * topK;
        const y = lerp(yBotW, topLocal * SY, v);
        const z = cabin.zAtHeight(u, y);
        out.set(sallyUtoX(u), y / SY, side * z).addScaledVector(wallN, 0.011);
      },
      awayFrom,
    );
  };

  for (const side of [-1, 1] as const) {
    glassGeos.push(sidePane(side, 0.436, 0.452, 0.676, 0.568, 0.668, 0.8)); // door window
    glassGeos.push(sidePane(side, 0.185, 0.3, 0.418, 0.418, 0.668, 0.8)); // rear quarter window
  }
  const glassMesh = new THREE.Mesh(mergeStaticGeometries(glassGeos, false), mats.glass);
  glassMesh.castShadow = false;
  glassMesh.receiveShadow = true;
  ctx.body.add(glassMesh);
  setGlassBounds(
    mats.glass,
    sallyUtoX(0.145),
    toLocalY(0.66),
    -MAX_W * 0.8,
    sallyUtoX(0.722),
    toLocalY(0.96),
    MAX_W * 0.8,
  );

  // 5. Headlights: oval 996-style lenses wrapped on the front fender corners + amber indicator.
  const amberMat = createToonMaterial('#f59e0b');
  for (const side of [-1, 1] as const) {
    const bezel = new THREE.Mesh(
      buildLensPane(shell, { x: 2.28, theta: 0.95, ax: 0.3, aq: 0.27, rot: -0.35, offset: 0.006 }, side, 14),
      mats.darkTrim,
    );
    ctx.body.add(bezel);
    const lens = new THREE.Mesh(
      buildLensPane(shell, { x: 2.28, theta: 0.95, ax: 0.26, aq: 0.22, rot: -0.35, offset: 0.016 }, side, 14),
      mats.light,
    );
    ctx.body.add(lens);
    const amber = new THREE.Mesh(
      buildLensPane(shell, { x: 2.5, theta: 0.35, ax: 0.08, aq: 0.13, rot: 0, offset: 0.012 }, side, 8),
      amberMat,
    );
    addOutline(amber, mats.outline, 0.01);
    ctx.body.add(amber);
  }

  // 6. Taillights wrapped around the rear corners (react to braking via ctx.brakeLights).
  for (const side of [-1, 1] as const) {
    const tail = new THREE.Mesh(
      buildLensPane(shell, { x: -2.38, theta: 0.62, ax: 0.12, aq: 0.3, rot: 0.15, offset: 0.012 }, side, 10),
      mats.tail,
    );
    addOutline(tail, mats.outline, 0.014);
    ctx.body.add(tail);
    ctx.brakeLights.push(tail);
  }

  // 7. Side mirrors seated on the front of the door glass.
  const mirrorU = 0.7;
  addRoundedSideMirrors(
    ctx,
    sallyUtoX(mirrorU),
    toLocalY(0.668),
    cabin.zAtHeight(mirrorU, 0.668 * SALLY_DIMENSIONS.maxHeight) - 0.02,
    mats.body,
  );

  // 8. Door cut lines & handles following the real flank surface.
  const creasePts: number[] = [];
  const doorRearU = 0.41;
  const doorFrontU = 0.665;
  const yTop = 0.62 * SALLY_DIMENSIONS.maxHeight;
  const yBot = 0.26 * SALLY_DIMENSIONS.maxHeight;
  const seg = (x0: number, y0: number, x1: number, y1: number, sgn: number): void => {
    creasePts.push(
      x0, y0 / SY, sgn * (shell.zAtHeight(x0, y0) + 0.01),
      x1, y1 / SY, sgn * (shell.zAtHeight(x1, y1) + 0.01),
    );
  };
  for (const sgn of [-1, 1]) {
    const xr = sallyUtoX(doorRearU);
    const xf = sallyUtoX(doorFrontU);
    seg(xf, yTop, xf, yBot, sgn);
    seg(xr, yTop, xr + 0.06, yBot, sgn);
    seg(xr + 0.06, yBot, xf, yBot, sgn);
    const hx = sallyUtoX(0.44);
    const hy = 0.54 * SALLY_DIMENSIONS.maxHeight;
    const handle = addBox(ctx, [0.16, 0.05, 0.05], [hx, hy / SY, sgn * (shell.zAtHeight(hx, hy) + 0.015)], mats.body, false, false, 0.014);
    handle.castShadow = false;
  }
  const creaseGeo = new THREE.BufferGeometry();
  creaseGeo.setAttribute('position', new THREE.Float32BufferAttribute(creasePts, 3));
  ctx.body.add(new THREE.LineSegments(creaseGeo, new THREE.LineBasicMaterial({ color: OUTLINE_COLOR })));

  // 9. Ducktail spoiler (stock 'rear-wing', replaced by rear-wing accessories).
  const tmp = new THREE.Vector3();
  const spoilerStations = [0.016, 0.032, 0.05, 0.068, 0.088].map((u) => {
    const x = sallyUtoX(u);
    shell.point(x, Math.PI / 2, tmp, false);
    const deck = tmp.y;
    shell.point(x, 0, tmp, false);
    const flank = tmp.z;
    const k = 1 - (u - 0.016) / 0.075;
    return {
      x,
      yBot: deck - 0.06,
      yTop: deck + 0.025 + 0.1 * Math.pow(Math.max(0, k), 0.9),
      halfW: flank * 0.86,
      exponent: 3.4,
      crown: 0,
    };
  });
  const spoilerMesh = new THREE.Mesh(
    loftSuperellipseBody(spoilerStations, { ringSegments: 18, closeEnds: true, tipExtension: 0.03 }),
    mats.body,
  );
  spoilerMesh.castShadow = true;
  addOutline(spoilerMesh, mats.outline, 0.03);
  ctx.body.add(spoilerMesh);
  ctx.stockParts['rear-wing'] = [spoilerMesh];

  // 10. Wheels sit flush inside the arch openings near the upper fender lip.
  const wheelSpec = (w: { x: number; radius: number; width: number }) => {
    const yc = w.radius * 0.95;
    const zTop = shell.zAtHeight(w.x, yc + w.radius + ARCH_CLEARANCE + 0.05);
    const outer = zTop - 0.045;
    return {
      radius: w.radius,
      width: w.width,
      x: w.x,
      z: outer - w.width / 2,
      rimColor: '#d6dde4',
      fixedPlacement: true,
    };
  };
  addAxlePair(ctx, wheelSpec(FRONT_WHEEL), wheelSpec(REAR_WHEEL));

  addFlames(ctx, -5.15 / 2 - 0.22, 0);
}
