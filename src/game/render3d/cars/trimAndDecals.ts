import * as THREE from 'three';
import type { CarId } from '../../types';
import { createHoodVinylTexture, createNumberTexture, createSideVinylTexture } from '../textures';
import { addBox } from './primitives';
import type { CarBuildContext } from './types';

const SHADOW_DIMS: Record<CarId, [number, number]> = {
  mcqueen: [5.7, 3.8],
  luigi: [4.3, 3.1],
  guido: [3.9, 3.0],
  sally: [5.3, 3.6],
  chick: [6.0, 3.9],
  mater: [6.2, 4.1],
  doc: [6.2, 3.9],
  cruz: [5.5, 3.7],
  francesco: [5.8, 3.9],
  storm: [5.8, 3.9],
  ramone: [6.2, 3.9],
  fillmore: [5.0, 3.6],
  finn: [5.6, 3.8],
  shu: [5.8, 3.9],
  king: [6.3, 3.9],
};

export function addDropShadow(group: THREE.Group, carId: CarId): THREE.Mesh {
  const [l, w] = SHADOW_DIMS[carId];
  const mat = new THREE.MeshBasicMaterial({
    color: '#081217',
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(l, w), mat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.04;
  group.add(shadow);
  return shadow;
}

function roundedRectShape(length: number, width: number, radius: number): THREE.Shape {
  const hw = length / 2;
  const hh = width / 2;
  const r = Math.min(radius, hw, hh);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

/** Crisp ground-plane border around the player car for top-down visibility. */
export function createTopdownPlayerBorder(carId: CarId): THREE.Group {
  const [l, w] = SHADOW_DIMS[carId];
  const innerL = l + 0.55;
  const innerW = w + 0.55;
  const border = 0.68;
  const outerL = innerL + border * 2;
  const outerW = innerW + border * 2;

  const group = new THREE.Group();
  group.visible = false;

  const backingShape = roundedRectShape(outerL + 0.28, outerW + 0.28, 1.15);
  backingShape.holes.push(roundedRectShape(Math.max(0.5, innerL - 0.16), Math.max(0.5, innerW - 0.16), 0.72));
  const backingMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(backingShape),
    new THREE.MeshBasicMaterial({
      color: '#071016',
      transparent: false,
      depthWrite: false,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    }),
  );
  backingMesh.rotation.x = -Math.PI / 2;
  backingMesh.position.y = 0.14;
  backingMesh.renderOrder = 5;
  backingMesh.frustumCulled = false;
  group.add(backingMesh);

  const ringShape = roundedRectShape(outerL, outerW, 1.02);
  ringShape.holes.push(roundedRectShape(innerL, innerW, 0.78));
  const ringMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(ringShape),
    new THREE.MeshBasicMaterial({
      color: '#ff8f3d',
      transparent: false,
      depthWrite: false,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    }),
  );
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.16;
  ringMesh.renderOrder = 6;
  ringMesh.frustumCulled = false;
  group.add(ringMesh);

  return group;
}

export function addSideMirrors(
  ctx: CarBuildContext,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
): void {
  for (const side of [-1, 1]) {
    const mirror = addBox(ctx, [0.18, 0.13, 0.22], [x, y, side * z], mat, true, true, 0.035);
    mirror.rotation.y = side * 0.25;
  }
}

const _raycaster = new THREE.Raycaster();
const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();

function collectTargetMeshes(ctx: CarBuildContext): THREE.Mesh[] {
  ctx.body.updateMatrixWorld(true);
  const targets: THREE.Mesh[] = [];
  ctx.body.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = obj.material;
    if (Array.isArray(mat)) return;
    if (mat.side === THREE.BackSide || mat.transparent) return;
    if (mat === ctx.mats.glass || mat === ctx.mats.outline) return;
    targets.push(obj);
  });
  return targets;
}

function projectPlaneVertices(
  ctx: CarBuildContext,
  plane: THREE.Mesh,
  axis: 'y' | 'z',
  sign: 1 | -1,
  clearance = 0.014,
): void {
  const targets = collectTargetMeshes(ctx);
  if (targets.length === 0) return;

  plane.updateMatrixWorld(true);
  const invPlane = plane.matrixWorld.clone().invert();
  const pos = plane.geometry.attributes.position;
  const worldPt = new THREE.Vector3();
  const hitPoints: (THREE.Vector3 | null)[] = [];
  let sumCoord = 0;
  let hitCount = 0;

  for (let i = 0; i < pos.count; i += 1) {
    worldPt.fromBufferAttribute(pos, i).applyMatrix4(plane.matrixWorld);
    if (axis === 'y') {
      _rayOrigin.set(worldPt.x, 4.5, worldPt.z);
      _rayDir.set(0, -1, 0);
    } else {
      _rayOrigin.set(worldPt.x, worldPt.y, sign * 4.0);
      _rayDir.set(0, 0, -sign);
    }
    _raycaster.set(_rayOrigin, _rayDir);
    const hits = _raycaster.intersectObjects(targets, false);
    if (hits.length > 0) {
      const p = hits[0].point.clone();
      if (axis === 'y') {
        p.y += clearance;
        sumCoord += p.y;
      } else {
        p.z += sign * clearance;
        sumCoord += p.z;
      }
      hitPoints.push(p);
      hitCount += 1;
    } else {
      hitPoints.push(null);
    }
  }

  if (hitCount === 0) return;
  const fallbackCoord = sumCoord / hitCount;

  for (let i = 0; i < pos.count; i += 1) {
    const hp = hitPoints[i];
    if (hp) {
      hp.applyMatrix4(invPlane);
      pos.setXYZ(i, hp.x, hp.y, hp.z);
    } else {
      worldPt.fromBufferAttribute(pos, i).applyMatrix4(plane.matrixWorld);
      if (axis === 'y') worldPt.y = fallbackCoord;
      else worldPt.z = fallbackCoord;
      worldPt.applyMatrix4(invPlane);
      pos.setXYZ(i, worldPt.x, worldPt.y, worldPt.z);
    }
  }
  pos.needsUpdate = true;
  plane.geometry.computeVertexNormals();
}

export function addRoofNumber(
  ctx: CarBuildContext,
  x: number,
  y: number,
  z: number,
  color: string,
): void {
  const map = createNumberTexture(ctx.number, color);
  const material = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1, 6, 6), material);
  roof.rotation.x = -Math.PI / 2;
  roof.position.set(x, y, z);
  ctx.body.add(roof);
  projectPlaneVertices(ctx, roof, 'y', 1, 0.015);
}

export function addSideVinyls(
  ctx: CarBuildContext,
  xCenter: number,
  yCenter: number,
  zHalfWidth: number,
  panelLength: number,
  panelHeight: number,
): void {
  const tex = createSideVinylTexture(ctx.carId, ctx.palette.stripe, ctx.palette.highlight, ctx.number);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  for (const side of [-1, 1] as const) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(panelLength, panelHeight, 16, 8), mat);
    plane.rotation.y = side > 0 ? 0 : Math.PI;
    plane.position.set(xCenter, yCenter, side * zHalfWidth);
    ctx.body.add(plane);
    projectPlaneVertices(ctx, plane, 'z', side, 0.005);
  }
}

export function addHoodVinyl(
  ctx: CarBuildContext,
  x: number,
  y: number,
  length: number,
  width: number,
  tiltZ = 0,
): void {
  const tex = createHoodVinylTexture(ctx.carId, ctx.palette.stripe, ctx.palette.highlight);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(length, width, 8, 8), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.rotation.z = tiltZ;
  plane.position.set(x, y, 0);
  ctx.body.add(plane);
  projectPlaneVertices(ctx, plane, 'y', 1, 0.016);
}

export function addFlames(ctx: CarBuildContext, x: number, z: number): void {
  for (const side of [-1, 1]) {
    const flameGroup = new THREE.Group();
    flameGroup.position.set(x, 0.72, z + side * 0.48);

    const coreFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 1.8, 8),
      new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.95 }),
    );
    coreFlame.rotation.z = Math.PI / 2;
    flameGroup.add(coreFlame);

    const outerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 1.3, 8),
      new THREE.MeshBasicMaterial({ color: '#ff4820', transparent: true, opacity: 0.8 }),
    );
    outerFlame.rotation.z = Math.PI / 2;
    outerFlame.position.x = -0.2;
    flameGroup.add(outerFlame);

    flameGroup.visible = false;
    ctx.body.add(flameGroup);
    ctx.flames.push(coreFlame);
    ctx.flameGroups.push(flameGroup);
  }
}
