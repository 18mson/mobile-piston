import { describe, expect, it } from 'vitest';
import { PULAU_PANTAI } from '../src/game/track/pulauPantai';
import { getTrack, isValidTrackId } from '../src/game/track/tracks';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { FLAG_DECK_PILLAR } from '../src/game/voxel/grid';
import { MAT_SEA } from '../src/game/voxel/materials';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';
import { RaceSim } from '../src/game/race';

describe('Pulau Pantai multi-level coastal island track', () => {
  it('registers as a valid track with modular region & sea-bridge connector', () => {
    expect(isValidTrackId('pulau-pantai')).toBe(true);
    expect(getTrack('pulau-pantai').id).toBe('pulau-pantai');
    expect(PULAU_PANTAI.region?.regionId).toBe('pulau-pantai');
    expect(PULAU_PANTAI.region?.connectors.some((c) => c.id === 'sea-bridge-west')).toBe(true);

    const zs = PULAU_PANTAI.samples.map((s) => s.z ?? 0);
    expect(Math.min(...zs)).toBeLessThanOrEqual(5);
    expect(Math.max(...zs)).toBeGreaterThanOrEqual(70);
    expect(PULAU_PANTAI.samples.some((s) => s.deck)).toBe(true);
    expect(PULAU_PANTAI.samples.some((s) => s.tunnel)).toBe(true);
    expect(PULAU_PANTAI.samples.some((s) => s.openEdge)).toBe(true);
  });

  it('voxelizes ocean, bridge decks with pillars, clear overpass headroom, and Mercusuar', () => {
    const grid = voxelizeTrack(PULAU_PANTAI);

    // Outer ocean at corners
    expect(grid.getMaterialAtWorld(80, 80)).toBe(MAT_SEA);
    expect(grid.getMaterialAtWorld(4680, 4680)).toBe(MAT_SEA);

    // Bridge decks + pillars
    let deckCols = 0;
    let pillarCols = 0;
    for (let i = 0; i < grid.deckLevels.length; i += 1) {
      if (grid.deckLevels[i] > 0) deckCols += 1;
      if ((grid.flags[i] & FLAG_DECK_PILLAR) !== 0) pillarCols += 1;
    }
    expect(deckCols).toBeGreaterThan(2000);
    expect(pillarCols).toBeGreaterThan(20);

    // Jembatan Teluk crossing (~2520, 2805) has >= 48 wu vertical headroom (> 3.5x car height)
    const cx = grid.worldToColX(2520);
    const cy = grid.worldToColY(2805);
    const lowerGround = grid.getHeightAtWorld(2520, 2805);
    const upperDeck = grid.getDeckHeightWu(cx, cy);
    expect(upperDeck).not.toBeNull();
    expect((upperDeck ?? 0) - lowerGround).toBeGreaterThanOrEqual(48);
    // And zero bridge pillars blocking the lower road under the crossing
    expect(grid.flags[cy * grid.colsX + cx] & FLAG_DECK_PILLAR).toBe(0);

    // Mercusuar landmark prop
    expect(grid.props.some((p) => p.kind === 'lighthouse')).toBe(true);
  });

  it('disambiguates upper bridge vs lower bay road via zHint and auto-resets on sea splashdown', () => {
    const grid = voxelizeTrack(PULAU_PANTAI);
    const world = new VoxelWorldQuery(PULAU_PANTAI, grid);

    // Around Jembatan Teluk crossing (~2520, 2805): lower bay road ~4 wu, upper deck ~56 wu
    const lowHit = world.nearestRoadPoint(2520, 2805, 4);
    const highHit = world.nearestRoadPoint(2520, 2805, 56);
    expect(Math.abs(highHit.s - lowHit.s)).toBeGreaterThan(400);

    // Driving on Jembatan Timur Laut deck over the bay must NOT inherit sea drag/hazard
    const bridgeSurf = world.surfaceAt(3495, 1875, 0, undefined, 58);
    expect(bridgeSurf.materialDrag).toBe(0);
    expect(bridgeSurf.puddle).toBe(0);
    expect(bridgeSurf.isHazard).toBe(false);

    // Splashdown in outer ocean triggers immediate auto-reset back onto the track
    const race = new RaceSim(world, 'mcqueen', { totalLaps: 1 });
    race.player.x = 120;
    race.player.y = 120;
    race.player.z = -1.5;
    race.player.vx = 0;
    race.player.vy = 0;
    expect(world.isInWaterHazard(race.player.x, race.player.y, race.player.z)).toBe(true);

    race.update(1 / 60, { steer: 0, brake: false, nitro: false, pause: false });
    expect(world.isInWaterHazard(race.player.x, race.player.y, race.player.z ?? 0)).toBe(false);
    expect(Math.hypot(race.player.x - 120, race.player.y - 120)).toBeGreaterThan(200);
  });

  it('completes AI simulation on Pulau Pantai without NaN or stalling', () => {
    const grid = voxelizeTrack(PULAU_PANTAI);
    const world = new VoxelWorldQuery(PULAU_PANTAI, grid);
    const race = new RaceSim(world, 'mcqueen', { totalLaps: 1 });

    // Run 60 seconds of race simulation (3600 steps at 60 Hz)
    const input = { steer: 0, brake: false, nitro: false, pause: false };
    for (let i = 0; i < 3600; i += 1) {
      race.update(1 / 60, input);
    }

    // All racers must have finite coordinates and AI leader must have made strong progress
    for (const r of race.racers) {
      expect(Number.isFinite(r.x)).toBe(true);
      expect(Number.isFinite(r.y)).toBe(true);
      expect(Number.isFinite(r.z ?? 0)).toBe(true);
    }
    const aiBest = Math.max(...race.racers.filter((r) => !r.isPlayer).map((r) => r.progress));
    expect(aiBest).toBeGreaterThan(2000);
  });
});
