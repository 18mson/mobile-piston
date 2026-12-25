import type { CourseRoute, VoxelCourse } from './courseTypes';

export interface CourseProgression {
  completedRoutes: string[];
  bestTotalMs: Partial<Record<string, number>>;
  bestSectorMs: Partial<Record<string, number>>;
}

export const EMPTY_COURSE_PROGRESSION: CourseProgression = {
  completedRoutes: [],
  bestTotalMs: {},
  bestSectorMs: {},
};

export function recordCourseCompletion(
  current: CourseProgression,
  course: VoxelCourse,
  route: CourseRoute,
  totalMs: number,
  sectorTimesMs: number[] = [],
): CourseProgression {
  const key = `${course.id}:${route.id}`;
  const previous = current.bestTotalMs[key];
  return {
    completedRoutes: current.completedRoutes.includes(key) ? [...current.completedRoutes] : [...current.completedRoutes, key],
    bestTotalMs: previous == null || totalMs < previous ? { ...current.bestTotalMs, [key]: totalMs } : { ...current.bestTotalMs },
    bestSectorMs: sectorTimesMs.reduce((best, time, index) => {
      const sectorKey = `${key}:sector-${index}`;
      const previousSector = best[sectorKey];
      if (previousSector == null || time < previousSector) best[sectorKey] = time;
      return best;
    }, { ...current.bestSectorMs }),
  };
}

export function isCourseRouteComplete(progress: CourseProgression, course: VoxelCourse, route: CourseRoute): boolean {
  return progress.completedRoutes.includes(`${course.id}:${route.id}`);
}
