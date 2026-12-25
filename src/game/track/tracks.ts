import type { Track, TrackId } from '../types';
import { courseRouteToTrack } from '../course/courseTrackAdapter';
import { VOXEL_ASCENT } from '../course/voxelAscent';

/**
 * The game ships exactly one builtin map: Crownline Mountain (Summit Sprint,
 * Main Ascent route). Route variants are built through the course adapter;
 * this registry exists so netplay, records, and the editor share one lookup.
 */
let cachedTrack: Track | null = null;

export const TRACK_ORDER: TrackId[] = ['voxel-ascent'];

/** True only for the single builtin track id. */
export function isValidTrackId(id: unknown): id is TrackId {
  return id === 'voxel-ascent';
}

export function getTrack(id: TrackId): Track {
  if (id !== 'voxel-ascent') throw new Error(`Unknown track "${id}"`);
  if (!cachedTrack) {
    cachedTrack = courseRouteToTrack(VOXEL_ASCENT, VOXEL_ASCENT.routes[0]);
  }
  return cachedTrack;
}
