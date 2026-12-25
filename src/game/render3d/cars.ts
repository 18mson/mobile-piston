import * as THREE from 'three';
import type { CarId, CarPalette, RacerState } from '../types';
import { ROAD_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';
import { createGlassMaterial, syncGlassSunLocal } from './glassMaterial';
import { GREENHOUSE } from './greenhouse';
import { buildAccessories, buildDefaultAntenna, type AccessoryHandle } from './accessories';
import { CarEffects } from './cars/effects';
import { buildCompactCab } from './cars/models/compactCab';
import { buildCoupeRacer } from './cars/models/coupeRacer';
import { buildFormulaCar } from './cars/models/formula';
import { buildKing } from './cars/models/king';
import { buildVoxelCarFromLoft } from './cars/voxel/autoVoxel';
import { buildMcqueenFromModel } from './cars/voxel/mcqueenModel';
import { buildPrototypeRacer } from './cars/models/prototypeRacer';
import { buildSally } from './cars/models/sally';
import { OUTLINE_COLOR, createToonMaterial, getToonRamp } from './cars/primitives';
import { addDropShadow, createTopdownPlayerBorder } from './cars/trimAndDecals';
import type { CarBuildContext, CarMaterials, WheelRef } from './cars/types';

export function createCarMaterials(carId: CarId, palette: CarPalette): CarMaterials {
  const body = createToonMaterial(palette.body);
  const shade = createToonMaterial(palette.shade);
  const darkTrim = createToonMaterial('#2e3742');
  const wellColor = new THREE.Color(palette.wheel).lerp(new THREE.Color('#14181f'), 0.28);
  const ghSpec = GREENHOUSE[carId];
  const pillar = ghSpec?.pillar === 'shade' ? shade : ghSpec?.pillar === 'darkTrim' ? darkTrim : body;

  return {
    body,
    shade,
    highlight: createToonMaterial(palette.highlight),
    glass: createGlassMaterial(palette.glass, getToonRamp(), palette.glassGlint ?? 1),
    stripe: createToonMaterial(palette.stripe),
    chrome: createToonMaterial('#e8ecf0'),
    darkTrim,
    pillar,
    well: new THREE.MeshToonMaterial({ color: wellColor, gradientMap: getToonRamp() }),
    lip: body,
    rearLip: carId === 'mater' ? shade : null,
    light: new THREE.MeshBasicMaterial({ color: '#fff5b8' }),
    tail: new THREE.MeshBasicMaterial({ color: '#ff3a2b' }),
    outline: new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide }),
  };
}

// Fase C rollout: every car renders as voxels. McQueen uses its sculpted
// builder; the rest are auto-voxelized from their loft geometry (the loft
// builders remain as the shape source until Fase E spec extraction).
const LOFT_BUILDERS: Record<CarId, (ctx: CarBuildContext) => void> = {
  // McQueen: sculpted-by-hand voxel model converted from the drububu OBJ
  mcqueen: buildMcqueenFromModel,
  sally: buildSally,
  chick: (ctx) => buildCoupeRacer(ctx, 'chick'),
  doc: (ctx) => buildCoupeRacer(ctx, 'doc'),
  cruz: (ctx) => buildCoupeRacer(ctx, 'cruz'),
  storm: (ctx) => buildCoupeRacer(ctx, 'storm'),
  luigi: (ctx) => buildCompactCab(ctx, 'luigi'),
  guido: (ctx) => buildCompactCab(ctx, 'guido'),
  mater: (ctx) => buildCompactCab(ctx, 'mater'),
  francesco: buildFormulaCar,
  ramone: (ctx) => buildCoupeRacer(ctx, 'ramone'),
  fillmore: (ctx) => buildCompactCab(ctx, 'fillmore'),
  finn: (ctx) => buildCoupeRacer(ctx, 'finn'),
  shu: buildPrototypeRacer,
  king: buildKing,
};

const CAR_BUILDERS: Record<CarId, (ctx: CarBuildContext) => void> = {
  ...Object.fromEntries(
    Object.entries(LOFT_BUILDERS).map(([id, loft]) => [
      id,
      id === 'mcqueen' ? loft : (ctx: CarBuildContext) => buildVoxelCarFromLoft(ctx, loft),
    ]),
  ) as Record<CarId, (ctx: CarBuildContext) => void>,
};

export class CarView {
  readonly group = new THREE.Group();
  readonly body = new THREE.Group();
  private readonly wheels: WheelRef[] = [];
  private readonly flames: THREE.Mesh[] = [];
  private readonly flameGroups: THREE.Group[] = [];
  private readonly brakeLights: THREE.Mesh[] = [];
  private readonly glassMat: THREE.MeshToonMaterial;
  private readonly effects: CarEffects;
  private readonly accessoryHandles: AccessoryHandle[];
  private readonly topdownBorder: THREE.Group | null = null;
  private spin = 0;
  private elapsed = 0;
  private visualZ: number | null = null;

  constructor(carId: CarId, palette: CarPalette, number: number, isPlayer: boolean) {
    this.group.add(this.body);
    // Keep vertical proportion consistent with the pixel-art 3D silhouette across all camera angles.
    this.body.scale.set(1.0, 1.14, 1.0);
    // Visual scale only: physics collision still comes from CarSpec.collision.
    this.group.scale.setScalar(1.5);

    addDropShadow(this.group, carId);

    const mats = createCarMaterials(carId, palette);
    this.glassMat = mats.glass;

    const ctx: CarBuildContext = {
      carId,
      palette,
      number,
      openWheel: carId === 'francesco',
      group: this.group,
      body: this.body,
      hulls: [],
      wheels: this.wheels,
      brakeLights: this.brakeLights,
      flames: this.flames,
      flameGroups: this.flameGroups,
      stockParts: {},
      ghSpec: GREENHOUSE[carId],
      mats,
    };
    CAR_BUILDERS[carId](ctx);
    this.accessoryHandles = buildAccessories(ctx);
    buildDefaultAntenna(ctx);

    this.effects = new CarEffects(this.group, this.body);

    if (isPlayer) {
      const marker = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.85, 4),
        new THREE.MeshBasicMaterial({ color: '#ff8f3d' }),
      );
      marker.rotation.x = Math.PI;
      marker.position.y = 4.4;
      this.group.add(marker);

      this.topdownBorder = createTopdownPlayerBorder(carId);
      this.group.add(this.topdownBorder);
    }
  }

  setTopdownHighlight(visible: boolean): void {
    if (this.topdownBorder) {
      this.topdownBorder.visible = visible;
    }
  }

  syncGlassSun(): void {
    syncGlassSunLocal(this.glassMat, this.group.quaternion);
  }

  update(
    racer: RacerState,
    dt: number,
    interpX?: number,
    interpY?: number,
    interpAngle?: number,
    offroad = false,
    interpZ?: number,
    pitchRad = 0,
  ): void {
    this.group.visible = true;
    const posX = interpX ?? racer.x;
    const posY = interpY ?? racer.y;
    const targetZ = interpZ ?? racer.z ?? 0;
    const angle = interpAngle ?? racer.angle;

    if (this.visualZ === null || dt <= 0 || Math.abs(targetZ - this.visualZ) > 6) {
      this.visualZ = targetZ;
    } else {
      this.visualZ += (targetZ - this.visualZ) * (1 - Math.exp(-dt * 24));
    }

    this.group.position.set(toSceneX(posX), ROAD_Y + 0.03 + this.visualZ * WORLD_SCALE, toSceneZ(posY));
    this.group.rotation.y = -angle;
    this.syncGlassSun();

    const speed = Math.hypot(racer.vx, racer.vy);
    this.spin += (speed / 0.65) * dt;

    for (const wheel of this.wheels) {
      wheel.mesh.rotation.z = this.spin;
      if (wheel.front) {
        wheel.pivot.rotation.y = -racer.steer * 0.38;
      }
    }

    const steerAmount = racer.steer * Math.min(1.2, speed / 55);
    // Cosmetic only (V3): slope pitch from the caller plus steer lean.
    // Positive pitchRad pitches the nose up a climb.
    this.body.rotation.z = THREE.MathUtils.lerp(
      this.body.rotation.z,
      -steerAmount * 0.12 + pitchRad,
      Math.min(1, dt * 10),
    );
    this.body.rotation.x = THREE.MathUtils.lerp(this.body.rotation.x, racer.nitroActive ? -0.05 : 0, Math.min(1, dt * 8));

    this.elapsed += dt;
    for (const handle of this.accessoryHandles) {
      handle.update?.(dt, this.elapsed);
    }

    this.effects.update(racer, dt, speed, offroad, this.body, this.flames, this.flameGroups, this.brakeLights);
  }

  setAttractVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  updateShowcase(dt: number): void {
    this.group.visible = true;
    this.syncGlassSun();
    this.elapsed += dt;
    for (const handle of this.accessoryHandles) {
      handle.update?.(dt, this.elapsed);
    }
  }

  dispose(): void {
    this.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material;
      if (Array.isArray(material)) {
        for (const item of material) {
          const typed = item as THREE.MeshLambertMaterial & { map?: THREE.Texture };
          typed.map?.dispose();
          item.dispose();
        }
      } else if (material) {
        const typed = material as THREE.MeshLambertMaterial & { map?: THREE.Texture };
        typed.map?.dispose();
        material.dispose();
      }
    });
  }
}
