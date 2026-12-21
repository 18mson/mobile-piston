import type { TourProgress } from '../types';
import { parTimesForEvent, type EventDefinition } from './worldPackage';

/**
 * Tour progression rules (W10, plan §8.3): stars from par times, XP
 * awards on first completion / star improvement, hub discovery, and
 * cloud-merge semantics. Pure functions — GameApp commits the results
 * into the save (and the same XP amount feeds main progression there).
 */

export const TOUR_STAR_BONUS_XP = 25;

export function emptyTourProgress(spawnHubId = 'west-gate'): TourProgress {
  return {
    version: 1,
    completed: {},
    discoveredHubs: [spawnHubId],
    collectibles: [],
    xpTour: 0,
  };
}

/** 3/2/1 stars at gold/silver/bronze pars; finishing slower earns 0 stars. */
export function starsForTime(timeMs: number, par: EventDefinition['parTimesSec']): number {
  const seconds = timeMs / 1000;
  if (seconds <= par.gold) return 3;
  if (seconds <= par.silver) return 2;
  if (seconds <= par.bronze) return 1;
  return 0;
}

export interface TourCompletionResult {
  progress: TourProgress;
  stars: number;
  firstCompletion: boolean;
  xpAwarded: number;
}

/**
 * Record one event finish. Best time keeps the minimum; stars keep the
 * maximum. XP: base reward on first completion plus a per-new-star bonus.
 */
export function recordTourCompletion(
  progress: TourProgress,
  ev: EventDefinition,
  timeMs: number,
  profileId?: string,
): TourCompletionResult {
  const stars = starsForTime(timeMs, parTimesForEvent(ev, profileId));
  const previous = progress.completed[ev.id];
  const firstCompletion = previous === undefined;
  const previousStars = previous?.stars ?? 0;
  const newStars = Math.max(previousStars, stars);
  const bestMs = previous?.bestMs == null ? timeMs : Math.min(previous.bestMs, timeMs);
  const xpAwarded =
    (firstCompletion ? ev.reward.xp : 0) + Math.max(0, newStars - previousStars) * TOUR_STAR_BONUS_XP;
  return {
    progress: {
      ...progress,
      completed: {
        ...progress.completed,
        [ev.id]: { bestMs, stars: newStars },
      },
      xpTour: progress.xpTour + xpAwarded,
    },
    stars: newStars,
    firstCompletion,
    xpAwarded,
  };
}

export function discoverHub(progress: TourProgress, hubId: string): { progress: TourProgress; newlyDiscovered: boolean } {
  if (progress.discoveredHubs.includes(hubId)) {
    return { progress, newlyDiscovered: false };
  }
  return {
    progress: { ...progress, discoveredHubs: [...progress.discoveredHubs, hubId] },
    newlyDiscovered: true,
  };
}

export function canFastTravel(progress: TourProgress, hubId: string): boolean {
  return progress.discoveredHubs.includes(hubId);
}

export function totalStars(progress: TourProgress): number {
  return Object.values(progress.completed).reduce((sum, record) => sum + record.stars, 0);
}

/** Cloud merge (W10): union of completions (best time / max stars), hubs, collectibles; max xpTour. */
export function mergeTourProgress(local: TourProgress | undefined, remote: TourProgress | undefined): TourProgress {
  const base = local ?? emptyTourProgress();
  if (!remote) return base;
  const completed: TourProgress['completed'] = { ...base.completed };
  for (const [eventId, remoteRecord] of Object.entries(remote.completed)) {
    const localRecord = completed[eventId];
    if (!localRecord) {
      completed[eventId] = remoteRecord;
      continue;
    }
    completed[eventId] = {
      bestMs:
        localRecord.bestMs == null
          ? remoteRecord.bestMs
          : remoteRecord.bestMs == null
            ? localRecord.bestMs
            : Math.min(localRecord.bestMs, remoteRecord.bestMs),
      stars: Math.max(localRecord.stars, remoteRecord.stars),
    };
  }
  return {
    version: 1,
    completed,
    discoveredHubs: Array.from(new Set([...base.discoveredHubs, ...remote.discoveredHubs])),
    collectibles: Array.from(new Set([...base.collectibles, ...remote.collectibles])),
    xpTour: Math.max(base.xpTour, remote.xpTour),
  };
}
