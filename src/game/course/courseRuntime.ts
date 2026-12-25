import type { CourseRoute, CourseSectorId, VoxelCourse } from './courseTypes';
import { courseRouteToTrack } from './courseTrackAdapter';

export interface CourseRuntimeSummary {
  courseId: string;
  routeId: string;
  totalDistance: number;
  elevationGain: number;
  sectors: CourseSectorId[];
}

/** Pure course facts shared by briefing, HUD, results, and progression. */
export function summarizeCourseRoute(course: VoxelCourse, route: CourseRoute): CourseRuntimeSummary {
  const track = courseRouteToTrack(course, route);
  const elevations = route.controlPoints.map((point) => point.z ?? 0);
  return {
    courseId: course.id,
    routeId: route.id,
    totalDistance: track.finishS ?? track.length,
    elevationGain: Math.max(...elevations) - Math.min(...elevations),
    sectors: [...route.sectors],
  };
}

export function courseSectorAtProgress(course: VoxelCourse, route: CourseRoute, progress: number): CourseSectorId {
  const index = Math.min(route.sectors.length - 1, Math.max(0, Math.floor(Math.max(0, Math.min(0.9999, progress)) * route.sectors.length)));
  return route.sectors[index] ?? course.sectors[0].id;
}
