import { describe, expect, it } from 'vitest';
import {
  canFastTravel,
  discoverHub,
  emptyTourProgress,
  mergeTourProgress,
  recordTourCompletion,
  starsForTime,
  totalStars,
} from '../src/game/world/tourProgress';
import { normalizeSave, defaultSave } from '../src/game/save';
import { mergeSaves } from '../src/game/auth/sync';
import { getAlpinePackage, getTourHubs, nearestTourHub } from '../src/game/world/eventRegistry';
import type { EventDefinition } from '../src/game/world/worldPackage';

/**
 * W10 tour progression guards (plan §8.3, §11): star thresholds, XP
 * awards, hub discovery/fast-travel gating, old-save migration, and
 * cloud merge semantics for the tour field.
 */

const fakeEvent = {
  id: 'test-event',
  parTimesSec: { gold: 60, silver: 90, bronze: 120 },
  reward: { xp: 100 },
} as EventDefinition;

describe('tour stars + XP', () => {
  it('awards 3/2/1 stars at gold/silver/bronze pars', () => {
    expect(starsForTime(59_000, fakeEvent.parTimesSec)).toBe(3);
    expect(starsForTime(60_000, fakeEvent.parTimesSec)).toBe(3);
    expect(starsForTime(61_000, fakeEvent.parTimesSec)).toBe(2);
    expect(starsForTime(90_000, fakeEvent.parTimesSec)).toBe(2);
    expect(starsForTime(91_000, fakeEvent.parTimesSec)).toBe(1);
    expect(starsForTime(120_000, fakeEvent.parTimesSec)).toBe(1);
    expect(starsForTime(121_000, fakeEvent.parTimesSec)).toBe(0);
  });

  it('awards base XP on first completion plus per-new-star bonus', () => {
    const first = recordTourCompletion(emptyTourProgress(), fakeEvent, 50_000);
    expect(first.firstCompletion).toBe(true);
    expect(first.stars).toBe(3);
    expect(first.xpAwarded).toBe(100 + 3 * 25);
    expect(first.progress.completed['test-event']).toEqual({ bestMs: 50_000, stars: 3 });
    expect(first.progress.xpTour).toBe(175);

    // Slower replay: no award, best time and stars retained.
    const replay = recordTourCompletion(first.progress, fakeEvent, 80_000);
    expect(replay.xpAwarded).toBe(0);
    expect(replay.progress.completed['test-event']).toEqual({ bestMs: 50_000, stars: 3 });

    // Star improvement on replay awards only the delta.
    const bronzeRun = recordTourCompletion(emptyTourProgress(), fakeEvent, 110_000);
    expect(bronzeRun.stars).toBe(1);
    const improved = recordTourCompletion(bronzeRun.progress, fakeEvent, 55_000);
    expect(improved.xpAwarded).toBe(2 * 25);
    expect(improved.progress.completed['test-event']).toEqual({ bestMs: 55_000, stars: 3 });
  });
});

describe('hub discovery + fast travel gating', () => {
  it('discovers idempotently and gates fast travel on discovery', () => {
    const start = emptyTourProgress();
    expect(canFastTravel(start, 'west-gate')).toBe(true); // spawn hub
    expect(canFastTravel(start, 'pit')).toBe(false);
    const discovered = discoverHub(start, 'pit');
    expect(discovered.newlyDiscovered).toBe(true);
    expect(canFastTravel(discovered.progress, 'pit')).toBe(true);
    const again = discoverHub(discovered.progress, 'pit');
    expect(again.newlyDiscovered).toBe(false);
    expect(again.progress).toBe(discovered.progress);
  });

  it('merges tour progress across saves (best time, max stars, unions)', () => {
    const local = {
      ...emptyTourProgress(),
      completed: { 'highway-dash': { bestMs: 1000, stars: 3 } },
      discoveredHubs: ['west-gate', 'pit'],
      xpTour: 50,
    };
    const remote = {
      ...emptyTourProgress(),
      completed: {
        'highway-dash': { bestMs: 900, stars: 1 },
        'touge-utara': { bestMs: 5000, stars: 2 },
      },
      discoveredHubs: ['west-gate', 'east-forest'],
      xpTour: 80,
    };
    const merged = mergeTourProgress(local, remote);
    expect(merged.completed['highway-dash']).toEqual({ bestMs: 900, stars: 3 });
    expect(merged.completed['touge-utara']).toEqual({ bestMs: 5000, stars: 2 });
    expect(merged.discoveredHubs).toEqual(expect.arrayContaining(['west-gate', 'pit', 'east-forest']));
    expect(merged.xpTour).toBe(80);
    expect(totalStars(merged)).toBe(5);
  });
});

describe('save migration + cloud merge', () => {
  it('migrates a pre-tour save without losing existing fields', () => {
    const legacy = {
      version: 2,
      selectedCarId: 'mcqueen',
      selectedTrackId: 'event:alpine:highway-dash',
      bestLapMs: { 'event:alpine:highway-dash': 12345 },
      audioMuted: true,
    };
    const normalized = normalizeSave(legacy);
    expect(normalized.selectedTrackId).toBe('event:alpine:highway-dash');
    expect(normalized.bestLapMs['event:alpine:highway-dash']).toBe(12345);
    expect(normalized.audioMuted).toBe(true);
    expect(normalized.tour?.version).toBe(1);
    expect(normalized.tour?.discoveredHubs).toContain('west-gate');
    expect(normalized.tour?.completed).toEqual({});
  });

  it('sanitizes malformed tour data instead of discarding the save', () => {
    const normalized = normalizeSave({
      ...defaultSave(),
      tour: {
        version: 99,
        completed: {
          'highway-dash': { bestMs: -5, stars: 9 },
          bogus: { bestMs: 1000, stars: 2 },
          'event:alpine:touge-utara': { bestMs: 5000, stars: 1 },
        },
        discoveredHubs: ['pit', 42, 'pit'],
        xpTour: -3,
      },
    });
    expect(normalized.tour?.completed['highway-dash']).toEqual({ bestMs: null, stars: 3 });
    expect(normalized.tour?.completed['bogus']).toBeUndefined();
    expect(normalized.tour?.completed['touge-utara']).toEqual({ bestMs: 5000, stars: 1 });
    expect(normalized.tour?.discoveredHubs).toEqual(expect.arrayContaining(['west-gate', 'pit']));
    expect(normalized.tour?.xpTour).toBe(0);
  });

  it('merges tour progress through mergeSaves (cloud sync path)', () => {
    const local = normalizeSave({
      ...defaultSave(),
      tour: {
        version: 1,
        completed: { 'highway-dash': { bestMs: 1000, stars: 2 } },
        discoveredHubs: ['west-gate', 'pit'],
        collectibles: [],
        xpTour: 40,
      },
    });
    const remote = normalizeSave({
      ...defaultSave(),
      tour: {
        version: 1,
        completed: { 'highway-dash': { bestMs: 900, stars: 3 } },
        discoveredHubs: ['west-gate'],
        collectibles: ['sign-1'],
        xpTour: 70,
      },
    });
    const merged = mergeSaves(local, 100, remote, 200);
    expect(merged.tour?.completed['highway-dash']).toEqual({ bestMs: 900, stars: 3 });
    expect(merged.tour?.discoveredHubs).toEqual(expect.arrayContaining(['west-gate', 'pit']));
    expect(merged.tour?.collectibles).toContain('sign-1');
    expect(merged.tour?.xpTour).toBe(70);
  });
});

describe('tour package data', () => {
  it('loads hubs + event order from the alpine package', () => {
    const pkg = getAlpinePackage();
    expect(pkg.tour?.hubs).toHaveLength(6);
    expect(pkg.tour?.eventOrder).toHaveLength(pkg.events.length);
    for (const eventId of pkg.tour!.eventOrder) {
      expect(pkg.events.some((e) => e.id === eventId)).toBe(true);
    }
    const hubs = getTourHubs();
    const westGate = hubs.find((h) => h.id === 'west-gate')!;
    expect(westGate.x).toBe(116);
    expect(westGate.y).toBe(2380);
    expect(nearestTourHub(hubs, westGate.x + 5, westGate.y + 5, 70)?.id).toBe('west-gate');
    expect(nearestTourHub(hubs, 2500, 600, 70)).toBeNull();
  });
});
