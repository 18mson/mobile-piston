import * as THREE from 'three';
import { setGlassBounds } from '../../glassMaterial';
import { loftSuperellipseBody } from '../loftBody';
import {
  OUTLINE_COLOR,
  addBox,
  addOutline,
  createToonMaterial,
  mergeStaticGeometries,
} from '../primitives';
import { addRoundedSideMirrors } from '../smoothBody';
import { createNumberTexture } from '../../textures';
import { addFlames, addHoodVinyl, addRoofNumber, addSideVinyls } from '../trimAndDecals';
import type { CarBuildContext } from '../types';
import { addAxlePair } from '../wheels';
import {
  buildOutwardPane,
  buildPlanWrappedPane,
  createKingCabin,
  createKingShell,
  squareToDisc,
  toLocalY,
  type KingArchSpec,
  type KingShell,
} from './kingBody';
import { KING_DIMENSIONS, kingUtoX } from './kingProfile';

const SY = KING_DIMENSIONS.bodyScaleY;
const MAX_W = KING_DIMENSIONS.maxHalfW;
const lerp = THREE.MathUtils.lerp;

const FRONT_WHEEL = { x: 1.9, radius: 0.52, width: 0.44 } as const;
const REAR_WHEEL = { x: -1.9, radius: 0.55, width: 0.48 } as const;
const ARCH_CLEARANCE = 0.06;

interface LensSpec {
  x: number;
  theta: number;
  ax: number;
  aq: number;
  rot: number;
  offset: number;
}

function buildLensPane(shell: KingShell, spec: LensSpec, side: 1 | -1, seg = 10): THREE.BufferGeometry {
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

/** Builds The King (1970 Aero Superbird #43): long aero wedge nose, tall swept wing, stock-car cabin. */
export function buildKing(ctx: CarBuildContext): void {
  const { mats, palette } = ctx;

  // 1. Lower body shell with rounded wheel-arch cutouts (no protruding flares).
  const arches: KingArchSpec[] = [FRONT_WHEEL, REAR_WHEEL].map((w) => ({
    x: w.x,
    yc: w.radius * 0.95,
    radius: w.radius + ARCH_CLEARANCE,
  }));
  const shell = createKingShell(arches);
  const { body: bodyGeo, well: wellGeo } = shell.buildGeometry();

  const bodyMesh = new THREE.Mesh(bodyGeo, mats.body);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  addOutline(bodyMesh, mats.outline, 0.044);
  ctx.body.add(bodyMesh);

  const wellMesh = new THREE.Mesh(wellGeo, mats.well);
  wellMesh.receiveShadow = true;
  ctx.body.add(wellMesh);

  // 2. Low, wide stock-car greenhouse (flush above beltline, smooth tumblehome).
  const cabin = createKingCabin();
  const cabinColor = new THREE.Color(palette.body).offsetHSL(0, -0.02, 0.035);
  const cabinMat = createToonMaterial(`#${cabinColor.getHexString()}`);
  const ghMesh = new THREE.Mesh(cabin.buildGeometry(), cabinMat);
  ghMesh.castShadow = true;
  ghMesh.receiveShadow = true;
  addOutline(ghMesh, mats.outline, 0.036);
  ctx.body.add(ghMesh);

  // 3. Decals projected onto body paint BEFORE lamps/trim.
  addSideVinyls(ctx, -0.1, toLocalY(0.41), 0.94 * MAX_W, 1.65, 0.58);
  addHoodVinyl(ctx, kingUtoX(0.80), toLocalY(0.57), 1.48, 1.45);
  addRoofNumber(ctx, -0.36, toLocalY(1.0), 0, '#f4f8fc');

  // Small #43 badges on both sides of the aero nosecone
  const noseNumMat = new THREE.MeshBasicMaterial({
    map: createNumberTexture(ctx.number, '#f4f8fc'),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  for (const side of [-1, 1] as const) {
    const badge = new THREE.Mesh(
      buildLensPane(shell, { x: 2.58, theta: 0.72, ax: 0.24, aq: 0.2, rot: 0, offset: 0.015 }, side, 6),
      noseNumMat,
    );
    ctx.body.add(badge);
  }

  // 4. Glass panes directly from cabin surface (straight A, B, and C pillars).
  const awayFrom = new THREE.Vector3(0, cabin.beltLocalY - 0.2, 0);
  const glassGeos: THREE.BufferGeometry[] = [];

  // Windshield (steeply raked, gentle Superbird wrap-around)
  glassGeos.push(
    buildPlanWrappedPane(
      cabin,
      {
        uBot: 0.665,
        uTop: 0.545,
        sweepBot: 0.07,
        sweepTop: 0.035,
        sweepDir: -1,
        pillarMargin: 0.085,
        carLength: KING_DIMENSIONS.length,
      },
      awayFrom,
    ),
  );
  // Fastback rear glass
  glassGeos.push(
    buildPlanWrappedPane(
      cabin,
      {
        uBot: 0.175,
        uTop: 0.315,
        sweepBot: 0.06,
        sweepTop: 0.03,
        sweepDir: 1,
        pillarMargin: 0.095,
        carLength: KING_DIMENSIONS.length,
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
        const yBotW = yBotFrac * KING_DIMENSIONS.maxHeight;
        const topLocal = cabin.beltLocalY + (cabin.roofY(u) - cabin.beltLocalY) * topK;
        const y = lerp(yBotW, topLocal * SY, v);
        const z = cabin.zAtHeight(u, y);
        out.set(kingUtoX(u), y / SY, side * z).addScaledVector(wallN, 0.011);
      },
      awayFrom,
    );
  };

  for (const side of [-1, 1] as const) {
    glassGeos.push(sidePane(side, 0.418, 0.432, 0.640, 0.526, 0.665, 0.80)); // door window
    glassGeos.push(sidePane(side, 0.215, 0.31, 0.398, 0.398, 0.665, 0.80)); // rear quarter window
  }
  const glassMesh = new THREE.Mesh(mergeStaticGeometries(glassGeos, false), mats.glass);
  glassMesh.castShadow = false;
  glassMesh.receiveShadow = true;
  ctx.body.add(glassMesh);

  setGlassBounds(
    mats.glass,
    kingUtoX(0.175),
    toLocalY(0.66),
    -MAX_W * 0.84,
    kingUtoX(0.665),
    toLocalY(0.96),
    MAX_W * 0.84,
  );

  // Thin silver/chrome windshield center brace + outline trim
  const trimPts: number[] = [];
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  for (let i = 0; i < 8; i += 1) {
    const v0 = i / 8;
    const v1 = (i + 1) / 8;
    cabin.point(lerp(0.665, 0.545, v0), Math.PI / 2, p0, 0.016);
    cabin.point(lerp(0.665, 0.545, v1), Math.PI / 2, p1, 0.016);
    trimPts.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
  }
  const trimGeo = new THREE.BufferGeometry();
  trimGeo.setAttribute('position', new THREE.Float32BufferAttribute(trimPts, 3));
  ctx.body.add(new THREE.LineSegments(trimGeo, new THREE.LineBasicMaterial({ color: '#d8e2ec' })));

  // 5. Superbird Aero Nose Details: hidden pop-up headlight blisters + amber indicators + chin intake.
  const amberMat = createToonMaterial('#f59e0b');
  for (const side of [-1, 1] as const) {
    const popupCover = new THREE.Mesh(
      buildLensPane(shell, { x: 2.38, theta: 1.06, ax: 0.22, aq: 0.22, rot: -0.05, offset: 0.032 }, side, 10),
      mats.body,
    );
    addOutline(popupCover, mats.outline, 0.012);
    ctx.body.add(popupCover);

    const indicator = new THREE.Mesh(
      buildLensPane(shell, { x: 2.74, theta: 0.52, ax: 0.1, aq: 0.08, rot: -0.1, offset: 0.012 }, side, 8),
      amberMat,
    );
    addOutline(indicator, mats.outline, 0.01);
    ctx.body.add(indicator);
  }

  // Thin dark air intake under the aero nose chin
  const intakeRef = new THREE.Vector3(2.8, toLocalY(0.3), 0);
  const intakeNormal = new THREE.Vector3();
  const intakeGeo = buildOutwardPane(
    12,
    4,
    (u, v, out) => {
      const x = lerp(2.96, 3.09, v);
      const th = -Math.PI / 2 + (u * 2 - 1) * 0.55;
      shell.point(x, th, out, false);
      shell.normal(x, th, intakeNormal);
      out.addScaledVector(intakeNormal, 0.01);
    },
    intakeRef,
  );
  ctx.body.add(new THREE.Mesh(intakeGeo, mats.darkTrim));

  // 6. Taillights wrapped around the rear corners (react to braking via ctx.brakeLights).
  for (const side of [-1, 1] as const) {
    const tail = new THREE.Mesh(
      buildLensPane(shell, { x: -2.84, theta: 0.56, ax: 0.1, aq: 0.26, rot: 0.1, offset: 0.014 }, side, 10),
      mats.tail,
    );
    addOutline(tail, mats.outline, 0.014);
    ctx.body.add(tail);
    ctx.brakeLights.push(tail);
  }

  // 7. Side mirrors seated cleanly at the front of the door glass.
  const mirrorU = 0.645;
  addRoundedSideMirrors(
    ctx,
    kingUtoX(mirrorU),
    toLocalY(0.665),
    cabin.zAtHeight(mirrorU, 0.665 * KING_DIMENSIONS.maxHeight) - 0.02,
    mats.body,
  );

  // 8. Door cut lines & handles following the real flank surface.
  const creasePts: number[] = [];
  const doorRearU = 0.39;
  const doorFrontU = 0.625;
  const yTop = 0.63 * KING_DIMENSIONS.maxHeight;
  const yBot = 0.24 * KING_DIMENSIONS.maxHeight;
  const seg = (x0: number, y0: number, x1: number, y1: number, sgn: number): void => {
    creasePts.push(
      x0, y0 / SY, sgn * (shell.zAtHeight(x0, y0) + 0.01),
      x1, y1 / SY, sgn * (shell.zAtHeight(x1, y1) + 0.01),
    );
  };
  for (const sgn of [-1, 1]) {
    const xr = kingUtoX(doorRearU);
    const xf = kingUtoX(doorFrontU);
    seg(xf, yTop, xf, yBot, sgn);
    seg(xr, yTop, xr + 0.06, yBot, sgn);
    seg(xr + 0.06, yBot, xf, yBot, sgn);
    const hx = kingUtoX(0.42);
    const hy = 0.55 * KING_DIMENSIONS.maxHeight;
    const handle = addBox(
      ctx,
      [0.16, 0.05, 0.05],
      [hx, hy / SY, sgn * (shell.zAtHeight(hx, hy) + 0.015)],
      mats.body,
      false,
      false,
      0.014,
    );
    handle.castShadow = false;
  }
  const creaseGeo = new THREE.BufferGeometry();
  creaseGeo.setAttribute('position', new THREE.Float32BufferAttribute(creasePts, 3));
  ctx.body.add(new THREE.LineSegments(creaseGeo, new THREE.LineBasicMaterial({ color: OUTLINE_COLOR })));

  // 9. Iconic tall swept Superbird rear wing (~1.3x roof height, replaced by rear-wing accessories).
  const wingParts: THREE.Mesh[] = [];
  const wingTopLocalY = 2.42 / SY; // ~1.31x roof height (1.84)
  const strutZ = 1.15;

  for (const sgn of [-1, 1] as const) {
    const fenderY = toLocalY(0.62);
    const strutGeo = loftSuperellipseBody(
      [
        { x: -2.50, yBot: fenderY - 0.1, yTop: fenderY + 0.08, halfW: 0.09, exponent: 2.8, crown: 0.005 },
        { x: -2.62, yBot: fenderY + 0.04, yTop: fenderY + 0.24, halfW: 0.072, exponent: 3.0, crown: 0.004 },
        { x: -2.86, yBot: wingTopLocalY - 0.14, yTop: wingTopLocalY + 0.02, halfW: 0.062, exponent: 3.2, crown: 0.004 },
      ],
      { ringSegments: 14, closeEnds: true, tipExtension: 0.02 },
    );
    // Loft tall swept strut cleanly along Y by sampling X(t) from fender to wing tip
    strutGeo.dispose();

    const strutShape = new THREE.Shape();
    strutShape.moveTo(-2.38, fenderY - 0.08);
    strutShape.lineTo(-2.78, fenderY - 0.08);
    strutShape.lineTo(-3.04, wingTopLocalY + 0.01);
    strutShape.lineTo(-2.68, wingTopLocalY + 0.01);
    strutShape.closePath();

    const strutExtrude = new THREE.ExtrudeGeometry(strutShape, {
      depth: 0.09,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.018,
      bevelSegments: 2,
      curveSegments: 4,
    });
    strutExtrude.translate(0, 0, sgn * strutZ - 0.045);
    const strutMesh = new THREE.Mesh(strutExtrude, mats.body);
    strutMesh.castShadow = true;
    addOutline(strutMesh, mats.outline, 0.026);
    ctx.body.add(strutMesh);
    wingParts.push(strutMesh);

    // Small fender fillet at strut base
    const fillet = addBox(
      ctx,
      [0.48, 0.12, 0.2],
      [-2.58, fenderY - 0.02, sgn * strutZ],
      mats.body,
      true,
      false,
      0.022,
    );
    wingParts.push(fillet);
  }

  // Thin wide horizontal airfoil blade connecting both struts
  const bladeMesh = new THREE.Mesh(
    loftSuperellipseBody(
      [
        { x: -2.66, yBot: wingTopLocalY - 0.02, yTop: wingTopLocalY + 0.055, halfW: 1.24, exponent: 3.4, crown: 0.012 },
        { x: -2.86, yBot: wingTopLocalY - 0.025, yTop: wingTopLocalY + 0.065, halfW: 1.26, exponent: 3.4, crown: 0.014 },
        { x: -3.05, yBot: wingTopLocalY - 0.01, yTop: wingTopLocalY + 0.045, halfW: 1.24, exponent: 3.4, crown: 0.01 },
      ],
      { ringSegments: 16, closeEnds: true, tipExtension: 0.02 },
    ),
    mats.body,
  );
  bladeMesh.castShadow = true;
  addOutline(bladeMesh, mats.outline, 0.026);
  ctx.body.add(bladeMesh);
  wingParts.push(bladeMesh);

  ctx.stockParts['rear-wing'] = wingParts;

  // 10. Wheels: low wide stance flush inside the rounded arch openings, with thin white sidewall ring.
  const wheelSpec = (w: { x: number; radius: number; width: number }) => {
    const yc = w.radius * 0.95;
    const h = yc + w.radius + ARCH_CLEARANCE;
    const zTop = Math.min(
      shell.zAtHeight(w.x, h),
      shell.zAtHeight(w.x + (w.x > 0 ? w.radius * 0.65 : -w.radius * 0.5), h * 0.92),
    );
    const outer = zTop + (w.x > 0 ? 0.03 : 0.012);
    return {
      radius: w.radius,
      width: w.width,
      x: w.x,
      z: outer - w.width / 2,
      rimColor: '#d6dde4',
      whitewall: true,
      fixedPlacement: true,
    };
  };
  addAxlePair(ctx, wheelSpec(FRONT_WHEEL), wheelSpec(REAR_WHEEL));

  addFlames(ctx, KING_DIMENSIONS.xTail - 0.24, 0);
}
