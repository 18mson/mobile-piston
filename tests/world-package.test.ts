import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VOXEL_XY_SIZE } from '../src/game/voxel/constants';
import {
  loadAlpineWorldPackage,
  loadWorldPackage,
  validateWorldPackage,
  worldPackageSizeWu,
  WorldPackageError,
} from '../src/game/world/worldPackage';
import { PX_TO_WU, REF_H, REF_W, WORLD_H_WU, WORLD_W_WU, pxToWu, wuToPx } from '../src/game/world/worldScale';

function packageFile(...parts: string[]): Buffer {
  return readFileSync(new URL(`../src/game/world/packages/alpine/${parts.join('/')}`, import.meta.url));
}

function pngSize(bytes: Buffer): { width: number; height: number } {
  // PNG IHDR width/height are big-endian uint32 at bytes 16 and 20.
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const tinyGraph = {
  nodes: [
    { id: 'west', x: 0, y: 1215, layer: 0 },
    { id: 'east', x: 420, y: 1215, layer: 0 },
  ],
  edges: [
    {
      id: 'trunk-west',
      a: 'west',
      b: 'east',
      surface: 'asphalt',
      widthPx: 108,
      layer: 0,
      points: [
        { x: 0, y: 1215 },
        { x: 210, y: 1212 },
        { x: 420, y: 1215 },
      ],
    },
  ],
};

describe('world scale (W1)', () => {
  it('locks PX_TO_WU to the voxel column size so 1 px = 1 column', () => {
    expect(PX_TO_WU).toBe(2);
    expect(PX_TO_WU).toBe(VOXEL_XY_SIZE);
    expect(WORLD_W_WU).toBe(5152);
    expect(WORLD_H_WU).toBe(2898);
  });

  it('round-trips px <-> wu at origin, corners and fractional points', () => {
    for (const p of [
      { x: 0, y: 0 },
      { x: REF_W, y: REF_H },
      { x: 1287.5, y: 724.25 },
    ]) {
      expect(wuToPx(pxToWu(p))).toEqual(p);
      expect(pxToWu(p)).toEqual({ x: p.x * PX_TO_WU, y: p.y * PX_TO_WU });
    }
  });
});

describe('world package loader (W1)', () => {
  it('loads the bundled alpine package with the curated W2 graph', () => {
    const pkg = loadAlpineWorldPackage();
    expect(pkg.manifest.id).toBe('alpine');
    expect(pkg.manifest.schemaVersion).toBe(2);
    expect(pkg.manifest.refWidthPx).toBe(REF_W);
    expect(pkg.manifest.refHeightPx).toBe(REF_H);
    expect(pkg.manifest.pxToWu).toBe(PX_TO_WU);
    expect(pkg.manifest.masks.asphalt).toBe('masks/asphalt.png');
    expect(pkg.manifest.masks.dirt).toBe('masks/dirt.png');
    expect(pkg.graph.nodes.length).toBeGreaterThan(150);
    expect(pkg.graph.edges.length).toBeGreaterThan(200);
    expect(pkg.graph.edges.some((e) => e.surface === 'asphalt')).toBe(true);
    expect(pkg.graph.edges.some((e) => e.surface === 'dirt')).toBe(true);
    expect(pkg.decks.map((d) => d.id)).toEqual(['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10']);
    expect(pkg.events.map((e) => e.id)).toContain('highway-dash');
    expect(pkg.events.map((e) => e.id)).toContain('touge-utara');
    expect(pkg.events.length).toBeGreaterThanOrEqual(8);
    expect(pkg.tour?.hubs).toHaveLength(6);
    expect(pkg.tour?.eventOrder).toContain('grand-tour');
    expect(worldPackageSizeWu(pkg)).toEqual({ widthWu: WORLD_W_WU, heightWu: WORLD_H_WU });
  });

  it('loads a manifest-only document with empty defaults', () => {
    const pkg = loadWorldPackage({ manifest: loadAlpineWorldPackage().manifest });
    expect(pkg.graph.nodes).toHaveLength(0);
    expect(pkg.decks).toHaveLength(0);
  });

  it('ships the seed masks and RAW skeletons copied from world-seed.zip', () => {
    for (const mask of ['asphalt', 'dirt', 'water', 'water_upper', 'mountain']) {
      expect(pngSize(packageFile('masks', `${mask}.png`))).toEqual({ width: REF_W, height: REF_H });
    }
    const dirtRaw = JSON.parse(packageFile('graph', 'raw', 'dirt_skeleton_RAW.json').toString('utf8')) as unknown[];
    const asphaltRaw = JSON.parse(packageFile('graph', 'raw', 'asphalt_skeleton_RAW.json').toString('utf8')) as unknown[];
    const trees = JSON.parse(packageFile('graph', 'raw', 'trees_seed.json').toString('utf8')) as unknown[];
    expect(dirtRaw).toHaveLength(151);
    expect(asphaltRaw).toHaveLength(232);
    expect(trees).toHaveLength(233);

    const reference = readFileSync(new URL('../docs/world/reference_topdown.jpg', import.meta.url));
    expect(reference.length).toBeGreaterThan(900_000);
    expect(reference[0]).toBe(0xff);
    expect(reference[1]).toBe(0xd8);
  });

  it('accepts a small curated graph, deck, event and tour', () => {
    const pkg = loadWorldPackage({
      manifest: loadAlpineWorldPackage().manifest,
      graph: tinyGraph,
      decks: [
        { id: 'd4', edgeId: 'trunk-west', fromS: 300, toS: 420, zDeckWu: 12, rampInPx: 60, rampOutPx: 60, pillars: true, rails: true },
      ],
      events: [
        {
          id: 'highway-dash',
          name: 'Highway Dash',
          kind: 'sprint',
          route: { via: ['west', 'east'] },
          checkpoints: [{ id: 'finish', x: 420, y: 1215, radiusPx: 40, kind: 'circle' }],
          ordered: true,
          boundary: 'open',
          surfaceClass: 'asphalt',
          parTimesSec: { gold: 20, silver: 30, bronze: 45 },
          reward: { xp: 100 },
        },
      ],
      tour: { hubs: [{ id: 'west-gate', name: 'Gerbang Barat', x: 60, y: 1215 }], eventOrder: ['highway-dash'] },
    });
    expect(pkg.graph.edges).toHaveLength(1);
    expect(pkg.events[0].id).toBe('highway-dash');
    expect(pkg.tour?.eventOrder).toEqual(['highway-dash']);
  });

  it('rejects broken manifests', () => {
    const manifest = loadAlpineWorldPackage().manifest;
    expect(validateWorldPackage({ manifest: { ...manifest, pxToWu: 0 } }).valid).toBe(false);
    expect(validateWorldPackage({ manifest: { ...manifest, refWidthPx: -1 } }).valid).toBe(false);
    expect(validateWorldPackage({ manifest: { ...manifest, masks: { dirt: 'masks/dirt.png' } } }).valid).toBe(false);
    expect(validateWorldPackage({}).valid).toBe(false);
    expect(validateWorldPackage(null).valid).toBe(false);
    expect(() => loadWorldPackage({ manifest: { ...manifest, pxToWu: 0 } })).toThrow(WorldPackageError);
  });

  it('rejects dangling graph, deck, event and tour references', () => {
    const manifest = loadAlpineWorldPackage().manifest;
    const badEdge = validateWorldPackage({
      manifest,
      graph: { nodes: tinyGraph.nodes, edges: [{ ...tinyGraph.edges[0], b: 'nowhere' }] },
    });
    expect(badEdge.errors.join(' ')).toContain('existing node');

    const shiftedEndpoint = validateWorldPackage({
      manifest,
      graph: {
        nodes: tinyGraph.nodes,
        edges: [{ ...tinyGraph.edges[0], points: [{ x: 99, y: 1215 }, { x: 420, y: 1215 }] }],
      },
    });
    expect(shiftedEndpoint.errors.join(' ')).toContain('match node a');

    const badDeckAndEvent = validateWorldPackage({
      manifest,
      graph: tinyGraph,
      decks: [{ id: 'd', edgeId: 'ghost', fromS: 0, toS: 10, zDeckWu: 5, rampInPx: 0, rampOutPx: 0, pillars: false, rails: false }],
      events: [
        {
          id: 'e',
          name: 'E',
          kind: 'sprint',
          route: { via: ['west', 'ghost'] },
          checkpoints: [],
          ordered: true,
          boundary: 'open',
          surfaceClass: 'mixed',
          parTimesSec: { gold: 30, silver: 20, bronze: 45 },
          reward: { xp: 0 },
        },
      ],
      tour: { hubs: [], eventOrder: ['ghost-event'] },
    });
    const joined = badDeckAndEvent.errors.join(' ');
    expect(joined).toContain('existing graph edge');
    expect(joined).toContain('unknown node');
    expect(joined).toContain('parTimesSec');
    expect(joined).toContain('unknown event');
  });

  it('rejects out-of-bounds checkpoints and duplicate node ids', () => {
    const manifest = loadAlpineWorldPackage().manifest;
    const result = validateWorldPackage({
      manifest,
      graph: { nodes: [...tinyGraph.nodes, tinyGraph.nodes[0]], edges: [] },
      events: [
        {
          id: 'e',
          name: 'E',
          kind: 'sprint',
          route: { via: ['west'] },
          checkpoints: [{ id: 'c', x: REF_W + 10, y: 0, radiusPx: 10, kind: 'gate' }],
          ordered: true,
          boundary: 'open',
          surfaceClass: 'dirt',
          parTimesSec: { gold: 1, silver: 2, bronze: 3 },
          reward: { xp: 0 },
        },
      ],
    });
    const joined = result.errors.join(' ');
    expect(joined).toContain('duplicated');
    expect(joined).toContain('inside the reference image');
  });
});
