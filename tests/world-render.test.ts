import { describe, expect, it } from 'vitest';
import { VoxelGrid, FLAG_DECK_PILLAR } from '../src/game/voxel/grid';
import { MAT_CONCRETE, MAT_DECK, MAT_GRASS, getMaterialDef } from '../src/game/voxel/materials';
import { extractChunkInput, meshChunk } from '../src/game/voxel/mesher';
import { buildDeckLayer } from '../src/game/world/deckLayer';
import { loadAlpineWorldPackage, loadWorldPackage, type WorldPackage } from '../src/game/world/worldPackage';
import { ChunkMeshManager } from '../src/game/render3d/voxelChunks';
import { createWaterfallFoam, WATERFALL_POINTS_REF } from '../src/game/render3d/voxelWorld';
import { toSceneX, toSceneZ, ROAD_Y } from '../src/game/render3d/constants';
import type { QualityProfile } from '../src/game/render3d/qualityProfile';

/**
 * W7 rendering guards (plan §10/§11): deck slabs + pillars in the mesher,
 * pillar flagging by the builder, waterfall foam discs, and chunk
 * streaming budget/unload behavior of ChunkMeshManager.
 */

function rgbOf(mat: number): [number, number, number] {
  const hex = getMaterialDef(mat).color.replace('#', '');
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

function hasVertexWith(output: { vertices: Uint8Array }, mat: number, lz?: number): boolean {
  const [r, g, b] = rgbOf(mat);
  for (let i = 0; i + 7 < output.vertices.length; i += 8) {
    if (output.vertices[i + 4] === r && output.vertices[i + 5] === g && output.vertices[i + 6] === b) {
      if (lz === undefined || output.vertices[i + 2] === lz) return true;
    }
  }
  return false;
}

describe('mesher deck layer', () => {
  function deckGrid(): VoxelGrid {
    const grid = new VoxelGrid(128, 128, 0, MAT_GRASS);
    for (let y = 10; y <= 20; y += 1) {
      for (let x = 10; x <= 20; x += 1) {
        grid.deckLevels[y * grid.colsX + x] = 52; // 10 wu slab
      }
    }
    grid.flags[15 * grid.colsX + 15] |= FLAG_DECK_PILLAR;
    return grid;
  }

  it('meshes deck tops at deck level with rail lip on slab edges', () => {
    const grid = deckGrid();
    const input = extractChunkInput(
      grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0, undefined, grid.deckLevels,
    );
    const output = meshChunk(input);
    expect(hasVertexWith(output, MAT_DECK, 52)).toBe(true); // interior slab top
    expect(hasVertexWith(output, MAT_DECK, 54)).toBe(true); // rail lip (+2 levels) on edge cols
    // Ground still drawn below (grass vertices are area-tinted under deckLevels, W11)
    let groundDrawn = false;
    for (let i = 0; i + 7 < output.vertices.length; i += 8) {
      if (output.vertices[i + 2] === 32) groundDrawn = true;
    }
    expect(groundDrawn).toBe(true);
  });

  it('meshes support pillars on flagged columns', () => {
    const grid = deckGrid();
    const input = extractChunkInput(
      grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0, undefined, grid.deckLevels,
    );
    const output = meshChunk(input);
    expect(hasVertexWith(output, MAT_CONCRETE)).toBe(true);
  });

  it('produces identical flat chunks when no deckLevels are supplied', () => {
    const grid = deckGrid();
    const withDeck = meshChunk(
      extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0, undefined, grid.deckLevels),
    );
    const withoutDeck = meshChunk(
      extractChunkInput(grid.heights, grid.materials, grid.flags, grid.colsX, grid.colsY, 0, 0, 0, undefined, undefined),
    );
    expect(hasVertexWith(withoutDeck, MAT_DECK)).toBe(false);
    expect(withoutDeck.indexCount).toBeLessThan(withDeck.indexCount);
  });
});

function syntheticDeckPkg(pillars: boolean): WorldPackage {
  const manifest = {
    ...loadAlpineWorldPackage().manifest,
    id: 'render-synthetic',
    refWidthPx: 200,
    refHeightPx: 200,
    pxToWu: 2,
    seed: 3,
  };
  const edge = (id: string, a: string, b: string, ay: number, by: number) => ({
    id,
    a,
    b,
    surface: 'asphalt' as const,
    widthPx: 36,
    layer: 0,
    points: [
      { x: 100, y: ay },
      { x: 100, y: by },
    ],
  });
  return loadWorldPackage({
    manifest,
    graph: {
      nodes: [
        { id: 'ns-top', x: 100, y: 10, layer: 0 },
        { id: 'd-in', x: 100, y: 90, layer: 1 },
        { id: 'd-out', x: 100, y: 110, layer: 1 },
        { id: 'ns-bot', x: 100, y: 190, layer: 0 },
      ],
      edges: [
        edge('ns-north', 'ns-top', 'd-in', 10, 90),
        edge('dtest-deck', 'd-in', 'd-out', 90, 110),
        edge('ns-south', 'd-out', 'ns-bot', 110, 190),
      ],
    },
    decks: [
      { id: 'D1', edgeId: 'dtest-deck', fromS: 0, toS: 20, zDeckWu: 10, rampInPx: 75, rampOutPx: 75, pillars, rails: true },
    ],
  });
}

describe('deck builder pillar flags', () => {
  it('flags pillar columns when the deck segment wants pillars', () => {
    const grid = new VoxelGrid(400, 400, 0, MAT_GRASS);
    buildDeckLayer(grid, syntheticDeckPkg(true));
    let flagged = 0;
    for (const f of grid.flags) if ((f & FLAG_DECK_PILLAR) !== 0) flagged += 1;
    expect(flagged).toBeGreaterThan(0);
  });

  it('flags no pillars when pillars are disabled', () => {
    const grid = new VoxelGrid(400, 400, 0, MAT_GRASS);
    buildDeckLayer(grid, syntheticDeckPkg(false));
    let flagged = 0;
    for (const f of grid.flags) if ((f & FLAG_DECK_PILLAR) !== 0) flagged += 1;
    expect(flagged).toBe(0);
  });
});

describe('chunk streaming manager', () => {
  const profile = {
    chunkViewRadiusChunks: 6,
    lodDistanceChunks: 3,
    remeshBudgetPerFrame: 8,
    hillVoxelStepCols: 4,
    hillVoxelStepLevels: 4,
  } as unknown as QualityProfile;

  it('meshes within the per-frame budget and unloads distant chunks', () => {
    const grid = new VoxelGrid(1280, 1280, 0, MAT_GRASS); // 20x20 chunks
    const manager = new ChunkMeshManager(grid, profile);
    try {
      const focus = { x: toSceneX(320), y: ROAD_Y, z: toSceneZ(320) } as never;
      manager.update(focus, undefined, 4, true);
      expect(manager.activeChunkCount).toBeLessThanOrEqual(4);
      expect(manager.activeChunkCount).toBeGreaterThan(0);
      manager.update(focus, undefined, 1000, true);
      const loaded = manager.activeChunkCount;
      expect(loaded).toBeGreaterThan(20);
      // Teleport far away: previous chunks unload (bounded memory).
      const farFocus = { x: toSceneX(1200), y: ROAD_Y, z: toSceneZ(1200) } as never;
      manager.update(farFocus, undefined, 0, true);
      expect(manager.activeChunkCount).toBeLessThan(loaded);
    } finally {
      manager.dispose();
    }
  });
});

describe('waterfall foam', () => {
  it('creates one disc per waterfall point on a world-sized grid', () => {
    const grid = new VoxelGrid(5152, 2898, 0, MAT_GRASS);
    const group = createWaterfallFoam(grid);
    try {
      // Per waterfall: one foam disc + one falling streak (W11)
      expect(group.children).toHaveLength(WATERFALL_POINTS_REF.length * 2);
      WATERFALL_POINTS_REF.forEach((_, i) => {
        const disc = group.children[i * 2] as unknown as { position: { y: number } };
        const streak = group.children[i * 2 + 1] as unknown as { position: { y: number } };
        expect(Math.abs(disc.position.y - (ROAD_Y + 0.35))).toBeLessThan(0.01);
        expect(streak.position.y).toBeGreaterThan(ROAD_Y + 5);
      });
    } finally {
      group.traverse((obj) => {
        const mesh = obj as { geometry?: { dispose(): void }; material?: { dispose(): void } };
        mesh.geometry?.dispose();
        mesh.material?.dispose();
      });
    }
  });
});

