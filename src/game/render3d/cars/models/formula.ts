import * as THREE from 'three';
import {
  addBox,
  addLoft,
  addOutline,
  addTube,
  buildSmoothProfileGeometry,
  createRoundedRectShape,
} from '../primitives';
import { addFlames, addRoofNumber, addSideVinyls } from '../trimAndDecals';
import type { CarBuildContext } from '../types';
import { addAxlePair } from '../wheels';

export function buildFormulaCar(ctx: CarBuildContext): void {
  const { mats } = ctx;
  const length = 5.55;
  const width = 3.65;

  addLoft(
    ctx,
    [
      { x: 3.16, yBot: 0.36, yTop: 0.52, wBot: 0.22, wMid: 0.26, wTop: 0.2, crown: 0.04 },
      { x: 1.75, yBot: 0.38, yTop: 0.78, wBot: 0.44, wMid: 0.5, wTop: 0.4, crown: 0.06 },
      { x: -0.2, yBot: 0.38, yTop: 0.86, wBot: 0.52, wMid: 0.56, wTop: 0.48, crown: 0.06 },
      { x: -2.18, yBot: 0.4, yTop: 0.86, wBot: 0.46, wMid: 0.5, wTop: 0.4, crown: 0.06 },
    ],
    mats.body,
    0.06,
  );
  addBox(ctx, [3.8, 0.04, 0.34], [0.45, 0.88, 0], mats.stripe);

  // Front wing remains crisp aero
  addBox(ctx, [0.52, 0.08, 3.04], [2.8, 0.34, 0], mats.highlight, true, true, 0.035);

  const sidepodShape = new THREE.Shape();
  sidepodShape.moveTo(0.65, 0.42);
  sidepodShape.quadraticCurveTo(0.62, 0.78, 0.48, 0.84);
  sidepodShape.quadraticCurveTo(-0.45, 0.88, -1.34, 0.84);
  sidepodShape.quadraticCurveTo(-1.54, 0.72, -1.58, 0.48);
  sidepodShape.lineTo(0.65, 0.42);
  const sidepodGeo = buildSmoothProfileGeometry({
    shape: sidepodShape,
    width: 0.52,
    bottomY: 0.42,
    beltY: 0.72,
    roofY: 0.86,
    tumblehome: 0.08,
    lowerBulge: 0.06,
    beltCrease: 0,
    roofDome: 0.04,
    bevelSize: 0.08,
    bevelThickness: 0.08,
    bevelSegments: 3,
    curveSegments: 8,
  });

  const intakeGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.4, 0.3, 0.09), {
    depth: 0.08,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
    curveSegments: 6,
  });
  intakeGeo.center();
  intakeGeo.rotateY(Math.PI / 2);

  for (const side of [-1, 1]) {
    addBox(ctx, [0.56, 0.26, 0.08], [2.8, 0.42, side * 1.52], mats.stripe, true, true, 0.025);
    const sidepod = new THREE.Mesh(sidepodGeo, mats.shade);
    sidepod.position.z = side * 0.82;
    addOutline(sidepod, mats.outline, 0.042);
    ctx.body.add(sidepod);

    const intake = new THREE.Mesh(intakeGeo, mats.darkTrim);
    intake.position.set(0.64, 0.64, side * 0.82);
    ctx.body.add(intake);

    addTube(ctx, [1.78, 0.58, side * 0.42], [1.78, 0.54, side * 1.44], 0.06, mats.darkTrim);
    addTube(ctx, [1.48, 0.56, side * 0.42], [1.78, 0.54, side * 1.44], 0.05, mats.darkTrim);
    addTube(ctx, [-1.58, 0.62, side * 0.46], [-1.58, 0.62, side * 1.48], 0.06, mats.darkTrim);
  }

  addSideVinyls(ctx, -0.35, 0.64, 1.18, 1.65, 0.38);

  const engineCoverShape = new THREE.Shape();
  engineCoverShape.moveTo(-0.55, 0.84);
  engineCoverShape.quadraticCurveTo(-0.56, 1.4, -0.66, 1.46);
  engineCoverShape.quadraticCurveTo(-1.05, 1.45, -1.36, 1.36);
  engineCoverShape.quadraticCurveTo(-1.58, 1.15, -1.68, 0.86);
  engineCoverShape.lineTo(-0.55, 0.84);
  const engineCoverGeo = buildSmoothProfileGeometry({
    shape: engineCoverShape,
    width: 0.44,
    bottomY: 0.84,
    beltY: 1.15,
    roofY: 1.46,
    tumblehome: 0.12,
    lowerBulge: 0.04,
    beltCrease: 0,
    roofDome: 0.05,
    bevelSize: 0.07,
    bevelThickness: 0.07,
    bevelSegments: 3,
    curveSegments: 8,
  });
  const engineCover = new THREE.Mesh(engineCoverGeo, mats.body);
  addOutline(engineCover, mats.outline, 0.042);
  ctx.body.add(engineCover);

  // Rear wing remains crisp aero
  const rearWingParts = [addBox(ctx, [0.58, 0.1, 2.74], [-2.46, 1.56, 0], mats.body, true, true, 0.04)];
  for (const side of [-1, 1]) {
    rearWingParts.push(addBox(ctx, [0.3, 0.72, 0.1], [-2.4, 1.16, side * 0.74], mats.darkTrim, true, true, 0.025));
    rearWingParts.push(addBox(ctx, [0.66, 0.34, 0.08], [-2.46, 1.54, side * 1.36], mats.stripe, true, true, 0.025));
  }
  ctx.stockParts['rear-wing'] = rearWingParts;

  const tailGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.24, 0.2, 0.06), {
    depth: 0.12,
    bevelEnabled: true,
    bevelSize: 0.02,
    bevelThickness: 0.02,
    bevelSegments: 2,
    curveSegments: 6,
  });
  tailGeo.center();
  tailGeo.rotateY(Math.PI / 2);
  const tail = new THREE.Mesh(tailGeo, mats.tail);
  tail.position.set(-2.26, 0.72, 0);
  ctx.body.add(tail);
  ctx.brakeLights.push(tail);

  addAxlePair(
    ctx,
    { radius: 0.62, width: 0.52, x: 1.78, z: width / 2 - 0.18, rimColor: '#d6dde4' },
    { radius: 0.76, width: 0.72, x: -1.58, z: width / 2 - 0.12, rimColor: '#d6dde4' },
  );
  addRoofNumber(ctx, 1.18, 0.9, 0, '#15222a');
  addFlames(ctx, -length / 2 + 0.1, 0);
}
