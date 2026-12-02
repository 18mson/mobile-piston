import { describe, expect, it } from 'vitest';
import {
  ARCADE_MAX_HP,
  ARCADE_MAX_SLOTS,
  createArcadeState,
  generateTrackPickups,
  stepArcade,
} from '../src/game/arcade';
import { RaceSim } from '../src/game/race';
import { getTrack } from '../src/game/track/tracks';
import type { PlayerInput } from '../src/game/types';

const NEUTRAL: PlayerInput = { steer: 0, brake: false, nitro: false, pause: false, gas: true };

describe('arcade power-up mode', () => {
  it('disables classic nitro in arcade mode and expands barge area', () => {
    const track = getTrack('lereng-kopi');
    const sim = new RaceSim(track, 'mcqueen', { rulesMode: 'arcade' });
    expect(sim.player.nitro).toBe(0);
    sim.update(1 / 60, { ...NEUTRAL, nitro: true });
    expect(sim.player.nitro).toBe(0);
    expect(sim.player.nitroActive).toBe(false);

    const foe = sim.racers[0];
    foe.x = sim.player.x + 110;
    foe.y = sim.player.y;
    sim.player.powerUps = ['barge'];
    sim.player.activeSlot = 0;
    stepArcade(
      sim.arcadeState!,
      sim.racers,
      new Map([[sim.player.id, { ...NEUTRAL, firePowerUp: true }]]),
      track,
      1 / 60,
      2,
    );
    expect(foe.hp).toBe(ARCADE_MAX_HP - 30);
  });

  it('enables arcade pickups in explore (free roam) mode with 0.25s respawn', () => {
    const track = getTrack('lereng-kopi');
    const sim = new RaceSim(track, 'mcqueen', { explore: true });
    expect(sim.rulesMode).toBe('arcade');
    expect(sim.arcadeState).not.toBeNull();
    const pickup = sim.arcadeState!.pickups[0];
    sim.player.x = pickup.x;
    sim.player.y = pickup.y;
    sim.update(1 / 60, NEUTRAL);
    expect(sim.player.powerUps?.length).toBe(1);
    expect(pickup.cooldown).toBe(0.25);
  });

  it('keeps classic mode untouched with zero arcade state', () => {
    const track = getTrack('lereng-kopi');
    const sim = new RaceSim(track, 'mcqueen', { rulesMode: 'classic' });
    expect(sim.rulesMode).toBe('classic');
    expect(sim.arcadeState).toBeNull();
    const snap = sim.snapshot('racing', null);
    expect(snap.rulesMode).toBe('classic');
    expect(snap.powerUps).toBeUndefined();
    expect(snap.hp).toBeUndefined();
  });

  it('generates pickups within bounds on both circuit and sprint tracks', () => {
    const circuit = getTrack('lereng-kopi');
    const sprint = getTrack('touge-haruna');
    const circuitPickups = generateTrackPickups(circuit);
    const sprintPickups = generateTrackPickups(sprint);

    expect(circuitPickups.length).toBeGreaterThan(0);
    expect(sprintPickups.length).toBeGreaterThan(0);
    for (const p of sprintPickups) {
      expect(p.s).toBeGreaterThan(0);
      expect(p.s).toBeLessThan(sprint.finishS ?? sprint.length);
    }
  });

  it('collects up to 3 slots, cycles slots, and respects shield / damage / wreck respawn', () => {
    const track = getTrack('lereng-kopi');
    const sim = new RaceSim(track, 'mcqueen', { rulesMode: 'arcade' });
    expect(sim.arcadeState).not.toBeNull();
    const state = createArcadeState(track);
    const player = sim.player;
    const target = sim.racers[0];

    // Place 4 pickups on top of player to verify 3-slot cap
    state.pickups = [
      { id: 1, x: player.x, y: player.y, s: player.s, powerUp: 'shunt', cooldown: 0 },
      { id: 2, x: player.x, y: player.y, s: player.s, powerUp: 'nitro', cooldown: 0 },
      { id: 3, x: player.x, y: player.y, s: player.s, powerUp: 'repair', cooldown: 0 },
      { id: 4, x: player.x, y: player.y, s: player.s, powerUp: 'mine', cooldown: 0 },
    ];
    stepArcade(state, sim.racers, new Map(), track, 1 / 60, 1);
    expect(player.powerUps?.length).toBe(ARCADE_MAX_SLOTS);
    expect(state.pickups[3].cooldown).toBe(0);
    state.pickups = [];

    // Cycle active slot
    stepArcade(
      state,
      sim.racers,
      new Map([[player.id, { ...NEUTRAL, cyclePowerUp: true }]]),
      track,
      1 / 60,
      2,
    );
    expect(player.activeSlot).toBe(1);

    // Fire Nitro (slot 1)
    stepArcade(
      state,
      sim.racers,
      new Map([[player.id, { ...NEUTRAL, firePowerUp: true }]]),
      track,
      1 / 60,
      3,
    );
    expect(player.arcadeBoostTimer ?? 0).toBeGreaterThan(0);
    expect(player.powerUps?.length).toBe(2);

    // Test Barge vs Shield block and unshielded damage + wreck
    target.x = player.x + 25;
    target.y = player.y;
    target.shieldTimer = 3.0;
    player.powerUps = ['barge'];
    player.activeSlot = 0;
    stepArcade(
      state,
      sim.racers,
      new Map([[player.id, { ...NEUTRAL, firePowerUp: true }]]),
      track,
      1 / 60,
      4,
    );
    expect(target.hp).toBe(ARCADE_MAX_HP);
    expect(target.shieldTimer).toBe(0);

    // Hit again without shield to reduce HP and trigger wreck
    target.hp = 20;
    player.powerUps = ['barge'];
    player.activeSlot = 0;
    stepArcade(
      state,
      sim.racers,
      new Map([[player.id, { ...NEUTRAL, firePowerUp: true }]]),
      track,
      1 / 60,
      5,
    );
    expect(target.hp).toBe(0);
    expect(target.wreckTimer ?? 0).toBeGreaterThan(0);

    // Advance past wreck timer to verify respawn at full HP with spawn shield
    for (let i = 0; i < 120; i += 1) {
      stepArcade(state, sim.racers, new Map(), track, 1 / 60, 6 + i);
    }
    expect(target.wreckTimer).toBe(0);
    expect(target.hp).toBe(ARCADE_MAX_HP);
    expect(target.shieldTimer ?? 0).toBeGreaterThan(0);
  });

  it('drops mines and launches homing shunts', () => {
    const track = getTrack('lereng-kopi');
    const sim = new RaceSim(track, 'mcqueen', { rulesMode: 'arcade' });
    const state = sim.arcadeState!;
    const player = sim.player;
    const foe = sim.racers[0];

    // Drop a mine and drive foe onto it after arming delay
    player.powerUps = ['mine'];
    player.activeSlot = 0;
    stepArcade(
      state,
      sim.racers,
      new Map([[player.id, { ...NEUTRAL, firePowerUp: true }]]),
      track,
      1 / 60,
      1,
    );
    expect(state.mines.length).toBe(1);

    foe.x = state.mines[0].x;
    foe.y = state.mines[0].y;
    stepArcade(state, sim.racers, new Map(), track, 1 / 60, 2);
    expect(state.mines.length).toBe(0);
    expect(foe.hp).toBe(ARCADE_MAX_HP - 45);

    // Repair restores HP
    foe.powerUps = ['repair'];
    foe.activeSlot = 0;
    stepArcade(
      state,
      sim.racers,
      new Map([[foe.id, { ...NEUTRAL, firePowerUp: true }]]),
      track,
      1 / 60,
      3,
    );
    expect(foe.hp).toBe(ARCADE_MAX_HP);

    // Fire Shunt at foe in front on clear road
    foe.x = player.x + Math.cos(player.angle) * 55;
    foe.y = player.y + Math.sin(player.angle) * 55;
    player.powerUps = ['shunt'];
    player.activeSlot = 0;
    stepArcade(
      state,
      [player, foe],
      new Map([[player.id, { ...NEUTRAL, firePowerUp: true }]]),
      track,
      1 / 60,
      4,
    );
    expect(state.projectiles.length).toBe(1);
    for (let i = 0; i < 12; i += 1) {
      stepArcade(state, [player, foe], new Map(), track, 1 / 60, 5 + i);
    }
    expect(foe.hp).toBe(ARCADE_MAX_HP - 40);
  });
});
