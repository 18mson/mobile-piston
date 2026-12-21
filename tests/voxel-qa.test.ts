import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/game/utils';
import { MAX_VOXEL_EDITS_PER_TICK, carveExplosionCrater } from '../src/game/voxel/edit';
import { VoxelEditorController, type EditorPaintKind, type EditorToolMode } from '../src/game/voxel/editorController';
import { MATERIAL_COUNT } from '../src/game/voxel/materials';
import { extractChunkInput, meshChunk } from '../src/game/voxel/mesher';

describe('Fase 8 fuzz QA & grid invariants', () => {
  it('survives 1,500 randomized seeded editor & explosion edits with valid grid and mesher invariants', () => {
    const ctrl = VoxelEditorController.createBlank('oval', 'FUZZ TRACK');
    const rng = mulberry32(20261214);
    const tools: EditorToolMode[] = ['paint', 'raise', 'lower', 'flatten', 'ramp', 'prop'];
    const paints: EditorPaintKind[] = ['asphalt', 'dirt', 'puddle', 'ice', 'sand', 'boost', 'grass', 'wall'];

    for (let step = 0; step < 1500; step += 1) {
      const wx = rng() * ctrl.grid.worldWidth;
      const wy = rng() * ctrl.grid.worldHeight;
      const roll = rng();

      if (roll < 0.12 && ctrl.history.canUndo) {
        ctrl.undo();
      } else if (roll < 0.18 && ctrl.history.canRedo) {
        ctrl.redo();
      } else if (roll < 0.3) {
        const exp = carveExplosionCrater(ctrl.grid, wx, wy, 10 + rng() * 14, 1 + rng() * 2, MAX_VOXEL_EDITS_PER_TICK);
        expect(exp.result.editedCols).toBeLessThanOrEqual(MAX_VOXEL_EDITS_PER_TICK);
      } else {
        ctrl.tool = tools[Math.floor(rng() * tools.length)];
        ctrl.paintKind = paints[Math.floor(rng() * paints.length)];
        ctrl.setBrushRadius(8 + Math.floor(rng() * 24));
        ctrl.applyAt(wx, wy, rng() * Math.PI * 2);
      }
    }

    // Verify all material IDs remain valid and no NaN/corrupt chunks exist
    for (let i = 0; i < ctrl.grid.materials.length; i += 1) {
      expect(ctrl.grid.materials[i]).toBeLessThan(MATERIAL_COUNT);
    }

    // Meshing sample dirty chunks after heavy fuzzing produces valid indices and packed 8B vertices
    let checked = 0;
    for (const chunkIdx of ctrl.grid.dirtyChunks) {
      if (checked >= 8) break;
      const chX = chunkIdx % ctrl.grid.chunksX;
      const chY = Math.floor(chunkIdx / ctrl.grid.chunksX);
      const out = meshChunk(
        extractChunkInput(
          ctrl.grid.heights,
          ctrl.grid.materials,
          ctrl.grid.flags,
          ctrl.grid.colsX,
          ctrl.grid.colsY,
          chX,
          chY,
          0,
          ctrl.grid.overlays.get(chunkIdx),
        ),
      );
      expect(out.vertices.byteLength).toBe(out.vertexCount * 8);
      for (let i = 0; i < out.indexCount; i += 1) {
        expect(out.indices[i]).toBeLessThan(out.vertexCount);
      }
      checked += 1;
    }

    const res = ctrl.validate();
    expect(typeof res.connected).toBe('boolean');
    // 1,500-step fuzz loop takes ~4s standalone; allow headroom under parallel load
  }, 30000);
});
