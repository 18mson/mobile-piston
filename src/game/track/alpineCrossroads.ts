import type { Track } from '../types';
import type { CheckpointGate } from '../voxel/nav';
import { nearestOnTrack } from './geometry';
import { buildTrack } from './geometry';
import { OPEN_WORLD_BLOCKOUT } from '../world/openWorldMap';

export const ALPINE_CROSSROADS: Track = buildTrack({
  id: 'alpine-crossroads',
  theme: 'highland',
  name: 'ALPINE CROSSROADS',
  subtitle: 'Jalan raya dan jalur tanah bercabang. Lewati checkpoint wajib dengan rute pilihanmu.',
  worldWidth: OPEN_WORLD_BLOCKOUT.width,
  worldHeight: OPEN_WORLD_BLOCKOUT.height,
  width: 116,
  shoulder: 14,
  sprint: { runway: 200, runout: 0 },
  points: [
    { x: 340, y: 2030 },
    { x: 1120, y: 1990 },
    { x: 1720, y: 1690 },
    { x: 2510, y: 1190 },
    { x: 3080, y: 920 },
    { x: 3520, y: 700 },
    { x: 4010, y: 450 },
    { x: 4370, y: 350 },
    { x: 4510, y: 730 },
    { x: 4320, y: 1160 },
    { x: 4500, y: 1650 },
    { x: 4100, y: 2050 },
    { x: 3100, y: 2170 },
    { x: 2100, y: 2190 },
    { x: 1300, y: 2150 },
    { x: 700, y: 2010 },
  ],
  gridSlots: [
    { distance: -48, lateral: -25 },
    { distance: -48, lateral: 25 },
    { distance: -84, lateral: -25 },
    { distance: -84, lateral: 25 },
    { distance: -120, lateral: -25 },
    { distance: -120, lateral: 25 },
    { distance: -156, lateral: -25 },
    { distance: -156, lateral: 25 },
  ],
  boostPadFractions: [],
  attract: { fraction: 0.04, offsetX: 32, offsetY: -96 },
  light: null,
});

export function buildAlpineCrossroadsGates(): CheckpointGate[] {
  const map = OPEN_WORLD_BLOCKOUT;
  const ids = [map.startCheckpoint, ...map.requiredCheckpointOrder, map.finishCheckpoint];
  return ids.map((id, index) => {
    const checkpoint = map.checkpoints.find((candidate) => candidate.id === id)!;
    const sample = nearestOnTrack(ALPINE_CROSSROADS, checkpoint.position.x, checkpoint.position.y);

    return {
      index,
      x: checkpoint.position.x,
      y: checkpoint.position.y,
      tx: sample.tx,
      ty: sample.ty,
      nx: sample.nx,
      ny: sample.ny,
      halfWidth: checkpoint.radius,
      s: sample.s,
    };
  });
}
