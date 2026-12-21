import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEventTrack, navigationPathPoints } from '../src/game/world/eventAdapter';
import { createWorldForEvent } from '../src/game/world/eventRegistry';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { isPassingGate, type CheckpointGate } from '../src/game/voxel/nav';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';
import type { RacerState } from '../src/game/types';
import { getCar } from '../src/game/data/cars';

/**
 * W6 guards (plan §8.2, §11): sequential checkpoint rejection, deck-aware
 * gate passing (no trigger from the road below), optional-skip + time
 * bonus, gate heading orientation, and graph navigation paths.
 */

const pkg = loadAlpineWorldPackage();

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

let grid: ReturnType<typeof voxelizeWorldPackage>;
beforeAll(async () => {
  const dir = new URL('../src/game/world/packages/alpine/masks/', import.meta.url).pathname;
  const read = (name: string): Promise<Uint8Array> => loadPngMask(`${dir}${name}.png`);
  const [asphalt, dirt, water, waterUpper, mountain] = await Promise.all([
    read('asphalt'),
    read('dirt'),
    read('water'),
    read('water_upper'),
    read('mountain'),
  ]);
  const masks: WorldMasks = {
    width: pkg.manifest.refWidthPx,
    height: pkg.manifest.refHeightPx,
    asphalt,
    dirt,
    water,
    waterUpper,
    mountain,
  };
  grid = voxelizeWorldPackage(pkg, masks);
}, 30_000);

function makeRacer(partial: Partial<RacerState>): RacerState {
  return {
    id: 'test',
    label: 'TEST',
    carId: 'mcqueen',
    number: 1,
    isPlayer: true,
    palette: getCar('mcqueen').palette,
    skill: 1,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    steer: 0,
    nitro: 50,
    nitroActive: false,
    drifting: false,
    lap: 0,
    s: 0,
    progress: 0,
    startedLap: false,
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
    prevX: 0,
    prevY: 0,
    wrongWay: false,
    wrongWayTime: 0,
    yawRate: 0,
    longAccel: 0,
    ...partial,
  } as RacerState;
}

describe('isPassingGate deck awareness', () => {
  const deckGate: CheckpointGate = {
    index: 1,
    x: 100,
    y: 100,
    tx: 1,
    ty: 0,
    nx: 0,
    ny: 1,
    halfWidth: 40,
    s: 500,
    layer: 1,
    z: 10,
  };

  it('triggers at deck elevation but not from the road below or above', () => {
    expect(isPassingGate(deckGate, 120, 100, 80, 100, 10)).toBe(true);
    expect(isPassingGate(deckGate, 120, 100, 80, 100, 0)).toBe(false);
    expect(isPassingGate(deckGate, 120, 100, 80, 100, 14)).toBe(false);
  });

  it('ignores elevation for legacy gates without a layer', () => {
    const legacy: CheckpointGate = { ...deckGate, layer: undefined, z: undefined };
    expect(isPassingGate(legacy, 120, 100, 80, 100, 0)).toBe(true);
  });
});

describe('adapter gate metadata', () => {
  it('marks the D6 checkpoint gate with deck height from the deck segment', () => {
    const ev = pkg.events.find((e) => e.id === 'touge-utara')!;
    const { gates } = buildEventTrack(pkg, ev);
    const d6Gate = gates[1];
    expect(d6Gate.layer).toBe(1);
    // Gate z resolves to the built slab height at the gate column,
    // which is at least the authored D6 file height (auto-clearance on
    // legacy S builds may raise it further).
    expect(d6Gate.z!).toBeGreaterThanOrEqual(pkg.decks.find((d) => d.id === 'D6')!.zDeckWu - 0.5);
  });

  it('orients gate-kind checkpoints by headingDeg', () => {
    const ev = pkg.events.find((e) => e.id === 'highway-dash')!;
    const modified = {
      ...ev,
      checkpoints: ev.checkpoints.map((cp, i) => (i === 1 ? { ...cp, kind: 'gate' as const, headingDeg: 90 } : cp)),
    };
    const { gates } = buildEventTrack(pkg, modified);
    expect(Math.abs(gates[1].tx)).toBeLessThan(0.01);
    expect(gates[1].ty).toBeCloseTo(1, 1);
  });

  it('copies optional + time bonus onto gates', () => {
    const ev = pkg.events.find((e) => e.id === 'highway-dash')!;
    const modified = {
      ...ev,
      checkpoints: ev.checkpoints.map((cp, i) => (i === 1 ? { ...cp, optional: true, timeBonusSec: 5 } : cp)),
    };
    const { gates } = buildEventTrack(pkg, modified);
    expect(gates[1].optional).toBe(true);
    expect(gates[1].timeBonusSec).toBe(5);
  });
});

describe('sequential gate progression (real highway-dash query)', () => {
  function highwayQuery() {
    const ev = pkg.events.find((e) => e.id === 'highway-dash')!;
    return createWorldForEvent(pkg, ev, grid);
  }

  function crossGate(query: VoxelWorldQuery, gate: CheckpointGate, z: number): RacerState {
    const prevX = gate.x - gate.tx * 30;
    const prevY = gate.y - gate.ty * 30;
    const x = gate.x + gate.tx * 30;
    const y = gate.y + gate.ty * 30;
    const racer = makeRacer({ x, y, prevX, prevY, z, nextGate: 1, s: gate.s, lapStartTime: 10 });
    const hit = query.nearestRoadPoint(x, y);
    query.advanceProgress(racer, gate.s - 40, hit, 12, 1);
    return racer;
  }

  it('rejects out-of-order checkpoint passes', () => {
    const { query } = highwayQuery();
    const gates = (query as VoxelWorldQuery).gates;
    const gate2 = gates[2];
    const racer = crossGate(query, gate2, gate2.z ?? 0);
    expect(racer.nextGate).toBe(1);
    expect(racer.finished).toBe(false);
  });

  it('advances in order and wall-clock bonus applies on the optional gate', () => {
    const baseEv = pkg.events.find((e) => e.id === 'highway-dash')!;
    const modified = {
      ...baseEv,
      checkpoints: baseEv.checkpoints.map((cp, i) => (i === 1 ? { ...cp, optional: true, timeBonusSec: 5 } : cp)),
    };
    const built = buildEventTrack(pkg, modified);
    const query = new VoxelWorldQuery(built.track, grid, built.gates);
    const gates = query.gates;
    // Cross gate 1 (optional, +5s bonus): lapStartTime 10 -> 5, nextGate 2.
    const afterFirst = crossGate(query, gates[1], gates[1].z ?? 0);
    expect(afterFirst.nextGate).toBe(2);
    expect(afterFirst.lapStartTime).toBeCloseTo(5, 3);
  });

  it('skips a missed optional gate when the next gate is passed', () => {
    const baseEv = pkg.events.find((e) => e.id === 'highway-dash')!;
    const modified = {
      ...baseEv,
      checkpoints: baseEv.checkpoints.map((cp, i) => (i === 1 ? { ...cp, optional: true, timeBonusSec: 5 } : cp)),
    };
    const built = buildEventTrack(pkg, modified);
    const query = new VoxelWorldQuery(built.track, grid, built.gates);
    const gates = query.gates;
    // Cross the finish gate (index 2) while target is still optional gate 1:
    // progression must skip ahead and finish, without the bonus.
    const racer = crossGate(query, gates[2], gates[2].z ?? 0);
    expect(racer.finished).toBe(true);
    expect(racer.lapStartTime).toBe(10);
  });

  it('does not trigger the D6 deck gate from the road below the bridge', () => {
    const ev = pkg.events.find((e) => e.id === 'touge-utara')!;
    const { query } = createWorldForEvent(pkg, ev, grid);
    const gates = (query as VoxelWorldQuery).gates;
    const d6Gate = gates[1];
    // Constructor resolves gate z to the built slab level at the gate
    // column (quantized), within half a voxel of the authored height.
    expect(d6Gate.z!).toBeGreaterThanOrEqual(pkg.decks.find((d) => d.id === 'D6')!.zDeckWu - 0.5);
    const below = crossGate(query, d6Gate, 0);
    expect(below.nextGate).toBe(1);
    const onDeck = makeRacer({
      x: d6Gate.x + d6Gate.tx * 30,
      y: d6Gate.y + d6Gate.ty * 30,
      prevX: d6Gate.x - d6Gate.tx * 30,
      prevY: d6Gate.y - d6Gate.ty * 30,
      z: d6Gate.z,
      nextGate: 1,
      s: d6Gate.s,
      lapStartTime: 0,
    });
    query.advanceProgress(onDeck, d6Gate.s - 40, query.nearestRoadPoint(onDeck.x, onDeck.y), 12, 1);
    expect(onDeck.nextGate).toBe(2);
  });
});

describe('navigation path helper', () => {
  it('routes from west-gate toward the pit checkpoint along the graph', () => {
    const from = { x: 120, y: 2430 };
    const target = { x: 3300, y: 1400 };
    const points = navigationPathPoints(pkg, from, target);
    expect(points.length).toBeGreaterThan(2);
    expect(points[0]).toEqual(from);
    expect(points[points.length - 1]).toEqual(target);
    let length = 0;
    for (let i = 0; i + 1 < points.length; i += 1) {
      length += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    }
    const straight = Math.hypot(target.x - from.x, target.y - from.y);
    expect(length).toBeGreaterThan(straight * 0.9);
  });
});
