import { describe, expect, it } from 'vitest';
import { courseRouteToTrack, courseRouteToVoxelWorld } from '../src/game/course/courseTrackAdapter';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../src/game/course/voxelAscent';
import { buildGatesFromTrack, isPassingGate } from '../src/game/voxel/nav';
import type { RacerState } from '../src/game/types';

const track = courseRouteToTrack(VOXEL_ASCENT, getVoxelAscentRoute('main-ascent'));
const gates = buildGatesFromTrack(track);
const gate3 = gates[3];

function at(gate: (typeof gates)[number], along: number, lat: number) {
  return {
    x: gate.x + gate.tx * along + gate.nx * lat,
    y: gate.y + gate.ty * along + gate.ny * lat,
  };
}

describe('gate passing (wide forward crossings)', () => {
  it('counts a forward crossing at lateral 139 (measured AI excursion)', () => {
    const prev = at(gate3, -20, 139);
    const cur = at(gate3, 20, 139);
    expect(isPassingGate(gate3, cur.x, cur.y, prev.x, prev.y, gate3.z)).toBe(true);
    // Exactly at the crossing bound (halfWidth 74 + 76 = 150) still counts.
    const prev150 = at(gate3, -20, 150);
    const cur150 = at(gate3, 20, 150);
    expect(isPassingGate(gate3, cur150.x, cur150.y, prev150.x, prev150.y, gate3.z)).toBe(true);
    // Beyond the bound does not.
    const prev151 = at(gate3, -20, 151);
    const cur151 = at(gate3, 20, 151);
    expect(isPassingGate(gate3, cur151.x, cur151.y, prev151.x, prev151.y, gate3.z)).toBe(false);
  });

  it('requires forward motion: reverse crossings never count', () => {
    const prev = at(gate3, 20, 139);
    const cur = at(gate3, -20, 139);
    expect(isPassingGate(gate3, cur.x, cur.y, prev.x, prev.y, gate3.z)).toBe(false);
  });

  it('keeps the narrow proximity bound for in-band passes', () => {
    // Sitting in the gate band (|along| <= 24) only passes within the old
    // road+shoulder allowance (74 + 12 = 86), regardless of crossing bound.
    const wide = at(gate3, 0, 100);
    expect(isPassingGate(gate3, wide.x, wide.y, wide.x, wide.y, gate3.z)).toBe(false);
    const narrow = at(gate3, 0, 80);
    expect(isPassingGate(gate3, narrow.x, narrow.y, narrow.x, narrow.y, gate3.z)).toBe(true);
  });

  it('does not count traffic on the other hairpin leg, nor wide diagonal cuts', () => {
    // Nearest sample on a non-local leg (far in s): a car driving that leg
    // in its own forward direction must not trigger this gate.
    let bestIdx = -1;
    let bestD = Infinity;
    track.samples.forEach((sm, i) => {
      if (Math.abs(sm.dist - gate3.s) <= 300) return;
      const d = Math.hypot(sm.x - gate3.x, sm.y - gate3.y);
      if (d < bestD) { bestD = d; bestIdx = i; }
    });
    expect(bestIdx).toBeGreaterThan(0);
    const sp = track.samples[bestIdx];
    const spPrev = track.samples[Math.max(0, bestIdx - 1)];
    const spNext = track.samples[Math.min(track.samples.length - 1, bestIdx + 1)];
    const tLen = Math.hypot(spNext.x - spPrev.x, spNext.y - spPrev.y) || 1;
    const tX = (spNext.x - spPrev.x) / tLen;
    const tY = (spNext.y - spPrev.y) / tLen;
    const prev = { x: sp.x - tX * 10, y: sp.y - tY * 10 };
    const cur = { x: sp.x + tX * 10, y: sp.y + tY * 10 };
    expect(isPassingGate(gate3, cur.x, cur.y, prev.x, prev.y, gate3.z)).toBe(false);

    // Diagonal shortcut crossing the gate plane beyond the lateral bound.
    const prevCut = at(gate3, -20, -170);
    const curCut = at(gate3, 20, -170);
    expect(isPassingGate(gate3, curCut.x, curCut.y, prevCut.x, prevCut.y, gate3.z)).toBe(false);
  });

  it('does not double-count when reversing back over the gate and crossing again', () => {
    const world = courseRouteToVoxelWorld(VOXEL_ASCENT, getVoxelAscentRoute('main-ascent'));
    const racer = {
      id: 'test', x: 0, y: 0, z: 0, prevX: 0, prevY: 0, prevZ: 0,
      nextGate: 3, s: 0, startedLap: true, finished: false,
      lapTimes: [], bestLapMs: null, lastLapMs: null, lapStartTime: 0, lap: 0, passedHalf: false,
    } as unknown as RacerState;
    const step = (along: number, prevAlong: number, elapsed: number) => {
      const cur = at(gate3, along, 139);
      const prev = at(gate3, prevAlong, 139);
      racer.x = cur.x;
      racer.y = cur.y;
      racer.prevX = prev.x;
      racer.prevY = prev.y;
      racer.z = world.groundHeightFor(cur.x, cur.y, 100);
      const hit = world.nearestRoadPoint(cur.x, cur.y, racer.z);
      world.advanceProgress(racer, racer.s, hit, elapsed, 1);
    };
    step(20, -20, 0.1); // forward crossing at lateral 139 -> passes gate 3
    expect(racer.nextGate).toBe(4);
    step(-20, 20, 0.2); // reverse back over the same plane
    expect(racer.nextGate).toBe(4);
    step(20, -20, 0.3); // forward again over the old plane: no double count
    expect(racer.nextGate).toBe(4);
  }, 120000);
});
