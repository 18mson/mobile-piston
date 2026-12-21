import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createWorldForEvent,
  getAlpinePackage,
  primeWorldEventRuntime,
  worldEventHashMatches,
  worldHashForTrack,
  worldPackageHash,
} from '../src/game/world/eventRegistry';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { GameRoom } from '../server/room';
import { RaceSim, type RaceOptions } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';
import type { ServerMessage } from '../src/game/types';
import type { VoxelGrid } from '../src/game/voxel/grid';

/**
 * W13 guards (plan §11): package hash handshake for world events,
 * room broadcast of the hash, Node-side runtime priming (server path),
 * and bit-identical cross-instance simulation from the same package.
 */

const pkg = loadAlpineWorldPackage();

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

let masks: WorldMasks;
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
  masks = {
    width: pkg.manifest.refWidthPx,
    height: pkg.manifest.refHeightPx,
    asphalt,
    dirt,
    water,
    waterUpper,
    mountain,
  };
}, 30_000);

describe('world package hash (handshake)', () => {
  it('is stable for the same package and changes with content', () => {
    const hash = worldPackageHash(pkg);
    expect(hash).toMatch(/^[0-9a-f]{8}$/);
    expect(worldPackageHash(pkg)).toBe(hash);
    const modified = JSON.parse(JSON.stringify(pkg)) as typeof pkg;
    modified.events[0].name = 'Tampered Event';
    expect(worldPackageHash(modified)).not.toBe(hash);
    // Cache still holds the original pkg hash afterwards.
    expect(worldPackageHash(pkg)).toBe(hash);
  });

  it('matches only the exact advertised hash for event tracks', () => {
    const hash = worldHashForTrack('event:alpine:highway-dash');
    expect(hash).toBe(worldPackageHash(pkg));
    expect(worldHashForTrack('lereng-kopi')).toBeUndefined();
    expect(worldEventHashMatches('event:alpine:highway-dash', hash)).toBe(true);
    expect(worldEventHashMatches('event:alpine:highway-dash', 'deadbeef')).toBe(false);
    expect(worldEventHashMatches('event:alpine:highway-dash', undefined)).toBe(false);
    expect(worldEventHashMatches('lereng-kopi', undefined)).toBe(true);
  });
});

describe('room handshake broadcast', () => {
  it('carries worldHash in room_state and race_started for event tracks', async () => {
    const hash = worldHashForTrack('event:alpine:highway-dash')!;
    const room = new GameRoom('EVT12', 'event:alpine:highway-dash', 'host1', hash);
    const hostMsgs: ServerMessage[] = [];
    room.addMember('host1', 'Host', 'mcqueen', 0, (m) => hostMsgs.push(m));
    room.addMember('guest1', 'Guest', 'chick', 2, () => {});
    const stateMsg = hostMsgs.find((m) => m.type === 'room_state');
    expect(stateMsg?.type === 'room_state' && stateMsg.worldHash).toBe(hash);

    const started = await room.startRace('host1', false);
    expect(started).toBe(true);
    const raceMsg = hostMsgs.find((m) => m.type === 'race_started');
    expect(raceMsg?.type === 'race_started' && raceMsg.worldHash).toBe(hash);
    expect(raceMsg?.type === 'race_started' && raceMsg.trackId).toBe('event:alpine:highway-dash');
  }, 60_000);

  it('primes the shared runtime in Node (server path) and caches it', async () => {
    const first = await primeWorldEventRuntime('event:alpine:highway-dash');
    const second = await primeWorldEventRuntime('event:alpine:highway-dash');
    expect(second).toBe(first);
    expect(first.grid.colsX).toBe(2576);
    expect(first.track.id).toBe('event:alpine:highway-dash');
  }, 60_000);
});

describe('cross-instance determinism', () => {
  it('builds bit-identical grids and sims from the same package', () => {
    const gridA: VoxelGrid = voxelizeWorldPackage(pkg, masks);
    const gridB: VoxelGrid = voxelizeWorldPackage(pkg, masks);
    expect(gridB.heights).toEqual(gridA.heights);
    expect(gridB.materials).toEqual(gridA.materials);
    expect(gridB.deckLevels).toEqual(gridA.deckLevels);

    const ev = pkg.events.find((e) => e.id === 'highway-dash')!;
    const hostQuery = createWorldForEvent(pkg, ev, gridA).query;
    const guestQuery = createWorldForEvent(pkg, ev, gridB).query;
    const options: RaceOptions = {
      participants: [{ id: 'p1', label: 'P1', carId: 'mcqueen' }],
      fillWithAi: false,
    };
    const host = new RaceSim(hostQuery, 'mcqueen', options);
    const guest = new RaceSim(guestQuery, 'mcqueen', options);
    for (let step = 0; step < 900; step += 1) {
      const input = computeAiInput(host.player, host.racers, host.world, host.elapsed);
      host.update(1 / 120, input);
      guest.update(1 / 120, input);
    }
    expect(guest.player.x).toBe(host.player.x);
    expect(guest.player.y).toBe(host.player.y);
    expect(guest.player.z).toBe(host.player.z);
    expect(guest.player.s).toBe(host.player.s);
    expect(host.player.s).toBeGreaterThan(1000);
  }, 60_000);
});
