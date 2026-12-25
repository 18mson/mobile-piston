import { describe, expect, it } from 'vitest';
import { courseSectorAtProgress, summarizeCourseRoute } from '../src/game/course/courseRuntime';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../src/game/course/voxelAscent';

describe('course runtime summary', () => {
  it('reports route distance and climb without reading legacy track registry', () => {
    const main = summarizeCourseRoute(VOXEL_ASCENT, getVoxelAscentRoute('main-ascent'));
    const cut = summarizeCourseRoute(VOXEL_ASCENT, getVoxelAscentRoute('quarry-cut'));
    expect(main.totalDistance).toBeGreaterThan(cut.totalDistance);
    expect(main.elevationGain).toBe(106);
    expect(courseSectorAtProgress(VOXEL_ASCENT, getVoxelAscentRoute('main-ascent'), 0)).toBe('base-camp');
    expect(courseSectorAtProgress(VOXEL_ASCENT, getVoxelAscentRoute('main-ascent'), 0.99)).toBe('summit-crown');
  });
});
