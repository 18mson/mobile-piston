import { describe, expect, it } from 'vitest';
import { defaultSave, normalizeSave, SAVE_KEY } from '../src/game/save';

describe('saved progress', () => {
  it('uses a stable versioned key', () => {
    expect(SAVE_KEY).toBe('mobile-piston.save.v2');
  });

  it('returns safe defaults for missing data', () => {
    expect(normalizeSave(null)).toEqual(defaultSave());
    expect(normalizeSave('not a save')).toEqual(defaultSave());
  });

  it('keeps valid values and rejects invalid car, track, laps, and mute data', () => {
    const save = normalizeSave({
      version: 2,
      selectedCarId: 'chick',
      selectedTrackId: 'lereng-kopi',
      bestLapMs: { 'voxel-ascent': 24123, pelabuhan: 13880, broken: -4, text: 'fast' },
      audioMuted: 'yes',
      xp: 300,
    });
    expect(save.selectedCarId).toBe('chick');
    expect('selectedTrackId' in save).toBe(false);
    expect(save.bestLapMs).toEqual({ 'voxel-ascent': 24123 });
    expect(save.audioMuted).toBe(false);
    expect(save.xp).toBe(300);

    // Locked car without enough XP falls back to default car
    const locked = normalizeSave({ version: 2, selectedCarId: 'chick', xp: 0 });
    expect(locked.selectedCarId).toBe('mcqueen');
  });

  it('drops the removed cameraMode option from legacy saves', () => {
    const save = normalizeSave({
      version: 2,
      selectedCarId: 'mcqueen',
      selectedTrackId: 'lereng-kopi',
      cameraMode: 'cockpit',
    } as never);
    expect('selectedTrackId' in save).toBe(false);
    expect('cameraMode' in save).toBe(false);
    expect('cameraMode' in defaultSave()).toBe(false);
  });

  it('falls back to the default car and track when ids are unknown', () => {
    const save = normalizeSave({
      version: 2,
      selectedCarId: 'rocket',
      selectedTrackId: 'moon',
      bestLapMs: {},
      audioMuted: true,
    });
    expect(save.selectedCarId).toBe('mcqueen');
    expect('selectedTrackId' in save).toBe(false);
    expect(save.audioMuted).toBe(true);
  });

  it('migrates a version 1 save and legacy car IDs without losing records', () => {
    const save = normalizeSave({
      version: 1,
      selectedCarId: 'bagas',
      bestLapMs: { 'voxel-ascent': 25000, 'lereng-kopi': 9999 },
      unlocks: ['car:kepik'],
      xp: 2000,
      audioMuted: false,
    });
    expect(save.version).toBe(2);
    expect('selectedTrackId' in save).toBe(false);
    expect(save.selectedCarId).toBe('doc');
    expect(save.unlocks).toEqual(['car:chick']);
    expect(save.bestLapMs['voxel-ascent']).toBe(25000);
    expect(save.bestLapMs['lereng-kopi']).toBeUndefined();
  });
});
