import type { Track, TrackId } from '../types';
import { LERENG_KOPI } from './lerengKopi';
import { PELABUHAN } from './pelabuhan';
import { RIMBA_LUMPUR } from './rimbaLumpur';
import { TOUGE_HARUNA } from './tougeHaruna';

export const TRACKS: Record<TrackId, Track> = {
  'lereng-kopi': LERENG_KOPI,
  pelabuhan: PELABUHAN,
  'rimba-lumpur': RIMBA_LUMPUR,
  'touge-haruna': TOUGE_HARUNA,
};

export const TRACK_ORDER: TrackId[] = ['lereng-kopi', 'pelabuhan', 'rimba-lumpur', 'touge-haruna'];

export function getTrack(id: TrackId): Track {
  return TRACKS[id];
}
