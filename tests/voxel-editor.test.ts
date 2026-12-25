import { describe, expect, it } from 'vitest';
import { computeAiInput } from '../src/game/ai';
import { sampleAtDistance } from '../src/game/track/geometry';
import { RaceSim } from '../src/game/race';
import {
  buildTrackDescriptorForCustom,
  decodeCustomTrackGrid,
  parseCustomTrackJson,
  serializeCustomTrackJson,
} from '../src/game/voxel/customTrack';
import { VoxelEditorController } from '../src/game/voxel/editorController';
import { FLAG_WALL } from '../src/game/voxel/grid';
import { MAT_BOOST, MAT_ICE } from '../src/game/voxel/materials';

describe('Fase 6 Mode Build & Track Editor', () => {
  it('creates a connected Crownline workspace, paints materials/ramps, and supports undo/redo', () => {
    const ctrl = VoxelEditorController.createBlank('SIRKUIT UJI');
    expect(ctrl.validate().connected).toBe(true);

    const pt = ctrl.track.startPoint;
    ctrl.tool = 'paint';
    ctrl.paintKind = 'ice';
    ctrl.setBrushRadius(14);
    expect(ctrl.applyAt(pt.x, pt.y)).toBe(true);
    expect(ctrl.grid.getMaterialAtWorld(pt.x, pt.y)).toBe(MAT_ICE);

    ctrl.paintKind = 'boost';
    expect(ctrl.applyAt(pt.x + 80, pt.y)).toBe(true);
    expect(ctrl.grid.getMaterialAtWorld(pt.x + 80, pt.y)).toBe(MAT_BOOST);

    expect(ctrl.undo()).toBe(true);
    expect(ctrl.grid.getMaterialAtWorld(pt.x + 80, pt.y)).not.toBe(MAT_BOOST);
    expect(ctrl.redo()).toBe(true);
    expect(ctrl.grid.getMaterialAtWorld(pt.x + 80, pt.y)).toBe(MAT_BOOST);

    ctrl.tool = 'ramp';
    ctrl.beginStroke();
    ctrl.applyAt(pt.x - 100, pt.y);
    ctrl.applyAt(pt.x - 120, pt.y);
    expect(ctrl.grid.getHeightAtWorld(pt.x - 120, pt.y)).toBeGreaterThan(0);
  });

  it('detects broken connectivity when a wall blocks the road and restores on undo', () => {
    const ctrl = VoxelEditorController.createBlank();
    const blockGate = ctrl.gates[2];

    ctrl.tool = 'paint';
    ctrl.paintKind = 'wall';
    ctrl.setBrushRadius(40);
    // Paint wall across the road width at gate 2
    for (let offset = -90; offset <= 90; offset += 25) {
      ctrl.applyAt(blockGate.x + blockGate.nx * offset, blockGate.y + blockGate.ny * offset);
    }
    expect(ctrl.grid.getFlagsAtWorld(blockGate.x, blockGate.y) & FLAG_WALL).not.toBe(0);
    expect(ctrl.validate().connected).toBe(false);

    // Undo all wall strokes until connected again
    while (ctrl.history.canUndo && !ctrl.validate().connected) {
      ctrl.undo();
    }
    expect(ctrl.validate().connected).toBe(true);
  });

  it('places props & gates, exports/imports JSON, and runs an AI Test Drive race', () => {
    const ctrl = VoxelEditorController.createBlank('TEST DRIVE OVAL');
    const gateCountBefore = ctrl.gates.length;

    const roadSample = sampleAtDistance(ctrl.track, (ctrl.track.startS ?? 0) + 160);
    ctrl.tool = 'prop';
    ctrl.propKind = 'tire-stack';
    expect(ctrl.applyAt(roadSample.x + roadSample.nx * 30, roadSample.y + roadSample.ny * 30)).toBe(true);

    ctrl.tool = 'gate';
    expect(ctrl.applyAt(roadSample.x + roadSample.tx * 60, roadSample.y + roadSample.ty * 60)).toBe(true);
    expect(ctrl.gates.length).toBe(gateCountBefore + 1);

    const exported = ctrl.exportEntry();
    const json = serializeCustomTrackJson(exported);
    const parsed = parseCustomTrackJson(json);
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('TEST DRIVE OVAL');
    expect(parsed!.gates.length).toBe(ctrl.gates.length);

    const decodedGrid = decodeCustomTrackGrid(parsed!);
    const decodedTrack = buildTrackDescriptorForCustom(parsed!);
    expect(decodedGrid.props.length).toBe(ctrl.grid.props.length);
    expect(decodedTrack.name).toBe('TEST DRIVE OVAL');

    // Run a Test Drive AI lap directly on the editor world
    const world = ctrl.toWorldQuery();
    const race = new RaceSim(world, 'mcqueen', { totalLaps: 1 });
    let steps = 0;
    while (!race.playerFinished && steps < 120 * 150) {
      const input = computeAiInput(race.player, race.racers, world, race.elapsed);
      race.update(1 / 120, input);
      steps += 1;
    }
    expect(race.playerFinished).toBe(true);
  });
});
