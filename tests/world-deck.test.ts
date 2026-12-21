import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { buildDeckLayer } from '../src/game/world/deckLayer';
import { loadAlpineWorldPackage, loadWorldPackage, type WorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { VoxelGrid } from '../src/game/voxel/grid';
import { MAT_GRASS } from '../src/game/voxel/materials';
import { levelToHeightWu } from '../src/game/voxel/constants';
import { deserializeVoxelGrid, rleEncode, serializeVoxelGrid } from '../src/game/voxel/serialize';

/**
 * W4 DeckLayer guards (plan §6): a car on the deck and a car on the road
 * under it must see different ground heights at the same (x,y), and
 * underpasses must not lift the lower car onto the slab.
 */

function syntheticDeckWorld(rampInPx: number): { grid: VoxelGrid; pkg: WorldPackage } {
  const manifest = {
    ...loadAlpineWorldPackage().manifest,
    id: 'deck-synthetic',
    refWidthPx: 200,
    refHeightPx: 200,
    pxToWu: 2,
    seed: 3,
  };
  const edge = (id: string, a: string, b: string, ax: number, ay: number, bx: number, by: number) => ({
    id,
    a,
    b,
    surface: 'asphalt' as const,
    widthPx: 36,
    layer: 0,
    points: [
      { x: ax, y: ay },
      { x: bx, y: by },
    ],
  });
  const pkg = loadWorldPackage({
    manifest,
    graph: {
      nodes: [
        { id: 'ns-top', x: 100, y: 10, layer: 0 },
        { id: 'd-in', x: 100, y: 90, layer: 1 },
        { id: 'd-out', x: 100, y: 110, layer: 1 },
        { id: 'ns-bot', x: 100, y: 190, layer: 0 },
        { id: 'ew-west', x: 10, y: 100, layer: 0 },
        { id: 'ew-east', x: 190, y: 100, layer: 0 },
      ],
      edges: [
        edge('ns-north', 'ns-top', 'd-in', 100, 10, 100, 90),
        edge('dtest-deck', 'd-in', 'd-out', 100, 90, 100, 110),
        edge('ns-south', 'd-out', 'ns-bot', 100, 110, 100, 190),
        edge('ew-run', 'ew-west', 'ew-east', 10, 100, 190, 100),
      ],
    },
    decks: [
      {
        id: 'D1',
        edgeId: 'dtest-deck',
        fromS: 0,
        toS: 20,
        zDeckWu: 10,
        rampInPx,
        rampOutPx: 75,
        pillars: true,
        rails: true,
      },
    ],
  });
  const grid = new VoxelGrid(400, 400, 0, MAT_GRASS);
  return { grid, pkg };
}

describe('buildDeckLayer synthetic overpass', () => {
  it('builds deck + ramps with smoothstep profile and no grade warnings', () => {
    const { grid, pkg } = syntheticDeckWorld(75);
    const warnings = buildDeckLayer(grid, pkg);
    expect(warnings).toEqual([]);
    // Deck center: full zDeckWu.
    expect(grid.getDeckHeightWu(100, 100)).toBe(10);
    // Ramp midpoint (37.5 ref px before deck start at y=90): ~half height.
    const rampMid = grid.getDeckHeightWu(100, 52);
    expect(rampMid).not.toBeNull();
    expect(Math.abs(rampMid! - 5)).toBeLessThanOrEqual(1.5);
    // Beyond the ramp foot: no deck.
    expect(grid.getDeckHeightWu(100, 10)).toBeNull();
  });

  it('keeps a car under the deck on the ground and a car on the deck on the slab', () => {
    const { grid, pkg } = syntheticDeckWorld(75);
    buildDeckLayer(grid, pkg);
    const wx = 201;
    const wy = 201;
    // Car on the EW road beneath the overpass (z=0): stays on the ground.
    expect(grid.groundHeightForWorld(wx, wy, 0)).toBe(0);
    // Car riding the deck (z=10): stays on the slab.
    expect(grid.groundHeightForWorld(wx, wy, 10)).toBe(10);
    // Car falling from above settles on the deck, not through it.
    expect(grid.groundHeightForWorld(wx, wy, 14)).toBe(10);
    // Car approaching along the ramp at ramp-mid elevation rides the ramp.
    const rampZ = grid.groundHeightForWorld(201, 107, 5);
    expect(Math.abs(rampZ - 5)).toBeLessThanOrEqual(1.5);
  });

  it('warns when a ramp is steeper than 8%', () => {
    const { grid, pkg } = syntheticDeckWorld(10);
    const warnings = buildDeckLayer(grid, pkg);
    expect(warnings.some((w) => w.side === 'in' && w.grade > 0.08)).toBe(true);
  });
});

describe('deckLevels serialization', () => {
  it('round-trips deck levels in format v2', () => {
    const grid = new VoxelGrid(40, 40, 0, MAT_GRASS);
    grid.deckLevels[5] = 52;
    grid.deckLevels[100] = 40;
    const restored = deserializeVoxelGrid(serializeVoxelGrid(grid));
    expect(restored.deckLevels[5]).toBe(52);
    expect(restored.deckLevels[100]).toBe(40);
    expect(levelToHeightWu(restored.deckLevels[5])).toBe(10);
  });

  it('still reads v1 buffers (deck levels default to none)', () => {
    const source = new VoxelGrid(20, 20, 0, MAT_GRASS);
    source.heights.fill(32);
    const rleH = rleEncode(source.heights);
    const rleM = rleEncode(source.materials);
    const rleF = rleEncode(source.flags);
    const meta = new TextEncoder().encode(JSON.stringify({ overlays: [], props: [] }));
    const buffer = new ArrayBuffer(32 + rleH.length + rleM.length + rleF.length + meta.length);
    const view = new DataView(buffer);
    view.setUint32(0, 0x4d505658, false);
    view.setUint32(4, 1, false);
    view.setUint32(8, 40, false);
    view.setUint32(12, 40, false);
    view.setUint32(16, rleH.length, false);
    view.setUint32(20, rleM.length, false);
    view.setUint32(24, rleF.length, false);
    view.setUint32(28, meta.length, false);
    const out = new Uint8Array(buffer);
    let offset = 32;
    out.set(rleH, offset);
    offset += rleH.length;
    out.set(rleM, offset);
    offset += rleM.length;
    out.set(rleF, offset);
    offset += rleF.length;
    out.set(meta, offset);
    const restored = deserializeVoxelGrid(out);
    expect(restored.heights[0]).toBe(32);
    expect(restored.deckLevels.every((v) => v === 0)).toBe(true);
  });
});

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

describe('alpine package decks (real masks)', () => {
  it(
    'raises every D1..D10 slab above its underpass road',
    async () => {
      const pkgDir = new URL('../src/game/world/packages/alpine/masks/', import.meta.url).pathname;
      const readMask = async (name: string): Promise<Uint8Array> => loadPngMask(`${pkgDir}${name}.png`);
      const [asphalt, dirt, water, waterUpper, mountain] = await Promise.all([
        readMask('asphalt'),
        readMask('dirt'),
        readMask('water'),
        readMask('water_upper'),
        readMask('mountain'),
      ]);
      const pkg = loadAlpineWorldPackage();
      const masks: WorldMasks = {
        width: pkg.manifest.refWidthPx,
        height: pkg.manifest.refHeightPx,
        asphalt,
        dirt,
        water,
        waterUpper,
        mountain,
      };
      const grid = voxelizeWorldPackage(pkg, masks);
      let deckPx = 0;
      for (const v of grid.deckLevels) if (v > 0) deckPx += 1;
      expect(deckPx).toBeGreaterThan(50_000);

      for (const deck of pkg.decks) {
        const edge = pkg.graph.edges.find((e) => e.id === deck.edgeId)!;
        const mid = edge.points[Math.floor(edge.points.length / 2)];
        const cx = Math.round(mid.x);
        const cy = Math.round(mid.y);
        const deckWu = grid.getDeckHeightWu(cx, cy);
        const groundWu = grid.getHeightWu(cx, cy);
        expect(deckWu, deck.id).not.toBeNull();
        // Layer-1 slabs may be raised above the file height by the
        // elevation-package auto-clearance (zone ground + 24 wu).
        expect(deckWu!, deck.id).toBeGreaterThanOrEqual(deck.zDeckWu - 1.5);
        // True elevated slabs (layer 1) clear the road below by >3 wu;
        // layer-0 deck pieces ride at their own road profile height.
        if (edge.layer === 1) {
          expect(deckWu!, deck.id).toBeGreaterThan(groundWu + 3);
        } else {
          expect(deckWu!, deck.id).toBeGreaterThanOrEqual(groundWu - 1.5);
        }
        // Underpass semantics at the crossing center (layer-1 slabs:
        // a car below stays on the ground, a car above stays on the
        // slab). Layer-0 deck pieces have no road beneath their slab.
        const wx = cx * pkg.manifest.pxToWu + 1;
        const wy = cy * pkg.manifest.pxToWu + 1;
        if (edge.layer === 1) {
          expect(grid.groundHeightForWorld(wx, wy, groundWu), deck.id).toBeCloseTo(groundWu, 1);
        }
        expect(grid.groundHeightForWorld(wx, wy, deckWu!), deck.id).toBeCloseTo(deckWu!, 1);
      }
    },
    30_000,
  );
});
