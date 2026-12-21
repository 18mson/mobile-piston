import * as THREE from 'three';
import type { SurfaceZone, Track } from '../types';
import { curvatureAt } from '../track/geometry';

const COASTLINE: { x: number; y: number }[] = [
  { x: 0, y: 505 },
  { x: 110, y: 455 },
  { x: 250, y: 482 },
  { x: 360, y: 420 },
  { x: 520, y: 444 },
  { x: 660, y: 392 },
  { x: 820, y: 428 },
  { x: 980, y: 382 },
  { x: 1140, y: 432 },
  { x: 1300, y: 394 },
  { x: 1460, y: 462 },
  { x: 1640, y: 414 },
  { x: 1810, y: 458 },
  { x: 1980, y: 522 },
  { x: 2110, y: 596 },
  { x: 2240, y: 650 },
  { x: 2400, y: 690 },
  { x: 2400, y: 0 },
  { x: 0, y: 0 },
];
import { createForzaRacingLine } from './racingLineMesh';
import type { DrivingLineMode } from '../racingLine';
import type { CarSpec } from '../types';
import type { TireSpec } from '../data/tires';
import type { CameraMode } from './cameraRig';
import { mulberry32, hash2d } from '../utils';
import {
  POND,
  ROAD_Y,
  TERRAIN_Y,
  WORLD_SCALE,
  coastYAt,
  smoothstep,
  terrainHeightAt,
  toSceneX,
  toSceneZ,
} from './constants';
import {
  createAsphaltTexture,
  createBarkPixelTexture,
  createBoostTexture,
  createCheckerTexture,
  createCloudTexture,
  createCurbTexture,
  createDirtTexture,
  createFoliagePixelTexture,
  createGridTexture,
  createGuardrailPixelTexture,
  createRockPixelTexture,
  createShoulderTexture,
  createStartBannerTexture,
  createTerrainDetailTexture,
  createWaterTexture,
  createWoodPlankPixelTexture,
} from './textures';
import { OUTLINE_COLOR, addOutline, getToonRamp } from './cars/primitives';

let sharedOutlineMat: THREE.MeshBasicMaterial | null = null;
function getOutlineMat(): THREE.MeshBasicMaterial {
  if (!sharedOutlineMat) {
    sharedOutlineMat = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide });
  }
  return sharedOutlineMat;
}

function toonMat(params: THREE.MeshToonMaterialParameters): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({
    gradientMap: getToonRamp(),
    ...params,
  });
}

function addInstancedOutline(
  group: THREE.Group,
  sourceGeo: THREE.BufferGeometry,
  sourceMesh: THREE.InstancedMesh,
  thickness = 0.055,
): void {
  if (sourceMesh.count === 0) return;
  const outGeo = sourceGeo.clone();
  if (!outGeo.attributes.normal) outGeo.computeVertexNormals();
  const pos = outGeo.attributes.position;
  const norm = outGeo.attributes.normal;
  if (pos && norm) {
    for (let i = 0; i < pos.count; i += 1) {
      pos.setXYZ(
        i,
        pos.getX(i) + norm.getX(i) * thickness,
        pos.getY(i) + norm.getY(i) * thickness,
        pos.getZ(i) + norm.getZ(i) * thickness,
      );
    }
    pos.needsUpdate = true;
  }
  const outline = new THREE.InstancedMesh(outGeo, getOutlineMat(), sourceMesh.count);
  outline.instanceMatrix.copy(sourceMesh.instanceMatrix);
  outline.instanceMatrix.needsUpdate = true;
  group.add(outline);
}

const COAST = COASTLINE.slice(0, 17);

interface TerrainPlacement {
  x: number;
  y: number;
  height: number;
  trackDistance: number;
  kind: string;
}

export interface World3D {
  root: THREE.Group;
  sun: THREE.DirectionalLight;
  getSunLight: () => { dir: THREE.Vector3; strength: number };
  update: (time: number, dt: number, focus: THREE.Vector3, reducedMotion: boolean, camera?: THREE.Camera) => void;
  /** rain intensity and road wetness, both 0..1: darkens the sky/lights/clouds and wets the road */
  setWeather: (rain: number, wetness: number) => void;
  /** updates the dynamic racing line shader uniforms based on player position, speed, and camera */
  updateRacingLine: (
    playerX: number,
    playerY: number,
    playerAngle: number,
    playerSpeed: number,
    cameraMode: CameraMode,
    visible: boolean,
  ) => void;
  setRacingLineConfig: (spec: CarSpec, tire: TireSpec, wetness: number) => void;
  setRacingLineMode: (mode: DrivingLineMode) => void;
  dispose?: () => void;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function color(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

function createSky(): THREE.Mesh {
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
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 16), material);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

function buildTerrain(track: Track): THREE.Mesh {
  const width = Math.round((162 * track.worldWidth) / 2400);
  const depth = Math.round((110 * track.worldHeight) / 1600);
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const stepX = track.worldWidth / width;
  const stepY = track.worldHeight / depth;

  const grassA = color('#2d6b40');
  const grassB = color('#3d8449');
  const grassC = color('#5a9d51');
  const sand = color('#d3b16d');
  const rock = color('#6b7270');
  const pond = color('#1a4d5c');
  const sea = color('#0c3f55');
  const teaFlat = color('#4f8f3f');
  const teaA = color('#2f7a3a');
  const teaB = color('#3d8d44');
  const teaDark = color('#1f5a35');
  const swampA = color('#3c6a37');
  const swampB = color('#50763a');
  const swampDark = color('#2a4d2e');
  const mudPatch = color('#6a5a3a');
  const pineA = color('#2b5a3b');
  const pineB = color('#38683f');
  const pineDark = color('#1c4230');
  const autumn = color('#9a5a2c');
  const autumnRed = color('#8c3d28');

  for (let iy = 0; iy <= depth; iy += 1) {
    const wy = iy * stepY;
    for (let ix = 0; ix <= width; ix += 1) {
      const wx = ix * stepX;
      const info = terrainHeightAt(track, COAST, wx, wy);
      positions.push(toSceneX(wx), info.height, toSceneZ(wy));
      uvs.push(wx / 42, wy / 42);
      let c = grassA;
      if (info.kind === 'sea') c = sea;
      else if (info.kind === 'pond') c = pond;
      else if (info.kind === 'sand') c = sand;
      else if (info.kind === 'rock') c = rock;
      else {
        const value = hash2d(ix, iy, 31);
        const patch = Math.sin(wx * 0.005) * Math.cos(wy * 0.007 + 0.6);
        if (track.theme === 'wetland') {
          // jungle floor: mossy greens with muddy patches and dark undergrowth
          const swampPatch = Math.sin(wx * 0.011 + 1.3) * Math.cos(wy * 0.009 - 0.4);
          c = swampPatch > 0.45 ? mudPatch : swampPatch < -0.25 ? swampDark : value > 0.6 ? swampB : swampA;
          if (value > 0.9) c = swampDark;
        } else if (track.theme === 'mountain') {
          // conifer forest floor with patches of autumn leaves
          const leaves = Math.sin(wx * 0.013 + 0.7) * Math.cos(wy * 0.011 + 2.1);
          c = value > 0.62 ? pineB : pineA;
          if (leaves > 0.42) c = value > 0.5 ? autumn : autumnRed;
          if (value > 0.9) c = pineDark;
        } else if (track.theme === 'highland') {
          // contour-line terraces, like tea / coffee plantation steps on a hillside
          const band = Math.floor(info.height * 1.6) % 2 === 0;
          c = info.height < 2.4 ? teaFlat : band ? teaA : teaB;
          if (value > 0.82) c = teaDark;
        } else {
          c = patch > 0.38 ? grassC : patch < -0.3 ? grassA : value > 0.62 ? grassB : grassA;
        }
      }
      const shade = 0.86 + hash2d(ix, iy, 47) * 0.27;
      colors.push(c.r * shade, c.g * shade, c.b * shade);
    }
  }

  const row = width + 1;
  for (let iy = 0; iy < depth; iy += 1) {
    for (let ix = 0; ix < width; ix += 1) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material = toonMat({
    vertexColors: true,
    map: createTerrainDetailTexture(),
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

function ribbonLateral(track: Track, i: number, nominalLateral: number): { latPos: number; latNeg: number } {
  const count = track.samples.length;
  const open = Boolean(track.sprint);
  const prev = track.samples[open ? Math.max(0, i - 2) : (i - 2 + count) % count];
  const next = track.samples[open ? Math.min(count - 1, i + 2) : (i + 2) % count];
  const cross = prev.tx * next.ty - prev.ty * next.tx;
  const dotVal = Math.max(-1, Math.min(1, prev.tx * next.tx + prev.ty * next.ty));
  const dTheta = Math.abs(Math.atan2(cross, dotVal));
  const ds = Math.max(0.1, open ? next.dist - prev.dist : (next.dist - prev.dist + track.length) % track.length);
  const localR = dTheta > 0.001 ? (ds / dTheta) * WORLD_SCALE : 9999;

  // Only clamp when the inner edge would cross past the curve center (prevents bowtie flip without shrinking hairpins)
  const maxInner = Math.max(3.0, localR * 0.98);
  return {
    latPos: cross > 0 ? Math.min(nominalLateral, maxInner) : nominalLateral,
    latNeg: cross < 0 ? Math.min(nominalLateral, maxInner) : nominalLateral,
  };
}

function createRibbon(
  track: Track,
  halfWidth: number,
  y: number,
  material: THREE.Material,
  closeLoop = !track.sprint,
): THREE.Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const count = track.samples.length;
  const nominalLateral = halfWidth * WORLD_SCALE;

  for (let i = 0; i < count; i += 1) {
    const sample = track.samples[i];
    const { latPos, latNeg } = ribbonLateral(track, i, nominalLateral);

    const x = toSceneX(sample.x);
    const z = toSceneZ(sample.y);
    const nx = sample.nx;
    const nz = sample.ny;

    positions.push(x + nx * latPos, y, z + nz * latPos);
    positions.push(x - nx * latNeg, y, z - nz * latNeg);

    // Upward normals for perfectly clean, artifact-free lighting on all corners
    normals.push(0, 1, 0, 0, 1, 0);

    const u = (sample.dist * WORLD_SCALE) / 9;
    uvs.push(0, u, 1, u);

    if (i < count - 1 || closeLoop) {
      const nextIdx = (i + 1) % count;
      const a = i * 2;
      const b = a + 1;
      const c = nextIdx * 2;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function addRoad(group: THREE.Group, track: Track): void {
  const shoulderTexture = createShoulderTexture();
  const asphaltTexture = createAsphaltTexture();
  const shoulder = createRibbon(
    track,
    track.width / 2 + track.shoulder,
    ROAD_Y - 0.06,
    toonMat({ map: shoulderTexture, color: '#ffffff', side: THREE.DoubleSide }),
  );
  shoulder.name = 'shoulder';
  group.add(shoulder);

  const asphalt = createRibbon(
    track,
    track.width / 2,
    ROAD_Y,
    toonMat({ map: asphaltTexture, color: '#ffffff', side: THREE.DoubleSide }),
  );
  asphalt.name = 'asphalt';
  group.add(asphalt);

  const curbTexture = createCurbTexture();
  for (const side of [1, -1]) {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const count = track.samples.length;
    for (let i = 0; i < count; i += 1) {
      const sample = track.samples[i];
      const centerX = toSceneX(sample.x);
      const centerZ = toSceneZ(sample.y);
      const nx = sample.nx;
      const nz = sample.ny;
      const { latPos, latNeg } = ribbonLateral(track, i, (track.width / 2) * WORLD_SCALE);
      const edge = (side > 0 ? latPos : latNeg) * side;
      const width = 0.55;
      positions.push(centerX + nx * (edge - width * side), ROAD_Y + 0.02, centerZ + nz * (edge - width * side));
      positions.push(centerX + nx * (edge + width * side), ROAD_Y + 0.02, centerZ + nz * (edge + width * side));
      normals.push(0, 1, 0, 0, 1, 0);
      const u = (sample.dist * WORLD_SCALE) / 3;
      uvs.push(0, u, 1, u);
      if (track.sprint && i === count - 1) continue;
      const next = (i + 1) % count;
      indices.push(i * 2, next * 2, i * 2 + 1, i * 2 + 1, next * 2, next * 2 + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    const curb = new THREE.Mesh(
      geometry,
      toonMat({ map: curbTexture, color: '#ffffff', side: THREE.DoubleSide }),
    );
    curb.receiveShadow = true;
    group.add(curb);
  }

  const start = sampleAt(track, track.startS ?? 0);
  const startGroup = new THREE.Group();
  const heading = Math.atan2(start.tx, start.ty);
  startGroup.position.set(toSceneX(start.x), ROAD_Y + 0.035, toSceneZ(start.y));
  startGroup.rotation.y = heading;
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(track.width * WORLD_SCALE, 3.2),
    toonMat({ map: createGridTexture(), color: '#ffffff' }),
  );
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.01;
  line.receiveShadow = true;
  startGroup.add(line);
  group.add(startGroup);

  const gridMaterial = new THREE.MeshBasicMaterial({ color: '#d9d0b6' });
  for (const slot of track.gridSlots) {
    const sample = sampleAt(track, (track.startS ?? 0) + slot.distance);
    const cx = toSceneX(sample.x) + sample.nx * slot.lateral * WORLD_SCALE;
    const cz = toSceneZ(sample.y) + sample.ny * slot.lateral * WORLD_SCALE;
    const slotGroup = new THREE.Group();
    slotGroup.position.set(cx, ROAD_Y + 0.04, cz);
    slotGroup.rotation.y = Math.atan2(sample.tx, sample.ty);
    for (const side of [-1, 1]) {
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 2.4), gridMaterial);
      mark.position.set(side * 1.1, 0, 0);
      slotGroup.add(mark);
    }
    group.add(slotGroup);
  }

  for (const pad of track.boostPads) {
    const sample = sampleAt(track, pad.distance);
    const padGroup = new THREE.Group();
    padGroup.position.set(
      toSceneX(sample.x) + sample.nx * pad.lateral * WORLD_SCALE,
      ROAD_Y + 0.045,
      toSceneZ(sample.y) + sample.ny * pad.lateral * WORLD_SCALE,
    );
    padGroup.rotation.y = Math.atan2(sample.tx, sample.ty);
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(pad.length * WORLD_SCALE, 12.0),
      new THREE.MeshBasicMaterial({
        map: createBoostTexture(),
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    decal.rotation.x = -Math.PI / 2;
    decal.rotation.z = -Math.PI / 2; // Orient chevrons pointing forward along road direction (heading)
    padGroup.add(decal);
    group.add(padGroup);
  }
}

/** A strip of road between two distances (width tapers in at both ends so dirt "creeps" onto the asphalt). */
function createSurfaceRibbon(
  track: Track,
  start: number,
  length: number,
  halfWidth: number,
  y: number,
  material: THREE.Material,
  taperLength = 40,
): THREE.Mesh {
  const step = track.length / track.samples.length;
  const count = Math.max(2, Math.ceil(length / step));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let k = 0; k <= count; k += 1) {
    const along = Math.min(length, k * step);
    const point = sampleAt(track, start + along);
    const edge = Math.min(along, length - along) / taperLength;
    const grow = Math.min(1, Math.max(0, edge));
    const w = halfWidth * WORLD_SCALE * (0.3 + 0.7 * grow);
    const x = toSceneX(point.x);
    const z = toSceneZ(point.y);
    positions.push(x + point.nx * w, y, z + point.ny * w, x - point.nx * w, y, z - point.ny * w);
    normals.push(0, 1, 0, 0, 1, 0);
    const v = ((start + along) * WORLD_SCALE) / 6;
    uvs.push(0, v, 1, v);
    if (k < count) {
      const a = k * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

/** Irregular puddle outline (a noisy ellipse in local XZ around center) turned into a flat fan on the road. */
function createPuddleMesh(
  track: Track,
  zone: SurfaceZone,
  cx: number,
  cz: number,
  y: number,
  scale: number,
  material: THREE.Material,
  seed: number,
): THREE.Mesh {
  const segments = 30;
  const midS = zone.start + zone.length / 2;
  const positions: number[] = [];
  const indices: number[] = [];
  const toScene = (s: number, lateral: number): [number, number] => {
    const p = sampleAt(track, s);
    return [toSceneX(p.x + p.nx * lateral) - cx, toSceneZ(p.y + p.ny * lateral) - cz];
  };
  positions.push(0, y, 0);
  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    const wobble = 1 + 0.1 * Math.sin(3 * a + seed) + 0.07 * Math.sin(5 * a + seed * 2.3) + 0.04 * Math.sin(9 * a + seed);
    const [x, z] = toScene(
      midS + Math.cos(a) * (zone.length / 2) * wobble * scale,
      zone.lateral + Math.sin(a) * zone.halfWidth * wobble * scale,
    );
    positions.push(x, y, z);
  }
  for (let i = 0; i < segments; i += 1) {
    indices.push(0, 1 + i, 1 + ((i + 1) % segments));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

/** Dirt sections and puddles drawn over the asphalt. Returns puddle shimmer materials and scalable puddle groups. */
function addSurfaces(
  group: THREE.Group,
  track: Track,
): { shimmer: THREE.MeshBasicMaterial[]; puddles: THREE.Group[] } {
  const shimmer: THREE.MeshBasicMaterial[] = [];
  const puddles: THREE.Group[] = [];
  const zones = track.surfaces ?? [];
  if (zones.length === 0) return { shimmer, puddles };

  const dirtMaterial = toonMat({
    map: createDirtTexture(),
    color: '#ffffff',
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const dirtHalfWidth = track.width / 2 + track.shoulder * 0.45;
  zones.forEach((zone) => {
    if (zone.kind !== 'dirt') return;
    const dirt = createSurfaceRibbon(track, zone.start, zone.length, dirtHalfWidth, ROAD_Y + 0.03, dirtMaterial);
    dirt.name = 'dirt';
    group.add(dirt);
  });

  const rimMaterial = new THREE.MeshBasicMaterial({
    color: '#3b2d1f',
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const waterMaterial = new THREE.MeshBasicMaterial({
    color: '#4f8798',
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  let index = 0;
  for (const zone of zones) {
    if (zone.kind !== 'puddle') continue;
    index += 1;
    const seed = index * 1.7;
    const midS = zone.start + zone.length / 2;
    const midPt = sampleAt(track, midS);
    const cx = toSceneX(midPt.x + midPt.nx * zone.lateral);
    const cz = toSceneZ(midPt.y + midPt.ny * zone.lateral);

    const puddleGroup = new THREE.Group();
    puddleGroup.position.set(cx, 0, cz);
    puddleGroup.scale.set(0.42, 1, 0.42);

    const rim = createPuddleMesh(track, zone, cx, cz, ROAD_Y + 0.05, 1.1, rimMaterial, seed);
    rim.renderOrder = 2;
    puddleGroup.add(rim);
    const water = createPuddleMesh(track, zone, cx, cz, ROAD_Y + 0.06, 1, waterMaterial, seed);
    water.renderOrder = 3;
    puddleGroup.add(water);
    const shine = new THREE.MeshBasicMaterial({
      color: '#d3f1f6',
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    const highlight = createPuddleMesh(track, zone, cx, cz, ROAD_Y + 0.07, 0.5, shine, seed + 4);
    highlight.renderOrder = 4;
    highlight.position.x += 0.12;
    highlight.position.z -= 0.1;
    puddleGroup.add(highlight);

    group.add(puddleGroup);
    shimmer.push(shine);
    puddles.push(puddleGroup);
  }
  return { shimmer, puddles };
}

function sampleAt(track: Track, distance: number) {
  const length = track.samples.length;
  const step = track.length / length;
  if (track.sprint) {
    // open road: clamp instead of wrapping
    const maxS = (length - 1) * step;
    const d = Math.min(maxS, Math.max(0, distance));
    const idx = Math.min(length - 2, Math.floor(d / step));
    const a = track.samples[idx];
    const b = track.samples[idx + 1];
    const t = (d - a.dist) / step;
    const tx = a.tx + (b.tx - a.tx) * t;
    const ty = a.ty + (b.ty - a.ty) * t;
    const mag = Math.hypot(tx, ty) || 1;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      tx: tx / mag,
      ty: ty / mag,
      nx: -ty / mag,
      ny: tx / mag,
    };
  }
  let normalized = ((distance % track.length) + track.length) % track.length;
  if (normalized >= track.length) normalized -= track.length;
  const index = Math.floor(normalized / step) % length;
  const next = (index + 1) % length;
  const t = (normalized - track.samples[index].dist) / step;
  const a = track.samples[index];
  const b = track.samples[next];
  const tx = a.tx + (b.tx - a.tx) * t;
  const ty = a.ty + (b.ty - a.ty) * t;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    tx,
    ty,
    nx: -ty,
    ny: tx,
  };
}

function createWater(track: Track, group: THREE.Group): { texture: THREE.Texture; mesh: THREE.Mesh } {
  if (track.theme === 'highland' || track.theme === 'wetland' || track.theme === 'mountain') {
    // no sea or pond inland; keep a harmless placeholder so the update loop stays the same
    return { texture: new THREE.Texture(), mesh: new THREE.Mesh() };
  }
  const texture = createWaterTexture();
  const material = toonMat({ map: texture, color: '#c9f3ef' });
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(2400, 1600), material);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = 0.38;
  ocean.receiveShadow = true;
  group.add(ocean);

  const pondTexture = createWaterTexture();
  pondTexture.repeat.set(2, 2);
  const pond = new THREE.Mesh(
    new THREE.CircleGeometry(1, 32),
    toonMat({ map: pondTexture, color: '#d9f7ef' }),
  );
  pond.rotation.x = -Math.PI / 2;
  pond.scale.set(POND.rx * WORLD_SCALE, POND.ry * WORLD_SCALE, 1);
  pond.position.set(toSceneX(POND.x), 0.52, toSceneZ(POND.y));
  pond.receiveShadow = true;
  group.add(pond);

  return { texture, mesh: ocean };
}

function createGrassTexture(): THREE.CanvasTexture {
  // Chunky 24x24 pixel-art grass tuft sprite
  const size = 24;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);
  const rng = mulberry32(514);
  const colors = ['#2b6b3c', '#3f8547', '#5b9b50', '#7fb85f'];
  for (let i = 0; i < 12; i += 1) {
    const x = 2 + Math.floor(rng() * (size - 5));
    const base = size - 2;
    const height = 5 + Math.floor(rng() * 14);
    ctx.fillStyle = '#193524';
    ctx.fillRect(x, base - height + 1, 2, height);
    ctx.fillStyle = colors[Math.floor(rng() * colors.length)];
    ctx.fillRect(x, base - height, 2, height - 1);
    if (rng() > 0.78) {
      ctx.fillStyle = rng() > 0.5 ? '#f1d777' : '#f7e8c8';
      ctx.fillRect(x, base - height - 1, 2, 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

function createGrassCrossGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let blade = 0; blade < 3; blade += 1) {
    const angle = (blade / 3) * Math.PI;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const start = positions.length / 3;
    const width = 1.05;
    const height = 1.25;
    const corners = [
      [-width / 2, 0],
      [width / 2, 0],
      [width / 2, height],
      [-width / 2, height],
    ];
    for (const [x, h] of corners) {
      positions.push(x * cos, h, x * sin);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createPalmGeometries(): { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry } {
  const trunk = new THREE.CylinderGeometry(0.1, 0.2, 3.1, 5, 1);
  trunk.translate(0, 1.55, 0);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const leafCount = 7;
  for (let i = 0; i < leafCount; i += 1) {
    const angle = (i / leafCount) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const start = positions.length / 3;
    const baseWidth = 0.26;
    const tip = 2.5 + (i % 3) * 0.24;
    const droop = -0.38 - (i % 2) * 0.26;
    const vertices = [
      [0, -0.05, -baseWidth],
      [0, -0.05, baseWidth],
      [tip * 0.65, droop * 0.55, 0.28],
      [tip, droop, 0],
    ];
    for (const [x, y, z] of vertices) {
      positions.push(x * cos - z * sin, y + 3.05, x * sin + z * cos);
    }
    uvs.push(0, 0, 0, 1, 0.65, 1, 1, 0.5);
    indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  crown.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  crown.setIndex(indices);
  crown.computeVertexNormals();
  return { trunk, crown };
}

function buildBroadleafTrees(group: THREE.Group, locations: TerrainPlacement[], seed: number, baseColor = '#3e8b47'): void {
  const trunk = new THREE.CylinderGeometry(0.13, 0.24, 2.6, 5);
  trunk.translate(0, 1.3, 0);
  const canopy = new THREE.IcosahedronGeometry(1, 0);
  canopy.scale(2.0, 1.55, 2.0);
  canopy.translate(0, 3.7, 0);
  const trunkMaterial = toonMat({ color: '#6a4b33', map: createBarkPixelTexture() });
  const canopyMaterial = toonMat({ color: '#ffffff', map: createFoliagePixelTexture() });
  const trunks = new THREE.InstancedMesh(trunk, trunkMaterial, locations.length);
  const canopies = new THREE.InstancedMesh(canopy, canopyMaterial, locations.length);
  const dummy = new THREE.Object3D();
  const rng = mulberry32(seed);
  const base = new THREE.Color(baseColor);
  locations.forEach((place, index) => {
    const scale = 0.8 + rng() * 0.85;
    dummy.position.set(toSceneX(place.x), place.height, toSceneZ(place.y));
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale * (0.8 + rng() * 0.5), scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(index, dummy.matrix);
    canopies.setMatrixAt(index, dummy.matrix);
    canopies.setColorAt(index, base.clone().offsetHSL((rng() - 0.5) * 0.04, (rng() - 0.5) * 0.1, (rng() - 0.5) * 0.1));
  });
  trunks.castShadow = true;
  canopies.castShadow = true;
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  group.add(trunks, canopies);
  addInstancedOutline(group, trunk, trunks, 0.045);
  addInstancedOutline(group, canopy, canopies, 0.08);
}

function buildPalms(group: THREE.Group, track: Track, locations: TerrainPlacement[]): void {
  const { trunk, crown } = createPalmGeometries();
  const trunkMaterial = toonMat({ color: '#795437', map: createBarkPixelTexture() });
  const crownMaterial = toonMat({
    color: '#57a84e',
    map: createFoliagePixelTexture(),
    side: THREE.DoubleSide,
  });
  const trunks = new THREE.InstancedMesh(trunk, trunkMaterial, locations.length);
  const crowns = new THREE.InstancedMesh(crown, crownMaterial, locations.length);
  const dummy = new THREE.Object3D();
  const rng = mulberry32(7101 + track.samples.length);
  locations.forEach((location, index) => {
    const scale = 0.8 + rng() * 0.75;
    dummy.position.set(toSceneX(location.x), location.height, toSceneZ(location.y));
    dummy.rotation.set(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(index, dummy.matrix);
    crowns.setMatrixAt(index, dummy.matrix);
  });
  trunks.castShadow = true;
  crowns.castShadow = true;
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  group.add(trunks, crowns);
  addInstancedOutline(group, trunk, trunks, 0.045);
}

function buildBushes(
  group: THREE.Group,
  locations: TerrainPlacement[],
  seed: number,
  geometry: THREE.BufferGeometry,
  baseColor: string,
  map?: THREE.Texture,
): void {
  const material = toonMat({ color: '#ffffff', map });
  const mesh = new THREE.InstancedMesh(geometry, material, locations.length);
  const dummy = new THREE.Object3D();
  const rng = mulberry32(seed);
  const base = new THREE.Color(baseColor);
  locations.forEach((location, index) => {
    const scale = 0.45 + rng() * 1.15;
    dummy.position.set(toSceneX(location.x), location.height + scale * 0.32, toSceneZ(location.y));
    dummy.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.2);
    dummy.scale.set(scale * (0.8 + rng() * 0.6), scale * (0.65 + rng() * 0.45), scale * (0.8 + rng() * 0.6));
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    const tint = base.clone().offsetHSL((rng() - 0.5) * 0.04, (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.12);
    mesh.setColorAt(index, tint);
  });
  mesh.receiveShadow = true;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  group.add(mesh);
  addInstancedOutline(group, geometry, mesh, 0.055);
}

function createHut(worldX: number, worldY: number, height: number, rotation: number): THREE.Group {
  const hut = new THREE.Group();
  const woodTex = createWoodPlankPixelTexture();
  const wallMaterial = toonMat({ color: '#9a6d43', map: woodTex });
  const roofMaterial = toonMat({ color: '#6d4830', map: woodTex });
  const trimMaterial = toonMat({ color: '#d9b06d' });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.4, 3.6), wallMaterial);
  walls.position.y = 1.2;
  walls.castShadow = true;
  walls.receiveShadow = true;
  addOutline(walls, getOutlineMat(), 0.06);
  hut.add(walls);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.5, 1.8, 4), roofMaterial);
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 3.3;
  roof.castShadow = true;
  addOutline(roof, getOutlineMat(), 0.06);
  hut.add(roof);
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.8, 0.12), trimMaterial);
  door.position.set(0.6, 0.7, 1.83);
  hut.add(door);
  lutWindows(hut, trimMaterial);
  hut.position.set(toSceneX(worldX), height, toSceneZ(worldY));
  hut.rotation.y = rotation;
  return hut;
}

function lutWindows(group: THREE.Group, material: THREE.Material): void {
  const window = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.12), material);
  window.position.set(-1.2, 1.4, 1.83);
  group.add(window);
  const window2 = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.12), material);
  window2.position.set(2.34, 1.4, 0);
  window2.rotation.y = Math.PI / 2;
  group.add(window2);
}

function createLighthouse(worldX: number, worldY: number, height: number): THREE.Group {
  const group = new THREE.Group();
  const white = toonMat({ color: '#e4ddc5' });
  const red = toonMat({ color: '#c84d38' });
  const dark = toonMat({ color: '#2a3337' });
  for (let i = 0; i < 5; i += 1) {
    const segment = new THREE.Mesh(new THREE.CylinderGeometry(1.5 - i * 0.14, 1.7 - i * 0.14, 2.6, 8), i % 2 === 0 ? white : red);
    segment.position.y = 1.3 + i * 2.6;
    segment.castShadow = true;
    addOutline(segment, getOutlineMat(), 0.06);
    group.add(segment);
  }
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 1.4, 8), dark);
  lantern.position.y = 14.1;
  lantern.castShadow = true;
  group.add(lantern);
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.65, 6, 4), new THREE.MeshBasicMaterial({ color: '#ffe8a2' }));
  light.position.y = 14.1;
  group.add(light);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.6, 8), red);
  roof.position.y = 15.6;
  addOutline(roof, getOutlineMat(), 0.06);
  group.add(roof);
  group.position.set(toSceneX(worldX), height, toSceneZ(worldY));
  return group;
}

function createStartTowers(
  track: Track,
  atDistance = track.startS ?? 0,
  title = track.name,
  caption?: string,
): THREE.Group {
  const group = new THREE.Group();
  const start = sampleAt(track, atDistance);
  const material = toonMat({ color: '#f0dfb7' });
  const orange = toonMat({ color: '#e76239' });
  const dark = toonMat({ color: '#253238' });
  const half = (track.width / 2 + 8) * WORLD_SCALE;
  const y = ROAD_Y - 0.1;
  for (const side of [-1, 1]) {
    const tower = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.0, 8.2, 1.0), material);
    base.position.y = 4.1;
    base.castShadow = true;
    tower.add(base);
    for (let i = 0; i < 3; i += 1) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.03, 0.18, 1.03), orange);
      stripe.position.y = 0.7 + i * 2.4;
      tower.add(stripe);
    }
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.32, 1.35), orange);
    cap.position.y = 8.35;
    tower.add(cap);
    tower.position.set(
      toSceneX(start.x) + start.nx * half * side,
      y,
      toSceneZ(start.y) + start.ny * half * side,
    );
    tower.rotation.y = Math.atan2(start.tx, start.ty);
    group.add(tower);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2, 0.35, 0.4), dark);
  beam.position.set(toSceneX(start.x), y + 8.4, toSceneZ(start.y));
  beam.rotation.y = Math.atan2(start.tx, start.ty);
  group.add(beam);
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 1.75, 2.3),
    new THREE.MeshBasicMaterial({ map: createStartBannerTexture(title, caption ?? (track.sprint ? 'SPRINT / 8 MOBIL' : undefined)), side: THREE.DoubleSide }),
  );
  banner.position.set(toSceneX(start.x), y + 7.35, toSceneZ(start.y));
  banner.rotation.y = Math.atan2(-start.tx, -start.ty);
  group.add(banner);
  return group;
}

function createFlag(angle: number): THREE.Group {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.08, 4.2, 4),
    toonMat({ color: '#59462e' }),
  );
  pole.position.y = 2.1;
  group.add(pole);
  for (let i = 0; i < 2; i += 1) {
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(1.8, 0.8),
      toonMat({
        color: i === 0 ? '#ef8a3b' : '#f3e5c8',
        side: THREE.DoubleSide,
      }),
    );
    flag.position.set(0.9, 3.4 - i * 0.9, 0);
    group.add(flag);
  }
  group.rotation.y = angle;
  return group;
}

function createBoat(x: number, z: number, scale: number, angle: number): THREE.Group {
  const boat = new THREE.Group();
  const hull = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 0.55, 1.5),
    toonMat({ color: '#d8c49b' }),
  );
  hull.position.y = 0.15;
  addOutline(hull, getOutlineMat(), 0.05);
  boat.add(hull);
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.3, 0.8, 1.0),
    toonMat({ color: '#9d7148' }),
  );
  cabin.position.set(-0.5, 0.75, 0);
  addOutline(cabin, getOutlineMat(), 0.05);
  boat.add(cabin);
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, 2.6, 4),
    toonMat({ color: '#5c432b' }),
  );
  mast.position.set(1.2, 1.4, 0);
  boat.add(mast);
  const sail = new THREE.Mesh(
    new THREE.PlaneGeometry(1.8, 2.0),
    toonMat({ color: '#f3e5c8', side: THREE.DoubleSide }),
  );
  sail.position.set(1.9, 2.2, 0);
  boat.add(sail);
  boat.position.set(toSceneX(x), 0.45, toSceneZ(z));
  boat.rotation.y = angle;
  boat.scale.setScalar(scale);
  return boat;
}

function createDistantIsland(x: number, z: number, scale: number, seed: number): THREE.Group {
  const group = new THREE.Group();
  const rng = mulberry32(seed);
  const sand = new THREE.Mesh(
    new THREE.CylinderGeometry(4.8, 5.8, 0.5, 8),
    toonMat({ color: '#cfae72' }),
  );
  sand.position.y = 0.2;
  group.add(sand);
  for (let i = 0; i < 3; i += 1) {
    const hill = new THREE.Mesh(
      new THREE.ConeGeometry(3.4 + rng() * 2, 1.8 + rng() * 2.6, 7),
      toonMat({ color: i === 0 ? '#356d43' : '#4d8550' }),
    );
    hill.position.set((rng() - 0.5) * 3, 1.0, (rng() - 0.5) * 3);
    group.add(hill);
  }
  group.position.set(toSceneX(x), 0, toSceneZ(z));
  group.scale.setScalar(scale);
  return group;
}

function createRoadsideTires(track: Track): THREE.Group {
  const group = new THREE.Group();
  const material = toonMat({ color: '#252c30' });
  const tireGeometry = new THREE.TorusGeometry(0.5, 0.22, 5, 10);
  const stackCount = 12;
  const mesh = new THREE.InstancedMesh(tireGeometry, material, stackCount * 3);
  const dummy = new THREE.Object3D();
  let index = 0;
  const rng = mulberry32(9001);
  const fractions = [0.11, 0.18, 0.31, 0.46, 0.58, 0.72, 0.86, 0.94];
  for (let stack = 0; stack < stackCount; stack += 1) {
    const sample = track.samples[Math.floor(track.samples.length * fractions[stack % fractions.length])];
    const side = stack % 2 === 0 ? 1 : -1;
    const offset = (track.width / 2 + track.shoulder + 4) * WORLD_SCALE * side;
    const x = toSceneX(sample.x) + sample.nx * offset;
    const z = toSceneZ(sample.y) + sample.ny * offset;
    for (let level = 0; level < 3; level += 1) {
      dummy.position.set(x, ROAD_Y + 0.25 + level * 0.42, z);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.scale.set(0.8 + rng() * 0.15, 0.8 + rng() * 0.15, 0.8 + rng() * 0.15);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      index += 1;
    }
  }
  mesh.castShadow = true;
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);
  return group;
}

function addCoastFoam(root: THREE.Group): void {
  const material = new THREE.LineBasicMaterial({
    color: '#e7f5df',
    transparent: true,
    opacity: 0.5,
  });
  for (const offset of [0, 2.2, 4.6]) {
    const points: THREE.Vector3[] = [];
    for (const point of COAST) {
      const wave = Math.sin(point.x * 0.04 + offset) * 1.3;
      points.push(new THREE.Vector3(
        toSceneX(point.x),
        0.44 + offset * 0.006,
        toSceneZ(point.y + 9 + wave + offset),
      ));
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    root.add(new THREE.Line(geometry, material));
  }
}

// ---------------------------------------------------------------------------
// Mountain pass (touge) dressing: guardrails, hairpin chevron boards, end barriers, conifers
// ---------------------------------------------------------------------------

function createChevronTexture(): THREE.CanvasTexture {
  const canvas = makeCanvas(64, 64);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#f2c230';
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = '#1b1b1b';
  ctx.lineWidth = 8;
  ctx.lineCap = 'butt';
  for (let k = 0; k < 2; k += 1) {
    ctx.beginPath();
    ctx.moveTo(14, 12 + k * 26);
    ctx.lineTo(32, 30 + k * 26);
    ctx.lineTo(50, 12 + k * 26);
    ctx.stroke();
  }
  ctx.strokeStyle = '#1b1b1b';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 60, 60);
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Steel guardrails along both edges of the road (placed on the physical wall line), plus chevron boards on hairpin outsides */
function addGuardrails(group: THREE.Group, track: Track): void {
  const count = track.samples.length;
  const railLateral = (track.width / 2 + track.shoulder + 1.2) * WORLD_SCALE;
  const railTex = createGuardrailPixelTexture();
  const railMaterial = toonMat({ color: '#c8cfd2', map: railTex, side: THREE.DoubleSide });
  const shadowMaterial = toonMat({ color: '#848e94', map: railTex, side: THREE.DoubleSide });

  for (const side of [1, -1]) {
    for (const band of [
      { y0: 0.34, y1: 0.62, v0: 0.5, v1: 1.0, material: shadowMaterial },
      { y0: 0.62, y1: 1.0, v0: 0.0, v1: 0.5, material: railMaterial },
    ]) {
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      for (let i = 0; i < count; i += 1) {
        const sample = track.samples[i];
        const { latPos, latNeg } = ribbonLateral(track, i, railLateral);
        const edge = (side > 0 ? latPos : latNeg) * side;
        const x = toSceneX(sample.x) + sample.nx * edge;
        const z = toSceneZ(sample.y) + sample.ny * edge;
        const u = (sample.dist * WORLD_SCALE) / 4;
        positions.push(x, ROAD_Y + band.y0, z, x, ROAD_Y + band.y1, z);
        uvs.push(u, band.v0, u, band.v1);
        if (i < count - 1) {
          const a = i * 2;
          indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const rail = new THREE.Mesh(geometry, band.material);
      rail.castShadow = true;
      rail.name = 'guardrail';
      group.add(rail);
    }
  }

  // posts every few samples
  const postStep = 3;
  const postCount = Math.ceil(count / postStep) * 2;
  const postGeo = new THREE.BoxGeometry(0.18, 1.05, 0.18);
  const posts = new THREE.InstancedMesh(
    postGeo,
    toonMat({ color: '#8b9296' }),
    postCount,
  );
  const dummy = new THREE.Object3D();
  let index = 0;
  for (let i = 0; i < count; i += postStep) {
    const sample = track.samples[i];
    for (const side of [1, -1]) {
      const { latPos, latNeg } = ribbonLateral(track, i, railLateral);
      const edge = (side > 0 ? latPos : latNeg) * side;
      dummy.position.set(toSceneX(sample.x) + sample.nx * edge, ROAD_Y + 0.5, toSceneZ(sample.y) + sample.ny * edge);
      dummy.rotation.set(0, Math.atan2(sample.tx, sample.ty), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      posts.setMatrixAt(index, dummy.matrix);
      index += 1;
    }
  }
  posts.count = index;
  posts.castShadow = true;
  posts.instanceMatrix.needsUpdate = true;
  group.add(posts);

  // chevron boards on the OUTSIDE of every sharp bend, behind the rail
  const boards: { x: number; z: number; face: number }[] = [];
  const span = 7;
  let lastBoardAt = -999;
  for (let i = span; i < count - span; i += 3) {
    const a = track.samples[i - span];
    const b = track.samples[i + span];
    const cross = a.tx * b.ty - a.ty * b.tx;
    const dot = Math.max(-1, Math.min(1, a.tx * b.tx + a.ty * b.ty));
    const turn = Math.abs(Math.atan2(cross, dot));
    if (turn < 0.42 || i - lastBoardAt < 5) continue;
    const outer = cross > 0 ? -1 : 1;
    const sample = track.samples[i];
    const edge = railLateral + 0.9;
    boards.push({
      x: toSceneX(sample.x) + sample.nx * edge * outer,
      z: toSceneZ(sample.y) + sample.ny * edge * outer,
      face: Math.atan2(-sample.nx * outer, -sample.ny * outer),
    });
    lastBoardAt = i;
  }
  if (boards.length > 0) {
    const boardMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1.5, 1.5),
      toonMat({ map: createChevronTexture(), side: THREE.DoubleSide }),
      boards.length,
    );
    const stakeMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.12, 1.6, 0.12),
      toonMat({ color: '#4a4f52' }),
      boards.length,
    );
    boards.forEach((board, k) => {
      dummy.position.set(board.x, ROAD_Y + 1.75, board.z);
      dummy.rotation.set(0, board.face, 0);
      dummy.updateMatrix();
      boardMesh.setMatrixAt(k, dummy.matrix);
      dummy.position.set(board.x, ROAD_Y + 0.8, board.z);
      dummy.updateMatrix();
      stakeMesh.setMatrixAt(k, dummy.matrix);
    });
    boardMesh.instanceMatrix.needsUpdate = true;
    stakeMesh.instanceMatrix.needsUpdate = true;
    group.add(boardMesh, stakeMesh);
  }
}

/** Striped concrete barriers across both ends of an open (sprint) road */
function addEndBarriers(group: THREE.Group, track: Track): void {
  const material = toonMat({ color: '#e7e1d2' });
  const stripe = toonMat({ color: '#e76239' });
  const width = (track.width + track.shoulder * 2) * WORLD_SCALE;
  for (const sample of [track.samples[0], track.samples[track.samples.length - 1]]) {
    const isFirst = sample === track.samples[0];
    const dir = isFirst ? -1 : 1;
    const holder = new THREE.Group();
    holder.position.set(toSceneX(sample.x) + sample.tx * dir * 1.6, ROAD_Y, toSceneZ(sample.y) + sample.ty * dir * 1.6);
    holder.rotation.y = Math.atan2(sample.tx, sample.ty);
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, 1.5, 1.4), material);
    body.position.y = 0.75;
    body.castShadow = true;
    addOutline(body, getOutlineMat(), 0.05);
    holder.add(body);
    for (let k = 0; k < 6; k += 1) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(width / 12, 1.52, 1.42), stripe);
      band.position.set((k - 2.5) * (width / 6), 0.75, 0);
      holder.add(band);
    }
    group.add(holder);
  }
}

function createFinishLine(track: Track): THREE.Group {
  const group = new THREE.Group();
  const finish = sampleAt(track, track.finishS ?? track.length);
  group.position.set(toSceneX(finish.x), ROAD_Y + 0.036, toSceneZ(finish.y));
  group.rotation.y = Math.atan2(finish.tx, finish.ty);
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(track.width * WORLD_SCALE, 3.2),
    toonMat({ map: createGridTexture(), color: '#ffffff' }),
  );
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.01;
  line.receiveShadow = true;
  group.add(line);
  return group;
}

function buildPines(group: THREE.Group, track: Track, locations: TerrainPlacement[]): void {
  const trunk = new THREE.CylinderGeometry(0.12, 0.22, 2.2, 5);
  trunk.translate(0, 1.1, 0);
  const cones = [
    new THREE.ConeGeometry(1.5, 3.4, 6).translate(0, 3.1, 0),
    new THREE.ConeGeometry(1.15, 3.0, 6).translate(0, 4.9, 0),
    new THREE.ConeGeometry(0.8, 2.6, 6).translate(0, 6.6, 0),
  ];
  const trunkMaterial = toonMat({ color: '#5b402c', map: createBarkPixelTexture() });
  const foliageMaterial = toonMat({ color: '#ffffff', map: createFoliagePixelTexture() });
  const trunks = new THREE.InstancedMesh(trunk, trunkMaterial, locations.length);
  const layers = cones.map((geometry) => new THREE.InstancedMesh(geometry, foliageMaterial, locations.length));
  const dummy = new THREE.Object3D();
  const rng = mulberry32(5103 + track.samples.length);
  const base = new THREE.Color('#2f6a43');
  locations.forEach((place, index) => {
    const scale = 0.85 + rng() * 0.95;
    dummy.position.set(toSceneX(place.x), place.height, toSceneZ(place.y));
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale * (0.9 + rng() * 0.5), scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(index, dummy.matrix);
    const tint = base.clone().offsetHSL((rng() - 0.5) * 0.05, (rng() - 0.5) * 0.1, (rng() - 0.5) * 0.1);
    for (const layer of layers) {
      layer.setMatrixAt(index, dummy.matrix);
      layer.setColorAt(index, tint);
    }
  });
  trunks.castShadow = true;
  trunks.instanceMatrix.needsUpdate = true;
  group.add(trunks);
  addInstancedOutline(group, trunk, trunks, 0.045);
  layers.forEach((layer, idx) => {
    layer.castShadow = true;
    layer.instanceMatrix.needsUpdate = true;
    if (layer.instanceColor) layer.instanceColor.needsUpdate = true;
    group.add(layer);
    addInstancedOutline(group, cones[idx], layer, 0.065);
  });
}

export function createWorld(track: Track): World3D {
  const root = new THREE.Group();
  const rng = mulberry32(21091 + track.samples.length);
  const sky = createSky();
  root.add(sky);

  const water = createWater(track, root);
  root.add(buildTerrain(track));
  addRoad(root, track);
  const mountain = track.theme === 'mountain';
  if (mountain) addGuardrails(root, track);
  if (track.sprint) {
    addEndBarriers(root, track);
    root.add(createFinishLine(track));
    root.add(createStartTowers(track, track.finishS ?? track.length, 'FINISH', 'GARIS FINIS'));
  }
  const { shimmer: puddleShimmer, puddles } = addSurfaces(root, track);
  const racingLine = createForzaRacingLine(track);
  root.add(racingLine.mesh);
  if (track.theme !== 'highland' && track.theme !== 'wetland' && !mountain) addCoastFoam(root);

  // big worlds (long sprint tracks) get proportionally more scenery; the standard 2400x1600 world is unchanged
  const areaFactor = (track.worldWidth * track.worldHeight) / (2400 * 1600);
  const terrainPlacements: TerrainPlacement[] = [];
  const roadMargin = track.width / 2 + track.shoulder;
  for (let attempt = 0; attempt < 4200 * areaFactor; attempt += 1) {
    const x = 50 + rng() * (track.worldWidth - 100);
    const y = 100 + rng() * (track.worldHeight - 200);
    const info = terrainHeightAt(track, COAST, x, y);
    if (info.kind === 'sea' || info.kind === 'pond') continue;
    if (info.trackDistance < roadMargin + 14) continue;
    terrainPlacements.push({ x, y, height: info.height, trackDistance: info.trackDistance, kind: info.kind });
    if (terrainPlacements.length > 1000 * areaFactor) break;
  }

  const canPlace = (place: { trackDistance: number; kind: string }, minExtra: number) =>
    place.trackDistance >= roadMargin + minExtra && place.kind !== 'sea' && place.kind !== 'pond';

  const palms = terrainPlacements.filter((place, index) => canPlace(place, 24) && index % 2 === 0);
  const bushes = terrainPlacements.filter((place, index) => canPlace(place, 18) && index % 2 === 1);
  const rocks = terrainPlacements.filter((place, index) => canPlace(place, 16) && index % 3 === 0);
  const flowers = terrainPlacements.filter((place, index) => canPlace(place, 14) && index % 5 === 0);

  for (let i = 0; i < track.samples.length; i += 4) {
    const sample = track.samples[i];
    for (const side of [-1, 1]) {
      if (rng() > 0.55) continue;
      const offset = (track.width / 2 + track.shoulder + 22 + rng() * 24) * side;
      const wx = sample.x + sample.nx * offset;
      const wy = sample.y + sample.ny * offset;
      const info = terrainHeightAt(track, COAST, wx, wy);
      // Strictly verify clearance from ALL segments of the road so trees never intrude on curves
      if (info.kind !== 'sea' && info.kind !== 'pond' && canPlace(info, 24)) {
        palms.push({ x: wx, y: wy, height: info.height, trackDistance: info.trackDistance, kind: info.kind });
      }
    }
  }

  if (mountain) buildPines(root, track, palms);
  else buildPalms(root, track, palms);

  const broadleaf: TerrainPlacement[] = [];
  const broadleafRng = mulberry32(7502);
  for (let attempt = 0; attempt < 2200 * areaFactor; attempt += 1) {
    const x = 50 + broadleafRng() * (track.worldWidth - 100);
    const y = 100 + broadleafRng() * (track.worldHeight - 200);
    const info = terrainHeightAt(track, COAST, x, y);
    if (info.kind === 'sea' || info.kind === 'pond') continue;
    if (info.trackDistance < roadMargin + 38) continue;
    broadleaf.push({ x, y, height: info.height, trackDistance: info.trackDistance, kind: info.kind });
    if (broadleaf.length > 260 * areaFactor) break;
  }
  buildBroadleafTrees(root, broadleaf, 741, mountain ? '#c0652b' : undefined);

  const grassLocations: TerrainPlacement[] = [];
  for (let i = 0; i < 5000 * areaFactor; i += 1) {
    const x = 40 + rng() * (track.worldWidth - 80);
    const y = 80 + rng() * (track.worldHeight - 140);
    const info = terrainHeightAt(track, COAST, x, y);
    if (info.kind === 'sea' || info.kind === 'pond') continue;
    if (info.trackDistance < roadMargin + 6) continue;
    grassLocations.push({ x, y, height: info.height, trackDistance: info.trackDistance, kind: info.kind });
    if (grassLocations.length > 2300 * areaFactor) break;
  }
  const grassMaterial = toonMat({
    map: createGrassTexture(),
    transparent: true,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    color: '#ffffff',
  });
  const grass = new THREE.InstancedMesh(createGrassCrossGeometry(), grassMaterial, grassLocations.length);
  const grassDummy = new THREE.Object3D();
  const grassRng = mulberry32(2202);
  grassLocations.forEach((place, index) => {
    grassDummy.position.set(toSceneX(place.x), place.height + 0.02, toSceneZ(place.y));
    grassDummy.rotation.set(0, grassRng() * Math.PI * 2, 0);
    const scale = 0.55 + grassRng() * 0.9;
    grassDummy.scale.set(scale, scale * (0.8 + grassRng() * 0.7), scale);
    grassDummy.updateMatrix();
    grass.setMatrixAt(index, grassDummy.matrix);
  });
  grass.instanceMatrix.needsUpdate = true;
  root.add(grass);

  const bushGeometry = new THREE.IcosahedronGeometry(1, 0);
  buildBushes(root, bushes, 411, bushGeometry, '#3c7b43', createFoliagePixelTexture());
  const rockGeometry = new THREE.DodecahedronGeometry(0.8, 0);
  buildBushes(root, rocks, 991, rockGeometry, '#6f7470', createRockPixelTexture());

  const flowerMaterial = toonMat({ color: '#f1d777' });
  const flowerMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.16, 0), flowerMaterial, flowers.length);
  const dummy = new THREE.Object3D();
  const flowerRng = mulberry32(619);
  flowers.forEach((place, index) => {
    dummy.position.set(toSceneX(place.x), place.height + 0.3, toSceneZ(place.y));
    dummy.rotation.set(0, flowerRng() * Math.PI * 2, 0);
    dummy.scale.setScalar(0.8 + flowerRng() * 0.6);
    dummy.updateMatrix();
    flowerMesh.setMatrixAt(index, dummy.matrix);
  });
  flowerMesh.instanceMatrix.needsUpdate = true;
  root.add(flowerMesh);

  const hutPositions: [number, number, number][] = [
    [900, 1320, 0.2],
    [990, 1345, -0.15],
    [1180, 1330, 0.1],
    [1275, 1350, 0.35],
    [1420, 1290, -0.25],
    [760, 1320, 0.4],
  ];
  for (const [x, y, angle] of mountain ? [] : hutPositions) {
    const info = terrainHeightAt(track, COAST, x, y);
    if (info.kind === 'sea' || info.trackDistance < roadMargin + 26) continue;
    const hut = createHut(x, y, info.height, angle);
    root.add(hut);
  }
  if (track.theme !== 'highland' && track.theme !== 'wetland' && !mountain) {
    const lighthouse = createLighthouse(1670, 480, terrainHeightAt(track, COAST, 1670, 480).height);
    root.add(lighthouse);
  }
  root.add(createStartTowers(track));
  if (!mountain) root.add(createRoadsideTires(track));

  for (let i = 0; i < 12; i += 1) {
    const sample = track.samples[Math.floor((i / 12) * track.samples.length)];
    const offset = (track.width / 2 + track.shoulder + 8) * WORLD_SCALE * (i % 2 === 0 ? 1 : -1);
    const flag = createFlag(rng() * Math.PI * 2);
    flag.position.set(
      toSceneX(sample.x) + sample.nx * offset,
      ROAD_Y,
      toSceneZ(sample.y) + sample.ny * offset,
    );
    root.add(flag);
  }

  for (const [x, z, scale, angle] of [
    [1780, 270, 1.2, 0.3],
    [1900, 320, 0.9, -0.2],
    [340, 270, 1.0, 0.6],
    [1520, 250, 0.8, -0.5],
  ].filter(() => !mountain)) {
    root.add(createBoat(x, z, scale, angle));
  }
  for (const [x, z, scale, seed] of [
    [2100, 170, 1.5, 11],
    [370, 140, 1.0, 23],
    [2250, 1300, 1.2, 39],
  ].filter(() => !mountain)) {
    root.add(createDistantIsland(x, z, scale, seed));
  }

  const cloudTexture = createCloudTexture(41);
  const clouds: THREE.Sprite[] = [];
  for (let i = 0; i < 30; i += 1) {
    const material = new THREE.SpriteMaterial({
      map: cloudTexture,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const cloud = new THREE.Sprite(material);
    const x = -650 + rng() * 1300;
    const z = -500 + rng() * 1000;
    const y = 24 + rng() * 48;
    cloud.position.set(x, y, z);
    cloud.scale.set(40 + rng() * 62, 15 + rng() * 20, 1);
    cloud.userData.baseX = x;
    cloud.userData.speed = 0.35 + rng() * 0.55;
    clouds.push(cloud);
    root.add(cloud);
  }

  const hemi = new THREE.HemisphereLight('#d7f1ff', '#4d5d42', 0.9);
  root.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1cf', 1.8);
  sun.position.set(60, 100, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  root.add(sun);
  root.add(sun.target);

  const update = (time: number, dt: number, focus: THREE.Vector3, reducedMotion: boolean) => {
    if (!reducedMotion) {
      const waterTexture = water.texture;
      waterTexture.offset.x = (time * 0.002) % 1;
      waterTexture.offset.y = (time * 0.0011) % 1;
      for (const cloud of clouds) {
        const baseX = cloud.userData.baseX as number;
        const speed = cloud.userData.speed as number;
        cloud.position.x = baseX + (time * speed) % 1200;
      }
      for (let i = 0; i < puddleShimmer.length; i += 1) {
        puddleShimmer[i].opacity = 0.26 + 0.1 * Math.sin(time * 1.6 + i * 1.9);
      }
    }
    sun.position.set(focus.x + 55, focus.y + 90, focus.z + 45);
    sun.target.position.copy(focus);
    sun.target.updateMatrixWorld();
  };

  const asphaltMaterial = (root.getObjectByName('asphalt') as THREE.Mesh | undefined)?.material as THREE.MeshToonMaterial | undefined;
  const shoulderMaterial = (root.getObjectByName('shoulder') as THREE.Mesh | undefined)?.material as THREE.MeshToonMaterial | undefined;
  const skyMaterial = sky.material as THREE.ShaderMaterial;
  const baseHemi = hemi.intensity;
  const baseSun = sun.intensity;
  const dryCloud = new THREE.Color('#ffffff');
  const stormCloud = new THREE.Color('#79848f');
  const tint = new THREE.Color();

  const setWeather = (rain: number, wetness: number) => {
    const r = Math.min(1, Math.max(0, rain));
    const w = Math.min(1, Math.max(0, wetness));
    skyMaterial.uniforms.uRain.value = r;
    hemi.intensity = baseHemi * (1 - 0.3 * r);
    sun.intensity = baseSun * (1 - 0.62 * r);
    // a wet road is darker and a touch bluer
    if (asphaltMaterial) asphaltMaterial.color.setRGB(1 - 0.42 * w, 1 - 0.36 * w, 1 - 0.27 * w);
    if (shoulderMaterial) shoulderMaterial.color.setRGB(1 - 0.28 * w, 1 - 0.24 * w, 1 - 0.18 * w);
    tint.copy(dryCloud).lerp(stormCloud, r);
    for (const cloud of clouds) {
      const material = cloud.material as THREE.SpriteMaterial;
      material.color.copy(tint);
      material.opacity = 0.82 + 0.15 * r;
    }
    const puddleScale = 0.42 + 0.58 * w;
    for (const puddle of puddles) {
      puddle.scale.set(puddleScale, 1, puddleScale);
    }
  };

  const sunDirOut = new THREE.Vector3(55, 90, 45).normalize();
  const getSunLight = () => {
    sunDirOut.copy(sun.position).sub(sun.target.position);
    if (sunDirOut.lengthSq() > 1e-6) sunDirOut.normalize();
    else sunDirOut.set(0.55, 0.9, 0.45).normalize();
    return {
      dir: sunDirOut,
      strength: Math.max(0, Math.min(1, sun.intensity / Math.max(0.01, baseSun))),
    };
  };

  return {
    root,
    sun,
    getSunLight,
    update,
    setWeather,
    updateRacingLine: racingLine.update,
    setRacingLineConfig: racingLine.setConfig,
    setRacingLineMode: racingLine.setMode,
  };
}
