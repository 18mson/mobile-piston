import { describe, expect, it } from 'vitest';
import { createArcadeState, initArcadeRacers, stepArcade } from '../src/game/arcade';
import { getCar } from '../src/game/data/cars';
import { stepRacer } from '../src/game/physics';
import { MOBILE_LOW_PROFILE } from '../src/game/render3d/qualityProfile';
import { VoxelDebrisPool } from '../src/game/render3d/debris';
import { getTrack } from '../src/game/track/tracks';

const PELABUHAN = getTrack('voxel-ascent');
import { pointAtDistance } from '../src/game/track/geometry';
import type { PlayerInput, RacerState } from '../src/game/types';
import {
  MAX_VOXEL_EDITS_PER_TICK,
  VoxelEditHistory,
  applyTerrainBrush,
} from '../src/game/voxel/edit';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { FLAG_WALL, VoxelGrid } from '../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_CONCRETE, MAT_DIRT, MAT_ICE } from '../src/game/voxel/materials';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';

function makeCar(x: number, y: number, vx = 0, vy = 0): RacerState {
  return {
    id: 'p1',
    label: 'Player',
    carId: 'mcqueen',
    number: 1,
    isPlayer: true,
    palette: getCar('mcqueen').palette,
    skill: 1,
    x,
    y,
    z: 0,
    vz: 0,
    airborne: false,
    angle: 0,
    vx,
    vy,
    steer: 0,
    nitro: 0,
    nitroActive: false,
    drifting: false,
    lap: 0,
    s: 0,
    progress: 0,
    startedLap: true,
    passedHalf: false,
    finished: false,
    finishTime: null,
    lapStartTime: 0,
    bestLapMs: null,
    lastLapMs: null,
    lapTimes: [],
    stuckTime: 0,
    impact: 0,
    padCooldown: 0,
    prevX: x,
    prevY: y,
    prevZ: 0,
    prevAngle: 0,
    wrongWay: false,
    wrongWayTime: 0,
    yawRate: 0,
    longAccel: 0,
    recovery: 0,
    tire: 'standard',
  };
}

describe('Fase 5 gameplay destruction & debris pool', () => {
  it('breaks destructible wall voxels on high-speed wall impact and queues debris', () => {
    const grid = new VoxelGrid(400, 400, 0, MAT_ASPHALT);
    // Place a destructible concrete wall barrier across x = 200..206
    for (let cy = 60; cy <= 140; cy += 1) {
      for (let cx = 100; cx <= 103; cx += 1) {
        grid.setColumn(cx, cy, 4, MAT_CONCRETE, FLAG_WALL);
      }
    }
    grid.dirtyChunks.clear();

    const world = new VoxelWorldQuery(PELABUHAN, grid);
    const racer = makeCar(190, 200, 220, 0);
    const spec = getCar('mcqueen');

    for (let i = 0; i < 10; i += 1) {
      stepRacer(racer, spec, world, { steer: 0, brake: false, nitro: false, pause: false, gas: true }, 1 / 120);
    }

    // Wall voxels near (202, 200) should be broken down and flagged dirty
    expect(grid.getFlagsAtWorld(202, 200) & FLAG_WALL).toBe(0);
    expect(grid.getHeightAtWorld(202, 200)).toBe(0);
    expect(grid.dirtyChunks.size).toBeGreaterThan(0);
    expect(grid.debrisQueue.length).toBeGreaterThan(0);
  });

  it('carves shallow mine/barge craters while keeping road protected and connected', () => {
    const grid = voxelizeTrack(PELABUHAN);
    const world = new VoxelWorldQuery(PELABUHAN, grid);
    const arcade = createArcadeState(world);
    const roadPt = pointAtDistance(PELABUHAN, PELABUHAN.length * 0.2, 0);
    const p1 = makeCar(roadPt.x, roadPt.y, 120, 0);
    const p2 = makeCar(roadPt.x + 16, roadPt.y, 120, 0);
    p2.id = 'p2';
    initArcadeRacers([p1, p2]);

    // Trigger barge explosion right on the road
    p1.powerUps = ['barge'];
    const inputs = new Map<string, PlayerInput>([
      [p1.id, { steer: 0, brake: false, nitro: false, pause: false, firePowerUp: true }],
    ]);
    stepArcade(arcade, [p1, p2], inputs, world, 1 / 60, 1);

    expect(grid.getMaterialAtWorld(roadPt.x, roadPt.y)).toBe(MAT_DIRT);
    // Protected road cannot be carved below -0.5 wu
    expect(grid.getHeightAtWorld(roadPt.x, roadPt.y)).toBeGreaterThanOrEqual(-0.5);
    expect(grid.debrisQueue.length).toBeGreaterThan(0);
    expect(world.validateConnectivity().connected).toBe(true);
  });

  it('supports deterministic terrain brush edits with full undo/redo and tick edit cap', () => {
    const grid = new VoxelGrid(400, 400, 0, MAT_ASPHALT);
    const history = new VoxelEditHistory();
    const snapHeights = new Uint8Array(grid.heights);
    const snapMats = new Uint8Array(grid.materials);

    const batch = applyTerrainBrush(grid, 200, 200, 40, 5, 0, MAT_ICE, null, MAX_VOXEL_EDITS_PER_TICK);
    expect(batch.editedCols).toBeGreaterThan(0);
    expect(batch.editedCols).toBeLessThanOrEqual(MAX_VOXEL_EDITS_PER_TICK);
    expect(grid.getHeightAtWorld(200, 200)).toBe(5);
    expect(grid.getMaterialAtWorld(200, 200)).toBe(MAT_ICE);

    history.record(batch.deltas);
    expect(history.canUndo).toBe(true);
    history.undo(grid);
    expect(grid.heights).toEqual(snapHeights);
    expect(grid.materials).toEqual(snapMats);

    expect(history.canRedo).toBe(true);
    history.redo(grid);
    expect(grid.getHeightAtWorld(200, 200)).toBe(5);
    expect(grid.getMaterialAtWorld(200, 200)).toBe(MAT_ICE);
  });

  it('caps active debris cubes at the Helio G99 profile limit and simulates gravity', () => {
    const pool = new VoxelDebrisPool(MOBILE_LOW_PROFILE.maxActiveDebris);
    for (let i = 0; i < 40; i += 1) {
      pool.spawnBurst({ x: 100, y: 100, z: 2, material: MAT_CONCRETE, count: 25, speed: 70 });
    }
    expect(pool.activeCount).toBeLessThanOrEqual(MOBILE_LOW_PROFILE.maxActiveDebris);

    for (let i = 0; i < 90; i += 1) {
      pool.update(1 / 60, () => 0);
    }
    // Cubes should expire cleanly after ~1.5s
    expect(pool.activeCount).toBe(0);
    pool.dispose();
  });
});
