import * as THREE from 'three';
import {
  addBox,
  addGreenhouse,
  addLoft,
  addOutline,
  addProfile,
  buildSmoothProfileGeometry,
  createRoundedRectShape,
} from '../primitives';
import { createHoodVinylTexture } from '../../textures';
import { addRoundedSideMirrors, addRoundedTaillights } from '../smoothBody';
import { addFlames, addRoofNumber, addSideVinyls } from '../trimAndDecals';
import type { CarBuildContext } from '../types';
import { addAxlePair } from '../wheels';

/** Sculpted Le Mans Prototype (LMP1) body for Shu #7: recessed nose, tall pontoon fenders, bubble canopy, and twin-plane wing. */
export function buildPrototypeRacer(ctx: CarBuildContext): void {
  const { mats } = ctx;
  const length = 5.8;

  // 1. Low carbon front splitter & full-length undertray
  addLoft(
    ctx,
    [
      { x: 3.06, yBot: 0.28, yTop: 0.39, wBot: 1.46, wMid: 1.54, wTop: 1.44, crown: 0.01 },
      { x: 2.48, yBot: 0.3, yTop: 0.42, wBot: 1.68, wMid: 1.74, wTop: 1.66, crown: 0.01 },
      { x: -2.68, yBot: 0.3, yTop: 0.42, wBot: 1.68, wMid: 1.74, wTop: 1.66, crown: 0.01 },
      { x: -2.88, yBot: 0.32, yTop: 0.44, wBot: 1.42, wMid: 1.48, wTop: 1.38, crown: 0.01 },
    ],
    mats.darkTrim,
    0.035,
  );

  // 2. Recessed curved central nose cone & core chassis spine
  addLoft(
    ctx,
    [
      { x: 2.94, yBot: 0.38, yTop: 0.54, wBot: 0.88, wMid: 0.94, wTop: 0.84, crown: 0.05 },
      { x: 2.28, yBot: 0.38, yTop: 0.72, wBot: 0.96, wMid: 1.02, wTop: 0.92, crown: 0.07 },
      { x: 1.24, yBot: 0.38, yTop: 0.88, wBot: 1.02, wMid: 1.08, wTop: 0.98, crown: 0.07 },
      { x: -0.95, yBot: 0.38, yTop: 0.92, wBot: 1.04, wMid: 1.12, wTop: 1.0, crown: 0.06 },
      { x: -2.38, yBot: 0.42, yTop: 0.92, wBot: 1.02, wMid: 1.1, wTop: 0.96, crown: 0.05 },
      { x: -2.84, yBot: 0.46, yTop: 0.78, wBot: 0.96, wMid: 1.04, wTop: 0.88, crown: 0.04 },
    ],
    mats.body,
    0.045,
  );

  // Inner fender louver steps bridging central nose to tall front pontoons
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i += 1) {
      const lx = 2.66 - i * 0.2;
      const ly = 0.54 + i * 0.065;
      addBox(ctx, [0.12, 0.045, 0.28], [lx, ly, side * 0.96], mats.darkTrim, true, true, 0.018);
    }
  }

  // Hinomaru sun disc + "日本" nose vinyl tilted to follow the dipped nose cone
  const hoodTex = createHoodVinylTexture(ctx.carId, ctx.palette.stripe, ctx.palette.highlight);
  const hoodMat = new THREE.MeshBasicMaterial({
    map: hoodTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const hoodGroup = new THREE.Group();
  hoodGroup.position.set(2.04, 0.84, 0);
  hoodGroup.rotation.z = -0.17;
  const hoodPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 1.32), hoodMat);
  hoodPlane.rotation.x = -Math.PI / 2;
  hoodGroup.add(hoodPlane);
  ctx.body.add(hoodGroup);

  const headHousingGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.42, 0.34, 0.08), {
    depth: 0.22,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    bevelSegments: 2,
    curveSegments: 6,
  });
  headHousingGeo.center();
  headHousingGeo.rotateY(Math.PI / 2);

  const headBeamGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.28, 0.1, 0.035), {
    depth: 0.06,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
    bevelSegments: 2,
    curveSegments: 6,
  });
  headBeamGeo.center();
  headBeamGeo.rotateY(Math.PI / 2);

  const sidepodWaistShape = new THREE.Shape();
  sidepodWaistShape.moveTo(0.84, 0.4);
  sidepodWaistShape.quadraticCurveTo(0.82, 0.8, 0.56, 0.82);
  sidepodWaistShape.quadraticCurveTo(-0.08, 0.84, -0.78, 0.82);
  sidepodWaistShape.quadraticCurveTo(-0.98, 0.72, -1.0, 0.4);
  sidepodWaistShape.lineTo(0.84, 0.4);
  const sidepodWaistGeo = buildSmoothProfileGeometry({
    shape: sidepodWaistShape,
    width: 0.56,
    bottomY: 0.4,
    beltY: 0.68,
    roofY: 0.84,
    tumblehome: 0.08,
    lowerBulge: 0.06,
    beltCrease: 0,
    roofDome: 0.03,
    bevelSize: 0.06,
    bevelThickness: 0.06,
    bevelSegments: 3,
    curveSegments: 8,
  });

  const radIntakeGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.44, 0.3, 0.07), {
    depth: 0.12,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
    curveSegments: 6,
  });
  radIntakeGeo.center();
  radIntakeGeo.rotateY(Math.PI / 2);

  const sideScoopGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.28, 0.22, 0.06), {
    depth: 0.44,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    bevelSegments: 2,
    curveSegments: 6,
  });
  sideScoopGeo.center();
  sideScoopGeo.rotateY(Math.PI / 2);

  const sideScoopIntakeGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.2, 0.14, 0.04), {
    depth: 0.06,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
    bevelSegments: 2,
    curveSegments: 6,
  });
  sideScoopIntakeGeo.center();
  sideScoopIntakeGeo.rotateY(Math.PI / 2);

  // 3. Tall sculpted front & rear wheel-arch pontoons + carved sidepods
  for (const side of [-1, 1]) {
    // Tall arched front wheel pontoon
    addProfile(
      ctx,
      [
        [2.94, 0.42],
        [2.82, 0.72],
        [2.42, 0.96],
        [1.72, 1.08],
        [1.08, 0.98],
        [0.72, 0.68],
        [0.76, 0.42],
      ],
      0.72,
      mats.body,
      0.08,
      true,
      0.045,
    ).position.z = side * 1.32;

    // Crimson racing flash curving cleanly outside the front fender crown (no z-fighting)
    addProfile(
      ctx,
      [
        [2.54, 0.45],
        [2.4, 0.78],
        [1.94, 1.07],
        [1.36, 1.06],
        [1.04, 0.84],
        [1.02, 0.45],
      ],
      0.12,
      mats.stripe,
      0.025,
      true,
      0.02,
    ).position.z = side * 1.71;

    // Angled dual-projector headlight housing recessed on front fender face
    const headHousing = new THREE.Mesh(headHousingGeo, mats.darkTrim);
    headHousing.position.set(2.68, 0.71, side * 1.31);
    headHousing.rotation.z = -0.52;
    headHousing.rotation.y = side * 0.14;
    addOutline(headHousing, mats.outline, 0.032);
    ctx.body.add(headHousing);

    const upperBeam = new THREE.Mesh(headBeamGeo, mats.light);
    upperBeam.position.set(2.75, 0.78, side * 1.31);
    upperBeam.rotation.z = -0.52;
    upperBeam.rotation.y = side * 0.14;
    ctx.body.add(upperBeam);

    const lowerBeam = new THREE.Mesh(headBeamGeo, mats.light);
    lowerBeam.position.set(2.82, 0.64, side * 1.31);
    lowerBeam.rotation.z = -0.52;
    lowerBeam.rotation.y = side * 0.14;
    ctx.body.add(lowerBeam);

    // Lower sculpted sidepod waist + radiator intake behind front wheel
    const sidepodWaist = new THREE.Mesh(sidepodWaistGeo, mats.body);
    sidepodWaist.position.z = side * 1.34;
    addOutline(sidepodWaist, mats.outline, 0.04);
    ctx.body.add(sidepodWaist);

    const radIntake = new THREE.Mesh(radIntakeGeo, mats.darkTrim);
    radIntake.position.set(0.76, 0.62, side * 1.36);
    ctx.body.add(radIntake);

    // Tall rear wheel-arch haunch
    addProfile(
      ctx,
      [
        [-0.78, 0.42],
        [-0.95, 0.92],
        [-1.62, 1.09],
        [-2.42, 1.05],
        [-2.8, 0.84],
        [-2.78, 0.44],
      ],
      0.7,
      mats.body,
      0.08,
      true,
      0.045,
    ).position.z = side * 1.33;

    // Crimson rear fender accent trim (proud of rear haunch outer face)
    addBox(ctx, [1.2, 0.14, 0.12], [-1.72, 1.03, side * 1.73], mats.stripe, true, true, 0.02);

    // Protruding side cooling scoop ahead of rear wheels
    const sideScoop = new THREE.Mesh(sideScoopGeo, mats.body);
    sideScoop.position.set(-0.94, 0.94, side * 1.46);
    addOutline(sideScoop, mats.outline, 0.032);
    ctx.body.add(sideScoop);

    const sideScoopIntake = new THREE.Mesh(sideScoopIntakeGeo, mats.darkTrim);
    sideScoopIntake.position.set(-0.71, 0.94, side * 1.46);
    ctx.body.add(sideScoopIntake);
  }
  addRoundedTaillights(ctx, -2.82, 0.74, 1.24, 0.56, 0.14);

  // 4. Narrow teardrop bubble canopy & roof airbox
  addGreenhouse(
    ctx,
    [
      { x: 1.12, yBot: 0.9, yTop: 1.0, wBot: 0.94, wMid: 0.9, wTop: 0.82, crown: 0.04 },
      { x: 0.28, yBot: 0.92, yTop: 1.44, wBot: 0.96, wMid: 0.86, wTop: 0.72, crown: 0.07 },
      { x: -0.78, yBot: 0.94, yTop: 1.44, wBot: 0.96, wMid: 0.86, wTop: 0.7, crown: 0.07 },
      { x: -1.78, yBot: 0.94, yTop: 1.04, wBot: 0.84, wMid: 0.76, wTop: 0.64, crown: 0.04 },
    ],
    0.045,
  );

  addLoft(
    ctx,
    [
      { x: 0.3, yBot: 1.41, yTop: 1.52, wBot: 0.74, wMid: 0.7, wTop: 0.6, crown: 0.05 },
      { x: -0.82, yBot: 1.41, yTop: 1.52, wBot: 0.72, wMid: 0.68, wTop: 0.58, crown: 0.05 },
    ],
    mats.body,
    0.045,
  );

  // Overhead roof scoop & central LMP1 dorsal shark fin
  const roofScoopShape = new THREE.Shape();
  roofScoopShape.moveTo(-0.29, 1.47);
  roofScoopShape.quadraticCurveTo(-0.32, 1.63, -0.52, 1.62);
  roofScoopShape.quadraticCurveTo(-0.74, 1.59, -0.75, 1.47);
  roofScoopShape.lineTo(-0.29, 1.47);
  const roofScoop = new THREE.Mesh(
    buildSmoothProfileGeometry({
      shape: roofScoopShape,
      width: 0.28,
      bottomY: 1.47,
      beltY: 1.55,
      roofY: 1.63,
      tumblehome: 0.1,
      lowerBulge: 0,
      beltCrease: 0,
      roofDome: 0.03,
      bevelSize: 0.03,
      bevelThickness: 0.03,
      bevelSegments: 2,
      curveSegments: 6,
    }),
    mats.body,
  );
  addOutline(roofScoop, mats.outline, 0.03);
  ctx.body.add(roofScoop);

  const roofScoopIntakeGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(0.2, 0.11, 0.035), {
    depth: 0.06,
    bevelEnabled: true,
    bevelSize: 0.01,
    bevelThickness: 0.01,
    bevelSegments: 2,
    curveSegments: 6,
  });
  roofScoopIntakeGeo.center();
  roofScoopIntakeGeo.rotateY(Math.PI / 2);
  const roofScoopIntake = new THREE.Mesh(roofScoopIntakeGeo, mats.darkTrim);
  roofScoopIntake.position.set(-0.29, 1.55, 0);
  ctx.body.add(roofScoopIntake);
  addProfile(
    ctx,
    [
      [-0.78, 1.5],
      [-2.38, 1.42],
      [-2.48, 0.96],
      [-1.34, 0.94],
    ],
    0.09,
    mats.body,
    0.02,
    true,
    0.03,
  );

  // 5. Massive twin-plane LMP1 rear wing with tall uprights & wide endplates
  const rearWingParts = [
    addBox(ctx, [0.54, 0.08, 3.16], [-2.54, 1.66, 0], mats.body, true, true, 0.035),
    addBox(ctx, [0.38, 0.07, 3.12], [-2.46, 1.44, 0], mats.stripe, true, true, 0.03),
  ];
  for (const side of [-1, 1]) {
    rearWingParts.push(
      addBox(ctx, [0.24, 0.72, 0.1], [-2.44, 1.24, side * 0.96], mats.darkTrim, true, true, 0.02),
    );
    rearWingParts.push(
      addProfile(
        ctx,
        [
          [-2.22, 1.18],
          [-2.26, 1.72],
          [-2.82, 1.72],
          [-2.74, 1.14],
        ],
        0.08,
        mats.body,
        0.02,
        true,
        0.03,
      ),
    );
    rearWingParts[rearWingParts.length - 1].position.z = side * 1.58;
  }
  ctx.stockParts['rear-wing'] = rearWingParts;

  // 6. Fender-mounted mirrors, decals, roof number, and LMP1 wheels
  addRoundedSideMirrors(ctx, 1.32, 1.15, 1.38, mats.body);
  addSideVinyls(ctx, -0.05, 0.61, 1.64, 1.48, 0.38);
  addRoofNumber(ctx, -0.26, 1.65, 0, '#d92929');

  addAxlePair(
    ctx,
    { radius: 0.64, width: 0.48, x: 1.72, z: 3.58 / 2 - 0.34, rimColor: '#e8ecf0' },
    { radius: 0.68, width: 0.52, x: -1.64, z: 3.58 / 2 - 0.36, rimColor: '#e8ecf0' },
  );
  addFlames(ctx, -length / 2 - 0.12, 0);
}
