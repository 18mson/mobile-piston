import { describe, expect, it } from 'vitest';
import {
  OPEN_WORLD_BLOCKOUT,
  validateOpenWorldMap,
  type OpenWorldMap,
} from '../src/game/world/openWorldMap';
import { voxelizeOpenWorldMap, voxelizeTrack } from '../src/game/voxel/gen';
import { FLAG_PROTECTED, FLAG_ROAD } from '../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_DIRT, MAT_GRASS } from '../src/game/voxel/materials';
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
});
