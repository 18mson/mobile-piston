import { describe, expect, it } from 'vitest';
import { EMPTY_COURSE_PROGRESSION, isCourseRouteComplete, recordCourseCompletion } from '../src/game/course/courseProgression';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../src/game/course/voxelAscent';

describe('course progression', () => {
  it('records a route once and keeps the fastest ascent time', () => {
    const route = getVoxelAscentRoute('quarry-cut');
    const first = recordCourseCompletion(EMPTY_COURSE_PROGRESSION, VOXEL_ASCENT, route, 120_000);
    const slower = recordCourseCompletion(first, VOXEL_ASCENT, route, 130_000);
    const faster = recordCourseCompletion(slower, VOXEL_ASCENT, route, 110_000);
    expect(isCourseRouteComplete(faster, VOXEL_ASCENT, route)).toBe(true);
    expect(faster.bestTotalMs['voxel-ascent:quarry-cut']).toBe(110_000);
    expect(faster.completedRoutes).toHaveLength(1);
  });

  it('keeps the fastest split independently for each sector', () => {
    const route = getVoxelAscentRoute('main-ascent');
    const first = recordCourseCompletion(EMPTY_COURSE_PROGRESSION, VOXEL_ASCENT, route, 100_000, [20_000, 25_000]);
    const slower = recordCourseCompletion(first, VOXEL_ASCENT, route, 90_000, [22_000, 21_000]);
    expect(slower.bestSectorMs['voxel-ascent:main-ascent:sector-0']).toBe(20_000);
    expect(slower.bestSectorMs['voxel-ascent:main-ascent:sector-1']).toBe(21_000);
  });
});
