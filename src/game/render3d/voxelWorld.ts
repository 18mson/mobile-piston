import * as THREE from 'three';
import { ALPINE_CROSSROADS_ID, type CarSpec, type Track } from '../types';
import type { TireSpec } from '../data/tires';
import type { DrivingLineMode } from '../racingLine';
import { VoxelGrid, type VoxelPropPlacement } from '../voxel/grid';
import { voxelizeTrack } from '../voxel/gen';
import { ROAD_Y, WORLD_CENTER_X, WORLD_CENTER_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';
import type { CameraMode } from './cameraRig';
import { createForzaRacingLine } from './racingLineMesh';
import { createCloudTexture, createGridTexture, createStartBannerTexture } from './textures';
import { ChunkMeshManager } from './voxelChunks';
import { createFarTerrain } from './farTerrain';
import { VoxelDebrisPool } from './debris';
import {
  createBlockyTreeGeometry,
  createCrateGeometry,
  createTireStackGeometry,
  createVoxelTreeGeometry,
} from '../voxel/voxObject';
import type { QualityProfile } from './qualityProfile';
import type { World3D } from './world';
import { buildAlpineCrossroadsGates } from '../track/alpineCrossroads';
import type { CheckpointGate } from '../voxel/nav';
import { PX_TO_WU, REF_H, REF_W } from '../world/worldScale';
import { WorldTraffic } from '../world/traffic';
import type { RoadGraph } from '../world/worldPackage';

/** Waterfall foam points in reference-image px (plan §10). */
export const WATERFALL_POINTS_REF = [
  { x: 690, y: 420 },
  { x: 1330, y: 1090 },
  { x: 1690, y: 1250 },
] as const;

const TRAFFIC_COLORS = ['#d94f3d', '#3d7bd9', '#e8c33a', '#58a846', '#c0c8d0', '#7a4fd0'] as const;
let trafficGeos: { body: THREE.BoxGeometry; cabin: THREE.BoxGeometry; wheel: THREE.BoxGeometry } | null = null;

function trafficGeometries(): NonNullable<typeof trafficGeos> {
  if (!trafficGeos) {
    const S = WORLD_SCALE;
    trafficGeos = {
      body: new THREE.BoxGeometry(26 * S, 4.5 * S, 11 * S),
      cabin: new THREE.BoxGeometry(12 * S, 4 * S, 10 * S),
      wheel: new THREE.BoxGeometry(3.2 * S, 3.2 * S, 1.2 * S),
    };
  }
  return trafficGeos;
}

/**
 * Traffic parent group (W12), or null when traffic is disabled for this
 * world (builtin tracks / non-world grids). Exported for the boot
 * regression test: naming the group must never run on the null branch.
 */
export function createTrafficGroup(traffic: WorldTraffic | null): THREE.Group | null {
  if (!traffic) return null;
  const group = new THREE.Group();
  group.name = 'world-traffic';
  return group;
}

/** Simple decorative traffic car (W12): body + cabin + wheels, +X forward. */
export function createTrafficCarMesh(colorIndex: number): THREE.Group {
  const group = new THREE.Group();
  const geos = trafficGeometries();
  const S = WORLD_SCALE;
  const bodyMat = new THREE.MeshLambertMaterial({
    color: TRAFFIC_COLORS[Math.abs(colorIndex) % TRAFFIC_COLORS.length],
    flatShading: true,
  });
  const body = new THREE.Mesh(geos.body, bodyMat);
  body.position.set(0, 3.85 * S, 0);
  const cabin = new THREE.Mesh(
    geos.cabin,
    new THREE.MeshLambertMaterial({ color: '#223447', flatShading: true }),
  );
  cabin.position.set(-1 * S, 8.1 * S, 0);
  group.add(body, cabin);
  const wheelMat = new THREE.MeshLambertMaterial({ color: '#1c2126', flatShading: true });
  for (const wx of [-8.5, 8.5]) {
    for (const wz of [-5.5, 5.5]) {
      const wheel = new THREE.Mesh(geos.wheel, wheelMat);
      wheel.position.set(wx * S, 1.6 * S, wz * S);
      group.add(wheel);
    }
  }
  return group;
}

/** Free-roam event start markers (W9): gold light pillars + ground rings. */
export function createEventMarkerGroup(
  markers: readonly { x: number; y: number }[],
  grid: VoxelGrid,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'event-markers';
  const pillarGeo = new THREE.CylinderGeometry(7.5, 7.5, 35, 12, 1, true);
  const pillarMat = new THREE.MeshBasicMaterial({
    color: '#ffd34d',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ringGeo = new THREE.RingGeometry(10, 13, 28);
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#ffd34d',
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (const marker of markers) {
    const baseY = ROAD_Y + grid.getTopHeightAtWorld(marker.x, marker.y) * WORLD_SCALE;
    const pillar = new THREE.Mesh(pillarGeo, pillarMat);
    pillar.position.set(toSceneX(marker.x), baseY + 17.5, toSceneZ(marker.y));
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(toSceneX(marker.x), baseY + 0.3, toSceneZ(marker.y));
    group.add(pillar, ring);
  }
  return group;
}

function makeStreakTexture(seedOffset: number): THREE.DataTexture {
  const w = 64;
  const h = 128;
  const data = new Uint8Array(w * h * 4);
  let s = 1234567 + seedOffset * 99991;
  const rand = (): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  for (let streak = 0; streak < 44; streak += 1) {
    const x0 = Math.floor(rand() * w);
    const width = 1 + Math.floor(rand() * 3);
    const alpha = 90 + Math.floor(rand() * 150);
    for (let y = 0; y < h; y += 1) {
      const fade = 1 - (y / h) * 0.55;
      for (let dx = 0; dx < width; dx += 1) {
        const x = (x0 + dx) % w;
        const idx = (y * w + x) * 4;
        data[idx] = 235;
        data[idx + 1] = 248;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(alpha * fade);
      }
    }
  }
  const tex = new THREE.DataTexture(data, w, h);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Downstream flow direction (world dx, dy) per waterfall point, approx. from the reference. */
const WATERFALL_FLOW: readonly { x: number; y: number }[] = [
  { x: 0.7, y: 0.7 },
  { x: 0.2, y: 1 },
  { x: 0.5, y: 0.85 },
];

/** Foam discs + falling streaks at the three waterfall bases (world grids only). */
export function createWaterfallFoam(grid: VoxelGrid): THREE.Group {
  const group = new THREE.Group();
  group.name = 'waterfall-foam';
  const streakTextures: THREE.Texture[] = [];
  WATERFALL_POINTS_REF.forEach((p, i) => {
    const wx = (p.x / REF_W) * grid.worldWidth;
    const wy = (p.y / REF_H) * grid.worldHeight;
    const h = grid.getTopHeightAtWorld(wx, wy);
    const baseY = ROAD_Y + h * WORLD_SCALE;
    const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(7, 20), mat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(toSceneX(wx), baseY + 0.35, toSceneZ(wy));
    disc.userData.phase = i * 2.1;
    group.add(disc);

    const tex = makeStreakTexture(i);
    streakTextures.push(tex);
    const flow = WATERFALL_FLOW[i];
    const streakMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const streak = new THREE.Mesh(new THREE.PlaneGeometry(6, 16), streakMat);
    streak.position.set(toSceneX(wx), baseY + 8, toSceneZ(wy));
    streak.rotation.y = Math.atan2(flow.x, flow.y);
    streak.rotation.x = -0.28;
    group.add(streak);
  });
  group.userData.streakTextures = streakTextures;
  return group;
}

export interface VoxelWorld3D extends World3D {
  readonly grid: VoxelGrid;
  readonly chunks: ChunkMeshManager;
  readonly debris: VoxelDebrisPool;
  setActiveCheckpoint: (index: number) => void;
  setQualityProfile: (profile: QualityProfile) => void;
  rebuildProps: () => void;
  dispose: () => void;
}

function createVoxelSky(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uRain: { value: 0 } },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorldPosition = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform float uRain;
      varying vec3 vWorldPosition;
      void main() {
        float h = normalize(vWorldPosition).y;
        vec3 zenith = vec3(0.27, 0.62, 0.82);
        vec3 horizon = vec3(0.83, 0.91, 0.84);
        vec3 lower = vec3(0.69, 0.82, 0.78);
        vec3 col = h > 0.0
          ? mix(horizon, zenith, smoothstep(0.0, 0.58, h))
          : mix(horizon, lower, smoothstep(0.0, -0.25, h));
        vec3 stormy = vec3(0.47, 0.52, 0.58) * (0.8 + 0.25 * clamp(h, 0.0, 1.0));
        col = mix(col, stormy, uRain * 0.88);
        vec2 pixel = floor(gl_FragCoord.xy);
        float bayer = mod(pixel.x, 2.0) * 2.0 + mod(pixel.y, 2.0);
        col += (bayer / 4.0 - 0.375) * 0.012;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 20, 14), material);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

function landmarkBox(
  w: number,
  h: number,
  d: number,
  color: string,
  x: number,
  y: number,
  z: number,
  mat?: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    mat ?? new THREE.MeshLambertMaterial({ color, flatShading: true }),
  );
  mesh.position.set(x, y, z);
  return mesh;
}

/**
 * Per-prop landmark structures (W8): grandstands, pit garage, gantry,
 * truss/concrete bridges and jump ramps. Built along local +X (yaw
 * convention: rotation.y = -prop.yaw maps +X to the authored heading).
 */
export function createLandmarkGroup(prop: VoxelPropPlacement): THREE.Group {
  const group = new THREE.Group();
  group.position.set(toSceneX(prop.x), ROAD_Y + prop.z * WORLD_SCALE, toSceneZ(prop.y));
  group.rotation.y = -prop.yaw;
  const S = WORLD_SCALE;
  switch (prop.kind) {
    case 'grandstand': {
      const len = 360 * S;
      const depth = 110 * S;
      const tiers = 6;
      const tierH = 9 * S;
      for (let i = 0; i < tiers; i += 1) {
        group.add(
          landmarkBox(
            len,
            tierH,
            depth / tiers,
            i % 2 === 0 ? '#d7dee6' : '#b7c2cd',
            0,
            tierH * (i + 0.5),
            depth / 2 - (i + 0.5) * (depth / tiers),
          ),
        );
      }
      group.add(landmarkBox(len * 1.04, 1.6 * S * 4, 0.8, '#e12b26', 0, tiers * tierH - 2 * S, -depth / 2 - 0.4));
      const roofY = tiers * tierH + 8 * S;
      group.add(landmarkBox(len * 1.06, 1.2, depth * 1.15, '#5b6670', 0, roofY, depth * 0.08));
      for (const px of [-len / 2 + 3, len / 2 - 3]) {
        for (const pz of [-depth / 2 + 3, depth / 2 - 3]) {
          group.add(landmarkBox(1.1, roofY, 1.1, '#8b95a0', px, roofY / 2, pz));
        }
      }
      break;
    }
    case 'pit-garage': {
      group.add(landmarkBox(220 * S, 30 * S, 90 * S, '#d8dde2', 0, 15 * S, 0));
      group.add(landmarkBox(232 * S, 3 * S, 100 * S, '#6b7680', 0, 31.5 * S, 0));
      group.add(landmarkBox(224 * S, 4 * S, 1.2, '#e12b26', 0, 26 * S, -45 * S - 0.6));
      for (let i = 0; i < 5; i += 1) {
        group.add(landmarkBox(24 * S, 18 * S, 1.2, '#3a444d', -80 * S + i * 40 * S, 9 * S, -45 * S - 0.6));
      }
      break;
    }
    case 'gantry': {
      const span = 180 * S;
      const postMat = new THREE.MeshLambertMaterial({ color: '#d8dee4', flatShading: true });
      for (const side of [-1, 1]) {
        group.add(landmarkBox(1.2, 22 * S, 1.2, '#d8dee4', (side * span) / 2, 11 * S, 0, postMat));
      }
      group.add(landmarkBox(span + 6 * S, 7 * S, 1.5 * S, '#33566e', 0, 20 * S, 0));
      group.add(landmarkBox(span + 6 * S, 1.6 * S, 1.7 * S, '#f5ebd2', 0, 16.5 * S, 0));
      break;
    }
    case 'truss-bridge':
    case 'concrete-bridge': {
      const isTruss = prop.kind === 'truss-bridge';
      const length = prop.scale * S;
      const halfW = Math.min(55, Math.max(24, prop.scale * 0.16)) * S;
      const topY = prop.height * S;
      const mat = new THREE.MeshLambertMaterial({
        color: isTruss ? '#7c8b96' : '#a9b2b9',
        flatShading: true,
      });
      const bays = Math.max(4, Math.round(prop.scale / 60));
      const bayLen = length / bays;
      for (const side of [-1, 1]) {
        const z = side * halfW;
        group.add(landmarkBox(length, 0.5, 0.5, '#7c8b96', 0, 0.4, z, mat));
        group.add(landmarkBox(length, 0.5, 0.5, '#7c8b96', 0, topY, z, mat));
        for (let i = 0; i <= bays; i += 1) {
          const x = -length / 2 + i * bayLen;
          group.add(landmarkBox(0.5, topY, 0.5, '#7c8b96', x, topY / 2, z, mat));
          if (isTruss && i < bays) {
            const diagLen = Math.hypot(bayLen, topY);
            const diag = landmarkBox(diagLen, 0.4, 0.4, '#7c8b96', x + bayLen / 2, topY / 2, z, mat);
            diag.rotation.z = (i % 2 === 0 ? 1 : -1) * Math.atan2(topY, bayLen);
            group.add(diag);
          }
        }
      }
      break;
    }
    case 'ramp-block': {
      const len = 26 * S;
      const wid = 20 * S;
      const hgt = prop.height * S;
      const positions = new Float32Array([
        // slope
        -len / 2, 0, -wid / 2, len / 2, hgt, -wid / 2, len / 2, hgt, wid / 2,
        -len / 2, 0, -wid / 2, len / 2, hgt, wid / 2, -len / 2, 0, wid / 2,
        // back
        len / 2, 0, wid / 2, len / 2, hgt, wid / 2, len / 2, hgt, -wid / 2,
        len / 2, 0, wid / 2, len / 2, hgt, -wid / 2, len / 2, 0, -wid / 2,
        // side triangles
        -len / 2, 0, -wid / 2, len / 2, 0, -wid / 2, len / 2, hgt, -wid / 2,
        -len / 2, 0, wid / 2, len / 2, hgt, wid / 2, len / 2, 0, wid / 2,
      ]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.computeVertexNormals();
      const wedge = new THREE.Mesh(
        geo,
        new THREE.MeshLambertMaterial({ color: '#9a6d43', flatShading: true, side: THREE.DoubleSide }),
      );
      group.add(wedge);
      break;
    }
    default:
      break;
  }
  return group;
}

function buildInstancedVoxelProps(grid: VoxelGrid, track: Track): THREE.Group {
  const group = new THREE.Group();
  group.name = 'voxel-props';

  const activeProps = grid.props.filter((p) => p.hp > 0);
  const byKind = new Map<VoxelPropPlacement['kind'], VoxelPropPlacement[]>();
  for (const prop of activeProps) {
    let list = byKind.get(prop.kind);
    if (!list) {
      list = [];
      byKind.set(prop.kind, list);
    }
    list.push(prop);
  }

  const dummy = new THREE.Object3D();

  // Tire stacks: hollow striped micro-voxel rings
  const tires = byKind.get('tire-stack') ?? [];
  if (tires.length > 0) {
    const geo = createTireStackGeometry(0.16);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const mesh = new THREE.InstancedMesh(geo, mat, tires.length);
    tires.forEach((p, idx) => {
      dummy.position.set(toSceneX(p.x), ROAD_Y + p.z * WORLD_SCALE, toSceneZ(p.y));
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  const cubeVoxel = grid.voxelXYSizeWu === grid.voxelZSizeWu;

  // Trees & conifers: micro-voxel trunks and layered canopies (stacked blocks on cube grids)
  const broadleaf = byKind.get('tree') ?? [];
  if (broadleaf.length > 0) {
    const geo = cubeVoxel ? createBlockyTreeGeometry(false, 1) : createVoxelTreeGeometry(false, 0.24);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const mesh = new THREE.InstancedMesh(geo, mat, broadleaf.length);
    broadleaf.forEach((p, idx) => {
      dummy.position.set(toSceneX(p.x), ROAD_Y + p.z * WORLD_SCALE, toSceneZ(p.y));
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  const conifers = byKind.get('conifer') ?? [];
  if (conifers.length > 0) {
    const geo = cubeVoxel ? createBlockyTreeGeometry(true, 1) : createVoxelTreeGeometry(true, 0.25);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const mesh = new THREE.InstancedMesh(geo, mat, conifers.length);
    conifers.forEach((p, idx) => {
      dummy.position.set(toSceneX(p.x), ROAD_Y + p.z * WORLD_SCALE, toSceneZ(p.y));
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  // Crates: framed micro-voxel boxes
  const crates = byKind.get('crate') ?? [];
  if (crates.length > 0) {
    const geo = createCrateGeometry(0.22);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const mesh = new THREE.InstancedMesh(geo, mat, crates.length);
    crates.forEach((p, idx) => {
      dummy.position.set(toSceneX(p.x), ROAD_Y + p.z * WORLD_SCALE, toSceneZ(p.y));
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  // Lighthouse on Pelabuhan
  for (const p of byKind.get('lighthouse') ?? []) {
    const tower = new THREE.Group();
    tower.position.set(toSceneX(p.x), ROAD_Y + p.z * WORLD_SCALE, toSceneZ(p.y));
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 5.5, 3.2),
      new THREE.MeshLambertMaterial({ color: '#f3ebd8', flatShading: true }),
    );
    base.position.y = 2.75;
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(3.3, 2.0, 3.3),
      new THREE.MeshLambertMaterial({ color: '#d94836', flatShading: true }),
    );
    band.position.y = 5.5;
    const beacon = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 1.5, 2.0),
      new THREE.MeshBasicMaterial({ color: '#ffcf54' }),
    );
    beacon.position.y = 7.25;
    tower.add(base, band, beacon);
    group.add(tower);
  }

  // Start Gantry & Start/Finish line
  const roadW = track.width * WORLD_SCALE;
  const startHolder = new THREE.Group();
  startHolder.position.set(toSceneX(track.startPoint.x), ROAD_Y + 0.04, toSceneZ(track.startPoint.y));
  const startTx = Math.cos(track.startHeading);
  const startTy = Math.sin(track.startHeading);
  startHolder.rotation.y = Math.atan2(startTx, startTy);

  const checker = new THREE.Mesh(
    new THREE.PlaneGeometry(roadW, 2.8),
    new THREE.MeshLambertMaterial({ map: createGridTexture(), color: '#ffffff' }),
  );
  checker.rotation.x = -Math.PI / 2;
  startHolder.add(checker);

  const postMat = new THREE.MeshLambertMaterial({ color: '#d8dee4', flatShading: true });
  const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.9, 6.2, 0.9), postMat);
  leftPost.position.set(-roadW * 0.5 - 0.6, 3.1, 0);
  const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.9, 6.2, 0.9), postMat);
  rightPost.position.set(roadW * 0.5 + 0.6, 3.1, 0);
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(roadW + 2.0, 1.8, 0.65),
    new THREE.MeshLambertMaterial({ map: createStartBannerTexture(track.name), color: '#ffffff' }),
  );
  banner.position.set(0, 5.4, 0);
  startHolder.add(leftPost, rightPost, banner);
  group.add(startHolder);

  // Rocks (W8): instanced boulders
  const rocks = byKind.get('rock') ?? [];
  if (rocks.length > 0) {
    const geo = cubeVoxel ? new THREE.BoxGeometry(1.7, 1.2, 1.7) : new THREE.DodecahedronGeometry(1, 0);
    const mat = new THREE.MeshLambertMaterial({ color: '#8a9299', flatShading: true });
    const mesh = new THREE.InstancedMesh(geo, mat, rocks.length);
    rocks.forEach((p, idx) => {
      dummy.position.set(toSceneX(p.x), ROAD_Y + p.z * WORLD_SCALE, toSceneZ(p.y));
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale * 0.72, p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  // Landmark structures (W8)
  for (const kind of ['grandstand', 'pit-garage', 'gantry', 'truss-bridge', 'concrete-bridge', 'ramp-block'] as const) {
    for (const p of byKind.get(kind) ?? []) {
      group.add(createLandmarkGroup(p));
    }
  }

  return group;
}

/**
 * Creates a Teardown-lite chunked voxel world implementing `World3D`.
 * Uses 8-byte packed vertices, 4-level baked AO, Web Worker meshing,
 * LOD switching, and adaptive mobile-low settings for Helio G99 / 4 GB RAM.
 */
export function createVoxelWorld(
  track: Track,
  profile: QualityProfile,
  existingGrid?: VoxelGrid,
  gates?: CheckpointGate[],
  eventMarkers?: readonly { x: number; y: number }[],
  trafficGraph?: RoadGraph,
): VoxelWorld3D {
  const root = new THREE.Group();
  root.name = 'voxel-world';

  const grid = existingGrid ?? voxelizeTrack(track);
  const sky = createVoxelSky();
  root.add(sky);

  const chunks = new ChunkMeshManager(grid, profile);
  root.add(chunks.group);
  const checkpointVisuals =
    gates && gates.length > 0
      ? createCheckpointGateGroup(grid, gates)
      : track.id === ALPINE_CROSSROADS_ID
        ? createCheckpointGateGroup(grid)
        : null;
  if (checkpointVisuals) root.add(checkpointVisuals.group);

  // Waterfall foam on world-sized grids (W7); builtin tracks skip it.
  const foamGroup = grid.colsX >= 2000 ? createWaterfallFoam(grid) : null;
  if (foamGroup) root.add(foamGroup);

  // Free-roam event markers (W9) on the tour backbone track.
  const markerGroup = eventMarkers && eventMarkers.length > 0 ? createEventMarkerGroup(eventMarkers, grid) : null;
  if (markerGroup) root.add(markerGroup);

  // Decorative traffic (W12) on world grids: graph-following cars, no
  // collisions by design, density follows the camera focus.
  const traffic =
    trafficGraph && grid.colsX >= 2000
      ? new WorldTraffic(trafficGraph, track.worldWidth / REF_W, { x: track.startPoint.x, y: track.startPoint.y }, {
          count: profile.tier === 'mobile-low' ? 10 : 18,
        })
      : null;
  const trafficGroup = createTrafficGroup(traffic);
  if (trafficGroup) root.add(trafficGroup);
  const trafficMeshes = new Map<number, THREE.Group>();

  // Static coarse backdrop under the streamed chunks so distant hills are
  // always present (fog blends the seam at the streaming radius).
  const buildFarTerrain = (p: QualityProfile) => {
    const stepCols = Math.max(p.hillVoxelStepCols * 4, Math.ceil(grid.colsX / 180), Math.ceil(grid.colsY / 120));
    const cubeVoxel = grid.voxelXYSizeWu === grid.voxelZSizeWu;
    const terraceLevels = cubeVoxel
      ? Math.max(1, Math.round(4 / grid.voxelZSizeWu))
      : p.hillVoxelStepLevels * 2;
    return createFarTerrain(grid, stepCols, terraceLevels);
  };
  let farTerrain = buildFarTerrain(profile);
  root.add(farTerrain);

  const debris = new VoxelDebrisPool(profile.maxActiveDebris);
  root.add(debris.mesh);

  let propsGroup = buildInstancedVoxelProps(grid, track);
  root.add(propsGroup);

  const racingLine = createForzaRacingLine(track);
  root.add(racingLine.mesh);

  const cloudTexture = createCloudTexture(41);
  const clouds: THREE.Sprite[] = [];
  const cloudCount = profile.tier === 'mobile-low' ? 16 : 28;
  for (let i = 0; i < cloudCount; i += 1) {
    const material = new THREE.SpriteMaterial({
      map: cloudTexture,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const cloud = new THREE.Sprite(material);
    const x = -650 + ((i * 197) % 1300);
    const z = -500 + ((i * 271) % 1000);
    const y = 24 + (i % 7) * 6;
    cloud.position.set(x, y, z);
    cloud.scale.set(42 + (i % 5) * 11, 15 + (i % 4) * 5, 1);
    cloud.userData.baseX = x;
    cloud.userData.speed = 0.35 + (i % 4) * 0.14;
    clouds.push(cloud);
    root.add(cloud);
  }

  const hemi = new THREE.HemisphereLight('#d7f1ff', '#4d5d42', 0.9);
  root.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1cf', 1.8);
  sun.position.set(60, 100, 40);
  sun.castShadow = profile.shadowMapEnabled;
  if (profile.shadowMapEnabled && profile.shadowMapSize > 0) {
    sun.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
    sun.shadow.camera.left = -64;
    sun.shadow.camera.right = 64;
    sun.shadow.camera.top = 64;
    sun.shadow.camera.bottom = -64;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 240;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
  }
  root.add(sun);
  root.add(sun.target);

  // Pre-warm initial chunks synchronously around startPoint so first frame is never empty
  const startFocus = new THREE.Vector3(toSceneX(track.startPoint.x), ROAD_Y, toSceneZ(track.startPoint.y));
  chunks.update(startFocus, undefined, 25, true);

  const skyMaterial = sky.material as THREE.ShaderMaterial;
  const baseHemi = hemi.intensity;
  const baseSun = sun.intensity;
  const dryCloud = new THREE.Color('#ffffff');
  const stormCloud = new THREE.Color('#79848f');
  const clearFog = new THREE.Color('#a8cfd5');
  const stormFog = new THREE.Color('#76838f');
  const tint = new THREE.Color();
  const sunDirOut = new THREE.Vector3(55, 90, 45).normalize();

  const update = (time: number, dt: number, focus: THREE.Vector3, reducedMotion: boolean, camera?: THREE.Camera) => {
    if (grid.debrisQueue.length > 0) {
      if (!reducedMotion) {
        for (const ev of grid.debrisQueue) {
          debris.spawnBurst(ev);
        }
      }
      grid.debrisQueue.length = 0;
    }

    if (grid.propEvents.length > 0) {
      let propDestroyed = false;
      for (const ev of grid.propEvents) {
        if (ev.destroyed) {
          propDestroyed = true;
          break;
        }
      }
      grid.propEvents.length = 0;
      if (propDestroyed) {
        rebuildProps();
      }
    }

    if (!reducedMotion) {
      debris.update(dt, (wx, wy) => grid.getHeightAtWorld(wx, wy));
    }

    // Sky dome follows the camera focus so the 900-unit sphere always
    // surrounds the view point, even at the far corner of the big world.
    sky.position.copy(focus);

    if (foamGroup) {
      for (const child of foamGroup.children) {
        const mesh = child as THREE.Mesh;
        const mat = mesh.material as THREE.MeshBasicMaterial;
        if (mesh.userData.phase !== undefined) {
          mat.opacity = reducedMotion ? 0.55 : 0.5 + 0.18 * Math.sin(time * 2.6 + (mesh.userData.phase as number));
        }
      }
      const streakTextures = foamGroup.userData.streakTextures as THREE.Texture[] | undefined;
      if (streakTextures && !reducedMotion) {
        streakTextures.forEach((tex, i) => {
          tex.offset.y = -((time * 0.9 + i * 0.37) % 1);
        });
      }
    }

    if (traffic && trafficGroup) {
      const focusWu = {
        x: focus.x / WORLD_SCALE + WORLD_CENTER_X,
        y: focus.z / WORLD_SCALE + WORLD_CENTER_Y,
      };
      traffic.update(Math.min(dt, 0.05), focusWu);
      const alive = new Set<number>();
      for (const car of traffic.cars) {
        alive.add(car.id);
        let mesh = trafficMeshes.get(car.id);
        if (!mesh) {
          mesh = createTrafficCarMesh(car.colorIndex);
          mesh.userData.z = 0;
          trafficMeshes.set(car.id, mesh);
          trafficGroup.add(mesh);
        }
        const z = grid.groundHeightForWorld(car.x, car.y, (mesh.userData.z as number) ?? 0);
        mesh.userData.z = z;
        mesh.position.set(toSceneX(car.x), ROAD_Y + z * WORLD_SCALE, toSceneZ(car.y));
        mesh.rotation.y = -car.headingRad;
      }
      for (const [id, mesh] of [...trafficMeshes]) {
        if (!alive.has(id)) {
          trafficGroup.remove(mesh);
          trafficMeshes.delete(id);
        }
      }
    }

    chunks.uniforms.uTime.value = time;
    chunks.update(focus, camera);

    if (!reducedMotion) {
      for (const cloud of clouds) {
        const baseX = cloud.userData.baseX as number;
        const speed = cloud.userData.speed as number;
        cloud.position.x = baseX + ((time * speed) % 1200);
      }
    }
    sun.position.set(focus.x + 55, focus.y + 90, focus.z + 45);
    sun.target.position.copy(focus);
    sun.target.updateMatrixWorld();
    sunDirOut.copy(sun.position).sub(sun.target.position).normalize();
    chunks.uniforms.uSunDir.value.copy(sunDirOut);
  };

  const setWeather = (rain: number, wetness: number) => {
    const r = Math.min(1, Math.max(0, rain));
    const w = Math.min(1, Math.max(0, wetness));
    skyMaterial.uniforms.uRain.value = r;
    hemi.intensity = baseHemi * (1 - 0.3 * r);
    sun.intensity = baseSun * (1 - 0.62 * r);
    chunks.uniforms.uWetness.value = w;
    chunks.uniforms.uSunColor.value.set('#fff1cf').multiplyScalar(1 - 0.45 * r);
    chunks.uniforms.uFogColor.value.copy(clearFog).lerp(stormFog, r);

    tint.copy(dryCloud).lerp(stormCloud, r);
    for (const cloud of clouds) {
      const material = cloud.material as THREE.SpriteMaterial;
      material.color.copy(tint);
      material.opacity = 0.82 + 0.15 * r;
    }
  };

  const getSunLight = () => {
    sunDirOut.copy(sun.position).sub(sun.target.position);
    if (sunDirOut.lengthSq() > 1e-6) sunDirOut.normalize();
    else sunDirOut.set(0.55, 0.9, 0.45).normalize();
    return {
      dir: sunDirOut,
      strength: Math.max(0, Math.min(1, sun.intensity / Math.max(0.01, baseSun))),
    };
  };

  const setQualityProfile = (nextProfile: QualityProfile) => {
    chunks.setProfile(nextProfile);
    sun.castShadow = nextProfile.shadowMapEnabled;
    root.remove(farTerrain);
    farTerrain.geometry.dispose();
    (farTerrain.material as THREE.Material).dispose();
    farTerrain = buildFarTerrain(nextProfile);
    root.add(farTerrain);
  };

  const rebuildProps = () => {
    root.remove(propsGroup);
    propsGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    propsGroup = buildInstancedVoxelProps(grid, track);
    root.add(propsGroup);
  };

  const dispose = () => {
    chunks.dispose();
    debris.dispose();
    checkpointVisuals?.dispose();
    farTerrain.geometry.dispose();
    (farTerrain.material as THREE.Material).dispose();
    if (foamGroup) {
      foamGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      (foamGroup.userData.streakTextures as THREE.Texture[] | undefined)?.forEach((tex) => tex.dispose());
    }
    if (trafficGroup) {
      trafficGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      trafficGeos = null;
    }
    if (markerGroup) {
      const sharedGeos = new Set<THREE.BufferGeometry>();
      const sharedMats = new Set<THREE.Material>();
      markerGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !sharedGeos.has(mesh.geometry)) {
          sharedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const mat = mesh.material;
        if (Array.isArray(mat)) {
          for (const m of mat) if (!sharedMats.has(m)) { sharedMats.add(m); m.dispose(); }
        } else if (mat && !sharedMats.has(mat)) {
          sharedMats.add(mat);
          mat.dispose();
        }
      });
    }
  };

  return {
    root,
    sun,
    grid,
    chunks,
    debris,
    getSunLight,
    update,
    setWeather,
    setActiveCheckpoint: checkpointVisuals?.setActive ?? (() => {}),
    updateRacingLine: racingLine.update,
    setRacingLineConfig: racingLine.setConfig,
    setRacingLineMode: racingLine.setMode,
    setQualityProfile,
    rebuildProps,
    dispose,
  };
}

function createCheckpointGateGroup(
  grid: VoxelGrid,
  gatesOverride?: CheckpointGate[],
): {
  group: THREE.Group;
  setActive: (index: number) => void;
  dispose: () => void;
} {
  const group = new THREE.Group();
  group.name = 'open-world-checkpoints';
  const postGeometry = new THREE.BoxGeometry(0.45, 4.5, 0.45);
  const postMaterials: THREE.MeshLambertMaterial[] = [];
  const beamMaterials: THREE.MeshLambertMaterial[] = [];

  const gates = gatesOverride ?? buildAlpineCrossroadsGates();
  for (const gate of gates) {
    const postMaterial = new THREE.MeshLambertMaterial({ color: '#f5ebd2' });
    const beamMaterial = new THREE.MeshLambertMaterial({ color: '#47545a' });
    postMaterials.push(postMaterial);
    beamMaterials.push(beamMaterial);
    const baseY = ROAD_Y + grid.getTopHeightAtWorld(gate.x, gate.y) * WORLD_SCALE;
    const halfWidth = gate.halfWidth + 4;
    for (const side of [-1, 1]) {
      const x = gate.x + gate.nx * halfWidth * side;
      const y = gate.y + gate.ny * halfWidth * side;
      const post = new THREE.Mesh(postGeometry, postMaterial);
      post.position.set(toSceneX(x), baseY + 9 * WORLD_SCALE, toSceneZ(y));
      group.add(post);
    }
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry((halfWidth * 2 + 8) * WORLD_SCALE, 1.8 * WORLD_SCALE, 2 * WORLD_SCALE),
      beamMaterial,
    );
    beam.position.set(toSceneX(gate.x), baseY + 17 * WORLD_SCALE, toSceneZ(gate.y));
    beam.rotation.y = Math.atan2(-gate.ny, gate.nx);
    group.add(beam);
  }

  let activeIndex = -1;
  const setActive = (index: number) => {
    if (activeIndex === index) return;
    activeIndex = index;
    for (let i = 0; i < beamMaterials.length; i += 1) {
      beamMaterials[i].color.set(i === index ? '#ff8f3d' : '#47545a');
      postMaterials[i].color.set(i === index ? '#f5ebd2' : '#829096');
    }
  };
  setActive(1);

  return {
    group,
    setActive,
    dispose: () => {
      postGeometry.dispose();
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && mesh.geometry !== postGeometry) mesh.geometry.dispose();
      });
      for (const material of [...postMaterials, ...beamMaterials]) material.dispose();
    },
  };
}
