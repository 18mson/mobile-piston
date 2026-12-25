import { beforeAll, describe, expect, it } from 'vitest';
import { computeAiInput } from '../src/game/ai';
import { RaceSim } from '../src/game/race';
import { getTrack } from '../src/game/track/tracks';

const CROWNLINE = getTrack('voxel-ascent');
import { pointAtDistance } from '../src/game/track/geometry';
import type { CarId, WeatherMode } from '../src/game/types';
import { FLAG_WALL, VoxelGrid } from '../src/game/voxel/grid';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { MAT_CONCRETE } from '../src/game/voxel/materials';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';

describe('Fase 4 voxel navigation & checkpoint gates', () => {
  const TRACKS = [CROWNLINE];
  const baseGrids = new Map<string, VoxelGrid>();

  beforeAll(() => {
    for (const track of TRACKS) {
      baseGrids.set(track.id, voxelizeTrack(track, { wetness: 0.3 }));
    }
  }, 15000);

  it('validates sequential gate connectivity on Crownline and detects blocked roads', () => {
    for (const track of TRACKS) {
      const grid = baseGrids.get(track.id)!;
      const world = new VoxelWorldQuery(track, grid);
      const res = world.validateConnectivity();
      expect(res.connected).toBe(true);
    }

    // Clone the Crownline grid and build an impassable wall across the road between gates
    const brokenGrid = voxelizeTrack(CROWNLINE);
    const blockPt = pointAtDistance(CROWNLINE, CROWNLINE.length * 0.16, 0);
    const minCx = brokenGrid.worldToColX(blockPt.x - 100);
    const maxCx = brokenGrid.worldToColX(blockPt.x + 100);
    const minCy = brokenGrid.worldToColY(blockPt.y - 100);
    const maxCy = brokenGrid.worldToColY(blockPt.y + 100);
    for (let cy = minCy; cy <= maxCy; cy += 1) {
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        brokenGrid.setColumn(cx, cy, 8, MAT_CONCRETE, FLAG_WALL);
      }
    }

    const brokenWorld = new VoxelWorldQuery(CROWNLINE, brokenGrid);
    const brokenRes = brokenWorld.validateConnectivity();
    expect(brokenRes.connected).toBe(false);
    expect(brokenRes.brokenGateIndex).toBeDefined();
  });

  it('prevents lap skipping when gates are bypassed and respawns stuck cars at last gate', () => {
    const world = new VoxelWorldQuery(CROWNLINE, baseGrids.get('voxel-ascent')!);
    const race = new RaceSim(world, 'mcqueen', { totalLaps: 2 });

    // Start lap by crossing Gate 0 (player starts at P8 behind the line, ~1.5-2s to cross)
    for (let i = 0; i < 300 && !race.player.startedLap; i += 1) {
      const input = computeAiInput(race.player, race.racers, world, race.elapsed);
      race.update(1 / 120, input);
    }
    expect(race.player.startedLap).toBe(true);
    // Let sprint gate bookkeeping settle on the first checkpoint target.
    for (let i = 0; i < 30; i += 1) {
      const input = computeAiInput(race.player, race.racers, world, race.elapsed);
      race.update(1 / 120, input);
    }
    const gateBeforeTeleport = race.player.nextGate;

    // Teleport right before Gate 0 without passing intermediate gates -> lap must NOT increment
    const startGate = world.gates[0];
    race.player.prevX = startGate.x - startGate.tx * 5;
    race.player.prevY = startGate.y - startGate.ty * 5;
    race.player.x = startGate.x + startGate.tx * 5;
    race.player.y = startGate.y + startGate.ty * 5;
    race.update(1 / 120, { steer: 0, brake: false, nitro: false, pause: false });
    expect(race.player.lap).toBe(0);
    expect(race.player.nextGate).toBe(gateBeforeTeleport);

    // Trigger stuck timer (> 2.6s) -> respawns cleanly at last cleared checkpoint gate
    race.player.vx = 0;
    race.player.vy = 0;
    race.player.stuckTime = 2.7;
    race.update(1 / 120, { steer: 0, brake: false, nitro: false, pause: false });
    expect(race.player.stuckTime).toBe(0);
    const expectedPose = world.getRespawnPose(race.player)!;
    expect(Math.hypot(race.player.x - expectedPose.x, race.player.y - expectedPose.y)).toBeLessThan(5);
  });

  it('steers AI cars smoothly around new voxel obstacles placed on the racing line', () => {
    const grid = voxelizeTrack(CROWNLINE);
    const obstacleS = 300;
    const obstaclePt = pointAtDistance(CROWNLINE, obstacleS, 0);
    // Place a 16x16 concrete pillar right on the centerline
    for (let dy = -8; dy <= 8; dy += 2) {
      for (let dx = -8; dx <= 8; dx += 2) {
        const cx = grid.worldToColX(obstaclePt.x + dx);
        const cy = grid.worldToColY(obstaclePt.y + dy);
        grid.setColumn(cx, cy, 6, MAT_CONCRETE, FLAG_WALL);
      }
    }

    const world = new VoxelWorldQuery(CROWNLINE, grid);
    const race = new RaceSim(world, 'mcqueen', { totalLaps: 1 });
    let clearedObstacle = false;
    for (let i = 0; i < 120 * 10; i += 1) {
      const input = computeAiInput(race.player, race.racers, world, race.elapsed);
      race.update(1 / 120, input);
      if (race.player.s > obstacleS + 60) {
        clearedObstacle = true;
        break;
      }
    }
    expect(clearedObstacle).toBe(true);
  });

  it('completes full AI races on Crownline with zero stalls or NaNs', () => {
    const cars: CarId[] = ['mcqueen', 'doc', 'chick', 'sally', 'king'];
    const weathers: WeatherMode[] = ['clear', 'rain', 'dynamic', 'clear', 'rain'];
    let completedRaces = 0;

    for (const track of TRACKS) {
      const grid = baseGrids.get(track.id)!;
      const world = new VoxelWorldQuery(track, grid);
      for (let run = 0; run < 5; run += 1) {
        const race = new RaceSim(world, cars[run], {
          totalLaps: track.sprint ? 1 : 2,
          weather: { mode: weathers[run], seed: run + 1 },
        });
        const maxSteps = track.sprint ? 120 * 180 : 120 * 120;
        let steps = 0;
        while (!race.allFinished && steps < maxSteps) {
          const input = computeAiInput(race.player, race.racers, world, race.elapsed);
          race.update(1 / 120, input);
          steps += 1;
        }
        expect(race.playerFinished).toBe(true);
        for (const r of race.racers) {
          expect(Number.isFinite(r.x)).toBe(true);
          expect(Number.isFinite(r.y)).toBe(true);
          expect(Number.isFinite(r.z ?? 0)).toBe(true);
          expect(Number.isFinite(r.vx)).toBe(true);
        }
        completedRaces += 1;
      }
    }
    expect(completedRaces).toBe(5);
  }, 45000);
});
