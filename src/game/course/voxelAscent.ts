import type { CourseSector, VoxelCourse } from './courseTypes';

const SECTORS: CourseSector[] = [
  { id: 'base-camp', name: 'Base Camp', order: 0, minElevation: 0, maxElevation: 8, landmarkId: 'start-tower' },
  { id: 'quarry-switchbacks', name: 'Quarry Switchbacks', order: 1, minElevation: 8, maxElevation: 34, landmarkId: 'quarry-wall' },
  { id: 'ravine-crossing', name: 'Ravine Crossing', order: 2, minElevation: 28, maxElevation: 58, landmarkId: 'ravine-bridge' },
  { id: 'cloudline-ridge', name: 'Cloudline Ridge', order: 3, minElevation: 54, maxElevation: 88, landmarkId: 'weather-tower' },
  { id: 'summit-crown', name: 'Summit Crown', order: 4, minElevation: 84, maxElevation: 112, landmarkId: 'crown-gate' },
];

const LANDMARKS = [
  { id: 'start-tower', name: 'Base Camp Start Tower', x: 420, y: 2_240, z: 7, sectorId: 'base-camp' as const, navigationPurpose: 'Frames the first climb and keeps the summit visible from the start.' },
  { id: 'quarry-wall', name: 'Quarry Wall', x: 1_080, y: 1_680, z: 31, sectorId: 'quarry-switchbacks' as const, navigationPurpose: 'Shows the next switchback terrace before the player enters the quarry.' },
  { id: 'ravine-bridge', name: 'Ravine Bridge', x: 1_760, y: 1_220, z: 55, sectorId: 'ravine-crossing' as const, navigationPurpose: 'Marks the gap and makes the upper ramp readable at approach speed.' },
  { id: 'weather-tower', name: 'Cloudline Weather Tower', x: 2_360, y: 760, z: 84, sectorId: 'cloudline-ridge' as const, navigationPurpose: 'Acts as a distant bearing when the ridge route branches.' },
  { id: 'crown-gate', name: 'Summit Crown Gate', x: 2_820, y: 300, z: 110, sectorId: 'summit-crown' as const, navigationPurpose: 'Provides a strong finish silhouette visible from the final climb.' },
];

const MAIN_ASCENT = [
  { x: 420, y: 2_240, z: 4 },
  { x: 620, y: 2_080, z: 8 },
  { x: 860, y: 1_980, z: 13 },
  { x: 1_120, y: 1_800, z: 20 },
  { x: 920, y: 1_610, z: 25 },
  { x: 1_180, y: 1_420, z: 32 },
  { x: 1_480, y: 1_330, z: 39 },
  { x: 1_760, y: 1_220, z: 52 },
  { x: 1_980, y: 1_080, z: 61 },
  { x: 2_240, y: 900, z: 72 },
  { x: 2_480, y: 720, z: 84 },
  { x: 2_640, y: 500, z: 96 },
  { x: 2_820, y: 300, z: 110 },
];

const QUARRY_SHORTCUT = [
  { x: 860, y: 1_980, z: 13 },
  { x: 1_020, y: 1_720, z: 27 },
  { x: 1_320, y: 1_500, z: 37 },
  { x: 1_760, y: 1_220, z: 52 },
  { x: 2_240, y: 900, z: 72 },
  { x: 2_640, y: 500, z: 96 },
  { x: 2_820, y: 300, z: 110 },
];

export const VOXEL_ASCENT: VoxelCourse = {
  id: 'voxel-ascent',
  name: 'Crownline Mountain',
  subtitle: 'A diorama climb from the base camp to the summit crown.',
  worldWidth: 3_200,
  worldHeight: 2_600,
  sectors: SECTORS,
  landmarks: LANDMARKS,
  routes: [
    { id: 'main-ascent', name: 'Main Ascent', risk: 'safe', controlPoints: MAIN_ASCENT, sectors: SECTORS.map((sector) => sector.id), transitions: [{ id: 'ravine-bridge', kind: 'bridge', startControlPoint: 6, endControlPoint: 7, landingQuality: 'forgiving' }] },
    { id: 'quarry-cut', name: 'Quarry Cut', risk: 'vertical', controlPoints: QUARRY_SHORTCUT, sectors: ['quarry-switchbacks', 'ravine-crossing', 'cloudline-ridge', 'summit-crown'], transitions: [{ id: 'quarry-launch', kind: 'ramp', startControlPoint: 0, endControlPoint: 1, landingQuality: 'technical' }, { id: 'ridge-drop', kind: 'drop', startControlPoint: 2, endControlPoint: 3, landingQuality: 'technical' }] },
  ],
  defaultMode: 'summit-sprint',
};

export function getVoxelAscentRoute(routeId = 'main-ascent') {
  const route = VOXEL_ASCENT.routes.find((item) => item.id === routeId);
  if (!route) throw new Error(`Unknown Voxel Ascent route "${routeId}"`);
  return route;
}

