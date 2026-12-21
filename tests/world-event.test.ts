import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEventTrack } from '../src/game/world/eventAdapter';
import { createWorldForEvent, getWorldEventTrack } from '../src/game/world/eventRegistry';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { getTrack, isValidTrackId, TRACK_ORDER } from '../src/game/track/tracks';
import { isWorldEventTrackId, parseWorldEventTrackId } from '../src/game/types';
import type { VoxelGrid } from '../src/game/voxel/grid';
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

/**
 * W5 guards (plan §7, §11): event adapter, dynamic TrackId + cache,
 * corridor wall/warn, connectivity of every authored event, and headless
 * AI completions of highway-dash + touge-utara.
 */

const pkg = loadAlpineWorldPackage();

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

let grid: VoxelGrid;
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

function soloRace(eventId: string): RaceSim {
  const ev = pkg.events.find((e) => e.id === eventId)!;
  const { query } = createWorldForEvent(pkg, ev, grid);
  return new RaceSim(query, 'mcqueen', {
    participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
    fillWithAi: false,
  });
}

function runAutopilot(race: RaceSim, maxSteps: number): number {
  let steps = 0;
  while (!race.playerFinished && steps < maxSteps) {
    const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
    race.update(1 / 120, input);
    steps += 1;
  }
  return steps;
}

describe('event adapter', () => {
  it('builds highway-dash as a sprint with monotonic gates and no dirt zones', () => {
    const ev = pkg.events.find((e) => e.id === 'highway-dash')!;
    const { track, gates } = buildEventTrack(pkg, ev);
    expect(track.id).toBe('event:alpine:highway-dash');
    expect(track.sprint).toBe(true);
    expect(track.length).toBeGreaterThan(4000);
    expect(track.worldWidth).toBe(5152);
    expect(gates).toHaveLength(ev.checkpoints.length);
    for (let i = 1; i < gates.length; i += 1) {
      expect(gates[i].s).toBeGreaterThan(gates[i - 1].s);
    }
    expect(gates[0].s).toBeGreaterThanOrEqual(150);
    expect(track.surfaces ?? []).toHaveLength(0);
    expect(track.gridSlots.length).toBeGreaterThan(0);
  });

  it('builds touge-utara with dirt surface zones along the route', () => {
    const ev = pkg.events.find((e) => e.id === 'touge-utara')!;
    const { track, gates } = buildEventTrack(pkg, ev);
    expect(track.sprint).toBe(true);
    expect(gates).toHaveLength(5);
    const dirtZones = (track.surfaces ?? []).filter((z) => z.kind === 'dirt');
    expect(dirtZones.length).toBeGreaterThan(0);
    const dirtCoverage = dirtZones.reduce((sum, z) => sum + z.length, 0);
    expect(dirtCoverage).toBeGreaterThan(track.length * 0.4);
  });

  it('builds pit-grand-prix as a closed circuit', () => {
    const ev = pkg.events.find((e) => e.id === 'pit-grand-prix')!;
    const { track } = buildEventTrack(pkg, ev);
    expect(track.sprint).toBeFalsy();
    expect(track.length).toBeGreaterThan(3000);
  });
});

describe('dynamic TrackId + registry cache', () => {
  it('parses and formats world-event ids', () => {
    expect(parseWorldEventTrackId('event:alpine:touge-utara')).toEqual({ worldId: 'alpine', eventId: 'touge-utara' });
    expect(isWorldEventTrackId('event:alpine:x')).toBe(true);
    expect(isWorldEventTrackId('lereng-kopi')).toBe(false);
    expect(isWorldEventTrackId('event:alpine')).toBe(false);
  });

  it('resolves event tracks through getTrack with caching (identity)', () => {
    const first = getTrack('event:alpine:highway-dash');
    const started = performance.now();
    const second = getTrack('event:alpine:highway-dash');
    expect(second).toBe(first);
    expect(performance.now() - started).toBeLessThan(500);
    expect(getWorldEventTrack('event:alpine:touge-utara').id).toBe('event:alpine:touge-utara');
  });

  it('validates builtin and event ids, rejects unknown events', () => {
    expect(isValidTrackId('lereng-kopi')).toBe(true);
    expect(isValidTrackId('event:alpine:highway-dash')).toBe(true);
    expect(isValidTrackId('event:alpine:nope')).toBe(false);
    expect(isValidTrackId('event:other:highway-dash')).toBe(false);
    expect(isValidTrackId(42)).toBe(false);
    expect(TRACK_ORDER).not.toContain('event:alpine:highway-dash' as never);
  });
});

describe('world-event connectivity (voxel grid)', () => {
  it('validates gate connectivity for every authored event', () => {
    for (const ev of pkg.events) {
      const { query } = createWorldForEvent(pkg, ev, grid);
      const result = query.validateConnectivity();
      expect(result.connected, `${ev.id}: broken at gate ${result.brokenGateIndex}`).toBe(true);
    }
  }, 60_000);
});

describe('corridor behavior', () => {
  it('corridor-wall clamps the car inside the corridor', () => {
    const ev = pkg.events.find((e) => e.id === 'pit-grand-prix')!;
    const { query, track } = createWorldForEvent(pkg, ev, grid);
    const sample = track.samples[Math.floor(track.samples.length / 2)];
    const halfW = query.corridorHalfWidthWu!;
    const x = sample.x + sample.nx * (halfW + 300);
    const y = sample.y + sample.ny * (halfW + 300);
    const boundary = query.queryBoundary(x, y, 0, 8);
    expect(boundary.contacts.length).toBeGreaterThan(0);
    const clamped = boundary.contacts[boundary.contacts.length - 1];
    const hit = query.nearestRoadPoint(clamped.clampedX, clamped.clampedY);
    expect(Math.abs(hit.side)).toBeLessThanOrEqual(halfW);
  });

  it('corridor-warn flags off-corridor then respawns onto the route', () => {
    const race = soloRace('grand-tour');
    const sample = race.world.sampleAtDistance(400);
    const halfW = race.world.corridorHalfWidthWu ?? 170;
    race.player.x = sample.x + sample.nx * (halfW + 250);
    race.player.y = sample.y + sample.ny * (halfW + 250);
    race.player.vx = 0;
    race.player.vy = 0;
    race.player.corridorTime = 0;
    // Immediate snapshot already flags the player off-corridor.
    expect(race.snapshot('racing', null).offCorridor).toBe(true);
    // Hold still outside the corridor: after the grace period the sim
    // respawns the car onto the nearest route point.
    for (let i = 0; i < 120 * 5; i += 1) {
      race.update(1 / 120, { steer: 0, brake: true, nitro: false, pause: false });
      if ((race.player.corridorTime ?? 0) === 0 && i > 60) break;
    }
    const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
    expect(hit.distance).toBeLessThan(60);
    expect(race.snapshot('racing', null).gateCount).toBeGreaterThan(0);
  }, 30_000);
});

describe('headless AI completions', () => {
  it('autopilot finishes highway-dash and touge-utara 10 times each without stalls', () => {
    for (const eventId of ['highway-dash', 'touge-utara']) {
      for (let run = 0; run < 10; run += 1) {
        const race = soloRace(eventId);
        runAutopilot(race, 120 * 300);
        expect(race.playerFinished, `${eventId} run ${run}`).toBe(true);
        expect(Number.isFinite(race.player.x)).toBe(true);
        expect(Number.isFinite(race.player.y)).toBe(true);
      }
    }
  }, 120_000);

  it('finishes a full 8-car highway-dash race', () => {
    const ev = pkg.events.find((e) => e.id === 'highway-dash')!;
    const { query } = createWorldForEvent(pkg, ev, grid);
    const race = new RaceSim(query, 'mcqueen');
    expect(race.racers).toHaveLength(8);
    runAutopilot(race, 120 * 300);
    expect(race.playerFinished).toBe(true);
    for (const racer of race.racers) {
      expect(Number.isFinite(racer.x)).toBe(true);
      expect(Number.isFinite(racer.y)).toBe(true);
      expect(Number.isFinite(racer.z ?? 0)).toBe(true);
    }
    race.completeRace();
    const results = race.results(null);
    expect(results.results).toHaveLength(8);
  }, 120_000);
});
