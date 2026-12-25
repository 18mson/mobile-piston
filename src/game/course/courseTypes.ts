import type { TrackControlPoint } from '../track/geometry';

export type CourseMode = 'summit-sprint' | 'descent-run';
export type CourseSectorId = 'base-camp' | 'quarry-switchbacks' | 'ravine-crossing' | 'cloudline-ridge' | 'summit-crown';
export type RouteRisk = 'safe' | 'technical' | 'vertical';

export interface CourseLandmark {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  sectorId: CourseSectorId;
  /** One sentence describing why this landmark helps the player navigate. */
  navigationPurpose: string;
}

export interface CourseSector {
  id: CourseSectorId;
  name: string;
  order: number;
  minElevation: number;
  maxElevation: number;
  landmarkId: string;
}

export interface CourseRoute {
  id: string;
  name: string;
  risk: RouteRisk;
  controlPoints: TrackControlPoint[];
  sectors: CourseSectorId[];
  /** Optional jump sections used by vertical routes. Distances are along the route. */
  transitions?: CourseTransition[];
}

export type CourseTransitionKind = 'ramp' | 'drop' | 'bridge';

export interface CourseTransition {
  id: string;
  kind: CourseTransitionKind;
  startControlPoint: number;
  endControlPoint: number;
  landingQuality: 'forgiving' | 'technical';
}

export interface VoxelCourse {
  id: string;
  name: string;
  subtitle: string;
  worldWidth: number;
  worldHeight: number;
  sectors: CourseSector[];
  landmarks: CourseLandmark[];
  routes: CourseRoute[];
  defaultMode: CourseMode;
}

export function getCourseSector(course: VoxelCourse, id: CourseSectorId): CourseSector {
  const sector = course.sectors.find((item) => item.id === id);
  if (!sector) throw new Error(`Unknown course sector "${id}"`);
  return sector;
}

export function getCourseLandmark(course: VoxelCourse, id: string): CourseLandmark {
  const landmark = course.landmarks.find((item) => item.id === id);
  if (!landmark) throw new Error(`Unknown course landmark "${id}"`);
  return landmark;
}

export function routeElevationRange(route: CourseRoute): { min: number; max: number } {
  const elevations = route.controlPoints.map((point) => point.z ?? 0);
  return {
    min: Math.min(...elevations),
    max: Math.max(...elevations),
  };
}

