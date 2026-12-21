import { describe, expect, it } from 'vitest';
import { WorldTraffic } from '../src/game/world/traffic';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { createTrafficCarMesh, createTrafficGroup } from '../src/game/render3d/voxelWorld';
import type { RoadGraph } from '../src/game/world/worldPackage';

/**
 * W12 guards (plan §1/§11): decorative NPC cars follow the road graph,
 * turn at junctions, respect one-way edges, reverse at dead ends, keep
 * density adaptive around the focus, and are deterministic per seed.
 * Cars never collide with the player by construction (renderer-only).
 */

function lineGraph(): RoadGraph {
  return {
    nodes: [
      { id: 'a', x: 0, y: 0, layer: 0 },
      { id: 'b', x: 50, y: 0, layer: 0 },
      { id: 'c', x: 100, y: 0, layer: 0 },
      { id: 'd', x: 50, y: 50, layer: 0 },
    ],
    edges: [
      { id: 'ab', a: 'a', b: 'b', surface: 'asphalt', widthPx: 40, layer: 0, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }] },
      { id: 'bc', a: 'b', b: 'c', surface: 'asphalt', widthPx: 40, layer: 0, points: [{ x: 50, y: 0 }, { x: 100, y: 0 }] },
      { id: 'bd', a: 'b', b: 'd', surface: 'dirt', widthPx: 40, layer: 0, points: [{ x: 50, y: 0 }, { x: 50, y: 50 }] },
    ],
  };
}

describe('WorldTraffic simulation', () => {
  it('advances cars along edges and turns at junctions', () => {
    const sim = new WorldTraffic(lineGraph(), 2, { x: 100, y: 0 }, { count: 4, seed: 5, spawnBandWu: [30, 160] });
    expect(sim.cars.length).toBeGreaterThan(0);
    const before = sim.cars.map((c) => ({ x: c.x, y: c.y }));
    for (let i = 0; i < 600; i += 1) sim.update(1 / 60, { x: 100, y: 0 });
    expect(sim.cars.length).toBeGreaterThan(0);
    let moved = 0;
    for (const car of sim.cars) {
      expect(Number.isFinite(car.x)).toBe(true);
      expect(Number.isFinite(car.y)).toBe(true);
    }
    for (let i = 0; i < Math.min(before.length, sim.cars.length); i += 1) {
      moved += Math.hypot(sim.cars[i].x - before[i].x, sim.cars[i].y - before[i].y);
    }
    expect(moved).toBeGreaterThan(0);
    // All cars stay inside the synthetic world bounds (with lane offset).
    for (const car of sim.cars) {
      expect(car.x).toBeGreaterThanOrEqual(-30);
      expect(car.x).toBeLessThanOrEqual(230);
      expect(car.y).toBeGreaterThanOrEqual(-30);
      expect(car.y).toBeLessThanOrEqual(130);
    }
  });

  it('reverses at dead ends instead of disappearing', () => {
    const graph: RoadGraph = {
      nodes: [
        { id: 'a', x: 0, y: 0, layer: 0 },
        { id: 'b', x: 60, y: 0, layer: 0 },
      ],
      edges: [
        { id: 'only', a: 'a', b: 'b', surface: 'dirt', widthPx: 30, layer: 0, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }] },
      ],
    };
    const sim = new WorldTraffic(graph, 2, { x: 60, y: 0 }, { count: 1, seed: 3, spawnBandWu: [20, 140] });
    expect(sim.cars).toHaveLength(1);
    const dirs = new Set<number>();
    for (let i = 0; i < 60 * 30; i += 1) {
      sim.update(1 / 60, { x: 60, y: 0 });
      expect(sim.cars).toHaveLength(1);
      dirs.add(sim.cars[0].dir);
    }
    expect(dirs).toEqual(new Set([1, -1]));
  });

  it('never travels the wrong way on one-way edges', () => {
    const graph: RoadGraph = {
      nodes: [
        { id: 'a', x: 0, y: 0, layer: 0 },
        { id: 'b', x: 60, y: 0, layer: 0 },
        { id: 'c', x: 60, y: 60, layer: 0 },
      ],
      edges: [
        { id: 'oneway', a: 'a', b: 'b', surface: 'asphalt', widthPx: 30, layer: 0, oneWay: true, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }] },
        { id: 'link', a: 'b', b: 'c', surface: 'asphalt', widthPx: 30, layer: 0, points: [{ x: 60, y: 0 }, { x: 60, y: 60 }] },
        { id: 'back', a: 'c', b: 'a', surface: 'asphalt', widthPx: 30, layer: 0, points: [{ x: 60, y: 60 }, { x: 0, y: 0 }] },
      ],
    };
    const sim = new WorldTraffic(graph, 2, { x: 60, y: 0 }, { count: 6, seed: 9, spawnBandWu: [10, 200] });
    for (let i = 0; i < 60 * 20; i += 1) {
      sim.update(1 / 60, { x: 60, y: 0 });
      for (const car of sim.cars) {
        if (car.edgeId === 'oneway') expect(car.dir).toBe(1);
      }
    }
  });

  it('respawns cars around a moved focus and stays deterministic', () => {
    const run = (): { x: number; y: number }[] => {
      const sim = new WorldTraffic(lineGraph(), 2, { x: 100, y: 0 }, { count: 4, seed: 11, spawnBandWu: [30, 160] });
      for (let i = 0; i < 600; i += 1) sim.update(1 / 60, { x: 100, y: 0 });
      // Teleport focus far away: old cars despawn, new ones spawn nearby.
      for (let i = 0; i < 600; i += 1) sim.update(1 / 60, { x: 10000, y: 10000 });
      return sim.cars.map((c) => ({ x: Math.round(c.x * 100) / 100, y: Math.round(c.y * 100) / 100 }));
    };
    const first = run();
    const second = run();
    expect(second).toEqual(first);
  });

  it('runs on the real alpine graph around the west hub', () => {
    const pkg = loadAlpineWorldPackage();
    const sim = new WorldTraffic(pkg.graph, pkg.manifest.pxToWu, { x: 120, y: 2430 }, { count: 12, seed: 42 });
    expect(sim.cars.length).toBeGreaterThan(0);
    const startXs = sim.cars.map((c) => c.x);
    for (let i = 0; i < 1200; i += 1) sim.update(1 / 60, { x: 120, y: 2430 });
    expect(sim.cars.length).toBeGreaterThan(0);
    let moved = 0;
    sim.cars.forEach((car, i) => {
      expect(Number.isFinite(car.x)).toBe(true);
      expect(Number.isFinite(car.y)).toBe(true);
      if (i < startXs.length) moved += Math.abs(car.x - startXs[i]);
    });
    expect(moved).toBeGreaterThan(0);
  });
});

describe('traffic group (boot regression)', () => {
  // Regression: createVoxelWorld ran `trafficGroup!.name = ...` even when
  // traffic was null (builtin tracks), throwing during engine boot and
  // bricking the game behind a misleading WebGL error screen.
  it('returns null without throwing when traffic is disabled', () => {
    expect(createTrafficGroup(null)).toBeNull();
  });

  it('creates a named group when traffic is active', () => {
    const sim = new WorldTraffic(lineGraph(), 2, { x: 100, y: 0 }, { count: 1, seed: 1 });
    const group = createTrafficGroup(sim);
    expect(group?.name).toBe('world-traffic');
  });
});

describe('traffic car mesh', () => {
  it('builds a small car group (body, cabin, wheels)', () => {
    const mesh = createTrafficCarMesh(0);
    expect(mesh.children.length).toBeGreaterThanOrEqual(6);
    const other = createTrafficCarMesh(7);
    expect(other.children.length).toBe(mesh.children.length);
  });
});
