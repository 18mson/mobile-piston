import { describe, expect, it } from 'vitest';
import {
  OPEN_WORLD_BLOCKOUT,
  validateOpenWorldMap,
  type OpenWorldMap,
} from '../src/game/world/openWorldMap';
import { voxelizeOpenWorldMap, voxelizeTrack } from '../src/game/voxel/gen';
import { FLAG_PROTECTED, FLAG_ROAD } from '../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_DIRT, MAT_GRASS } from '../src/game/voxel/materials';
import { ALPINE_CROSSROADS } from '../src/game/track/alpineCrossroads';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';
import { RaceSim } from '../src/game/race';

describe('open-world map blockout', () => {
  it('defines the first connected highway and forest route blockout', () => {
    const result = validateOpenWorldMap(OPEN_WORLD_BLOCKOUT);

    expect(result).toEqual({ valid: true, errors: [] });
    expect(OPEN_WORLD_BLOCKOUT.width).toBe(4800);
    expect(OPEN_WORLD_BLOCKOUT.routes.some((route) => route.surface === 'asphalt')).toBe(true);
    expect(OPEN_WORLD_BLOCKOUT.routes.some((route) => route.surface === 'dirt')).toBe(true);
  });

  it('accepts optional branches without making them required checkpoints', () => {
    const optionalCheckpoint = OPEN_WORLD_BLOCKOUT.checkpoints.find((checkpoint) => checkpoint.id === 'east-forest-loop');

    expect(optionalCheckpoint?.required).toBe(false);
    expect(OPEN_WORLD_BLOCKOUT.requiredCheckpointOrder).not.toContain('east-forest-loop');
  });

  it('reports broken links between mandatory checkpoints', () => {
    const disconnected: OpenWorldMap = {
      ...OPEN_WORLD_BLOCKOUT,
      routes: OPEN_WORLD_BLOCKOUT.routes.filter(
        (route) => route.id !== 'northeast-highway' && route.id !== 'forest-loop-north',
      ),
    };

    const result = validateOpenWorldMap(disconnected);

    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      'No route path connects required checkpoints "central-junction" and "northeast-junction".',
    );
  });

  it('rejects route endpoints that do not meet their checkpoint positions', () => {
    const malformed: OpenWorldMap = {
      ...OPEN_WORLD_BLOCKOUT,
      routes: OPEN_WORLD_BLOCKOUT.routes.map((route) =>
        route.id === 'southwest-highway'
          ? { ...route, points: [{ ...route.points[0], x: 0 }, ...route.points.slice(1)] }
          : route,
      ),
    };

    const result = validateOpenWorldMap(malformed);

    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Route "southwest-highway" endpoints must match its checkpoint positions.');
  });

  it('rasterizes highway, dirt branches, and open driveable terrain into voxel columns', () => {
    const grid = voxelizeOpenWorldMap(OPEN_WORLD_BLOCKOUT);
    const highwayPoint = { x: 1120, y: 1990 };
    const dirtPoint = { x: 4370, y: 350 };
    const fieldPoint = { x: 900, y: 900 };

    expect(grid.getMaterialAtWorld(highwayPoint.x, highwayPoint.y)).toBe(MAT_ASPHALT);
    expect(grid.getFlagsAtWorld(highwayPoint.x, highwayPoint.y) & (FLAG_ROAD | FLAG_PROTECTED)).toBe(
      FLAG_ROAD | FLAG_PROTECTED,
    );
    expect(grid.getMaterialAtWorld(dirtPoint.x, dirtPoint.y)).toBe(MAT_DIRT);
    expect(grid.getMaterialAtWorld(fieldPoint.x, fieldPoint.y)).toBe(MAT_GRASS);
    expect(grid.getHeightAtWorld(dirtPoint.x, dirtPoint.y)).toBeGreaterThan(0);
    expect(grid.dirtyChunks.size).toBe(grid.chunksX * grid.chunksY);
  });

  it('loads the map through the normal track and voxel query path with ordered gates', () => {
    const grid = voxelizeTrack(ALPINE_CROSSROADS);
    const world = new VoxelWorldQuery(ALPINE_CROSSROADS, grid);

    expect(ALPINE_CROSSROADS.sprint).toBe(true);
    expect(ALPINE_CROSSROADS.startS).toBe(200);
    expect(world.gates.map((gate) => [gate.x, gate.y])).toEqual([
      [340, 2030],
      [2510, 1190],
      [4010, 450],
      [700, 2010],
    ]);
    expect(world.validateConnectivity().connected).toBe(true);
  });

  it('advances only the next required checkpoint, regardless of the road branch used', () => {
    const world = new VoxelWorldQuery(ALPINE_CROSSROADS, voxelizeTrack(ALPINE_CROSSROADS));
    const race = new RaceSim(world, 'mcqueen', { totalLaps: 1 });
    const racer = race.player;
    const firstRequired = world.gates[1];
    const finish = world.gates[world.gates.length - 1];

    racer.nextGate = 1;
    racer.prevX = finish.x - finish.tx * 30;
    racer.prevY = finish.y - finish.ty * 30;
    racer.x = finish.x + finish.tx * 30;
    racer.y = finish.y + finish.ty * 30;
    world.advanceProgress(racer, racer.s, world.nearestRoadPoint(racer.x, racer.y), 1, 1);
    expect(racer.finished).toBe(false);
    expect(racer.nextGate).toBe(1);

    racer.prevX = firstRequired.x - firstRequired.tx * 30;
    racer.prevY = firstRequired.y - firstRequired.ty * 30;
    racer.x = firstRequired.x + firstRequired.tx * 30;
    racer.y = firstRequired.y + firstRequired.ty * 30;
    world.advanceProgress(racer, racer.s, world.nearestRoadPoint(racer.x, racer.y), 2, 1);
    expect(racer.nextGate).toBe(2);
    expect(racer.finished).toBe(false);
  });

  it('spreads the sprint grid along the paved runway instead of stacking cars', () => {
    const grid = voxelizeTrack(ALPINE_CROSSROADS);
    const race = new RaceSim(new VoxelWorldQuery(ALPINE_CROSSROADS, grid), 'mcqueen', { totalLaps: 1 });
    const startPositions = race.racers.map((racer) => ({ x: racer.x, y: racer.y }));

    expect(new Set(startPositions.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)).size).toBe(8);
    expect(grid.getMaterialAtWorld(race.player.x, race.player.y)).toBe(MAT_ASPHALT);
  });

  it('tracks required checkpoints in Explore mode without changing other maps', () => {
    const world = new VoxelWorldQuery(ALPINE_CROSSROADS, voxelizeTrack(ALPINE_CROSSROADS));
    const race = new RaceSim(world, 'mcqueen', { explore: true });
    const centralGate = world.gates[1];
    race.player.x = centralGate.x;
    race.player.y = centralGate.y;

    race.update(1 / 120, { steer: 0, brake: false, nitro: false, pause: false });

    expect(race.player.nextGate).toBe(2);
    expect(race.player.finished).toBe(false);
  });
});
