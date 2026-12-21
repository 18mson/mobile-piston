import * as THREE from 'three';
import { mulberry32 } from '../utils';
import type { DebrisBurstEvent } from '../voxel/edit';
import { getMaterialDef } from '../voxel/materials';
import { ROAD_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';

interface DebrisCube {
  active: boolean;
  wx: number;
  wy: number;
  wz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  life: number;
  maxLife: number;
  scale: number;
}

const GRAVITY_WU = 140;

/**
 * Fixed-capacity ring-buffer `InstancedMesh` pool for Teardown-style voxel debris cubes.
 * Hard-capped per quality profile (e.g. 300 on Helio G99 / 4 GB RAM) to prevent GC or fill-rate spikes.
 */
export class VoxelDebrisPool {
  readonly mesh: THREE.InstancedMesh;
  readonly capacity: number;
  private readonly items: DebrisCube[];
  private cursor = 0;
  private activeCountInternal = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly rng = mulberry32(8421);

  constructor(capacity = 300) {
    this.capacity = Math.max(16, capacity);
    const geo = new THREE.BoxGeometry(0.42, 0.42, 0.42);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.capacity);
    this.mesh.name = 'voxel-debris';
    this.mesh.frustumCulled = false;

    this.items = new Array<DebrisCube>(this.capacity);
    this.dummy.position.set(0, -999, 0);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.capacity; i += 1) {
      this.items[i] = {
        active: false,
        wx: 0,
        wy: 0,
        wz: -999,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        life: 0,
        maxLife: 1,
        scale: 1,
      };
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.set('#888888'));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  get activeCount(): number {
    return this.activeCountInternal;
  }

  spawnBurst(event: DebrisBurstEvent): void {
    const def = getMaterialDef(event.material);
    this.color.set(event.colorHex ?? def.color);
    const count = Math.min(this.capacity, Math.max(1, event.count));

    for (let i = 0; i < count; i += 1) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      const item = this.items[idx];
      if (!item.active) this.activeCountInternal += 1;

      const angle = this.rng() * Math.PI * 2;
      const horiz = (0.35 + this.rng() * 0.85) * event.speed;
      item.active = true;
      item.wx = event.x + (this.rng() - 0.5) * 4;
      item.wy = event.y + (this.rng() - 0.5) * 4;
      item.wz = event.z + this.rng() * 2.5;
      item.vx = Math.cos(angle) * horiz;
      item.vy = Math.sin(angle) * horiz;
      item.vz = 26 + this.rng() * 48;
      item.rx = this.rng() * Math.PI;
      item.ry = this.rng() * Math.PI;
      item.rz = this.rng() * Math.PI;
      item.vrx = (this.rng() - 0.5) * 14;
      item.vry = (this.rng() - 0.5) * 14;
      item.maxLife = 0.75 + this.rng() * 0.75;
      item.life = item.maxLife;
      item.scale = 0.7 + this.rng() * 0.65;

      // Slight per-cube shade jitter for Teardown-style broken chunks
      const shade = 0.86 + this.rng() * 0.28;
      this.mesh.setColorAt(
        idx,
        new THREE.Color(this.color.r * shade, this.color.g * shade, this.color.b * shade),
      );
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number, groundHeightFn?: (wx: number, wy: number) => number): void {
    if (dt <= 0 || this.activeCountInternal === 0) return;
    let anyDirty = false;
    let activeNow = 0;

    for (let i = 0; i < this.capacity; i += 1) {
      const item = this.items[i];
      if (!item.active) continue;

      item.life -= dt;
      if (item.life <= 0) {
        item.active = false;
        this.dummy.position.set(0, -999, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        anyDirty = true;
        continue;
      }

      item.vz -= GRAVITY_WU * dt;
      item.wx += item.vx * dt;
      item.wy += item.vy * dt;
      item.wz += item.vz * dt;
      item.rx += item.vrx * dt;
      item.ry += item.vry * dt;

      const ground = groundHeightFn ? groundHeightFn(item.wx, item.wy) : 0;
      if (item.wz < ground + 0.5) {
        item.wz = ground + 0.5;
        if (item.vz < -8) {
          item.vz = -item.vz * 0.38;
        } else {
          item.vz = 0;
        }
        item.vx *= 0.78;
        item.vy *= 0.78;
      }

      const fade = Math.min(1, item.life / 0.25);
      const s = item.scale * fade;
      this.dummy.position.set(toSceneX(item.wx), ROAD_Y + item.wz * WORLD_SCALE, toSceneZ(item.wy));
      this.dummy.rotation.set(item.rx, item.ry, item.rz);
      this.dummy.scale.set(s, s, s);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      activeNow += 1;
      anyDirty = true;
    }

    this.activeCountInternal = activeNow;
    if (anyDirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  clear(): void {
    this.activeCountInternal = 0;
    this.cursor = 0;
    this.dummy.position.set(0, -999, 0);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.capacity; i += 1) {
      this.items[i].active = false;
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
