import { describe, expect, it } from 'vitest';
import { LERENG_KOPI } from '../src/game/track/lerengKopi';
import { PELABUHAN } from '../src/game/track/pelabuhan';
import { RIMBA_LUMPUR } from '../src/game/track/rimbaLumpur';
import { TOUGE_HARUNA } from '../src/game/track/tougeHaruna';
import { curvatureAt, nearestOnTrack, pointAtDistance, sampleAtDistance, surfaceAt } from '../src/game/track/geometry';
import { asWorldQuery, createSplineWorldQuery } from '../src/game/world/splineWorldQuery';
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

describe('SplineWorldQuery adapter', () => {
  it('matches track geometry queries identically across all tracks', () => {
    for (const track of [LERENG_KOPI, PELABUHAN, RIMBA_LUMPUR, TOUGE_HARUNA]) {
      const world = createSplineWorldQuery(track);
      expect(world.length).toBe(track.length);
      expect(world.width).toBe(track.width);
      expect(world.sprint).toBe(Boolean(track.sprint));

      const s = track.length * 0.35;
      const sample = sampleAtDistance(track, s);
      const wSample = world.sampleAtDistance(s);
      expect(wSample).toEqual(sample);

      const pt = pointAtDistance(track, s, 18);
      const wPt = world.pointAtDistance(s, 18);
      expect(wPt).toEqual(pt);

      expect(world.curvatureAt(s, 48)).toBe(curvatureAt(track, s, 48));

      const testX = sample.x + sample.nx * 24;
      const testY = sample.y + sample.ny * 24;
      expect(world.nearestRoadPoint(testX, testY)).toEqual(nearestOnTrack(track, testX, testY));
      expect(world.surfaceAtDistance(s, 0, 0.5)).toEqual(surfaceAt(track, s, 0, 0.5));
      expect(world.groundHeight(testX, testY)).toBe(0);
    }
  });

  it('produces identical race simulation results when passed an explicit WorldQuery', () => {
    const world = asWorldQuery(PELABUHAN);
    const simFromTrack = new RaceSim(PELABUHAN, 'mcqueen');
    const simFromWorld = new RaceSim(world, 'mcqueen');

    for (let i = 0; i < 600; i += 1) {
      const inA = computeAiInput(simFromTrack.player, simFromTrack.racers, PELABUHAN, simFromTrack.elapsed);
      const inB = computeAiInput(simFromWorld.player, simFromWorld.racers, world, simFromWorld.elapsed);
      simFromTrack.update(1 / 120, inA);
      simFromWorld.update(1 / 120, inB);
    }

    expect(simFromWorld.player.x).toBe(simFromTrack.player.x);
    expect(simFromWorld.player.y).toBe(simFromTrack.player.y);
    expect(simFromWorld.player.vx).toBe(simFromTrack.player.vx);
    expect(simFromWorld.player.vy).toBe(simFromTrack.player.vy);
    expect(simFromWorld.player.s).toBe(simFromTrack.player.s);
  });
});
