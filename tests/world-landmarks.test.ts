import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { createLandmarkGroup } from '../src/game/render3d/voxelWorld';
import type { VoxelGrid, VoxelPropPlacement } from '../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_CONCRETE, MAT_DIRT, MAT_POND, MAT_STEEL, MAT_WOOD } from '../src/game/voxel/materials';

/**
 * W8 guards (plan §9.4, §11): authored landmarks land on their Appendix-A
 * positions, seed+procedural trees keep clear of road corridors, rocks
 * scatter off-road, placement is seed-deterministic, and landmark groups
 * build renderable geometry for every new prop kind.
 */

const pkg = loadAlpineWorldPackage();
const factor = pkg.manifest.pxToWu;

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

let masks: WorldMasks;
let grid: VoxelGrid;
let treeSeed: [number, number, number][];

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
  treeSeed = JSON.parse(
    readFileSync(new URL('../src/game/world/packages/alpine/graph/raw/trees_seed.json', import.meta.url), 'utf8'),
  ) as [number, number, number][];
  grid = voxelizeWorldPackage(pkg, masks, { treeSeed });
}, 30_000);

describe('authored landmarks data', () => {
  it('places grandstands inside their Appendix-A boxes', () => {
    const byKind = (kind: string) => pkg.landmarks.filter((l) => l.kind === kind);
    const stands = byKind('grandstand');
    expect(stands).toHaveLength(2);
    const [gs1, gs2] = stands;
    expect(gs1.x).toBeGreaterThanOrEqual(1490);
    expect(gs1.x).toBeLessThanOrEqual(1700);
    expect(gs1.y).toBeGreaterThanOrEqual(495);
    expect(gs1.y).toBeLessThanOrEqual(640);
    expect(gs2.x).toBeGreaterThanOrEqual(1678);
    expect(gs2.x).toBeLessThanOrEqual(1898);
    expect(gs2.y).toBeGreaterThanOrEqual(735);
    expect(gs2.y).toBeLessThanOrEqual(885);
    expect(byKind('pit-garage')).toHaveLength(1);
    expect(byKind('gantry')).toHaveLength(1);
  });

  it('links bridge landmarks to real deck segments', () => {
    const deckIds = new Set(pkg.decks.map((d) => d.id));
    const bridges = pkg.landmarks.filter((l) => l.kind === 'truss-bridge' || l.kind === 'bridge');
    expect(bridges.length).toBeGreaterThanOrEqual(4);
    for (const bridge of bridges) {
      expect(bridge.deckId, bridge.id).toBeDefined();
      expect(deckIds.has(bridge.deckId!), bridge.id).toBe(true);
    }
  });

  it('places jump candidates on the Appendix A.4 coordinates', () => {
    const jumps = pkg.landmarks.filter((l) => l.kind === 'jump');
    const expected: [number, number][] = [
      [1418, 210],
      [1470, 300],
      [1690, 430],
      [1760, 910],
      [2040, 1180],
    ];
    expect(jumps).toHaveLength(expected.length);
    for (const [ex, ey] of expected) {
      const found = jumps.some((j) => Math.hypot(j.x - ex, j.y - ey) <= 6);
      expect(found, `jump near ${ex},${ey}`).toBe(true);
    }
  });
});

describe('placement on the real grid', () => {
  it('creates props for every landmark', () => {
    const count = (kind: string): number => grid.props.filter((p) => p.kind === kind).length;
    expect(count('grandstand')).toBe(2);
    expect(count('pit-garage')).toBe(1);
    expect(count('gantry')).toBeGreaterThanOrEqual(1);
    expect(count('truss-bridge')).toBe(3);
    expect(count('concrete-bridge')).toBe(1);
    expect(count('ramp-block')).toBe(5);
  });

  it('places seed + procedural trees off the road surface', () => {
    const trees = grid.props.filter((p) => p.kind === 'tree' || p.kind === 'conifer');
    expect(trees.length).toBeGreaterThan(700);
    for (const tree of trees.slice(0, 60)) {
      const mat = grid.getMaterialAtWorld(tree.x, tree.y);
      expect([MAT_ASPHALT, MAT_DIRT, MAT_POND]).not.toContain(mat);
    }
  });

  it('keeps sampled trees clear of road corridors', () => {
    const trees = grid.props.filter((p) => p.kind === 'tree' || p.kind === 'conifer').slice(0, 50);
    const distToEdge = (x: number, y: number): number => {
      let best = Infinity;
      for (const edge of pkg.graph.edges) {
        const pts = edge.points;
        for (let i = 0; i + 1 < pts.length; i += 1) {
          const ax = pts[i].x * factor;
          const ay = pts[i].y * factor;
          const bx = pts[i + 1].x * factor;
          const by = pts[i + 1].y * factor;
          const abx = bx - ax;
          const aby = by - ay;
          const lenSq = abx * abx + aby * aby || 1;
          const t = Math.min(1, Math.max(0, ((x - ax) * abx + (y - ay) * aby) / lenSq));
          const d = Math.hypot(x - (ax + abx * t), y - (ay + aby * t)) - (edge.widthPx * factor) / 2;
          if (d < best) best = d;
        }
      }
      return best;
    };
    for (const tree of trees) {
      expect(distToEdge(tree.x, tree.y)).toBeGreaterThanOrEqual(14);
    }
  });

  it('scatters rocks off the road surface', () => {
    const rocks = grid.props.filter((p) => p.kind === 'rock');
    expect(rocks.length).toBeGreaterThan(50);
    for (const rock of rocks.slice(0, 40)) {
      const mat = grid.getMaterialAtWorld(rock.x, rock.y);
      expect([MAT_ASPHALT, MAT_DIRT, MAT_POND]).not.toContain(mat);
    }
  });

  it('is deterministic for the same seed', () => {
    const again = voxelizeWorldPackage(pkg, masks, { treeSeed });
    expect(again.props.length).toBe(grid.props.length);
    const firstTrees = grid.props.filter((p) => p.kind === 'tree').slice(0, 10);
    const againTrees = again.props.filter((p) => p.kind === 'tree').slice(0, 10);
    expect(againTrees).toEqual(firstTrees);
  }, 30_000);
});

describe('landmark render groups', () => {
  const baseProp = (kind: VoxelPropPlacement['kind'], extra: Partial<VoxelPropPlacement> = {}): VoxelPropPlacement => ({
    id: 1,
    kind,
    x: 1000,
    y: 1000,
    z: 0,
    yaw: 0.3,
    scale: 1,
    radius: 10,
    height: 10,
    destructible: false,
    hp: 999,
    material: MAT_CONCRETE,
    ...extra,
  });

  it('builds geometry for grandstand, garage, gantry, truss, concrete bridge and ramp', () => {
    const cases: [VoxelPropPlacement['kind'], Partial<VoxelPropPlacement>][] = [
      ['grandstand', {}],
      ['pit-garage', {}],
      ['gantry', {}],
      ['truss-bridge', { scale: 240, height: 14, material: MAT_STEEL }],
      ['concrete-bridge', { scale: 280, height: 5 }],
      ['ramp-block', { height: 6, material: MAT_WOOD }],
    ];
    for (const [kind, extra] of cases) {
      const group = createLandmarkGroup(baseProp(kind, extra));
      expect(group.children.length, kind).toBeGreaterThan(0);
    }
  });
});
