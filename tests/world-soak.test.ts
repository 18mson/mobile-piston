import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DESKTOP_HIGH_PROFILE,
  MOBILE_LOW_PROFILE,
  detectQualityProfile,
} from '../src/game/render3d/qualityProfile';
import {
  createWorldForEvent,
  primeWorldGrid,
  worldPropDensityBucket,
} from '../src/game/world/eventRegistry';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { RaceSim, type RaceOptions } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';
import type { VoxelGrid } from '../src/game/voxel/grid';
import treesSeedJson from '../src/game/world/packages/alpine/graph/raw/trees_seed.json';

/**
 * W14 guards (plan §11): quality profiles adapt chunk radius and dressing
 * density; propDensity changes scatter only (terrain/decks invariant);
 * the shared grid cache separates density buckets; and a headless soak
 * proxy runs every world event plus an extended free-roam stretch over
 * one shared grid without NaNs, progress stalls, or grid mutation.
 *
 * Honest scope: this is NOT the real-time 30-minute browser soak at 60 FPS
 * (needs a low-end device + WebGL). It proves long-run sim stability and
 * shared-grid immutability in CI; frame-time/heap-on-device stays manual.
 */

const pkg = loadAlpineWorldPackage();
const seed = treesSeedJson as [number, number, number][];

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

let masks: WorldMasks;
let denseGrid: VoxelGrid;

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
  denseGrid = voxelizeWorldPackage(pkg, masks, { treeSeed: seed });
}, 60_000);

function countKind(grid: VoxelGrid, kind: string): number {
  return grid.props.filter((p) => p.kind === kind).length;
}
function countTrees(grid: VoxelGrid): number {
  return grid.props.filter((p) => p.kind === 'tree' || p.kind === 'conifer').length;
}

/** Sampled checksum: races must never mutate terrain/materials of the shared grid. */
function gridChecksum(grid: VoxelGrid): number {
  let hash = 0x811c9dc5;
  const mix = (v: number) => {
    hash ^= v & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  for (let i = 0; i < grid.heights.length; i += 613) mix(grid.heights[i]);
  for (let i = 0; i < grid.materials.length; i += 613) mix(grid.materials[i]);
  return hash;
}

describe('quality profiles (W14 adaptivity)', () => {
  it('desktop is full density; mobile-low shrinks chunk radius and dressing', () => {
    expect(DESKTOP_HIGH_PROFILE.propDensity).toBe(1);
    expect(MOBILE_LOW_PROFILE.propDensity).toBeGreaterThan(0);
    expect(MOBILE_LOW_PROFILE.propDensity).toBeLessThan(1);
    expect(MOBILE_LOW_PROFILE.chunkViewRadiusChunks).toBeLessThan(DESKTOP_HIGH_PROFILE.chunkViewRadiusChunks);
    expect(MOBILE_LOW_PROFILE.remeshBudgetPerFrame).toBeLessThanOrEqual(DESKTOP_HIGH_PROFILE.remeshBudgetPerFrame);
  });

  it('detects desktop in Node (no window) and quantizes density buckets', () => {
    const detected = detectQualityProfile();
    expect(detected.tier).toBe('desktop-high');
    expect(detected.propDensity).toBe(1);
    expect(worldPropDensityBucket(undefined)).toBe(1);
    expect(worldPropDensityBucket(0.44)).toBe(0.45);
    expect(worldPropDensityBucket(0.46)).toBe(0.45);
    expect(worldPropDensityBucket(2)).toBe(1);
    expect(worldPropDensityBucket(-1)).toBe(0);
    expect(worldPropDensityBucket(Number.NaN)).toBe(1);
  });
});

describe('propDensity semantics', () => {
  it('changes only scatter counts — terrain, materials and decks stay bit-identical', () => {
    const sparse = voxelizeWorldPackage(pkg, masks, { treeSeed: seed, propDensity: 0 });
    expect(sparse.heights).toEqual(denseGrid.heights);
    expect(sparse.materials).toEqual(denseGrid.materials);
    expect(sparse.deckLevels).toEqual(denseGrid.deckLevels);
    // No procedural scatter at density 0; successfully placed seed trees
    // and landmarks remain. Dense adds exactly the 850 procedural target
    // (rejected seeds are not backfilled — placeLandmarks counts placed).
    expect(countKind(sparse, 'rock')).toBe(0);
    expect(countTrees(sparse)).toBeLessThan(seed.length);
    expect(countTrees(denseGrid) - countTrees(sparse)).toBe(850);
    expect(countKind(denseGrid, 'rock')).toBeGreaterThan(0);
    expect(countKind(sparse, 'grandstand')).toBe(countKind(denseGrid, 'grandstand'));
  }, 60_000);

  it('scales intermediate density proportionally', () => {
    const mid = voxelizeWorldPackage(pkg, masks, { treeSeed: seed, propDensity: 0.45 });
    expect(countTrees(mid)).toBeLessThan(countTrees(denseGrid));
    expect(countTrees(mid)).toBeGreaterThan(countTrees(denseGrid) - 850);
    expect(countKind(mid, 'rock')).toBeLessThan(countKind(denseGrid, 'rock'));
    expect(countKind(mid, 'rock')).toBeGreaterThan(0);
  }, 60_000);

  it('caches grids per density bucket (near-equal densities share one build)', async () => {
    const a = await primeWorldGrid(0.44);
    const b = await primeWorldGrid(0.46);
    const dense = await primeWorldGrid(1);
    expect(b).toBe(a);
    expect(dense).not.toBe(a);
    expect(a.heights).toEqual(dense.heights);
    // Bucket 0.45 still scatters, just fewer rocks than the dense grid.
    expect(countKind(a, 'rock')).toBeGreaterThan(0);
    expect(countKind(a, 'rock')).toBeLessThan(countKind(dense, 'rock'));
  }, 120_000);
});

describe('soak proxy over one shared grid', () => {
  const options: RaceOptions = {
    participants: [{ id: 'p1', label: 'P1', carId: 'mcqueen' }],
    fillWithAi: false,
  };

  function runSim(eventId: string, steps: number): RaceSim {
    const ev = pkg.events.find((e) => e.id === eventId)!;
    const { query } = createWorldForEvent(pkg, ev, denseGrid);
    const sim = new RaceSim(query, 'mcqueen', options);
    for (let i = 0; i < steps; i += 1) {
      const input = computeAiInput(sim.player, sim.racers, sim.world, sim.elapsed);
      sim.update(1 / 120, input);
    }
    return sim;
  }

  function expectFinite(sim: RaceSim): void {
    for (const r of sim.racers) {
      expect(Number.isFinite(r.x)).toBe(true);
      expect(Number.isFinite(r.y)).toBe(true);
      expect(Number.isFinite(r.z)).toBe(true);
      expect(Number.isFinite(r.s)).toBe(true);
      expect(Number.isFinite(r.angle)).toBe(true);
    }
  }

  it('runs every world event without NaNs or stalls and leaves the grid untouched', () => {
    const checksumBefore = gridChecksum(denseGrid);
    const heapBefore = process.memoryUsage().heapUsed;
    for (const ev of pkg.events) {
      // 1800 steps = 15 sim-seconds: pit-grand-prix has a slow rolling
      // start (s≈97 at 7.5s) but is well underway by 15s; circuit events
      // wrap/clamp s per lap, so displacement is asserted alongside s.
      const evDef = pkg.events.find((e) => e.id === ev.id)!;
      const { query } = createWorldForEvent(pkg, evDef, denseGrid);
      const sim = new RaceSim(query, 'mcqueen', options);
      const startX = sim.player.x;
      const startY = sim.player.y;
      for (let i = 0; i < 1800; i += 1) {
        const input = computeAiInput(sim.player, sim.racers, sim.world, sim.elapsed);
        sim.update(1 / 120, input);
      }
      expectFinite(sim);
      expect(sim.player.s, ev.id).toBeGreaterThan(100);
      expect(Math.hypot(sim.player.x - startX, sim.player.y - startY), ev.id).toBeGreaterThan(100);
    }
    expect(gridChecksum(denseGrid)).toBe(checksumBefore);
    // Loose sanity bound only: hot-loop allocations must stay collectable,
    // not grow without limit. Tight heap checks need a device trace.
    const heapGrowthMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
    expect(heapGrowthMb).toBeLessThan(512);
  }, 300_000);

  it('sustains an extended free-roam stretch on the grand-tour backbone', () => {
    const sim = runSim('grand-tour', 600);
    const midS = sim.player.s;
    const sim2steps = 3600;
    for (let i = 0; i < sim2steps; i += 1) {
      const input = computeAiInput(sim.player, sim.racers, sim.world, sim.elapsed);
      sim.update(1 / 120, input);
    }
    expectFinite(sim);
    expect(sim.player.s).toBeGreaterThan(midS);
    expect(sim.elapsed).toBeGreaterThan(30);
  }, 300_000);
});
