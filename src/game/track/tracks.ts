import { isWorldEventTrackId, type BuiltinTrackId, type Track, type TrackId } from '../types';
import { LERENG_KOPI } from './lerengKopi';
import { PELABUHAN } from './pelabuhan';
import { RIMBA_LUMPUR } from './rimbaLumpur';
import { TOUGE_HARUNA } from './tougeHaruna';
import { ALPINE_CROSSROADS } from './alpineCrossroads';
import { getWorldEventTrack, worldEventExists } from '../world/eventRegistry';

export const TRACKS: Record<BuiltinTrackId, Track> = {
  'lereng-kopi': LERENG_KOPI,
  pelabuhan: PELABUHAN,
  'rimba-lumpur': RIMBA_LUMPUR,
  'touge-haruna': TOUGE_HARUNA,
  'alpine-crossroads': ALPINE_CROSSROADS,
};

export const TRACK_ORDER: BuiltinTrackId[] = [
  'lereng-kopi',
  'pelabuhan',
  'rimba-lumpur',
  'touge-haruna',
  'alpine-crossroads',
];

/** Valid builtin id, or a world-event id whose event exists in its package. */
export function isValidTrackId(id: unknown): id is TrackId {
  return (
    typeof id === 'string' &&
    (TRACK_ORDER.includes(id as BuiltinTrackId) || worldEventExists(id))
  );
}

export function getTrack(id: TrackId): Track {
  if (isWorldEventTrackId(id)) return getWorldEventTrack(id);
  const track = TRACKS[id];
  if (!track) throw new Error(`Unknown track "${id}"`);
  return track;
}
