import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractChunkInput, meshChunk, worldAreaTint } from '../src/game/voxel/mesher';
import { VoxelGrid } from '../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_CONCRETE, MAT_GRASS, MAT_POND } from '../src/game/voxel/materials';
import { ambientMix, nearestWaterDistanceWu } from '../src/game/audio';
import { createWaterfallFoam, WATERFALL_POINTS_REF } from '../src/game/render3d/voxelWorld';
import { WeatherTimeline } from '../src/game/weather';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { createWorldForEvent } from '../src/game/world/eventRegistry';
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

/**
 * W11 polish guards (plan §10/§11): regional grass tint, long baked
 * shadows in the mesher, ambient wind/river mix + water proximity,
 * waterfall foam+streaks, and dynamic weather over a world event.
 */

describe('worldAreaTint', () => {
  it('deepens south-east grass toward jungle and pales north-west grass', () => {
    const se = worldAreaTint(2576, 1449, 2200, 1200, MAT_GRASS);
    const nw = worldAreaTint(2576, 1449, 200, 200, MAT_GRASS);
    expect(se[0]).toBeLessThan(nw[0]); // less red in the jungle SE
    expect(se[1]).toBeGreaterThan(se[0]); // green-dominant
    expect(se[2]).toBeLessThan(se[1]);
  });

  it('leaves non-grass materials untinted', () => {
    expect(worldAreaTint(2576, 1449, 2200, 1200, MAT_ASPHALT)).toEqual([1, 1, 1]);
  });
});

describe('mesher long baked shadows', () => {
  function shadowGrid(): VoxelGrid {
    const grid = new VoxelGrid(128, 128, 0, MAT_GRASS);
    for (let y = 20; y < 24; y += 1) {
      for (let x = 20; x < 24; x += 1) {
        grid.setColumn(x, y, 6, MAT_CONCRETE);
      }
    }
    return grid;
  }

  it('darkens top faces north-west of a raised block (sun azimuth shadow)', () => {
    const grid = shadowGrid();
    const input = extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0, grid.overlays.get(0));
    const out = meshChunk(input);
    let shadowedVertex = false;
    let litSouthVertex = true;
    for (let v = 0; v < out.vertexCount; v += 1) {
      const lx = out.vertices[v * 8];
      const ly = out.vertices[v * 8 + 1];
      const lz = out.vertices[v * 8 + 2];
      const ao = out.vertices[v * 8 + 3] & 3;
      if (lz === 32 && lx < 20 && ly < 20 && ao === 0) shadowedVertex = true;
      if (lz === 32 && ly >= 40 && ao === 0) litSouthVertex = false;
    }
    expect(shadowedVertex).toBe(true);
    expect(litSouthVertex).toBe(true);
  });
});

describe('ambient audio mix', () => {
  it('raises wind with speed/altitude/rain and river near water', () => {
    const calm = ambientMix(0, 0, Infinity, 0);
    expect(calm.river).toBe(0);
    expect(calm.wind).toBeCloseTo(0.1, 2);
    const wild = ambientMix(300, 80, 30, 0.5);
    expect(wild.wind).toBe(0.8);
    expect(wild.river).toBeGreaterThan(0.6);
    expect(wild.river).toBeLessThanOrEqual(0.8);
  });

  it('finds the nearest water column distance', () => {
    const grid = new VoxelGrid(40, 40, 0, MAT_GRASS);
    grid.materials[10 * grid.colsX + 15] = MAT_POND;
    const near = nearestWaterDistanceWu(grid, 21, 21);
    expect(near).toBeGreaterThan(5);
    expect(near).toBeLessThanOrEqual(12);
    expect(nearestWaterDistanceWu(grid, 21, 21, 4)).toBe(Infinity);
  });
});

describe('waterfall foam + streaks', () => {
  it('builds a disc and a streak per waterfall point', () => {
    const grid = new VoxelGrid(5152, 2898, 0, MAT_GRASS);
    const group = createWaterfallFoam(grid);
    try {
      expect(group.children).toHaveLength(WATERFALL_POINTS_REF.length * 2);
      const textures = group.userData.streakTextures as { offset: { y: number }; dispose(): void }[];
      expect(textures).toHaveLength(WATERFALL_POINTS_REF.length);
      textures.forEach((tex, i) => {
        tex.offset.y = -((i * 0.37) % 1);
        expect(Number.isFinite(tex.offset.y)).toBe(true);
      });
    } finally {
      group.traverse((obj) => {
        const mesh = obj as { geometry?: { dispose(): void }; material?: { dispose(): void } };
        mesh.geometry?.dispose();
        mesh.material?.dispose();
      });
      (group.userData.streakTextures as { dispose(): void }[]).forEach((t) => t.dispose());
    }
  });
});

const pkg = loadAlpineWorldPackage();
let grid: VoxelGrid;

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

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

describe('dynamic weather over a world event', () => {
  it('varies wetness over time (timeline)', () => {
    const timeline = new WeatherTimeline({ mode: 'dynamic', seed: 7 });
    let min = 1;
    let max = 0;
    for (let s = 0; s <= 180; s += 5) {
      const w = timeline.at(s).wetness;
      min = Math.min(min, w);
      max = Math.max(max, w);
    }
    expect(max - min).toBeGreaterThan(0.5);
  });

  it('drives a dirt event through changing weather without errors', () => {
    const ev = pkg.events.find((e) => e.id === 'touge-utara')!;
    const { query } = createWorldForEvent(pkg, ev, grid);
    const race = new RaceSim(query, 'mcqueen', {
      participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
      fillWithAi: false,
      weather: { mode: 'dynamic', seed: 7 },
      playerTire: 'terrain',
    });
    let sawWet = false;
    let sawDry = false;
    for (let steps = 0; steps < 120 * 25; steps += 1) {
      const input = computeAiInput(race.player, race.racers, query, race.elapsed);
      race.update(1 / 120, input);
      if (race.currentWeather.wetness > 0.3) sawWet = true;
      if (race.currentWeather.wetness < 0.1) sawDry = true;
    }
    expect(Number.isFinite(race.player.x)).toBe(true);
    expect(race.player.s).toBeGreaterThan(1000);
    expect(race.snapshot('racing', null).weather).toBeDefined();
    // Seed 7's dynamic timeline transitions within the first 25 s.
    expect(sawWet && sawDry).toBe(true);
  }, 30_000);
});
