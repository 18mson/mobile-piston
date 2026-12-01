import * as THREE from 'three';
import {
  addBox,
  addEdgeLines,
  addGreenhouse,
  addLoft,
  addOutline,
  addRoundBezelLamp,
  addRoundLamp,
  addTube,
  buildSmoothProfileGeometry,
  createArchFenderGeometry,
  createRoundedBumperGeometry,
  createRoundedRectShape,
  createToonMaterial,
  mergeStaticGeometries,
} from '../primitives';
import { setGlassBounds } from '../../glassMaterial';
import {
  addRoundedSideMirrors,
  addRoundedTaillights,
  buildCurvedGlassGridPane,
  buildSmoothCarShell,
} from '../smoothBody';
import { addFlames, addRoofNumber, addSideVinyls } from '../trimAndDecals';
import type { CarBuildContext } from '../types';
import { addAxlePair } from '../wheels';

function buildLuigi(ctx: CarBuildContext): void {
  const { mats } = ctx;
  const length = 4.1;
  const width = 2.85;

  const frontBumper = new THREE.Mesh(createRoundedBumperGeometry(2.16, 1.88, 1.02, 0.5, 0.075, 1), mats.chrome);
  frontBumper.castShadow = true;
  addOutline(frontBumper, mats.outline, 0.03);
  ctx.body.add(frontBumper);

  const rearBumper = new THREE.Mesh(createRoundedBumperGeometry(-2.12, -1.84, 1.02, 0.52, 0.075, -1), mats.chrome);
  rearBumper.castShadow = true;
  addOutline(rearBumper, mats.outline, 0.03);
  ctx.body.add(rearBumper);

  buildSmoothCarShell(ctx, {
    bodyStations: [
      { x: 2.08, yBot: 0.44, yTop: 0.84, wBot: 0.98, wMid: 1.08, wTop: 0.94, crown: 0.1 },
      { x: 1.65, yBot: 0.44, yTop: 1.1, wBot: 1.2, wMid: 1.32, wTop: 1.18, crown: 0.1 },
      { x: 0.85, yBot: 0.44, yTop: 1.24, wBot: 1.24, wMid: 1.36, wTop: 1.24, crown: 0.08 },
      { x: -1.45, yBot: 0.44, yTop: 1.24, wBot: 1.24, wMid: 1.36, wTop: 1.24, crown: 0.08 },
      { x: -2.05, yBot: 0.48, yTop: 0.98, wBot: 1.04, wMid: 1.14, wTop: 1.0, crown: 0.08 },
    ],
    greenhouseStations: [
      { x: 0.92, yBot: 1.22, yTop: 1.32, wBot: 1.12, wMid: 1.06, wTop: 0.98, crown: 0.04 },
      { x: 0.4, yBot: 1.22, yTop: 1.84, wBot: 1.1, wMid: 0.98, wTop: 0.88, crown: 0.08 },
      { x: -1.04, yBot: 1.22, yTop: 1.84, wBot: 1.1, wMid: 0.98, wTop: 0.88, crown: 0.08 },
      { x: -1.68, yBot: 1.22, yTop: 1.32, wBot: 1.1, wMid: 1.04, wTop: 0.96, crown: 0.04 },
    ],
    roofStations: [
      { x: 0.46, yBot: 1.82, yTop: 1.94, wBot: 0.9, wMid: 0.86, wTop: 0.8, crown: 0.06 },
      { x: -0.35, yBot: 1.82, yTop: 1.96, wBot: 0.9, wMid: 0.86, wTop: 0.8, crown: 0.06 },
      { x: -1.1, yBot: 1.82, yTop: 1.93, wBot: 0.9, wMid: 0.86, wTop: 0.8, crown: 0.06 },
    ],
    roofMat: mats.body,
    lowerBulge: 0.09,
    roofDome: 0.08,
  });

  const roofStripeGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(1.18, 0.96, 0.14), {
    depth: 0.05,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
    curveSegments: 6,
  });
  roofStripeGeo.rotateX(-Math.PI / 2);
  const roofStripe = new THREE.Mesh(roofStripeGeo, mats.stripe);
  roofStripe.position.set(-0.34, 1.99, 0);
  addOutline(roofStripe, mats.outline, 0.02);
  ctx.body.add(roofStripe);

  addRoundedSideMirrors(ctx, 0.74, 1.26, 1.22, mats.chrome);
  addSideVinyls(ctx, -0.05, 0.88, 1.39, 1.65, 0.6);
  addRoofNumber(ctx, -0.34, 2.08, 0, '#15222a');

  const grilleGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.7, 0.13, 0.05), {
    depth: 0.08,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
    curveSegments: 5,
  });
  grilleGeo.rotateY(Math.PI / 2);
  const grilleMesh = new THREE.Mesh(grilleGeo, mats.chrome);
  grilleMesh.position.set(2.08, 0.92, 0);
  addOutline(grilleMesh, mats.outline, 0.02);
  ctx.body.add(grilleMesh);

  for (const side of [-1, 1]) {
    addRoundBezelLamp(ctx, 0.17, [2.04, 0.94, side * 0.78], mats.chrome);
  }
  addRoundedTaillights(ctx, -2.06, 0.9, 0.8, 0.24, 0.22);

  addAxlePair(
    ctx,
    { radius: 0.46, width: 0.32, x: length * 0.31, z: width / 2 - 0.26, rimColor: '#ece6d8', whitewall: true },
    { radius: 0.48, width: 0.34, x: -length * 0.31, z: width / 2 - 0.26, rimColor: '#ece6d8', whitewall: true },
  );
  addFlames(ctx, -length / 2 - 0.2, 0);
}

function buildGuido(ctx: CarBuildContext): void {
  const { mats } = ctx;
  const length = 3.7;
  const width = 2.7;

  buildSmoothCarShell(ctx, {
    bodyStations: [
      { x: 1.56, yBot: 0.42, yTop: 0.86, wBot: 0.88, wMid: 0.96, wTop: 0.86, crown: 0.06 },
      { x: 0.9, yBot: 0.42, yTop: 1.02, wBot: 1.06, wMid: 1.14, wTop: 1.04, crown: 0.06 },
      { x: -1.35, yBot: 0.42, yTop: 1.08, wBot: 1.08, wMid: 1.16, wTop: 1.06, crown: 0.06 },
      { x: -1.84, yBot: 0.46, yTop: 0.98, wBot: 0.94, wMid: 1.02, wTop: 0.92, crown: 0.05 },
    ],
    greenhouseStations: [
      { x: 1.06, yBot: 0.98, yTop: 1.12, wBot: 0.92, wMid: 0.88, wTop: 0.82, crown: 0.03 },
      { x: 0.62, yBot: 1.0, yTop: 1.68, wBot: 0.92, wMid: 0.84, wTop: 0.76, crown: 0.06 },
      { x: -0.76, yBot: 1.0, yTop: 1.68, wBot: 0.92, wMid: 0.84, wTop: 0.76, crown: 0.06 },
      { x: -1.16, yBot: 1.02, yTop: 1.14, wBot: 0.92, wMid: 0.88, wTop: 0.82, crown: 0.03 },
    ],
    roofStations: [
      { x: 0.66, yBot: 1.66, yTop: 1.78, wBot: 0.78, wMid: 0.74, wTop: 0.68, crown: 0.05 },
      { x: -0.8, yBot: 1.66, yTop: 1.78, wBot: 0.78, wMid: 0.74, wTop: 0.68, crown: 0.05 },
    ],
    roofMat: mats.stripe,
    lowerBulge: 0.08,
    roofDome: 0.07,
  });

  addSideVinyls(ctx, -0.15, 0.82, 1.19, 1.45, 0.54);
  addRoofNumber(ctx, -0.1, 1.85, 0, '#15222a');

  const forks: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    addTube(ctx, [1.68, 0.46, side * 0.54], [1.64, 1.62, side * 0.54], 0.07, mats.darkTrim);
    forks.push(addBox(ctx, [0.74, 0.07, 0.16], [2.02, 0.46, side * 0.44], mats.chrome, true, true, 0.025));
    addRoundBezelLamp(ctx, 0.14, [1.62, 0.86, side * 0.74], mats.chrome);
  }
  addRoundedTaillights(ctx, -1.86, 0.9, 0.7, 0.22, 0.2);
  ctx.stockParts['front-forks'] = forks;
  addTube(ctx, [1.66, 1.54, -0.58], [1.66, 1.54, 0.58], 0.06, mats.darkTrim);
  addTube(ctx, [1.7, 0.62, -0.58], [1.7, 0.62, 0.58], 0.07, mats.darkTrim);

  addAxlePair(
    ctx,
    { radius: 0.44, width: 0.34, x: 1.05, z: width / 2 - 0.34, rimColor: '#d6dde4' },
    { radius: 0.38, width: 0.3, x: -1.12, z: width / 2 - 0.4, rimColor: '#d6dde4' },
  );
  addFlames(ctx, -length / 2 - 0.2, 0);
}

function buildMater(ctx: CarBuildContext): void {
  const { mats, palette } = ctx;
  const length = 5.9;
  const width = 3.65;

  const frontBumper = new THREE.Mesh(createRoundedBumperGeometry(2.98, 2.52, 1.68, 0.52, 0.11, 1), mats.shade);
  frontBumper.castShadow = true;
  addOutline(frontBumper, mats.outline, 0.035);
  ctx.body.add(frontBumper);

  // Continuous full-length dark chassis frame rail & sill so there is no empty space under the cab
  addBox(ctx, [5.62, 0.14, 2.88], [-0.06, 0.45, 0], mats.darkTrim, true, true, 0.025);

  const bedShape = new THREE.Shape();
  bedShape.moveTo(-2.9, 0.51);
  bedShape.lineTo(-0.46, 0.51);
  bedShape.lineTo(-0.46, 1.07);
  bedShape.lineTo(-2.9, 1.07);
  bedShape.closePath();
  const bedGeo = buildSmoothProfileGeometry({
    shape: bedShape,
    width: 3.1,
    bevelSize: 0.03,
    bevelThickness: 0.03,
    bevelSegments: 2,
    curveSegments: 4,
    bottomY: 0.48,
    beltY: 1.06,
    roofY: 1.1,
    tumblehome: 0.01,
    lowerBulge: 0,
    beltCrease: 0,
    roofDome: 0,
  });
  const bedMesh = new THREE.Mesh(bedGeo, mats.shade);
  bedMesh.castShadow = true;
  bedMesh.receiveShadow = true;
  addOutline(bedMesh, mats.outline, 0.042);
  addEdgeLines(bedMesh, bedGeo, 32);
  ctx.body.add(bedMesh);
  ctx.hulls.push([
    { x: -0.52, yBot: 0.48, yTop: 1.1, wBot: 1.56, wMid: 1.58, wTop: 1.56, crown: 0.02 },
    { x: -2.92, yBot: 0.48, yTop: 1.1, wBot: 1.54, wMid: 1.56, wTop: 1.54, crown: 0.02 },
  ]);

  buildSmoothCarShell(ctx, {
    roundness: 'boxy',
    bodyStations: [
      { x: 2.84, yBot: 0.48, yTop: 1.12, wBot: 1.24, wMid: 1.36, wTop: 1.22, crown: 0.04 },
      { x: 2.2, yBot: 0.48, yTop: 1.32, wBot: 1.5, wMid: 1.58, wTop: 1.5, crown: 0.04 },
      { x: 1.15, yBot: 0.48, yTop: 1.42, wBot: 1.56, wMid: 1.58, wTop: 1.56, crown: 0.02 },
      { x: -0.58, yBot: 0.48, yTop: 1.42, wBot: 1.56, wMid: 1.58, wTop: 1.56, crown: 0.02 },
    ],
    greenhouseStations: [
      { x: 1.08, yBot: 1.4, yTop: 1.48, wBot: 1.38, wMid: 1.36, wTop: 1.34, crown: 0.02 },
      { x: 0.62, yBot: 1.4, yTop: 2.08, wBot: 1.38, wMid: 1.34, wTop: 1.3, crown: 0.02 },
      { x: -0.48, yBot: 1.4, yTop: 2.08, wBot: 1.38, wMid: 1.34, wTop: 1.3, crown: 0.02 },
      { x: -0.58, yBot: 1.4, yTop: 1.48, wBot: 1.38, wMid: 1.36, wTop: 1.34, crown: 0.02 },
    ],
    roofStations: [
      { x: 0.64, yBot: 2.06, yTop: 2.16, wBot: 1.3, wMid: 1.28, wTop: 1.24, crown: 0.02 },
      { x: -0.5, yBot: 2.06, yTop: 2.16, wBot: 1.3, wMid: 1.28, wTop: 1.24, crown: 0.02 },
    ],
    roofMat: mats.body,
    splitWindshield: true,
  });

  // Exposed engine bay & round air cleaner
  const bayGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(1.16, 1.04, 0.14), {
    depth: 0.14,
    bevelEnabled: true,
    bevelSize: 0.03,
    bevelThickness: 0.03,
    bevelSegments: 2,
    curveSegments: 6,
  });
  bayGeo.rotateX(-Math.PI / 2);
  const engineBay = new THREE.Mesh(bayGeo, mats.darkTrim);
  engineBay.position.set(1.94, 1.26, 0);
  addOutline(engineBay, mats.outline, 0.028);
  ctx.body.add(engineBay);

  const airCleaner = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.22, 16), mats.shade);
  airCleaner.position.set(1.96, 1.48, 0);
  addOutline(airCleaner, mats.outline, 0.03);
  ctx.body.add(airCleaner);

  const airNut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10), mats.darkTrim);
  airNut.position.set(1.96, 1.61, 0);
  ctx.body.add(airNut);

  // Weathered teal patina door patches
  const patinaMat = createToonMaterial('#5c8a82');
  for (const side of [-1, 1]) {
    const patina = new THREE.Mesh(
      new THREE.ExtrudeGeometry(createRoundedRectShape(1.18, 0.56, 0.06), {
        depth: 0.03,
        bevelEnabled: false,
        curveSegments: 4,
      }),
      patinaMat,
    );
    patina.position.set(0.3, 0.96, side * 1.565);
    ctx.body.add(patina);
  }

  // Asymmetric headlights: working round lamp on driver side (+1), hollow socket on passenger side (-1)
  addRoundBezelLamp(ctx, 0.19, [2.86, 1.05, 1.08], mats.shade);
  const deadBezel = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.045, 8, 16), mats.shade);
  deadBezel.rotation.y = Math.PI / 2;
  deadBezel.position.set(2.86, 1.05, -1.08);
  addOutline(deadBezel, mats.outline, 0.02);
  ctx.body.add(deadBezel);
  const deadSocket = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 14), mats.darkTrim);
  deadSocket.rotation.z = Math.PI / 2;
  deadSocket.position.set(2.82, 1.05, -1.08);
  ctx.body.add(deadSocket);

  // Orange roof beacon, 3 front marker lights, and rear work spotlight
  const amberMat = createToonMaterial('#f59e0b');
  const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.06, 12), mats.darkTrim);
  beaconBase.position.set(0.24, 2.23, 0);
  ctx.body.add(beaconBase);
  const beaconDome = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.18, 12), amberMat);
  beaconDome.position.set(0.24, 2.34, 0);
  addOutline(beaconDome, mats.outline, 0.022);
  ctx.body.add(beaconDome);

  for (const mz of [-0.46, 0, 0.46]) {
    const marker = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), amberMat);
    marker.position.set(0.56, 2.2, mz);
    addOutline(marker, mats.outline, 0.015);
    ctx.body.add(marker);
  }

  const rearSpot = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.14, 12), mats.darkTrim);
  rearSpot.rotation.z = Math.PI / 2;
  rearSpot.position.set(-0.56, 1.98, 0.56);
  addOutline(rearSpot, mats.outline, 0.02);
  ctx.body.add(rearSpot);

  // Tall rectangular trucker mirrors on wire brackets
  const mirrorShape = createRoundedRectShape(0.18, 0.42, 0.05);
  const mirrorGeo = new THREE.ExtrudeGeometry(mirrorShape, {
    depth: 0.07,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
    curveSegments: 5,
  });
  mirrorGeo.center();
  mirrorGeo.rotateY(Math.PI / 2);
  for (const side of [-1, 1]) {
    addTube(ctx, [0.92, 1.9, side * 1.24], [0.92, 1.9, side * 1.58], 0.026, mats.darkTrim);
    addTube(ctx, [0.92, 1.46, side * 1.38], [0.92, 1.46, side * 1.58], 0.026, mats.darkTrim);
    addTube(ctx, [0.92, 1.46, side * 1.58], [0.92, 1.9, side * 1.58], 0.026, mats.darkTrim);
    const mirror = new THREE.Mesh(mirrorGeo, mats.shade);
    mirror.position.set(0.88, 1.68, side * 1.58);
    mirror.castShadow = true;
    addOutline(mirror, mats.outline, 0.024);
    ctx.body.add(mirror);
  }

  addSideVinyls(ctx, 0.3, 1.0, 1.61, 1.45, 0.58);
  addRoofNumber(ctx, -0.08, 2.27, 0, '#f2e6cf');

  // Detailed tow boom, tie-back cables, hanging cable, and hook
  const towParts: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    towParts.push(addTube(ctx, [-0.92, 1.08, side * 0.92], [-2.64, 2.24, 0], 0.09, mats.shade));
    towParts.push(addTube(ctx, [-2.38, 1.08, side * 0.85], [-2.64, 2.24, 0], 0.075, mats.shade));
    towParts.push(addTube(ctx, [-0.56, 2.02, side * 0.54], [-2.64, 2.24, 0], 0.025, mats.darkTrim));
  }
  addRoundedTaillights(ctx, -2.96, 0.84, 1.08, 0.42, 0.22);

  const slackCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-2.64, 2.24, 0),
    new THREE.Vector3(-2.76, 1.72, 0),
    new THREE.Vector3(-2.88, 1.38, 0),
  ]);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(slackCurve, 10, 0.04, 6, false), mats.darkTrim);
  addOutline(cable, mats.outline, 0.018);
  ctx.body.add(cable);
  towParts.push(cable);

  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.048, 8, 14, Math.PI * 1.5), mats.darkTrim);
  hook.rotation.z = -Math.PI * 0.75;
  hook.position.set(-2.9, 1.24, 0);
  addOutline(hook, mats.outline, 0.02);
  ctx.body.add(hook);
  towParts.push(hook);
  ctx.stockParts['tow-boom'] = towParts;

  addAxlePair(
    ctx,
    { radius: 0.66, width: 0.46, x: length * 0.3, z: width / 2 - 0.38, rimColor: palette.stripe },
    { radius: 0.78, width: 0.62, x: -length * 0.29, z: width / 2 - 0.22, rimColor: palette.stripe },
  );
  addFlames(ctx, -length / 2 - 0.22, 0);
}

function buildFillmore(ctx: CarBuildContext): void {
  const { mats, palette } = ctx;
  const length = 5.0;
  const width = 3.28;

  // Smooth shading for organic curves + cel-shaded toon gradient + slight lightness separation per part
  for (const m of [mats.body, mats.shade, mats.highlight, mats.stripe, mats.darkTrim]) {
    if ('flatShading' in m) {
      m.flatShading = false;
      m.needsUpdate = true;
    }
  }
  const cabinColor = new THREE.Color(palette.body).offsetHSL(0, -0.02, 0.055);
  const cabinMat = createToonMaterial(`#${cabinColor.getHexString()}`);

  const bumperColor = new THREE.Color(palette.highlight).offsetHSL(0, 0, -0.05);
  const bumperMat = createToonMaterial(`#${bumperColor.getHexString()}`);

  // Register hull envelope at wheel axles so addWheelWell carves circular wells cleanly
  ctx.hulls.push([
    { x: 2.48, yBot: 0.44, yTop: 1.24, wBot: 1.32, wMid: 1.44, wTop: 1.34, crown: 0.05 },
    { x: 1.55, yBot: 0.44, yTop: 1.3, wBot: 1.4, wMid: 1.54, wTop: 1.42, crown: 0.06 },
    { x: -1.55, yBot: 0.44, yTop: 1.3, wBot: 1.4, wMid: 1.54, wTop: 1.42, crown: 0.06 },
    { x: -2.44, yBot: 0.48, yTop: 1.26, wBot: 1.32, wMid: 1.44, wTop: 1.34, crown: 0.05 },
  ]);

  const lowerBodyGeos: THREE.BufferGeometry[] = [];
  const cabinGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const bumperGeos: THREE.BufferGeometry[] = [];
  const darkGeos: THREE.BufferGeometry[] = [];
  const glassGeos: THREE.BufferGeometry[] = [];
  const stripeGeos: THREE.BufferGeometry[] = [];

  // 1. Lower body ONLY (beltline y=1.30 down): curved nose stays at x <= 2.54 so lamps, V-nose & badge sit proud
  const lowerShape = new THREE.Shape();
  lowerShape.moveTo(-2.18, 0.44);
  lowerShape.quadraticCurveTo(0, 0.42, 2.18, 0.44);
  lowerShape.quadraticCurveTo(2.34, 0.46, 2.34, 0.78);
  lowerShape.quadraticCurveTo(2.34, 1.18, 2.24, 1.3);
  lowerShape.quadraticCurveTo(0, 1.34, -2.24, 1.3);
  lowerShape.quadraticCurveTo(-2.34, 1.0, -2.3, 0.56);
  lowerShape.quadraticCurveTo(-2.28, 0.45, -2.18, 0.44);

  lowerBodyGeos.push(
    buildSmoothProfileGeometry({
      shape: lowerShape,
      width: 2.66,
      bevelSize: 0.14,
      bevelThickness: 0.14,
      bevelSegments: 4,
      curveSegments: 10,
      bottomY: 0.44,
      beltY: 1.26,
      roofY: 1.34,
      tumblehome: 0.04,
      lowerBulge: 0.06,
      beltCrease: 0.03,
      roofDome: 0,
      frontBulgeX: 2.16,
      frontBulgeAmount: 0.06,
      rearBulgeX: -2.16,
      rearBulgeAmount: 0.05,
    }),
  );

  // 2. Separate upper cabin (y=1.28..2.02) with REAL punched-out window holes & curved tumblehome
  // (Wheel-well cutouts and matching fender lips are generated cleanly by addAxlePair -> addWheelWell)
  const makeSideCabinWall = (side: -1 | 1): THREE.BufferGeometry => {
    const wall = new THREE.Shape();
    wall.moveTo(-2.36, 1.28);
    wall.lineTo(2.36, 1.28);
    wall.quadraticCurveTo(2.26, 1.66, 2.12, 1.98);
    wall.quadraticCurveTo(0, 2.04, -2.14, 1.98);
    wall.quadraticCurveTo(-2.28, 1.66, -2.36, 1.28);

    // 4 rounded window cutouts (~42% of cabin height, leaving thin pillars between panes)
    for (let wi = 0; wi < 4; wi += 1) {
      const wx = 1.48 - wi * 1.0;
      const hole = createRoundedRectShape(0.76, 0.48, 0.09);
      const pts = hole.getPoints(6);
      const path = new THREE.Path();
      path.moveTo(wx + pts[0].x, 1.63 + pts[0].y);
      for (let k = 1; k < pts.length; k += 1) {
        path.lineTo(wx + pts[k].x, 1.63 + pts[k].y);
      }
      path.closePath();
      wall.holes.push(path);
    }

    const geo = new THREE.ExtrudeGeometry(wall, {
      depth: 0.14,
      bevelEnabled: true,
      bevelSize: 0.025,
      bevelThickness: 0.025,
      bevelSegments: 2,
      curveSegments: 8,
    });
    geo.translate(0, 0, -0.07);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const t = THREE.MathUtils.clamp((py - 1.28) / 0.72, 0, 1);
      const zOffset = THREE.MathUtils.lerp(1.34, 1.14, t * t * (3 - 2 * t));
      pos.setZ(i, side * zOffset + pz);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  };
  cabinGeos.push(makeSideCabinWall(-1), makeSideCabinWall(1));

  // Front split-windshield cabin frame (2 real rounded-rect holes separated by center A-pillar)
  const frontFrame = new THREE.Shape();
  frontFrame.moveTo(-1.32, 1.28);
  frontFrame.lineTo(1.32, 1.28);
  frontFrame.quadraticCurveTo(1.26, 1.66, 1.14, 1.98);
  frontFrame.quadraticCurveTo(0, 2.04, -1.14, 1.98);
  frontFrame.quadraticCurveTo(-1.26, 1.66, -1.32, 1.28);
  for (const side of [-1, 1]) {
    const hole = createRoundedRectShape(0.98, 0.5, 0.09);
    const pts = hole.getPoints(6);
    const path = new THREE.Path();
    path.moveTo(side * 0.6 + pts[0].x, 1.63 + pts[0].y);
    for (let k = 1; k < pts.length; k += 1) {
      path.lineTo(side * 0.6 + pts[k].x, 1.63 + pts[k].y);
    }
    path.closePath();
    frontFrame.holes.push(path);
  }
  const frontGeo = new THREE.ExtrudeGeometry(frontFrame, {
    depth: 0.14,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    bevelSegments: 2,
    curveSegments: 8,
  });
  frontGeo.translate(0, 0, -0.07);
  frontGeo.rotateY(Math.PI / 2);
  const fPos = frontGeo.attributes.position;
  for (let i = 0; i < fPos.count; i += 1) {
    const px = fPos.getX(i);
    const py = fPos.getY(i);
    const pz = fPos.getZ(i);
    const t = THREE.MathUtils.clamp((py - 1.28) / 0.72, 0, 1);
    const curveX = 2.34 - 0.22 * t + 0.06 * Math.cos((pz / 1.32) * Math.PI * 0.48);
    fPos.setX(i, curveX + px);
  }
  fPos.needsUpdate = true;
  frontGeo.computeVertexNormals();
  cabinGeos.push(frontGeo);

  // Rear window cabin frame (1 large rounded-rect hole)
  const rearFrame = new THREE.Shape();
  rearFrame.moveTo(-1.32, 1.28);
  rearFrame.lineTo(1.32, 1.28);
  rearFrame.quadraticCurveTo(1.26, 1.66, 1.14, 1.98);
  rearFrame.quadraticCurveTo(0, 2.04, -1.14, 1.98);
  rearFrame.quadraticCurveTo(-1.26, 1.66, -1.32, 1.28);
  const rHole = createRoundedRectShape(1.56, 0.46, 0.09);
  const rPts = rHole.getPoints(6);
  const rPath = new THREE.Path();
  rPath.moveTo(rPts[0].x, 1.62 + rPts[0].y);
  for (let k = 1; k < rPts.length; k += 1) {
    rPath.lineTo(rPts[k].x, 1.62 + rPts[k].y);
  }
  rPath.closePath();
  rearFrame.holes.push(rPath);

  const rearGeo = new THREE.ExtrudeGeometry(rearFrame, {
    depth: 0.14,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    bevelSegments: 2,
    curveSegments: 8,
  });
  rearGeo.translate(0, 0, -0.07);
  rearGeo.rotateY(Math.PI / 2);
  const rPos = rearGeo.attributes.position;
  for (let i = 0; i < rPos.count; i += 1) {
    const px = rPos.getX(i);
    const py = rPos.getY(i);
    const pz = rPos.getZ(i);
    const t = THREE.MathUtils.clamp((py - 1.28) / 0.72, 0, 1);
    const curveX = -2.34 + 0.2 * t - 0.05 * Math.cos((pz / 1.32) * Math.PI * 0.48);
    rPos.setX(i, curveX + px);
  }
  rPos.needsUpdate = true;
  rearGeo.computeVertexNormals();
  cabinGeos.push(rearGeo);

  // 3. Recessed subdivided curved window glass panes (follow VW bus tumblehome & wraparound curve)
  for (const side of [-1, 1]) {
    for (let wi = 0; wi < 4; wi += 1) {
      const wx = 1.48 - wi * 1.0;
      const pane = buildCurvedGlassGridPane(
        10,
        6,
        (u, v, out) => {
          const px = wx + THREE.MathUtils.lerp(-0.39, 0.39, u);
          const py = 1.63 + THREE.MathUtils.lerp(-0.25, 0.25, v);
          const t = THREE.MathUtils.clamp((py - 1.28) / 0.72, 0, 1);
          const dome = 0.025 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
          const zInset = THREE.MathUtils.lerp(1.29, 1.1, t * t * (3 - 2 * t)) + dome;
          out.set(px, py, side * zInset);
        },
        side > 0,
      );
      glassGeos.push(pane);
    }

    const fw = buildCurvedGlassGridPane(12, 8, (u, v, out) => {
      const pz = side * 0.6 + THREE.MathUtils.lerp(-0.5, 0.5, u);
      const py = 1.63 + THREE.MathUtils.lerp(-0.26, 0.26, v);
      const t = THREE.MathUtils.clamp((py - 1.28) / 0.72, 0, 1);
      const dome = 0.04 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      const px = 2.29 - 0.22 * t + 0.08 * Math.cos((pz / 1.32) * Math.PI * 0.48) + dome;
      out.set(px, py, pz);
    });
    glassGeos.push(fw);
  }

  const rw = buildCurvedGlassGridPane(
    12,
    8,
    (u, v, out) => {
      const pz = THREE.MathUtils.lerp(-0.79, 0.79, u);
      const py = 1.62 + THREE.MathUtils.lerp(-0.24, 0.24, v);
      const t = THREE.MathUtils.clamp((py - 1.28) / 0.72, 0, 1);
      const dome = -0.045 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      const px = -2.29 + 0.2 * t - 0.07 * Math.cos((pz / 1.32) * Math.PI * 0.48) + dome;
      out.set(px, py, pz);
    },
    true,
  );
  glassGeos.push(rw);

  // 4. Domed overhanging roof cap (clean silhouette without sawtooth bevel edges)
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-2.08, 1.96);
  roofShape.quadraticCurveTo(-1.1, 2.02, 0, 2.04);
  roofShape.quadraticCurveTo(1.15, 2.02, 2.12, 1.97);
  roofShape.quadraticCurveTo(2.16, 2.04, 2.02, 2.12);
  roofShape.quadraticCurveTo(1.05, 2.22, 0, 2.24);
  roofShape.quadraticCurveTo(-1.1, 2.22, -2.06, 2.09);
  roofShape.quadraticCurveTo(-2.14, 2.01, -2.08, 1.96);

  roofGeos.push(
    buildSmoothProfileGeometry({
      shape: roofShape,
      width: 2.08,
      bevelSize: 0.11,
      bevelThickness: 0.11,
      bevelSegments: 3,
      curveSegments: 8,
      bottomY: 1.96,
      beltY: 2.06,
      roofY: 2.24,
      tumblehome: 0.08,
      lowerBulge: 0,
      beltCrease: 0,
      roofDome: 0.08,
    }),
  );

  // 5. Raised rounded V-crease pressed panel & round emblem clearly proud of front nose (x=2.50..2.54)
  const vShape = new THREE.Shape();
  vShape.moveTo(-1.06, 1.24);
  vShape.quadraticCurveTo(-0.55, 0.88, 0, 0.58);
  vShape.quadraticCurveTo(0.55, 0.88, 1.06, 1.24);
  vShape.lineTo(0.92, 1.28);
  vShape.quadraticCurveTo(0.46, 0.96, 0, 0.7);
  vShape.quadraticCurveTo(-0.46, 0.96, -0.92, 1.28);
  vShape.closePath();

  const vGeo = new THREE.ExtrudeGeometry(vShape, {
    depth: 0.07,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    bevelSegments: 3,
    curveSegments: 8,
  });
  vGeo.rotateY(Math.PI / 2);
  const vPos = vGeo.attributes.position;
  for (let i = 0; i < vPos.count; i += 1) {
    const vx = vPos.getX(i);
    const vy = vPos.getY(i);
    const vz = vPos.getZ(i);
    const zRatio = Math.min(1, Math.abs(vz) / 1.15);
    const curveX = 2.5 + 0.07 * Math.cos(zRatio * Math.PI * 0.48) - (vy - 0.9) * 0.04;
    vPos.setX(i, curveX + vx);
  }
  vPos.needsUpdate = true;
  vGeo.computeVertexNormals();
  roofGeos.push(vGeo);

  const badgeOuter = new THREE.CylinderGeometry(0.24, 0.24, 0.08, 14);
  badgeOuter.rotateZ(Math.PI / 2);
  badgeOuter.translate(2.58, 0.94, 0);
  darkGeos.push(badgeOuter);

  const badgeInner = new THREE.CylinderGeometry(0.18, 0.18, 0.1, 14);
  badgeInner.rotateZ(Math.PI / 2);
  badgeInner.translate(2.59, 0.94, 0);
  roofGeos.push(badgeInner);

  // 6. Wrap-around rounded bumpers + front license plate (proud of front/rear nose)
  bumperGeos.push(createRoundedBumperGeometry(2.74, 2.36, 1.48, 0.45, 0.095, 1));
  bumperGeos.push(createRoundedBumperGeometry(-2.66, -2.32, 1.46, 0.47, 0.095, -1));

  const plateShape = createRoundedRectShape(0.46, 0.22, 0.05);
  const plateGeo = new THREE.ExtrudeGeometry(plateShape, {
    depth: 0.04,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
    curveSegments: 6,
  });
  plateGeo.rotateY(Math.PI / 2);
  plateGeo.translate(2.7, 0.28, 0);
  bumperGeos.push(plateGeo);

  // 7. Turn signals, round mirrors on curved stalks, rear cooling louvers
  for (const side of [-1, 1]) {
    const turn = new THREE.SphereGeometry(0.09, 10, 6);
    turn.scale(0.65, 1, 1);
    turn.translate(2.52, 1.14, side * 0.96);
    stripeGeos.push(turn);

    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(2.14, 1.34, side * 1.34),
      new THREE.Vector3(2.22, 1.54, side * 1.52),
      new THREE.Vector3(2.24, 1.68, side * 1.6),
    ]);
    bumperGeos.push(new THREE.TubeGeometry(armCurve, 6, 0.032, 6, false));
    const mirrorHead = new THREE.SphereGeometry(0.13, 10, 8);
    mirrorHead.scale(0.55, 0.85, 1.1);
    mirrorHead.translate(2.24, 1.71, side * 1.64);
    bumperGeos.push(mirrorHead);

    for (let li = 0; li < 4; li += 1) {
      const slit = new THREE.CapsuleGeometry(0.025, 0.36, 3, 6);
      slit.rotateZ(Math.PI / 2);
      slit.translate(-2.08, 0.78 + li * 0.1, side * 1.48);
      darkGeos.push(slit);
    }
  }

  // Merge static geometry per material + restore 1-px pixel-art outlines & crease edges (excluding glass/decals!)
  const addMergedPart = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    options: { cast?: boolean; weld?: boolean; outline?: number; edgesDeg?: number } = {},
  ) => {
    const merged = mergeStaticGeometries(geos, options.weld ?? true);
    for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = options.cast ?? true;
    mesh.receiveShadow = true;
    ctx.body.add(mesh);
    if (options.outline && options.outline > 0) {
      addOutline(mesh, mats.outline, options.outline);
    }
    if (options.edgesDeg != null) {
      addEdgeLines(mesh, merged, options.edgesDeg);
    }
  };

  addMergedPart(lowerBodyGeos, mats.body, { cast: true, weld: true, outline: 0.045 });
  addMergedPart(cabinGeos, cabinMat, { cast: true, weld: true, outline: 0.038 });
  addMergedPart(roofGeos, mats.highlight, { cast: true, weld: true, outline: 0.04 });
  addMergedPart(bumperGeos, bumperMat, { cast: true, weld: true, outline: 0.035 });
  addMergedPart(darkGeos, mats.darkTrim, { cast: false, weld: true });
  addMergedPart(stripeGeos, mats.stripe, { cast: false, weld: true, outline: 0.02 });
  // Glass: NO outline / NO crease lines so dynamic pixel-art glint reads cleanly!
  addMergedPart(glassGeos, mats.glass, { cast: false, weld: false });

  setGlassBounds(ctx.mats.glass, -2.32, 1.32, -1.32, 2.34, 1.94, 1.32);

  // Round bezel headlights & rounded rear taillights
  for (const side of [-1, 1]) {
    addRoundBezelLamp(ctx, 0.22, [2.52, 0.84, side * 0.94], mats.highlight);
    const tailShape = createRoundedRectShape(0.22, 0.2, 0.08);
    const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
      depth: 0.07,
      bevelEnabled: true,
      bevelSize: 0.02,
      bevelThickness: 0.02,
      bevelSegments: 2,
      curveSegments: 6,
    });
    tailGeo.rotateY(Math.PI / 2);
    const tail = new THREE.Mesh(tailGeo, mats.tail);
    tail.position.set(-2.5, 0.84, side * 0.96);
    addOutline(tail, mats.outline, 0.025);
    ctx.body.add(tail);
    ctx.brakeLights.push(tail);
  }

  addSideVinyls(ctx, -0.05, 0.88, 1.57, 2.35, 0.64);
  addRoofNumber(ctx, 0.0, 2.36, 0, '#2d5c28');

  addAxlePair(
    ctx,
    { radius: 0.56, width: 0.4, x: length * 0.31, z: width / 2 - 0.32, rimColor: palette.body, whitewall: false },
    { radius: 0.56, width: 0.4, x: -length * 0.31, z: width / 2 - 0.32, rimColor: palette.body, whitewall: false },
  );

  for (const wx of [length * 0.31, -length * 0.31]) {
    for (const side of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 6), mats.highlight);
      cap.scale.set(1, 1, 0.45);
      cap.position.set(wx, 0.56 / ctx.body.scale.y, side * (width / 2 - 0.1));
      addOutline(cap, mats.outline, 0.02);
      ctx.body.add(cap);
    }
  }

  addFlames(ctx, -length / 2 - 0.24, 0);
}

export function buildCompactCab(
  ctx: CarBuildContext,
  carId: 'luigi' | 'guido' | 'mater' | 'fillmore',
): void {
  if (carId === 'luigi') buildLuigi(ctx);
  else if (carId === 'guido') buildGuido(ctx);
  else if (carId === 'mater') buildMater(ctx);
  else buildFillmore(ctx);
}
