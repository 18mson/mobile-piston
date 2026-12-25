import { describe, expect, it } from 'vitest';
import { getTrack } from '../src/game/track/tracks';
import { courseRouteToVoxelWorld } from '../src/game/course/courseTrackAdapter';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../src/game/course/voxelAscent';

const LERENG_KOPI = getTrack('voxel-ascent');
import { nearestOnTrack, pointAtDistance, sampleAtDistance } from '../src/game/track/geometry';
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

describe('track geometry', () => {
  it('builds the Crownline sprint as an ordered open spline', () => {
    expect(LERENG_KOPI.sprint).toBe(true);
    expect(LERENG_KOPI.samples.length).toBeGreaterThan(200);
    expect(LERENG_KOPI.length).toBeGreaterThan(2500);
    const start = sampleAtDistance(LERENG_KOPI, 0);
    const nearStart = pointAtDistance(LERENG_KOPI, 0.01);
    expect(Math.hypot(nearStart.x - start.x, nearStart.y - start.y)).toBeLessThan(1);
  });

  it('aligns the sprint start heading with the road tangent', () => {
    const start = sampleAtDistance(LERENG_KOPI, LERENG_KOPI.startS ?? 0);
    const headingDot = Math.cos(LERENG_KOPI.startHeading) * start.tx + Math.sin(LERENG_KOPI.startHeading) * start.ty;
    expect(headingDot).toBeGreaterThan(0.9);
  });

  it('projects points to the road and reports the side', () => {
    const point = sampleAtDistance(LERENG_KOPI, LERENG_KOPI.length * 0.3);
    const left = nearestOnTrack(LERENG_KOPI, point.x + point.nx * 20, point.y + point.ny * 20);
    const right = nearestOnTrack(LERENG_KOPI, point.x - point.nx * 20, point.y - point.ny * 20);
    expect(left.side).toBeGreaterThan(0);
    expect(right.side).toBeLessThan(0);
    expect(left.distance).toBeGreaterThan(10);
  });
});

describe('race simulation', () => {
  it('runs eight cars through the summit sprint without NaNs or stalls', () => {
    const world = courseRouteToVoxelWorld(VOXEL_ASCENT, getVoxelAscentRoute('main-ascent'));
    const race = new RaceSim(world, 'mcqueen');
    expect(race.racers).toHaveLength(8);
    let steps = 0;
    while (!race.playerFinished && steps < 120 * 180) {
      const autopilot = computeAiInput(race.player, race.racers, world, race.elapsed);
      race.update(1 / 120, autopilot);
      steps += 1;
    }
    expect(race.playerFinished).toBe(true);
    expect(steps).toBeLessThan(120 * 150);
    expect(race.player.lapTimes).toHaveLength(1);
    expect(race.player.bestLapMs).not.toBeNull();
    expect(race.player.bestLapMs!).toBeGreaterThan(12000);
    for (const racer of race.racers) {
      expect(Number.isFinite(racer.x)).toBe(true);
      expect(Number.isFinite(racer.y)).toBe(true);
      expect(Number.isFinite(racer.angle)).toBe(true);
      expect(Number.isFinite(racer.vx)).toBe(true);
    }
    race.completeRace();
    const results = race.results(null);
    expect(results.results).toHaveLength(8);
    expect(results.results.every((result) => result.timeMs != null)).toBe(true);
    expect(new Set(results.results.map((result) => result.position)).size).toBe(8);
  });

  it('accelerates straight from the grid', () => {
    const race = new RaceSim(LERENG_KOPI, 'chick');
    for (let i = 0; i < 90; i += 1) {
      race.update(1 / 120, { steer: 0, brake: false, nitro: false, pause: false });
    }
    expect(Math.hypot(race.player.vx, race.player.vy)).toBeGreaterThan(40);
    expect(Number.isFinite(race.player.x)).toBe(true);
  });
});
