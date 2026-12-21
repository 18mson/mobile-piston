export type OpenWorldSurface = 'asphalt' | 'dirt';

export interface OpenWorldPoint {
  x: number;
  y: number;
  z: number;
}

export interface OpenWorldCheckpoint {
  id: string;
  name: string;
  position: OpenWorldPoint;
  radius: number;
  required: boolean;
}

export interface OpenWorldRoute {
  id: string;
  from: string;
  to: string;
  surface: OpenWorldSurface;
  width: number;
  points: OpenWorldPoint[];
}

export interface OpenWorldMap {
  id: string;
  name: string;
  width: number;
  height: number;
  checkpoints: OpenWorldCheckpoint[];
  routes: OpenWorldRoute[];
  startCheckpoint: string;
  finishCheckpoint: string;
  requiredCheckpointOrder: string[];
}

export interface OpenWorldMapValidation {
  valid: boolean;
  errors: string[];
}

/**
 * First-pass blockout based on the reference: the highway is the main spine,
 * with a dirt loop branching through the eastern forest. Coordinates are
 * top-down world units; z is elevation in world units.
 */
export const OPEN_WORLD_BLOCKOUT: OpenWorldMap = {
  id: 'alpine-crossroads',
  name: 'Alpine Crossroads',
  width: 4800,
  height: 2400,
  startCheckpoint: 'southwest-entry',
  finishCheckpoint: 'southwest-finish',
  requiredCheckpointOrder: ['central-junction', 'northeast-junction'],
  checkpoints: [
    {
      id: 'southwest-grid-tail',
      name: 'Grid Tail',
      position: { x: 140, y: 2040, z: 0 },
      radius: 50,
      required: false,
    },
    {
      id: 'southwest-entry',
      name: 'Gerbang Barat Daya',
      position: { x: 340, y: 2030, z: 0 },
      radius: 72,
      required: true,
    },
    {
      id: 'southwest-finish',
      name: 'Finis Barat Daya',
      position: { x: 700, y: 2010, z: 1 },
      radius: 72,
      required: true,
    },
    {
      id: 'central-junction',
      name: 'Simpang Tengah',
      position: { x: 2510, y: 1190, z: 3 },
      radius: 84,
      required: true,
    },
    {
      id: 'northeast-junction',
      name: 'Simpang Timur Laut',
      position: { x: 4010, y: 450, z: 1 },
      radius: 80,
      required: true,
    },
    {
      id: 'east-forest-loop',
      name: 'Loop Hutan Timur',
      position: { x: 4320, y: 1160, z: 10 },
      radius: 68,
      required: false,
    },
  ],
  routes: [
    {
      id: 'southwest-start-runway',
      from: 'southwest-grid-tail',
      to: 'southwest-entry',
      surface: 'asphalt',
      width: 116,
      points: [
        { x: 140, y: 2040, z: 0 },
        { x: 340, y: 2030, z: 0 },
      ],
    },
    {
      id: 'southwest-entry-to-finish',
      from: 'southwest-entry',
      to: 'southwest-finish',
      surface: 'asphalt',
      width: 116,
      points: [
        { x: 340, y: 2030, z: 0 },
        { x: 700, y: 2010, z: 1 },
      ],
    },
    {
      id: 'southwest-highway',
      from: 'southwest-finish',
      to: 'central-junction',
      surface: 'asphalt',
      width: 116,
      points: [
        { x: 700, y: 2010, z: 1 },
        { x: 1120, y: 1990, z: 2 },
        { x: 1720, y: 1690, z: 4 },
        { x: 2510, y: 1190, z: 3 },
      ],
    },
    {
      id: 'northeast-highway',
      from: 'central-junction',
      to: 'northeast-junction',
      surface: 'asphalt',
      width: 116,
      points: [
        { x: 2510, y: 1190, z: 3 },
        { x: 3080, y: 920, z: 4 },
        { x: 3520, y: 700, z: 3 },
        { x: 4010, y: 450, z: 1 },
      ],
    },
    {
      id: 'forest-loop-north',
      from: 'northeast-junction',
      to: 'east-forest-loop',
      surface: 'dirt',
      width: 72,
      points: [
        { x: 4010, y: 450, z: 1 },
        { x: 4370, y: 350, z: 8 },
        { x: 4510, y: 730, z: 14 },
        { x: 4320, y: 1160, z: 10 },
      ],
    },
    {
      id: 'forest-loop-return',
      from: 'east-forest-loop',
      to: 'central-junction',
      surface: 'dirt',
      width: 72,
      points: [
        { x: 4320, y: 1160, z: 10 },
        { x: 3930, y: 1380, z: 13 },
        { x: 3330, y: 1370, z: 8 },
        { x: 2510, y: 1190, z: 3 },
      ],
    },
    {
      id: 'forest-to-south-return',
      from: 'east-forest-loop',
      to: 'southwest-finish',
      surface: 'dirt',
      width: 76,
      points: [
        { x: 4320, y: 1160, z: 10 },
        { x: 4500, y: 1650, z: 12 },
        { x: 4100, y: 2050, z: 9 },
        { x: 3100, y: 2170, z: 5 },
        { x: 2100, y: 2190, z: 3 },
        { x: 1300, y: 2150, z: 2 },
        { x: 700, y: 2010, z: 1 },
      ],
    },
  ],
};

export function validateOpenWorldMap(map: OpenWorldMap): OpenWorldMapValidation {
  const errors: string[] = [];
  const checkpoints = new Map(map.checkpoints.map((checkpoint) => [checkpoint.id, checkpoint]));
  const routeIds = new Set<string>();

  if (!Number.isFinite(map.width) || map.width <= 0 || !Number.isFinite(map.height) || map.height <= 0) {
    errors.push('Map bounds must have positive finite dimensions.');
  }

  for (const checkpoint of map.checkpoints) {
    if (checkpoints.size !== map.checkpoints.length) {
      errors.push('Checkpoint IDs must be unique.');
      break;
    }
    if (
      checkpoint.position.x < 0 ||
      checkpoint.position.x > map.width ||
      checkpoint.position.y < 0 ||
      checkpoint.position.y > map.height ||
      checkpoint.radius <= 0
    ) {
      errors.push(`Checkpoint "${checkpoint.id}" is outside the map or has an invalid radius.`);
    }
  }

  for (const route of map.routes) {
    if (routeIds.has(route.id)) errors.push(`Route ID "${route.id}" is duplicated.`);
    routeIds.add(route.id);
    if (!checkpoints.has(route.from) || !checkpoints.has(route.to)) {
      errors.push(`Route "${route.id}" references an unknown checkpoint.`);
      continue;
    }
    if (route.width <= 0 || route.points.length < 2) {
      errors.push(`Route "${route.id}" needs a positive width and at least two points.`);
    }
    const from = checkpoints.get(route.from)!;
    const to = checkpoints.get(route.to)!;
    const first = route.points[0];
    const last = route.points[route.points.length - 1];
    if (!first || !last || !samePosition(first, from.position) || !samePosition(last, to.position)) {
      errors.push(`Route "${route.id}" endpoints must match its checkpoint positions.`);
    }
    for (const point of route.points) {
      if (
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        !Number.isFinite(point.z) ||
        point.x < 0 ||
        point.x > map.width ||
        point.y < 0 ||
        point.y > map.height
      ) {
        errors.push(`Route "${route.id}" contains a point outside the map or with invalid coordinates.`);
        break;
      }
    }
  }

  if (!checkpoints.has(map.startCheckpoint)) errors.push('Start checkpoint does not exist.');
  if (!checkpoints.has(map.finishCheckpoint)) errors.push('Finish checkpoint does not exist.');

  const orderedCheckpoints = [map.startCheckpoint, ...map.requiredCheckpointOrder, map.finishCheckpoint];
  for (const checkpointId of orderedCheckpoints) {
    if (!checkpoints.has(checkpointId)) errors.push(`Required checkpoint "${checkpointId}" does not exist.`);
  }
  for (let index = 0; index < orderedCheckpoints.length - 1; index += 1) {
    const from = orderedCheckpoints[index];
    const to = orderedCheckpoints[index + 1];
    if (from !== to && !hasRoutePath(map.routes, from, to)) {
      errors.push(`No route path connects required checkpoints "${from}" and "${to}".`);
    }
  }

  return { valid: errors.length === 0, errors };
}

function samePosition(a: OpenWorldPoint, b: OpenWorldPoint): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function hasRoutePath(routes: OpenWorldRoute[], from: string, to: string): boolean {
  const visited = new Set<string>([from]);
  const pending = [from];
  while (pending.length > 0) {
    const current = pending.shift()!;
    for (const route of routes) {
      const next = route.from === current ? route.to : route.to === current ? route.from : null;
      if (!next || visited.has(next)) continue;
      if (next === to) return true;
      visited.add(next);
      pending.push(next);
    }
  }
  return false;
}
