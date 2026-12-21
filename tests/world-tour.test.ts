import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { getEventMarkers, nearestEventMarker, createWorldForEvent } from '../src/game/world/eventRegistry';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { createEventMarkerGroup } from '../src/game/render3d/voxelWorld';
import type { VoxelGrid } from '../src/game/voxel/grid';
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

/**
 * W9 free-roam guards (plan §8.1, §11): event markers + nearest-marker
 * prompt data, explore-mode driving west->east without errors, stuck
 * respawn in explore, and sequential event switching over one shared
 * grid without memory growth.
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

function tourRace(): RaceSim {
  const ev = pkg.events.find((e) => e.id === 'grand-tour')!;
  const { query } = createWorldForEvent(pkg, ev, grid);
  return new RaceSim(query, 'mcqueen', {
    explore: true,
    initialPose: { x: 120, y: 2430, angle: 0.3, vx: 0, vy: 0, s: 0 },
  });
}

describe('event markers (registry)', () => {
  it('exposes one marker per authored event at its start node', () => {
    const markers = getEventMarkers();
    expect(markers).toHaveLength(pkg.events.length);
    for (const marker of markers) {
      expect(marker.trackId).toBe(`event:alpine:${marker.trackId.split(':').pop()}`);
      expect(marker.x).toBeGreaterThanOrEqual(0);
      expect(marker.x).toBeLessThanOrEqual(5152);
      expect(marker.y).toBeGreaterThanOrEqual(0);
      expect(marker.y).toBeLessThanOrEqual(2898);
      expect(marker.name.length).toBeGreaterThan(0);
    }
  });

  it('finds the nearest marker within range only', () => {
    const markers = getEventMarkers();
    const westGate = markers.find((m) => m.trackId === 'event:alpine:highway-dash')!;
    expect(nearestEventMarker(markers, westGate.x + 10, westGate.y + 10, 70)?.trackId).toBe(westGate.trackId);
    expect(nearestEventMarker(markers, 2500, 600, 70)).toBeNull();
  });

  it('builds two meshes (pillar + ring) per marker', () => {
    const group = createEventMarkerGroup(getEventMarkers().slice(0, 3), grid);
    try {
      expect(group.children).toHaveLength(6);
    } finally {
      group.traverse((obj) => {
        const mesh = obj as { geometry?: { dispose(): void }; material?: { dispose(): void } };
        mesh.geometry?.dispose();
        mesh.material?.dispose();
      });
    }
  });
});

describe('free-roam explore', () => {
  it('drives from the west hub toward the east without errors', () => {
    const race = tourRace();
    const startX = race.player.x;
    for (let steps = 0; steps < 120 * 25; steps += 1) {
      const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
      race.update(1 / 120, input);
    }
    expect(Number.isFinite(race.player.x)).toBe(true);
    expect(Number.isFinite(race.player.y)).toBe(true);
    expect(Number.isFinite(race.player.z ?? 0)).toBe(true);
    expect(race.player.x).toBeGreaterThan(startX + 600);
  }, 60_000);

  it('respawns onto the road after being stuck off-road', () => {
    const race = tourRace();
    const sample = race.world.sampleAtDistance(400);
    race.player.x = sample.x + sample.nx * 400;
    race.player.y = sample.y + sample.ny * 400;
    race.player.vx = 0;
    race.player.vy = 0;
    race.player.stuckTime = 0;
    for (let steps = 0; steps < 120 * 5; steps += 1) {
      race.update(1 / 120, { steer: 0, brake: true, nitro: false, pause: false });
    }
    const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
    expect(hit.distance).toBeLessThan(80);
  }, 30_000);
});

describe('event switching over the shared grid', () => {
  it('creates three event queries over one grid without growing it', () => {
    const bytesBefore = grid.memoryBytes();
    const propsBefore = grid.props.length;
    const queries = ['highway-dash', 'touge-utara', 'pit-grand-prix'].map((id) => {
      const ev = pkg.events.find((e) => e.id === id)!;
      return createWorldForEvent(pkg, ev, grid).query;
    });
    expect(new Set(queries).size).toBe(3);
    for (const query of queries) {
      expect((query as unknown as { grid: VoxelGrid }).grid).toBe(grid);
    }
    expect(grid.memoryBytes()).toBe(bytesBefore);
    expect(grid.props.length).toBe(propsBefore);
  });
});
