import { describe, expect, it } from 'vitest';
import { getTrack } from '../src/game/track/tracks';

const LERENG_KOPI = getTrack('voxel-ascent');
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

/**
 * W0 baseline guard (docs/world/inventory.md): the classic spline sim must be
 * bit-for-bit reproducible from a fixed seed / fixed inputs. Any future
 * open-world work that changes physics, AI or race rules has to keep this
 * green before it may change the snapshot on purpose.
 */
function snapshot(race: RaceSim) {
  return {
    elapsed: race.elapsed,
    tick: race.tick,
    racers: race.racers.map((r) => ({
      id: r.id,
      x: r.x,
      y: r.y,
      z: r.z,
      vx: r.vx,
      vy: r.vy,
      vz: r.vz,
      angle: r.angle,
      s: r.s,
      progress: r.progress,
      lap: r.lap,
      nitro: r.nitro,
      drifting: r.drifting,
      stuckTime: r.stuckTime,
      lapTimes: [...r.lapTimes],
    })),
  };
}

function runFixedSim(steps: number): ReturnType<typeof snapshot> {
  // Default weather is { mode: 'clear', seed: 1 } in RaceSim, so the run is
  // seeded and every input below is a pure function of sim state.
  const race = new RaceSim(LERENG_KOPI, 'mcqueen');
  const startX = race.player.x;
  for (let i = 0; i < steps; i += 1) {
    const autopilot = computeAiInput(race.player, race.racers, LERENG_KOPI, race.elapsed);
    race.update(1 / 120, autopilot);
  }
  expect(race.player.x).not.toBe(startX);
  return snapshot(race);
}

describe('simulation determinism (W0)', () => {
  it('reproduces the exact RacerState snapshot for a fixed seed and inputs', () => {
    const first = runFixedSim(720);
    const second = runFixedSim(720);
    expect(second).toEqual(first);
    for (const racer of first.racers) {
      expect(Number.isFinite(racer.x)).toBe(true);
      expect(Number.isFinite(racer.y)).toBe(true);
      expect(Number.isFinite(racer.angle)).toBe(true);
    }
    expect(Math.hypot(first.racers[0].vx, first.racers[0].vy)).toBeGreaterThan(0);
  });

  it('also matches with a scripted (non-AI) player input sequence', () => {
    const run = () => {
      const race = new RaceSim(LERENG_KOPI, 'doc');
      for (let i = 0; i < 360; i += 1) {
        race.update(1 / 120, {
          steer: Math.sin(i / 30) * 0.6,
          brake: i % 97 === 0,
          nitro: i % 53 === 0,
          pause: false,
        });
      }
      return snapshot(race);
    };
    expect(run()).toEqual(run());
  });
});
