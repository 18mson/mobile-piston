import type { BuiltinTrackId, Track, TrackId } from '../types';
import { LERENG_KOPI } from './lerengKopi';
import { PELABUHAN } from './pelabuhan';
import { RIMBA_LUMPUR } from './rimbaLumpur';
import { TOUGE_HARUNA } from './tougeHaruna';
import { PULAU_PANTAI } from './pulauPantai';

export const TRACKS: Record<BuiltinTrackId, Track> = {
  'lereng-kopi': LERENG_KOPI,
  pelabuhan: PELABUHAN,
  'rimba-lumpur': RIMBA_LUMPUR,
  'touge-haruna': TOUGE_HARUNA,
  'pulau-pantai': PULAU_PANTAI,
};

export const TRACK_ORDER: BuiltinTrackId[] = [
  'lereng-kopi',
  'pelabuhan',
  'rimba-lumpur',
  'touge-haruna',
  'pulau-pantai',
];

/** True for a known builtin track id. */
export function isValidTrackId(id: unknown): id is TrackId {
  return typeof id === 'string' && TRACK_ORDER.includes(id as BuiltinTrackId);
}

export function getTrack(id: TrackId): Track {
  const track = TRACKS[id];
  if (!track) throw new Error(`Unknown track "${id}"`);
  return track;
}
