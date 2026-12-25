import * as THREE from 'three';
import { type CarSpec, type Track } from '../types';
import type { TireSpec } from '../data/tires';
import type { DrivingLineMode } from '../racingLine';
import { FLAG_ROAD, FLAG_SHOULDER, FLAG_WALL, VoxelGrid, type VoxelPropPlacement } from '../voxel/grid';
import { MAT_GRASS } from '../voxel/materials';
import { mulberry32 } from '../utils';
import { baseCampTerraceChunkKeys, voxelizeTrack } from '../voxel/gen';
import { ROAD_Y, WORLD_CENTER_X, WORLD_CENTER_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';
import { createForzaRacingLine } from './racingLineMesh';
import { createCloudTexture, createGridTexture, createStartBannerTexture } from './textures';
import { ChunkMeshManager } from './voxelChunks';
import { createFarTerrain } from './farTerrain';
import { VoxelDebrisPool } from './debris';
import {
  createBlockyTreeGeometry,
  createCrateGeometry,
  createFenceGeometry,
  createGrassTuftGeometry,
  createRockGeometry,
  createTireStackGeometry,
  createVoxelTreeGeometry,
} from '../voxel/voxObject';
import type { QualityProfile } from './qualityProfile';
import type { CheckpointGate } from '../voxel/nav';
import type { CourseLandmark, VoxelCourse } from '../course/courseTypes';
import { PX_TO_WU, REF_H, REF_W } from '../world/worldScale';
import { sampleAtDistance } from '../track/geometry';

/** Waterfall foam points in reference-image px (plan §10). */
export const WATERFALL_POINTS_REF = [
  { x: 690, y: 420 },
  { x: 1330, y: 1090 },
  { x: 1690, y: 1250 },
] as const;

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

export interface World3D {
  root: THREE.Group;
  sun: THREE.DirectionalLight;
  getSunLight: () => { dir: THREE.Vector3; strength: number };
  update: (time: number, dt: number, focus: THREE.Vector3, reducedMotion: boolean, camera?: THREE.Camera) => void;
  /** rain intensity and road wetness, both 0..1: darkens the sky/lights/clouds and wets the road */
  setWeather: (rain: number, wetness: number) => void;
  /** updates the dynamic racing line shader uniforms based on player position and speed */
  updateRacingLine: (
    playerX: number,
    playerY: number,
    playerAngle: number,
    playerSpeed: number,
    visible: boolean,
  ) => void;
  setRacingLineConfig: (spec: CarSpec, tire: TireSpec, wetness: number) => void;
  setRacingLineMode: (mode: DrivingLineMode) => void;
  dispose?: () => void;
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
    case 'wooden-bridge': {
      // Plank deck with post-and-rail sides spanning the river carve.
      const length = prop.scale * S;
      const width = 36 * S;
      const plankMats = [
        new THREE.MeshLambertMaterial({ color: '#9a6d43', flatShading: true }),
        new THREE.MeshLambertMaterial({ color: '#7d5732', flatShading: true }),
      ];
      const plankCount = Math.max(6, Math.round(length / 2.2));
      const plankLen = length / plankCount;
      for (let i = 0; i < plankCount; i += 1) {
        group.add(
          landmarkBox(plankLen * 0.92, 0.35, width, i % 2 === 0 ? '#9a6d43' : '#7d5732', -length / 2 + plankLen * (i + 0.5), 0.55, 0, plankMats[i % 2]),
        );
      }
      const railMat = new THREE.MeshLambertMaterial({ color: '#6e4928', flatShading: true });
      for (const side of [-1, 1]) {
        const z = side * (width / 2 - 0.35);
        group.add(landmarkBox(length, 0.5, 0.5, '#6e4928', 0, 0.2, z, railMat));
        group.add(landmarkBox(length, 0.32, 0.32, '#6e4928', 0, 2.15, z, railMat));
        group.add(landmarkBox(length, 0.26, 0.26, '#6e4928', 0, 1.25, z, railMat));
        const postCount = Math.max(3, Math.round(length / 4));
        for (let i = 0; i <= postCount; i += 1) {
          group.add(landmarkBox(0.45, 2.3, 0.45, '#6e4928', -length / 2 + (length / postCount) * i, 1.15, z, railMat));
        }
        for (const px of [-length * 0.3, length * 0.3]) {
          group.add(landmarkBox(0.8, 5.5, 0.8, '#5d3d22', px, -1.6, side * (width / 2 - 1.0), railMat));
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

/** Diorama landmarks for the course boundary, independent of legacy prop data. */
export function createCourseLandmarkGroup(landmark: CourseLandmark): THREE.Group {
  const group = new THREE.Group();
  group.name = `course-landmark-${landmark.id}`;
  // Keep the Base Camp tower readable without placing its footprint in the
  // launch lane. Course landmarks are navigation silhouettes, not obstacles.
  const offsetX = landmark.id === 'start-tower' ? 56 : 0;
  const offsetY = landmark.id === 'start-tower' ? 70 : 0;
  group.position.set(toSceneX(landmark.x + offsetX), ROAD_Y + landmark.z * WORLD_SCALE, toSceneZ(landmark.y + offsetY));
  const S = WORLD_SCALE;
  const stone = new THREE.MeshLambertMaterial({ color: '#6e7b7d', flatShading: true });
  const signal = new THREE.MeshLambertMaterial({ color: '#ff8f3d', flatShading: true });
  const dark = new THREE.MeshLambertMaterial({ color: '#0c1820', flatShading: true });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
  };

  // A compact silhouette is more useful for navigation than a dense prop cluster.
  if (landmark.id === 'ravine-bridge') {
    box(70 * S, 3 * S, 18 * S, 0, 14 * S, 0, stone);
    box(3 * S, 28 * S, 3 * S, -28 * S, 0, 0, dark);
    box(3 * S, 28 * S, 3 * S, 28 * S, 0, 0, dark);
    box(76 * S, 2 * S, 2 * S, 0, 28 * S, 0, signal);
  } else if (landmark.id === 'crown-gate') {
    box(3 * S, 42 * S, 3 * S, -26 * S, 21 * S, 0, stone);
    box(3 * S, 42 * S, 3 * S, 26 * S, 21 * S, 0, stone);
    box(58 * S, 5 * S, 3 * S, 0, 40 * S, 0, signal);
    box(44 * S, 2 * S, 2 * S, 0, 34 * S, 0, dark);
  } else {
    const height = landmark.id === 'start-tower' ? 32 : landmark.id === 'weather-tower' ? 38 : 26;
    box(8 * S, height * S, 8 * S, 0, height * S / 2, 0, stone);
    box(18 * S, 2 * S, 18 * S, 0, height * S, 0, signal);
    box(12 * S, 2 * S, 12 * S, 0, (height - 7) * S, 0, dark);
  }
  return group;
}

function createCourseLandmarks(course: VoxelCourse): THREE.Group {
  const group = new THREE.Group();
  group.name = 'course-landmarks';
  for (const landmark of course.landmarks) group.add(createCourseLandmarkGroup(landmark));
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

  // Lighthouse props (custom editor tracks)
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

  // Legacy tracks keep their start gantry. Crownline supplies its own course
  // landmarks and must keep the launch corridor visually open, so do not stack
  // the old posts, banner, and checkerboard on top of the mountain start.
  if (String(track.id) !== 'voxel-ascent') {
    const roadW = track.width * WORLD_SCALE;
    const startZ = grid.groundHeightForWorld(track.startPoint.x, track.startPoint.y, 100);
    const startHolder = new THREE.Group();
    startHolder.position.set(
      toSceneX(track.startPoint.x),
      ROAD_Y + startZ * WORLD_SCALE + 0.06,
      toSceneZ(track.startPoint.y),
    );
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
  }

  // Rocks (W8): instanced boulders
  const rocks = byKind.get('rock') ?? [];
  if (rocks.length > 0) {
    const geo = createRockGeometry(0.34);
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

  // Fence runs along the dirt loop: instanced post-and-rail segments aligned
  // to each prop's heading (landmark convention: rotation.y = -yaw).
  const fences = byKind.get('fence') ?? [];
  if (fences.length > 0) {
    const geo = createFenceGeometry(0.25);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const mesh = new THREE.InstancedMesh(geo, mat, fences.length);
    fences.forEach((p, idx) => {
      dummy.position.set(toSceneX(p.x), ROAD_Y + p.z * WORLD_SCALE, toSceneZ(p.y));
      dummy.rotation.set(0, -p.yaw, 0);
      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  group.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) obj.castShadow = true;
  });

  // Landmark structures (W8) — skip duplicate 'gantry' at startPoint since startHolder already draws it
  for (const kind of ['grandstand', 'pit-garage', 'gantry', 'truss-bridge', 'concrete-bridge', 'wooden-bridge', 'ramp-block'] as const) {
    for (const p of byKind.get(kind) ?? []) {
      if (kind === 'gantry' && Math.hypot(p.x - track.startPoint.x, p.y - track.startPoint.y) < 30) continue;
      group.add(createLandmarkGroup(p));
    }
  }

  return group;
}

const FLOWER_COLORS = ['#ffffff', '#ffd93d', '#ff5d5d', '#ff9de2', '#ffa53d'] as const;

/**
 * Scatters small colored flower blocks over grass columns for the open
 * Crownline diorama. Visual only (no grid props), kept off roads, the dirt
 * loop, and water by the same flag/material checks as prop scatter.
 */
function createFlowerScatter(grid: VoxelGrid, profile: QualityProfile, track: Track): THREE.Group | null {
  const rng = mulberry32(20261224);
  const group = new THREE.Group();
  group.name = 'flower-scatter';
  const dummy = new THREE.Object3D();

  // Half of the scatter hugs the Base Camp corridor so the start sector reads
  // inhabited; the rest spreads over the whole map.
  const corridorPoint = (): { x: number; y: number } => {
    const s = Math.max(0, (track.startS ?? 0) - 100 + rng() * 1050);
    const pt = sampleAtDistance(track, s);
    const side = rng() < 0.5 ? -1 : 1;
    const lat = 88 + rng() * 240;
    return { x: pt.x + pt.nx * side * lat, y: pt.y + pt.ny * side * lat };
  };
  const canScatter = (px: number, py: number): number | null => {
    const cx = grid.worldToColX(px);
    const cy = grid.worldToColY(py);
    if (!grid.inBoundsCol(cx, cy)) return null;
    if (grid.getMaterial(cx, cy) !== MAT_GRASS) return null;
    if ((grid.flags[cy * grid.colsX + cx] & (FLAG_ROAD | FLAG_SHOULDER | FLAG_WALL)) !== 0) return null;
    if (grid.deckLevels[cy * grid.colsX + cx] > 0) return null;
    const h = grid.getHeightWu(cx, cy);
    for (const [ox, oy] of [[2, 0], [-2, 0], [0, 2], [0, -2]] as const) {
      const ncx = cx + ox;
      const ncy = cy + oy;
      if (grid.inBoundsCol(ncx, ncy) && Math.abs(grid.getHeightWu(ncx, ncy) - h) > 3.5) return null;
    }
    return h;
  };

  // Flowers: tiny coloured blocks over grass.
  const flowerAttempts = profile.tier === 'mobile-low' ? 900 : 2200;
  const flowerMatrices: THREE.Matrix4[] = [];
  const flowerColors: THREE.Color[] = [];
  for (let attempt = 0; attempt < flowerAttempts; attempt += 1) {
    const pt = rng() < 0.5 ? corridorPoint() : { x: 30 + rng() * (grid.worldWidth - 60), y: 30 + rng() * (grid.worldHeight - 60) };
    const h = canScatter(pt.x, pt.y);
    if (h === null) continue;
    const s = 0.8 + rng() * 0.7;
    dummy.position.set(toSceneX(pt.x), ROAD_Y + h * WORLD_SCALE + 0.16, toSceneZ(pt.y));
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    flowerMatrices.push(dummy.matrix.clone());
    flowerColors.push(new THREE.Color(FLOWER_COLORS[Math.floor(rng() * FLOWER_COLORS.length)]));
  }
  if (flowerMatrices.length > 0) {
    const geo = new THREE.BoxGeometry(0.34, 0.24, 0.34);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    const mesh = new THREE.InstancedMesh(geo, mat, flowerMatrices.length);
    flowerMatrices.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, flowerColors[i]);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // Tall grass tufts: narrow cones biased to the Base Camp corridor.
  const TUFT_COLORS = ['#65b32d', '#74c636', '#5da82a', '#7ccf3d'] as const;
  const tuftAttempts = profile.tier === 'mobile-low' ? 350 : 800;
  const tuftMatrices: THREE.Matrix4[] = [];
  const tuftColors: THREE.Color[] = [];
  // Tufts grow in clusters: pick a centre, then scatter a small group around it.
  let tuftPlaced = 0;
  let tuftGuard = 0;
  while (tuftPlaced < tuftAttempts && tuftGuard++ < 6000) {
    const centre = rng() < 0.65 ? corridorPoint() : { x: 30 + rng() * (grid.worldWidth - 60), y: 30 + rng() * (grid.worldHeight - 60) };
    const clusterCount = 3 + Math.floor(rng() * 3);
    for (let k = 0; k < clusterCount && tuftPlaced < tuftAttempts; k += 1) {
      const pt = { x: centre.x + (rng() - 0.5) * 36, y: centre.y + (rng() - 0.5) * 36 };
      const h = canScatter(pt.x, pt.y);
      if (h === null) continue;
      const s = 0.8 + rng() * 0.9;
      dummy.position.set(toSceneX(pt.x), ROAD_Y + h * WORLD_SCALE + 0.05, toSceneZ(pt.y));
      dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI, (rng() - 0.5) * 0.25);
      dummy.scale.set(s, s * (0.9 + rng() * 0.7), s);
      dummy.updateMatrix();
      tuftMatrices.push(dummy.matrix.clone());
      tuftColors.push(new THREE.Color(TUFT_COLORS[Math.floor(rng() * TUFT_COLORS.length)]));
      tuftPlaced += 1;
    }
  }
  if (tuftMatrices.length > 0) {
    const geo = createGrassTuftGeometry(0.22);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true });
    const mesh = new THREE.InstancedMesh(geo, mat, tuftMatrices.length);
    mesh.name = 'grass-tufts';
    tuftMatrices.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tuftColors[i]);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  return group.children.length > 0 ? group : null;
}

const RIBBON_OFFSETS = [-74, -56, -50, -17, -11, -6, 6, 11, 17, 50, 56, 74] as const;

/**
 * 16x16 pixel dirt texture (procedural, deterministic seed): pale dirt with
 * per-pixel value noise and occasional pebbles. Nearest filtering keeps the
 * pixels crisp at gameplay distance instead of the previous smooth gradient.
 */
function createDirtRoadTexture(): THREE.CanvasTexture {
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(1407);
  const base = new THREE.Color('#c8944f');
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const v = (rng() - 0.5) * 0.05;
      const c = base.clone().offsetHSL(0, 0, v);
      ctx.fillStyle = `#${c.getHexString()}`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  // Per-pixel noise only (max 5% value variation); no large dark spots.
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * One continuous ribbon mesh over the route road: smoothed centerline
 * heights at a small positive offset hide the per-column elevation steps
 * (segment banding) of the voxel road tops, while the voxel columns remain
 * underneath for shoulders, banks, and bridges. The Base Camp sector uses a
 * pixel dirt texture with darker tire-line vertex tint; the rest is asphalt.
 * UVs follow road length (one texture tile per 16wu in both axes).
 */
function createRoadRibbon(track: Track, grid: VoxelGrid): THREE.Mesh | null {
  const samples = track.samples;
  const n = samples.length;
  if (n < 2) return null;
  const closed = !track.sprint;
  const startS = track.startS ?? 0;
  const isCrownline = track.id === 'voxel-ascent';
  const dirtEndDist = isCrownline ? startS + 660 : -1;

  const rawH = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const s = samples[i];
    rawH[i] = grid.groundHeightForWorld(s.x, s.y, s.z ?? 0);
  }
  // Smooth heights along the route so the ribbon does not inherit column steps.
  const smoothH = new Float64Array(rawH);
  for (let pass = 0; pass < 2; pass += 1) {
    const next = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      let count = 0;
      for (let k = -2; k <= 2; k += 1) {
        const j = closed ? ((i + k) % n + n) % n : Math.min(n - 1, Math.max(0, i + k));
        sum += smoothH[j];
        count += 1;
      }
      next[i] = sum / count;
    }
    smoothH.set(next);
  }

  // Extend sprint ribbons past both end samples along their tangents so the
  // ribbon edge never cuts across the start grid or the runout.
  const rowSamples: Array<{ x: number; y: number; nx: number; ny: number; dist: number; h: number }> = [];
  if (!closed) {
    const first = samples[0];
    for (const back of [80, 40]) {
      rowSamples.push({ x: first.x - first.tx * back, y: first.y - first.ty * back, nx: first.nx, ny: first.ny, dist: -back, h: smoothH[0] });
    }
  }
  for (let i = 0; i < n; i += 1) {
    const s = samples[i];
    rowSamples.push({ x: s.x, y: s.y, nx: s.nx, ny: s.ny, dist: s.dist, h: smoothH[i] });
  }
  if (!closed) {
    const last = samples[n - 1];
    for (const fwd of [40, 80]) {
      rowSamples.push({ x: last.x + last.tx * fwd, y: last.y + last.ty * fwd, nx: last.nx, ny: last.ny, dist: last.dist + fwd, h: smoothH[n - 1] });
    }
  } else if (rowSamples.length > 0) {
    rowSamples.push({ ...rowSamples[0] });
  }

  const cols = RIBBON_OFFSETS.length;
  const rowCount = rowSamples.length;
  const positions = new Float32Array(rowCount * cols * 3);
  const colors = new Float32Array(rowCount * cols * 3);
  const uvs = new Float32Array(rowCount * cols * 2);
  const indices: number[] = [];
  let dirtIndexCount = 0;
  for (let row = 0; row < rowCount; row += 1) {
    const s = rowSamples[row];
    const tire = isCrownline;
    for (let c = 0; c < cols; c += 1) {
      const off = RIBBON_OFFSETS[c];
      const wx = s.x + s.nx * off;
      const wy = s.y + s.ny * off;
      const vi = (row * cols + c) * 3;
      // Vertex tint: tire lines darken the dirt texture; asphalt group ignores it.
      const absOff = Math.abs(off);
      // Tire tint lives only on the dedicated centre vertices (±11wu) so it
      // cannot smear into a wide soft band across neighbouring quads. No
      // geometric groove dip: dipped vertices tilted whole quad walls away
      // from the sun and produced the wide dark band.
      const isTire = tire && absOff === 11;
      const grooveDip = 0;
      positions[vi] = toSceneX(wx);
      positions[vi + 1] = ROAD_Y + (s.h + 0.5 - grooveDip) * WORLD_SCALE;
      positions[vi + 2] = toSceneZ(wy);
      const tint = isTire ? 0.56 : 1;
      colors[vi] = tint;
      colors[vi + 1] = isTire ? 0.47 : 1;
      colors[vi + 2] = isTire ? 0.36 : 1;
      const ui = (row * cols + c) * 2;
      uvs[ui] = (off + 74) / 16;
      uvs[ui + 1] = s.dist / 16;
      if (row > 0 && c > 0) {
        const a = (row - 1) * cols + (c - 1);
        const b = (row - 1) * cols + c;
        const d0 = row * cols + (c - 1);
        const e = row * cols + c;
        indices.push(a, b, d0, b, e, d0);
        if (s.dist <= dirtEndDist) dirtIndexCount += 6;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const dbgParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const dirtMat = new THREE.MeshStandardMaterial({
    map: dbgParams?.has('notex') ? null : createDirtRoadTexture(),
    vertexColors: !(dbgParams?.has('novc') ?? false),
    roughness: 1,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: '#5a646e',
    roughness: 1,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  let mesh: THREE.Mesh;
  if (isCrownline && dirtIndexCount > 0 && dirtIndexCount < indices.length) {
    geo.addGroup(0, dirtIndexCount, 0);
    geo.addGroup(dirtIndexCount, indices.length - dirtIndexCount, 1);
    mesh = new THREE.Mesh(geo, [dirtMat, asphaltMat]);
  } else if (isCrownline) {
    mesh = new THREE.Mesh(geo, dirtMat);
  } else {
    mesh = new THREE.Mesh(geo, asphaltMat);
  }
  mesh.name = 'road-ribbon';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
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
  course?: VoxelCourse,
): VoxelWorld3D {
  const root = new THREE.Group();
  root.name = 'voxel-world';

  const grid = existingGrid ?? voxelizeTrack(track);
  const sky = createVoxelSky();
  root.add(sky);

  const chunks = new ChunkMeshManager(
    grid,
    profile,
    baseCampTerraceChunkKeys(track, grid.chunksX, grid.chunksY),
  );
  // ?wireframe=1 renders terrain as wireframe for visual debugging.
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('wireframe')) {
    chunks.material.wireframe = true;
    chunks.material.needsUpdate = true;
  }
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('nofog')) {
    chunks.uniforms.uFogNear.value = 100000;
    chunks.uniforms.uFogFar.value = 100000;
  }
  root.add(chunks.group);
  const checkpointVisuals =
    gates && gates.length > 0
      ? createCheckpointGateGroup(grid, gates)
      : null;
  if (checkpointVisuals) root.add(checkpointVisuals.group);

  // Waterfall foam on world-sized grids (W7); builtin tracks skip it.
  const foamGroup = grid.colsX >= 2000 ? createWaterfallFoam(grid) : null;
  if (foamGroup) root.add(foamGroup);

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
  farTerrain.receiveShadow = true;
  root.add(farTerrain);
  const roadRibbon = createRoadRibbon(track, grid);
  if (roadRibbon) {
    // Debug: ?noribbon=1 hides the ribbon mesh for layer-isolation screenshots.
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('noribbon')) {
      roadRibbon.visible = false;
    }
    root.add(roadRibbon);
  }
  if (course) {
    root.add(createCourseLandmarks(course));
    const flowers = createFlowerScatter(grid, profile, track);
    if (flowers) root.add(flowers);
  }

  const debris = new VoxelDebrisPool(profile.maxActiveDebris);
  root.add(debris.mesh);

  let propsGroup = buildInstancedVoxelProps(grid, track);
  root.add(propsGroup);

  const tunnelGroup = createTunnelGroup(track);
  if (tunnelGroup) root.add(tunnelGroup);

  const racingLine = createForzaRacingLine(track, grid);
  root.add(racingLine.mesh);

  const cloudTexture = createCloudTexture(41);
  const clouds: THREE.Sprite[] = [];
  const noClouds = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('noclouds');
  const cloudCount = noClouds ? 0 : profile.tier === 'mobile-low' ? 16 : 28;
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
    cloud.userData.baseOpacity = 0.82;
    clouds.push(cloud);
    root.add(cloud);
  }

  const hemi = new THREE.HemisphereLight('#d7f1ff', '#6a7a52', 1.05);
  root.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1cf', 2.1);
  sun.position.set(60, 100, 40);
  sun.castShadow = profile.shadowMapEnabled;
  if (profile.shadowMapEnabled && profile.shadowMapSize > 0) {
    sun.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
    sun.shadow.camera.left = -110;
    sun.shadow.camera.right = 110;
    sun.shadow.camera.top = 110;
    sun.shadow.camera.bottom = -110;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 500;
    sun.shadow.bias = -0.0005;
    // Scene-unit normal offset sized to the 2wu terrain columns so terrace
    // risers do not acne under the shadow map.
    sun.shadow.normalBias = 0.4;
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
  const cloudRay = new THREE.Vector3();
  const cloudTo = new THREE.Vector3();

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

    chunks.uniforms.uTime.value = time;
    chunks.update(focus, camera);

    if (!reducedMotion) {
      for (const cloud of clouds) {
        const baseX = cloud.userData.baseX as number;
        const speed = cloud.userData.speed as number;
        cloud.position.x = baseX + ((time * speed) % 1200);
      }
    }
    // Fade clouds that loom between the camera and the ground: a sprite
    // passing close to the top-down camera (or crossing the view axis)
    // covers a huge screen area as a stepped cream block. Opacity fades
    // out when the cloud is near the camera relative to its own width, or
    // within the camera->focus corridor; distant clouds stay untouched.
    if (camera) {
      cloudRay.copy(focus).sub(camera.position);
      const rayLen = cloudRay.length();
      if (rayLen > 1e-4) {
        cloudRay.divideScalar(rayLen);
        for (const cloud of clouds) {
          cloudTo.copy(cloud.position).sub(camera.position);
          const dist = cloudTo.length();
          const proj = cloudTo.dot(cloudRay);
          let fade = 1;
          const nearFull = cloud.scale.x * 1.5;
          const nearGone = cloud.scale.x * 3.4;
          fade = Math.min(fade, Math.max(0, Math.min(1, (dist - nearFull) / (nearGone - nearFull))));
          if (proj > 0 && proj < 320) {
            const perp = Math.sqrt(Math.max(0, dist * dist - proj * proj));
            fade = Math.min(fade, Math.max(0, Math.min(1, (perp - 16) / 30)));
          }
          const material = cloud.material as THREE.SpriteMaterial;
          material.opacity = ((cloud.userData.baseOpacity as number) ?? 0.82) * fade;
        }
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
      // Stored base opacity; per-frame update() multiplies it by the
      // near-camera/corridor fade so weather never resurrects a looming cloud.
      cloud.userData.baseOpacity = 0.82 + 0.15 * r;
      material.opacity = cloud.userData.baseOpacity;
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
    if (tunnelGroup) {
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      tunnelGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
          disposedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const mat = mesh.material;
        if (mat && !Array.isArray(mat) && !disposedMats.has(mat)) {
          disposedMats.add(mat);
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

function createTunnelGroup(track: Track): THREE.Group | null {
  const runs: number[][] = [];
  let current: number[] = [];
  for (let i = 0; i < track.samples.length; i += 1) {
    if (track.samples[i].tunnel) {
      current.push(i);
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) runs.push(current);
  if (runs.length === 0) return null;

  const group = new THREE.Group();
  group.name = 'track-tunnels';

  // Dimensions in scene units (WORLD_SCALE = 0.25):
  // Road width ~36.25 scene units; ceiling at +13.5 scene units so driving
  // inside the tunnel stays clear of the roof structure.
  const halfSpan = (track.width * 0.5 + track.shoulder + 4) * WORLD_SCALE;
  const wallHeight = 13.5;
  const wallThick = 2.6;
  const roofThick = 2.8;
  const stepSamples = 6;
  const segLen = stepSamples * (track.length / track.samples.length) * WORLD_SCALE + 1.4;

  const wallGeo = new THREE.BoxGeometry(segLen, wallHeight, wallThick);
  const roofGeo = new THREE.BoxGeometry(segLen, roofThick, halfSpan * 2 + wallThick * 2);
  const hillCapGeo = new THREE.BoxGeometry(segLen * 0.95, 3.6, halfSpan * 1.7);
  const lightGeo = new THREE.BoxGeometry(segLen * 0.45, 0.35, 1.4);
  const portalPillarGeo = new THREE.BoxGeometry(2.6, wallHeight + 2.2, 3.2);
  const portalBeamGeo = new THREE.BoxGeometry(3.0, 2.8, halfSpan * 2 + wallThick * 2 + 2.4);

  const wallMat = new THREE.MeshLambertMaterial({ color: '#6b7075', flatShading: true });
  const roofMat = new THREE.MeshLambertMaterial({ color: '#52585e', flatShading: true });
  const hillMat = new THREE.MeshLambertMaterial({ color: '#4f8a42', flatShading: true });
  const portalMat = new THREE.MeshLambertMaterial({ color: '#c8c3b8', flatShading: true });
  const lightMat = new THREE.MeshBasicMaterial({ color: '#ffebb3' });

  for (const run of runs) {
    for (let k = 0; k < run.length; k += stepSamples) {
      const idx = run[Math.min(run.length - 1, k + Math.floor(stepSamples / 2))];
      const s = track.samples[idx];
      const baseY = ROAD_Y + (s.z ?? 0) * WORLD_SCALE;
      const yaw = -Math.atan2(s.ty, s.tx);

      const seg = new THREE.Group();
      seg.position.set(toSceneX(s.x), baseY, toSceneZ(s.y));
      seg.rotation.y = yaw;

      const leftWall = new THREE.Mesh(wallGeo, wallMat);
      leftWall.position.set(0, wallHeight * 0.5 - 1.0, -(halfSpan + wallThick * 0.5));
      seg.add(leftWall);

      const rightWall = new THREE.Mesh(wallGeo, wallMat);
      rightWall.position.set(0, wallHeight * 0.5 - 1.0, halfSpan + wallThick * 0.5);
      seg.add(rightWall);

      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.set(0, wallHeight + roofThick * 0.5 - 1.0, 0);
      seg.add(roof);

      const hillCap = new THREE.Mesh(hillCapGeo, hillMat);
      hillCap.position.set(0, wallHeight + roofThick + 0.7, 0);
      seg.add(hillCap);

      if ((k / stepSamples) % 2 === 0) {
        const lamp = new THREE.Mesh(lightGeo, lightMat);
        lamp.position.set(0, wallHeight - 1.15, 0);
        seg.add(lamp);
      }

      group.add(seg);
    }

    // Concrete portal frames at entry & exit
    for (const endIdx of [run[0], run[run.length - 1]]) {
      const s = track.samples[endIdx];
      const baseY = ROAD_Y + (s.z ?? 0) * WORLD_SCALE;
      const portal = new THREE.Group();
      portal.position.set(toSceneX(s.x), baseY, toSceneZ(s.y));
      portal.rotation.y = -Math.atan2(s.ty, s.tx);

      const leftPillar = new THREE.Mesh(portalPillarGeo, portalMat);
      leftPillar.position.set(0, (wallHeight + 2.2) * 0.5 - 1.0, -(halfSpan + wallThick * 0.5));
      portal.add(leftPillar);

      const rightPillar = new THREE.Mesh(portalPillarGeo, portalMat);
      rightPillar.position.set(0, (wallHeight + 2.2) * 0.5 - 1.0, halfSpan + wallThick * 0.5);
      portal.add(rightPillar);

      const beam = new THREE.Mesh(portalBeamGeo, portalMat);
      beam.position.set(0, wallHeight + 0.6, 0);
      portal.add(beam);

      group.add(portal);
    }
  }

  return group;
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

  const gates = gatesOverride ?? [];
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
