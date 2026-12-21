import * as THREE from 'three';
import type { CarSpec, Track } from '../types';
import type { VoxelGrid } from '../voxel/grid';
import type { TireSpec } from '../data/tires';
import {
  computeTargetSpeedProfile,
  getOptimalRacingLine,
  projectOntoOptimalLine,
  type DrivingLineMode,
  type OptimalRacingLine,
} from '../racingLine';
import { ROAD_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';
import type { CameraMode } from './cameraRig';

const VERTEX_SHADER = /* glsl */ `
  attribute float aS;
  attribute float aTargetSpeed;
  attribute float aSide;
  attribute vec2 aNormalXZ;

  uniform float uWidthScale;
  uniform float uBaseHalfWidth;

  varying float vS;
  varying float vTargetSpeed;
  varying float vU;

  void main() {
    vS = aS;
    vTargetSpeed = aTargetSpeed;
    vU = aSide * 0.5 + 0.5;
    vec3 pos = position;
    float hw = uBaseHalfWidth * uWidthScale;
    pos.x += aNormalXZ.x * aSide * hw;
    pos.z += aNormalXZ.y * aSide * hw;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uPlayerS;
  uniform float uTrackLength;
  uniform float uPlayerSpeed;
  uniform float uBrakeDecel;
  uniform float uLookAhead;
  uniform int uMode; // 0 = off, 1 = brake only, 2 = full

  varying float vS;
  varying float vTargetSpeed;
  varying float vU;

  float bayer4(vec2 p) {
    int x = int(mod(floor(p.x), 4.0));
    int y = int(mod(floor(p.y), 4.0));
    int idx = y * 4 + x;
    if (idx == 0) return 0.0 / 16.0;
    if (idx == 1) return 8.0 / 16.0;
    if (idx == 2) return 2.0 / 16.0;
    if (idx == 3) return 10.0 / 16.0;
    if (idx == 4) return 12.0 / 16.0;
    if (idx == 5) return 4.0 / 16.0;
    if (idx == 6) return 14.0 / 16.0;
    if (idx == 7) return 6.0 / 16.0;
    if (idx == 8) return 3.0 / 16.0;
    if (idx == 9) return 11.0 / 16.0;
    if (idx == 10) return 1.0 / 16.0;
    if (idx == 11) return 9.0 / 16.0;
    if (idx == 12) return 15.0 / 16.0;
    if (idx == 13) return 7.0 / 16.0;
    if (idx == 14) return 13.0 / 16.0;
    return 5.0 / 16.0;
  }

  void main() {
    if (uMode == 0) discard;

    float d = mod(vS - uPlayerS + uTrackLength, uTrackLength);

    float req2 = vTargetSpeed * vTargetSpeed + 2.0 * uBrakeDecel * d;
    float ratio = (uPlayerSpeed * uPlayerSpeed) / max(1.0, req2);

    // 0 = green, 1 = yellow, 2 = red
    int zone = 0;
    if (ratio > 1.0) {
      zone = 2;
    } else if (ratio >= 0.8) {
      zone = 1;
    }

    if (uMode == 1 && zone == 0) discard;

    // Hard-edged pixel-art chevrons pointing forward along driving direction
    float spacing = (zone == 2) ? 8.5 : 11.5;
    float uCentered = abs(vU - 0.5) * 2.0; // 0 at center, 1 at ribbon edge
    float chevronPhase = fract((vS + uCentered * 3.5) / spacing);

    // Chevron body + 1-2px dark outline (no connecting rails or fill between chevrons)
    bool inChevron = chevronPhase >= 0.22 && chevronPhase <= 0.62 && uCentered <= 0.84;
    bool inChevronOutline =
      !inChevron &&
      uCentered <= 0.92 &&
      ((chevronPhase >= 0.14 && chevronPhase < 0.22) || (chevronPhase > 0.62 && chevronPhase <= 0.70) || (uCentered > 0.84 && chevronPhase >= 0.14 && chevronPhase <= 0.70));

    vec3 colGreen = vec3(0.18, 0.90, 0.43);
    vec3 colYellow = vec3(1.00, 0.80, 0.16);
    vec3 colRed = vec3(1.00, 0.22, 0.18);
    vec3 colOutline = vec3(0.05, 0.08, 0.12);

    vec3 baseCol = (zone == 2) ? colRed : (zone == 1 ? colYellow : colGreen);

    if (inChevron) {
      gl_FragColor = vec4(baseCol, 0.55);
      return;
    }
    if (inChevronOutline) {
      gl_FragColor = vec4(colOutline, 0.65);
      return;
    }

    discard;
  }
`;

export interface ForzaRacingLineController {
  mesh: THREE.Mesh;
  line: OptimalRacingLine;
  setConfig: (spec: CarSpec, tire: TireSpec, wetness: number) => void;
  setMode: (mode: DrivingLineMode) => void;
  update: (
    playerX: number,
    playerY: number,
    playerAngle: number,
    playerSpeed: number,
    cameraMode: CameraMode,
    visible: boolean,
  ) => void;
}

export function createForzaRacingLine(track: Track, grid?: VoxelGrid): ForzaRacingLineController {
  const line = getOptimalRacingLine(track);
  const n = line.samples.length;
  const vertCount = n * 2;
  const positions = new Float32Array(vertCount * 3);
  const attrS = new Float32Array(vertCount);
  const attrTargetSpeed = new Float32Array(vertCount);
  const attrSide = new Float32Array(vertCount);
  const attrNormalXZ = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const trackStep = track.length / track.samples.length;
  const trackCount = track.samples.length;
  for (let i = 0; i < n; i += 1) {
    const s = line.samples[i];
    const tIdx = Math.min(trackCount - 1, Math.max(0, Math.floor(s.s / trackStep)));
    const tNext = track.sprint ? Math.min(trackCount - 1, tIdx + 1) : (tIdx + 1) % trackCount;
    const ta = track.samples[tIdx];
    const tb = track.samples[tNext];
    const frac = Math.min(1, Math.max(0, (s.s - ta.dist) / trackStep));
    const zHint = (ta.z ?? 0) + ((tb.z ?? 0) - (ta.z ?? 0)) * frac;
    const zWu = grid ? grid.groundHeightForWorld(s.x, s.y, zHint) : zHint;
    const y = ROAD_Y + zWu * WORLD_SCALE + 0.08;
    const cx = toSceneX(s.x);
    const cz = toSceneZ(s.y);
    const v0 = i * 2;
    const v1 = v0 + 1;

    positions[v0 * 3] = cx;
    positions[v0 * 3 + 1] = y;
    positions[v0 * 3 + 2] = cz;
    positions[v1 * 3] = cx;
    positions[v1 * 3 + 1] = y;
    positions[v1 * 3 + 2] = cz;

    attrS[v0] = s.s;
    attrS[v1] = s.s;
    attrTargetSpeed[v0] = 160;
    attrTargetSpeed[v1] = 160;
    attrSide[v0] = -1;
    attrSide[v1] = 1;
    attrNormalXZ[v0 * 2] = s.nx;
    attrNormalXZ[v0 * 2 + 1] = s.ny;
    attrNormalXZ[v1 * 2] = s.nx;
    attrNormalXZ[v1 * 2 + 1] = s.ny;

    // open (sprint) road: no quad from the last sample back to the first
    if (line.open && i === n - 1) continue;
    const next = (i + 1) % n;
    const a = v0;
    const b = v1;
    const c = next * 2;
    const d = next * 2 + 1;
    indices.push(a, b, c, b, d, c);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aS', new THREE.BufferAttribute(attrS, 1));
  const targetSpeedAttr = new THREE.BufferAttribute(attrTargetSpeed, 1);
  geometry.setAttribute('aTargetSpeed', targetSpeedAttr);
  geometry.setAttribute('aSide', new THREE.BufferAttribute(attrSide, 1));
  geometry.setAttribute('aNormalXZ', new THREE.BufferAttribute(attrNormalXZ, 2));
  geometry.setIndex(indices);

  // Half of previous ~1.18x car width -> ~0.59x car width
  const baseHalfWidth = 15.2 * WORLD_SCALE * 0.295;

  const uniforms = {
    uWidthScale: { value: 1.0 },
    uBaseHalfWidth: { value: baseHalfWidth },
    uPlayerS: { value: 0 },
    uTrackLength: { value: line.length },
    uPlayerSpeed: { value: 0 },
    uBrakeDecel: { value: 210 },
    uLookAhead: { value: 60 },
    uMode: { value: 2 },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'racing-line';
  mesh.frustumCulled = false;

  let lastCarId = '';
  let lastTireId = '';
  let lastWetness = -1;
  let lastHintIdx = 0;
  let smoothedSpeed = 0;
  let modeValue: DrivingLineMode = 'full';

  const setConfig = (spec: CarSpec, tire: TireSpec, wetness: number) => {
    if (spec.id === lastCarId && tire.id === lastTireId && Math.abs(wetness - lastWetness) < 0.08) {
      return;
    }
    lastCarId = spec.id;
    lastTireId = tire.id;
    lastWetness = wetness;
    const profile = computeTargetSpeedProfile(line, spec, tire, wetness);
    const arr = targetSpeedAttr.array as Float32Array;
    for (let i = 0; i < n; i += 1) {
      const v = profile.vTarget[i];
      arr[i * 2] = v;
      arr[i * 2 + 1] = v;
    }
    targetSpeedAttr.needsUpdate = true;
    uniforms.uBrakeDecel.value = profile.aBrake;
  };

  const setMode = (mode: DrivingLineMode) => {
    modeValue = mode;
    uniforms.uMode.value = mode === 'off' ? 0 : mode === 'brake' ? 1 : 2;
  };

  const offRoadHideThreshold = track.width * 0.5 + track.shoulder + 12;

  const update = (
    playerX: number,
    playerY: number,
    playerAngle: number,
    playerSpeed: number,
    cameraMode: CameraMode,
    visible: boolean,
  ) => {
    if (!visible || modeValue === 'off') {
      mesh.visible = false;
      return;
    }

    const proj = projectOntoOptimalLine(line, playerX, playerY, lastHintIdx);
    lastHintIdx = proj.index;

    // Hide when far off-road or driving backwards along the track
    const fwdDot = Math.cos(playerAngle) * proj.tx + Math.sin(playerAngle) * proj.ty;
    if (proj.distance > offRoadHideThreshold || (playerSpeed > 20 && fwdDot < -0.25)) {
      mesh.visible = false;
      return;
    }

    mesh.visible = true;

    // Small hysteresis on speed so colours do not flicker near threshold boundaries
    if (Math.abs(playerSpeed - smoothedSpeed) > 2.5) {
      smoothedSpeed += (playerSpeed - smoothedSpeed) * 0.65;
    } else if (playerSpeed < 5) {
      smoothedSpeed = playerSpeed;
    }

    uniforms.uPlayerS.value = proj.s;
    uniforms.uPlayerSpeed.value = smoothedSpeed;
    // Lookahead scales with speed: ~1.8s of travel, clamped to [45, 150] world units
    uniforms.uLookAhead.value = THREE.MathUtils.clamp(smoothedSpeed * 0.75 + 45, 45, 150);
    uniforms.uWidthScale.value = cameraMode === 'top' ? 1.18 : cameraMode === 'cockpit' ? 0.76 : 1.0;
  };

  return { mesh, line, setConfig, setMode, update };
}
