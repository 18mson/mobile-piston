import { describe, expect, it } from 'vitest';
import { computeAiInput } from '../src/game/ai';
import { getCar } from '../src/game/data/cars';
import { stepRacer } from '../src/game/physics';
import { RaceSim } from '../src/game/race';
import { LERENG_KOPI } from '../src/game/track/lerengKopi';
import { PELABUHAN } from '../src/game/track/pelabuhan';
import { RIMBA_LUMPUR } from '../src/game/track/rimbaLumpur';
import { TOUGE_HARUNA } from '../src/game/track/tougeHaruna';
import type { RacerState } from '../src/game/types';
import { FLAG_ROAD } from '../src/game/voxel/grid';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { MAT_ASPHALT, MAT_BOOST, MAT_ICE, MAT_RUBBER, MAT_SAND } from '../src/game/voxel/materials';
import { VoxelGrid } from '../src/game/voxel/grid';
import { VoxelWorldQuery, createVoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';

function makeFlatTestCar(x: number, y: number, vx = 0): RacerState {
  return {
    id: 'test',
    label: 'Test',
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
    vy: 0,
    steer: 0,
    nitro: 20,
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

describe('Fase 3 physics over voxel grid', () => {
  it('keeps AI lap/run times within ±3% of spline baseline across all 4 tracks', () => {
    for (const track of [LERENG_KOPI, PELABUHAN, RIMBA_LUMPUR, TOUGE_HARUNA]) {
      const splineSim = new RaceSim(track, 'mcqueen', { totalLaps: 1 });
      const voxelWorld = createVoxelWorldQuery(track, { wetness: 0 });
      const voxelSim = new RaceSim(voxelWorld, 'mcqueen', { totalLaps: 1 });

      const maxSteps = track.sprint ? 120 * 180 : 120 * 90;
      let sSteps = 0;
      while (!splineSim.playerFinished && sSteps < maxSteps) {
        const input = computeAiInput(splineSim.player, splineSim.racers, splineSim.world, splineSim.elapsed);
        splineSim.update(1 / 120, input);
        sSteps += 1;
      }
      let vSteps = 0;
      while (!voxelSim.playerFinished && vSteps < maxSteps) {
        const input = computeAiInput(voxelSim.player, voxelSim.racers, voxelSim.world, voxelSim.elapsed);
        voxelSim.update(1 / 120, input);
        vSteps += 1;
      }

      expect(splineSim.playerFinished).toBe(true);
      expect(voxelSim.playerFinished).toBe(true);

      const baselineMs = splineSim.player.bestLapMs!;
      const voxelMs = voxelSim.player.bestLapMs!;
      const relDiff = Math.abs(voxelMs - baselineMs) / baselineMs;
      expect(relDiff).toBeLessThan(0.03);
    }
    // Fixed-step sim over 4 tracks takes ~8-12s standalone; allow headroom
    // under parallel load from the voxel-car rollout tests
  }, 60000);

  it('drives up ramps, launches airborne off the lip, and lands with impact', () => {
    const grid = new VoxelGrid(800, 400, 0, MAT_ASPHALT);
    // Build a smooth ramp along X from col 40..64 (80..128 wu), rising 0.25 wu/col up to z = 6.0 wu
    for (let cx = 40; cx <= 64; cx += 1) {
      const h = (cx - 40) * 0.25;
      for (let cy = 80; cy <= 120; cy += 1) {
        grid.setColumn(cx, cy, h, MAT_ASPHALT, FLAG_ROAD);
      }
    }
    const world = new VoxelWorldQuery(PELABUHAN, grid);
    const spec = getCar('mcqueen');
    const racer = makeFlatTestCar(50, 200, 180);

    let climbed = false;
    let wentAirborne = false;
    let landedWithImpact = false;

    for (let i = 0; i < 240; i += 1) {
      stepRacer(racer, spec, world, { steer: 0, brake: false, nitro: false, pause: false, gas: true }, 1 / 120);
      if ((racer.z ?? 0) > 4.0) climbed = true;
      if (racer.airborne) wentAirborne = true;
      if (wentAirborne && !racer.airborne && (racer.z ?? 0) === 0 && racer.impact > 0.05) {
        landedWithImpact = true;
        break;
      }
    }

    expect(climbed).toBe(true);
    expect(wentAirborne).toBe(true);
    expect(landedWithImpact).toBe(true);
  });

  it('climbs a steep uniform bank (1.5 wu/col) instead of treating it as a wall', () => {
    const grid = new VoxelGrid(800, 400, 0, MAT_ASPHALT);
    // Ramp cols 40..47 rising 1.5 wu/col (75% grade) to a 12 wu plateau.
    for (let cx = 40; cx <= 47; cx += 1) {
      const h = (cx - 39) * 1.5;
      for (let cy = 80; cy <= 120; cy += 1) grid.setColumn(cx, cy, h, MAT_ASPHALT, FLAG_ROAD);
    }
    for (let cx = 48; cx <= 300; cx += 1) {
      for (let cy = 80; cy <= 120; cy += 1) grid.setColumn(cx, cy, 12, MAT_ASPHALT, FLAG_ROAD);
    }
    const world = new VoxelWorldQuery(PELABUHAN, grid);
    const spec = getCar('mcqueen');
    const racer = makeFlatTestCar(50, 200, 0);
    let maxZ = 0;
    for (let i = 0; i < 480; i += 1) {
      stepRacer(racer, spec, world, { steer: 0, brake: false, nitro: false, pause: false, gas: true }, 1 / 120);
      maxZ = Math.max(maxZ, racer.z ?? 0);
    }
    expect(maxZ).toBeGreaterThan(8);
    expect(racer.x).toBeGreaterThan(140);
    expect(racer.z).toBeGreaterThan(8);
  });

  it('climbs a single 3 wu terrace riser but not a 6 wu cliff', () => {
    const buildStep = (riserWu: number) => {
      const grid = new VoxelGrid(800, 400, 0, MAT_ASPHALT);
      for (let cx = 60; cx <= 300; cx += 1) {
        for (let cy = 80; cy <= 120; cy += 1) grid.setColumn(cx, cy, riserWu, MAT_ASPHALT, FLAG_ROAD);
      }
      return new VoxelWorldQuery(PELABUHAN, grid);
    };
    const spec = getCar('mcqueen');
    const drive = { steer: 0, brake: false, nitro: false, pause: false, gas: true };

    const terraceWorld = buildStep(3);
    const terraceCar = makeFlatTestCar(80, 200, 0);
    for (let i = 0; i < 480; i += 1) stepRacer(terraceCar, spec, terraceWorld, drive, 1 / 120);
    expect(terraceCar.x).toBeGreaterThan(140);
    expect(terraceCar.z).toBeGreaterThan(2.5);

    const cliffWorld = buildStep(6);
    const cliffCar = makeFlatTestCar(80, 200, 0);
    for (let i = 0; i < 480; i += 1) stepRacer(cliffCar, spec, cliffWorld, drive, 1 / 120);
    expect(cliffCar.x).toBeLessThan(126);
    expect(cliffCar.z).toBeLessThan(1);
  });

  it('applies ice grip loss, sand drag, and voxel boost pads', () => {
    const grid = new VoxelGrid(800, 400, 0, MAT_ASPHALT);
    for (let cy = 80; cy <= 120; cy += 1) {
      for (let cx = 40; cx < 80; cx += 1) grid.setColumn(cx, cy, 0, MAT_ICE, FLAG_ROAD);
      for (let cx = 80; cx < 120; cx += 1) grid.setColumn(cx, cy, 0, MAT_SAND, FLAG_ROAD);
      for (let cx = 120; cx < 150; cx += 1) grid.setColumn(cx, cy, 0, MAT_BOOST, FLAG_ROAD);
    }
    const world = new VoxelWorldQuery(PELABUHAN, grid);
    const spec = getCar('mcqueen');
    const neutral = { steer: 0, brake: false, nitro: false, pause: false, gas: true };

    const iceCar = makeFlatTestCar(100, 200, 120);
    stepRacer(iceCar, spec, world, neutral, 1 / 120);
    expect(iceCar.gripMul).toBeLessThan(0.5);

    const sandCar = makeFlatTestCar(200, 200, 120);
    const roadCar = makeFlatTestCar(20, 200, 120);
    for (let i = 0; i < 60; i += 1) {
      stepRacer(sandCar, spec, world, neutral, 1 / 120);
      stepRacer(roadCar, spec, world, neutral, 1 / 120);
    }
    expect(sandCar.vx).toBeLessThan(roadCar.vx);

    const boostCar = makeFlatTestCar(260, 200, 100);
    boostCar.nitro = 10;
    stepRacer(boostCar, spec, world, neutral, 1 / 120);
    expect(boostCar.nitro).toBeGreaterThan(40);
  });

  it('recovers cars trapped inside wall voxels and shatters destructible Tier 2 props', () => {
    const grid = voxelizeTrack(PELABUHAN);
    const world = new VoxelWorldQuery(PELABUHAN, grid);

    // Anti-stuck: place car inside the sea/wall beyond the road edge and step once
    const spec = getCar('mcqueen');
    const stuckCar = makeFlatTestCar(600, 100, 0);
    stepRacer(stuckCar, spec, world, { steer: 0, brake: false, nitro: false, pause: false }, 1 / 120);
    expect(Number.isFinite(stuckCar.x)).toBe(true);
    expect(Number.isFinite(stuckCar.y)).toBe(true);

    // Destructible prop collision: place a tire stack right in front of the car
    const prop = grid.addProp({
      kind: 'tire-stack',
      x: PELABUHAN.startPoint.x + 14,
      y: PELABUHAN.startPoint.y,
      z: 0,
      yaw: 0,
      scale: 1,
      radius: 4.2,
      height: 5,
      destructible: true,
      hp: 15,
      material: MAT_RUBBER,
    });
    const racer = makeFlatTestCar(PELABUHAN.startPoint.x, PELABUHAN.startPoint.y, 160);
    for (let i = 0; i < 20; i += 1) {
      stepRacer(racer, spec, world, { steer: 0, brake: false, nitro: false, pause: false, gas: true }, 1 / 120);
    }
    expect(prop.hp).toBeLessThanOrEqual(0);
    expect(grid.propEvents.some((e) => e.propId === prop.id && e.destroyed)).toBe(true);
    expect(racer.vx).toBeGreaterThan(80);
  });
});
