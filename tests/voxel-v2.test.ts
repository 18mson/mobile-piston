import { describe, expect, it } from 'vitest';
import { FLAG_ROAD, VoxelGrid } from '../src/game/voxel/grid';
import { MAT_DIRT } from '../src/game/voxel/materials';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';
import { extractChunkInput, meshChunk, VERTEX_STRIDE_BYTES } from '../src/game/voxel/mesher';
import { stepRacer } from '../src/game/physics';
import { RaceSim } from '../src/game/race';
import { getCar } from '../src/game/data/cars';
import { getTire } from '../src/game/data/tires';
import { MAT_ASPHALT, MAT_GRASS } from '../src/game/voxel/materials';
import { getTrack } from '../src/game/track/tracks';
import { computeAiInput } from '../src/game/ai';
import { buildEventTrack } from '../src/game/world/eventAdapter';
import { loadAlpineMasksNode } from '../src/game/world/maskLoaderNode';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  resolveActiveWorldScaleProfile,
  type WorldScaleProfile,
} from '../src/game/world/worldScale';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage } from '../src/game/world/voxelizeWorld';
import treesSeedJson from '../src/game/world/packages/alpine/graph/raw/trees_seed.json';

const CUBE = { xySizeWu: 4, zSizeWu: 4, zBaseWu: -48, maxClimbStepWu: 4 } as const;

describe('V2 profile resolution', () => {
  it('keeps production on S even with an explicit L flag', () => {
    expect(resolveActiveWorldScaleProfile({ env: { NODE_ENV: 'production', NEXT_PUBLIC_WORLD_PROFILE: 'L' } }).id).toBe('S');
  });

  it('uses L for development desktop and M for development mobile-low', () => {
    expect(resolveActiveWorldScaleProfile({ env: { NODE_ENV: 'development' } }).id).toBe('L');
    expect(resolveActiveWorldScaleProfile({ env: { NODE_ENV: 'development' }, isMobileLow: true }).id).toBe('M');
  });

  it('honors an explicit dev profile and falls back to S in tests', () => {
    expect(resolveActiveWorldScaleProfile({ env: { NODE_ENV: 'development', NEXT_PUBLIC_WORLD_PROFILE: 'M' } }).id).toBe('M');
    expect(resolveActiveWorldScaleProfile({ env: { NODE_ENV: 'test' } }).id).toBe('S');
  });
});

describe('V2 profile-invariant straight acceleration', () => {
  it('matches S and L speed curves within 2% over 10 s on flat asphalt', () => {
    const run = (scale: typeof CUBE | undefined): number[] => {
      const track = getTrack('lereng-kopi');
      const grid = new VoxelGrid(8000, 3000, 0, MAT_ASPHALT, { scale });
      const query = new VoxelWorldQuery(track, grid);
      const race = new RaceSim(query, 'mcqueen', {
        participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
        fillWithAi: false,
      });
      const player = race.player;
      const sample = track.samples[10];
      player.x = sample.x;
      player.y = sample.y;
      player.z = query.groundHeight(sample.x, sample.y);
      player.prevX = sample.x;
      player.prevY = sample.y;
      player.prevZ = player.z;
      player.angle = Math.atan2(sample.ty, sample.tx);
      player.prevAngle = player.angle;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      const speeds: number[] = [];
      for (let step = 0; step < 1200; step += 1) {
        stepRacer(player, getCar('mcqueen'), query, { steer: 0, gas: true, brake: false, nitro: false, pause: false }, 1 / 120, {
          wetness: 0,
          tire: getTire('standard'),
        });
        if (step % 120 === 119) speeds.push(Math.hypot(player.vx, player.vy));
      }
      return speeds;
    };
    const sSpeeds = run(undefined);
    const lSpeeds = run(CUBE);
    expect(sSpeeds).toHaveLength(10);
    expect(lSpeeds).toHaveLength(10);
    for (let i = 0; i < sSpeeds.length; i += 1) {
      const reference = Math.max(sSpeeds[i], lSpeeds[i], 1);
      expect(Math.abs(sSpeeds[i] - lSpeeds[i]) / reference).toBeLessThanOrEqual(0.02);
    }
    expect(sSpeeds[sSpeeds.length - 1]).toBeGreaterThan(80);
  });
});

describe('V2 grass driving on cube terraces', () => {
  it('accelerates across one-level grass terraces without climb-blocks', () => {
    const track = getTrack('lereng-kopi');
    const grid = new VoxelGrid(8000, 3000, 0, MAT_GRASS, { scale: CUBE });
    for (let cy = 0; cy < grid.colsY; cy += 1) {
      for (let cx = 0; cx < grid.colsX; cx += 1) {
        grid.setColumnRaw(cx, cy, 12 + (Math.floor(cx / 25) % 2), MAT_GRASS, 0);
      }
    }
    const query = new VoxelWorldQuery(track, grid);
    const race = new RaceSim(query, 'mcqueen', {
      participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
      fillWithAi: false,
    });
    const player = race.player;
    const sample = track.samples[10];
    player.x = sample.x;
    player.y = sample.y;
    player.z = query.groundHeight(sample.x, sample.y);
    player.prevX = sample.x;
    player.prevY = sample.y;
    player.prevZ = player.z;
    player.angle = Math.atan2(sample.ty, sample.tx);
    player.prevAngle = player.angle;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    for (let step = 0; step < 600; step += 1) {
      stepRacer(player, getCar('mcqueen'), query, { steer: 0, gas: true, brake: false, nitro: false, pause: false }, 1 / 120, {
        wetness: 0,
        tire: getTire('standard'),
      });
    }
    expect(query.climbBlockCount).toBe(0);
    expect(Math.hypot(player.vx, player.vy)).toBeGreaterThan(25);
  });
});

describe('V2.3 grand-tour explore autopilot (benchmark path)', () => {
  it.each([PROFILES.L, PROFILES.M])(
    'stays within half road width of the route and road axis for the first 5000 wu on profile $id',
    async (profile: WorldScaleProfile) => {
      const masks = await loadAlpineMasksNode();
      const basePkg = loadAlpineWorldPackage();
      const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
      const grid = voxelizeWorldPackage(pkg, masks, {
        profile,
        treeSeed: treesSeedJson as [number, number, number][],
        propDensity: 1,
      });
      const ev = pkg.events.find((entry) => entry.id === 'grand-tour')!;
      const built = buildEventTrack(pkg, ev, profile);
      const query = new VoxelWorldQuery(built.track, grid, built.gates, { boundary: ev.boundary });
      const race = new RaceSim(query, 'mcqueen', {
        explore: true,
        initialPose: { x: 58 * profile.pxToWu, y: 1190 * profile.pxToWu, angle: 0, vx: 0, vy: 0, s: 1500 },
      });
      race.player.z = query.groundHeightFor(race.player.x, race.player.y, query.groundHeight(race.player.x, race.player.y));

      const segments: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
      for (const edge of pkg.graph.edges) {
        for (let i = 0; i + 1 < edge.points.length; i += 1) {
          segments.push({
            ax: edge.points[i].x * profile.pxToWu,
            ay: edge.points[i].y * profile.pxToWu,
            bx: edge.points[i + 1].x * profile.pxToWu,
            by: edge.points[i + 1].y * profile.pxToWu,
          });
        }
      }
      const distToGraph = (x: number, y: number): number => {
        let best = Infinity;
        for (const seg of segments) {
          const abx = seg.bx - seg.ax;
          const aby = seg.by - seg.ay;
          const lenSq = abx * abx + aby * aby || 1;
          const t = Math.max(0, Math.min(1, ((x - seg.ax) * abx + (y - seg.ay) * aby) / lenSq));
          best = Math.min(best, Math.hypot(x - (seg.ax + abx * t), y - (seg.ay + aby * t)));
        }
        return best;
      };

      let maxRouteLateral = 0;
      let maxGraphAxis = 0;
      for (let frame = 0; frame < 60 * 25 && race.player.s < 5000; frame += 1) {
        const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
        race.update(1 / 120, input);
        race.update(1 / 120, input);
        if (frame % 15 !== 0) continue;
        const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
        maxRouteLateral = Math.max(maxRouteLateral, Math.abs(hit.side));
        maxGraphAxis = Math.max(maxGraphAxis, distToGraph(race.player.x, race.player.y));
      }
      expect(race.player.s).toBeGreaterThanOrEqual(5000);
      expect(maxRouteLateral).toBeLessThanOrEqual(0.5 * built.track.width);
      expect(maxGraphAxis).toBeLessThanOrEqual(0.5 * profile.roadWidthWu.asphaltCarriageway);
    },
    120_000,
  );
});

describe('V2 cube road height', () => {
  it('smooths FLAG_ROAD heights without sinking below the drawn column top', () => {
    const grid = new VoxelGrid(320, 24, 0, MAT_DIRT, { scale: CUBE });
    for (let cy = 0; cy < grid.colsY; cy += 1) {
      for (let cx = 0; cx < grid.colsX; cx += 1) {
        // Realistic road grade: one 4 wu level every 25 columns (4%).
        grid.setColumnRaw(cx, cy, 12 + Math.floor(cx / 25), MAT_DIRT, FLAG_ROAD);
      }
    }
    const y = grid.colToWorldY(2);
    const samples: number[] = [];
    let maxDelta = 0;
    let previous: number | null = null;
    for (let x = grid.colToWorldX(2); x <= grid.colToWorldX(60); x += 1) {
      const z = grid.groundHeightForWorld(x, y, grid.columnTopWu(grid.worldToColX(x), grid.worldToColY(y)));
      samples.push(z);
      const meshTop = grid.columnTopWu(grid.worldToColX(x), grid.worldToColY(y));
      expect(z).toBeGreaterThanOrEqual(meshTop - 1e-6);
      if (previous !== null) maxDelta = Math.max(maxDelta, Math.abs(z - previous));
      previous = z;
    }
    expect(maxDelta).toBeLessThanOrEqual(3.01);
    expect(samples[0]).toBe(0);
    // Midpoint inside one level region follows the bilinear blend.
    expect(grid.groundHeightForWorld((grid.colToWorldX(10) + grid.colToWorldX(11)) / 2, y, 0)).toBe(0);
    // At the level boundary the contact clamps up to the drawn higher top.
    expect(grid.groundHeightForWorld(100, y, 0)).toBe(4);
  });

  it('queryBoundary climbs a one-level terrace but blocks a two-level wall', () => {
    const track = getTrack('lereng-kopi');
    const grid = new VoxelGrid(track.worldWidth, track.worldHeight, 0, MAT_DIRT, { scale: CUBE });
    const sample = track.samples[Math.floor(track.samples.length / 2)];
    const cx = grid.worldToColX(sample.x);
    const cy = grid.worldToColY(sample.y);
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        grid.setColumnRaw(cx + dx, cy + dy, 12, MAT_DIRT, FLAG_ROAD);
      }
    }
    const query = new VoxelWorldQuery(track, grid);
    const x = grid.colToWorldX(cx) + 1.5;
    const y = grid.colToWorldY(cy);

    grid.setColumnRaw(cx + 1, cy, 13, MAT_DIRT, FLAG_ROAD);
    expect(query.queryBoundary(x, y, 0, 3).contacts).toHaveLength(0);

    grid.setColumnRaw(cx + 1, cy, 14, MAT_DIRT, FLAG_ROAD);
    expect(query.queryBoundary(x, y, 0, 3).contacts.length).toBeGreaterThan(0);
  });

  it('columnTopWu matches the mesher top level and deck selection at exactly one level', () => {
    const grid = new VoxelGrid(32, 32, 0, MAT_DIRT, { scale: CUBE });
    grid.setColumnRaw(2, 2, 12, MAT_DIRT, FLAG_ROAD);
    grid.deckLevels[2 * grid.colsX + 2] = 14;
    expect(grid.columnTopWu(2, 2)).toBe(8);

    const input = extractChunkInput(
      grid.heights,
      grid.materials,
      grid.flags,
      grid.colsX,
      grid.colsY,
      0,
      0,
      0,
      undefined,
      grid.deckLevels,
    );
    input.deckLipLevels = 0;
    const output = meshChunk(input);
    let foundDeckTop = false;
    for (let v = 0; v < output.vertexCount; v += 1) {
      const offset = v * VERTEX_STRIDE_BYTES;
      if (output.vertices[offset + 2] === 14) foundDeckTop = true;
    }
    expect(foundDeckTop).toBe(true);

    const x = grid.colToWorldX(2);
    const y = grid.colToWorldY(2);
    // Hint at the drawn top selects the deck; hint at ground stays under it.
    expect(grid.groundHeightForWorld(x, y, grid.columnTopWu(2, 2))).toBe(8);
    expect(grid.groundHeightForWorld(x, y, 0)).toBe(0);

    // Exactly one level above the hint: selected via the 1.5-level tolerance.
    grid.deckLevels[2 * grid.colsX + 2] = 13;
    expect(grid.groundHeightForWorld(x, y, 0)).toBe(4);
    expect(grid.surfaceSourceAtWorld(x, y, 0)).toBe('deck');
  });
});
