import type { Track, TrackId } from '../types';
import { buildTrack } from '../track/geometry';
import { voxelizeTrack } from '../voxel/gen';
import { VoxelWorldQuery } from '../voxel/voxelWorldQuery';
import type { CourseRoute, VoxelCourse } from './courseTypes';

const COURSE_TRACK_ID = 'voxel-ascent' as TrackId;
const COURSE_WIDTH = 112;
const COURSE_SHOULDER = 18;

/**
 * Adapts a course route to the existing simulation contract without making the
 * legacy track registry the source of truth for the new world.
 *
 * The adapter is intentionally small: route geometry is still represented by
 * Track while terrain and landmarks remain owned by VoxelCourse. This lets the
 * physics prototype run before the full voxel world query is connected.
 */
export function courseRouteToTrack(course: VoxelCourse, route: CourseRoute): Track {
  const points = route.controlPoints.map((point) => ({ ...point }));
  const transitions = route.transitions ?? [];
  const track = buildTrack({
    id: COURSE_TRACK_ID,
    name: `${course.name}: ${route.name}`,
    subtitle: course.subtitle,
    theme: 'mountain',
    worldWidth: course.worldWidth,
    worldHeight: course.worldHeight,
    width: COURSE_WIDTH,
    shoulder: COURSE_SHOULDER,
    points,
    surfaces: transitions.map((transition) => ({
      kind: transition.kind === 'drop' ? 'dirt' : 'puddle',
      from: points[transition.startControlPoint] ?? points[0],
      to: points[transition.endControlPoint] ?? points[points.length - 1],
      lateral: 0,
      halfWidth: COURSE_WIDTH / 2,
    })),
    sprint: { runway: 180, runout: 80 },
    gridSlots: [
      { distance: 0, lateral: -18 },
      { distance: -24, lateral: 18 },
      { distance: -48, lateral: -18 },
      { distance: -72, lateral: 18 },
      { distance: -96, lateral: -18 },
      { distance: -120, lateral: 18 },
      { distance: -144, lateral: -18 },
      { distance: -168, lateral: 18 },
    ],
    // Summit Sprint uses elevation and route choice as its main rhythm. Do not
    // place arcade pads in the racing corridor where they obscure ramps or
    // compete with the landing read.
    boostPadFractions: [],
    attract: { fraction: 0.25, offsetX: 0, offsetY: 0 },
    light: { color: '#f5ebd2', alpha: 0.9 },
  });
  const distanceOfControlPoint = (index: number): number => {
    const point = points[index] ?? points[0];
    let best = Number.POSITIVE_INFINITY;
    let bestDistance = 0;
    for (const sample of track.samples) {
      const distance = (sample.x - point.x) ** 2 + (sample.y - point.y) ** 2;
      if (distance < best) {
        best = distance;
        bestDistance = sample.dist;
      }
    }
    return bestDistance;
  };
  track.transitions = transitions.map((transition) => ({
    id: transition.id,
    kind: transition.kind,
    startS: distanceOfControlPoint(transition.startControlPoint),
    endS: distanceOfControlPoint(transition.endControlPoint),
    landingQuality: transition.landingQuality,
  }));
  return track;
}

/** Build the first playable voxel-backed world for a course route. */
export function courseRouteToVoxelWorld(course: VoxelCourse, route: CourseRoute): VoxelWorldQuery {
  const track = courseRouteToTrack(course, route);
  return new VoxelWorldQuery(track, voxelizeTrack(track, { openWorld: true }), undefined, {
    boundary: 'open',
  });
}

