import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CameraRig,
  TOP_DOWN_CAMERA_DISTANCE,
  TOP_DOWN_CAMERA_HEIGHT,
} from '../src/game/render3d/cameraRig';
import * as cameraRigModule from '../src/game/render3d/cameraRig';
import { ROAD_Y } from '../src/game/render3d/constants';
import type { RacerState } from '../src/game/types';

function makePlayer(overrides: Partial<RacerState> = {}): RacerState {
  return {
    x: 1200,
    y: 800,
    z: 0,
    angle: 0,
    vx: 0,
    vy: 0,
    nitroActive: false,
    ...overrides,
  } as RacerState;
}

function advance(dt: number, frames: number): THREE.Vector3 {
  const rig = new CameraRig(16 / 9);
  const player = makePlayer();
  for (let frame = 0; frame < frames; frame += 1) {
    player.x += 150 * dt;
    player.vx = 150;
    rig.update(player, dt, 0);
  }
  return rig.camera.position.clone();
}

describe('the only gameplay camera: tilted top-down', () => {
  it('frames the car from high behind at a tilted angle, never straight overhead', () => {
    const rig = new CameraRig(16 / 9);
    rig.update(makePlayer(), 0, 0);
    const pos = rig.camera.position;
    // Car sits at the world centre (scene origin at road height); the camera
    // snaps to the top-down offset plus a small standstill look-ahead on +X.
    expect(pos.y).toBeCloseTo(ROAD_Y + TOP_DOWN_CAMERA_HEIGHT, 5);
    expect(pos.z).toBeCloseTo(TOP_DOWN_CAMERA_DISTANCE, 5);

    const direction = new THREE.Vector3();
    rig.camera.getWorldDirection(direction);
    const pitchFromHorizontal = Math.asin(-direction.y);
    expect(pitchFromHorizontal).toBeGreaterThan(THREE.MathUtils.degToRad(35));
    expect(pitchFromHorizontal).toBeLessThan(THREE.MathUtils.degToRad(55));
  });

  it('exposes no camera-mode switching API', () => {
    const rig = new CameraRig(16 / 9) as unknown as Record<string, unknown>;
    expect(rig.cycle).toBeUndefined();
    expect(rig.setMode).toBeUndefined();
    expect('mode' in rig).toBe(false);
    expect('CAMERA_MODES' in cameraRigModule).toBe(false);
    expect('CameraMode' in cameraRigModule).toBe(false);
  });

  it('keeps follow behaviour stable across render rates', () => {
    const at30 = advance(1 / 30, 60);
    const at144 = advance(1 / 144, 288);
    expect(Math.abs(at30.x - at144.x)).toBeLessThan(2);
    expect(Math.abs(at30.y - at144.y)).toBeLessThan(2);
    expect(Math.abs(at30.z - at144.z)).toBeLessThan(2);
  });
});
