import * as THREE from 'three';
import type { CarPalette } from '../../../types';
import {
  buildMicroVoxelGeometryGreedy,
  getMicroVoxel,
  setMicroVoxel,
  type MicroVoxelGrid,
} from '../../../voxel/voxObject';
import type { CarBuildContext, LoftStation } from '../types';
import { addFlames } from '../trimAndDecals';
import { buildVoxelWheelMesh, voxelWheelVisualRadius } from './wheels';
import {
  CAR_VOXEL_SIZE,
  ROLE,
  createCarGrid,
  fillLoftBox,
  type CarGridMapping,
} from './voxelizeStations';

/**
 * Voxel McQueen, rebuilt to follow the reference render: a low, wide red coupe
 * with a white side swoosh, white hood with two red stripes, big dark
 * windshield with a light glint, red roof with a white header strip, an inset
 * grey "mouth" bumper under eye-shaped headlights, and a small ducktail
 * instead of a tall wing.
 *
 * The body is sculpted per column from a handful of profile curves (deck
 * line, fender bumps, plan-view half width, cabin line) instead of lofting
 * stations, so panel steps stay clean at the chunky 0.08 voxel size. Cells
 * store palette *roles*; a recolor only changes the palette hexes.
 */
export const MCQUEEN_SPEC = {
  /**
   * Rough hull stations. Kept for accessories / wheel logic that read
   * `ctx.hulls`; the voxel body itself is not lofted from these.
   */
  hull: [
    { x: 2.82, yBot: 0.46, yTop: 1.3, wBot: 1.18, wMid: 1.26, wTop: 1.12, crown: 0.08 },
    { x: 2.46, yBot: 0.44, yTop: 1.42, wBot: 1.46, wMid: 1.6, wTop: 1.42, crown: 0.1 },
    { x: 1.15, yBot: 0.5, yTop: 1.5, wBot: 1.52, wMid: 1.66, wTop: 1.48, crown: 0.1 },
    { x: -1.15, yBot: 0.5, yTop: 1.5, wBot: 1.54, wMid: 1.68, wTop: 1.5, crown: 0.1 },
    { x: -2.35, yBot: 0.5, yTop: 1.5, wBot: 1.48, wMid: 1.62, wTop: 1.44, crown: 0.09 },
    { x: -2.74, yBot: 0.5, yTop: 1.3, wBot: 1.28, wMid: 1.38, wTop: 1.24, crown: 0.06 },
  ] as LoftStation[],
  /** [radius, width, x, |z|] */
  wheels: {
    front: [0.55, 0.46, 1.6, 1.28] as [number, number, number, number],
    rear: [0.57, 0.5, -1.6, 1.28] as [number, number, number, number],
  },
  mirrors: { x: 0.8, y: 1.66, z: 1.18 },
  roofNumber: { x: -0.36, color: '#f4f4f0' },
  flamesX: -2.99,
};

// ---------------------------------------------------------------- profiles

const HALF_W = 1.5;
const BELT = 1.5; // top of the body shell between the fender ridges
const ROOF_Y = 2.1;
const WS_FRONT_X = 1.05; // windshield base
const ROOF_FRONT_X = 0.2; // windshield header
const ROOF_REAR_X = -0.75; // end of the flat roof
const REAR_TOE_X = -2.2; // where the fastback meets the deck
const SILL_Y = 0.5;

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function profile(pts: Array<[number, number]>, x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    if (x <= x1) return lerp(y0, y1, (x - x0) / (x1 - x0));
  }
  return pts[pts.length - 1][1];
}

/** Deck line along the car's centre: low sloping hood, flat belt, short tail. */
const DECK: Array<[number, number]> = [
  [-3.08, 0.92],
  [-3.0, 1.14],
  [-2.88, 1.3],
  [-2.65, 1.43],
  [-2.3, 1.5],
  [-1.0, 1.5],
  [0.9, BELT],
  [1.5, 1.5],
  // Parabolic nose: the hood slopes away from above the front wheel and
  // rolls over into a low, rounded tip (see the reference side view).
  ...Array.from({ length: 17 }, (_, i): [number, number] => {
    const x = 1.55 + i * 0.1;
    const u = clamp01((3.05 - x) / 1.5);
    return [x, 1.02 + 0.48 * Math.pow(u, 0.72)];
  }),
  [3.12, 0.98],
];

const superEdge = (t: number) => (t >= 1 ? 0 : Math.pow(1 - Math.pow(Math.max(0, t), 3), 1 / 3));

/** Plan-view half width: boxy body with rounded nose and tail corners. */
function halfWidth(x: number, y: number): number {
  let w = HALF_W;
  // Upper nose recedes one voxel so the bumper band overhangs it.
  const xe = y >= 0.9 ? x + 0.06 : x;
  if (xe > 2.0) w *= superEdge((xe - 2.0) / 1.0);
  else if (x < -2.1) w *= superEdge((-2.1 - x) / 0.9);
  if (y < 0.64) w -= (0.64 - y) * 0.45;
  return w;
}

const bump = (x: number, c: number, r: number) => 1 - smooth(r * 0.5, r, Math.abs(x - c));

/** Raised fender ridges over each wheel; the hood sits lower between them. */
function fender(x: number, z: number): number {
  const lat = smooth(0.85, 1.08, Math.abs(z));
  return lat * Math.max(0.05 * bump(x, 1.6, 1.05), 0.08 * bump(x, -1.6, 1.05));
}

function bodyTop(x: number, z: number): number {
  const d = halfWidth(x, 1.0) - Math.abs(z);
  const base = profile(DECK, x) + fender(x, z);
  const R = 0.16;
  const drop = d < R ? R - Math.sqrt(Math.max(0, R * R - (R - d) * (R - d))) : 0;
  return base - drop;
}

function cabinTop(x: number): number {
  if (x > WS_FRONT_X || x < REAR_TOE_X) return -Infinity;
  if (x > ROOF_FRONT_X) return lerp(ROOF_Y, BELT, (x - ROOF_FRONT_X) / (WS_FRONT_X - ROOF_FRONT_X));
  if (x > ROOF_REAR_X) return ROOF_Y;
  return lerp(BELT, ROOF_Y, (x - REAR_TOE_X) / (ROOF_REAR_X - REAR_TOE_X));
}

const cabinHalf = (y: number) => lerp(1.22, 0.84, clamp01((y - BELT) / (ROOF_Y - BELT)));

function cabinSolid(x: number, y: number, z: number): boolean {
  const top = cabinTop(x);
  if (top === -Infinity || y < BELT - 0.1) return false;
  const az = Math.abs(z);
  const roundOff = 0.14 * smooth(0.47, 0.84, az);
  return y <= top - roundOff && az <= cabinHalf(y);
}

/** Ducktail height above the deck: tall at the very back, ramping forward. */
function lipHeight(x: number, az: number): number {
  const ramp = x < -2.55 ? 1 : x < -2.2 ? 1 - (x + 2.55) / 0.35 : 0;
  return ramp * (0.24 + 0.16 * smooth(0.9, 1.25, az));
}

/** Rounded chin: the bumper's lower edge tucks up and back toward the nose tip. */
function chinMin(x: number): number {
  if (x < -2.4) {
    const t = clamp01((-2.4 - x) / 0.7);
    return SILL_Y + 0.38 * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
  }
  if (x <= 2.2) return SILL_Y;
  const t = clamp01((x - 2.2) / 0.85);
  return SILL_Y + 0.24 * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
}

// ---------------------------------------------------------------- palette

/** Palette hexes indexed by (role - 1); resolved from the car's CarPalette. */
function rolePalette(palette: CarPalette): string[] {
  return [
    palette.body,
    palette.shade,
    palette.highlight,
    palette.stripe,
    palette.glass,
    '#e8ecf0',
    '#2e3742',
    '#fff5b8',
    '#ff3a2b',
    '#c4211d', // NUMBER
    '#f4f4f0', // WHITE
    '#a9adb3', // GREY
    '#f59e0b', // AMBER
    '#5d6f82', // GLINT
    '#14161a', // BLACK
    '#303841', // DGLASS
  ];
}

const DIGITS_3X5: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '011', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '?': ['111', '101', '011', '000', '010'],
};

export interface McqueenVoxelGrids {
  body: MicroVoxelGrid;
  /** Ducktail, separate so accessories can hide or replace it. */
  spoiler: MicroVoxelGrid;
  mapping: CarGridMapping;
}

// ---------------------------------------------------------------- grids

export function buildMcqueenVoxelGrids(palette: CarPalette, number: number): McqueenVoxelGrids {
  const V = CAR_VOXEL_SIZE;
  const sx = Math.ceil(6.08 / V);
  const sy = Math.ceil(2.1 / V);
  const sz = 2 * Math.ceil(1.92 / V);
  const mapping: CarGridMapping = { minX: -3.04, minY: 0.4, minZ: -(sz * V) / 2, voxel: V };
  const hexes = rolePalette(palette);
  const body = createCarGrid(mapping, sx, sy, sz, hexes);
  const spoiler = createCarGrid(mapping, sx, sy, sz, hexes);
  const idx = (ix: number, iy: number, iz: number) => (iy * sz + iz) * sx + ix;
  const wx = (ix: number) => mapping.minX + (ix + 0.5) * V;
  const wy = (iy: number) => mapping.minY + (iy + 0.5) * V;
  const wz = (iz: number) => mapping.minZ + (iz + 0.5) * V;

  // flags: 1 = cabin cell, 2 = wheel-well back wall
  const flags = new Uint8Array(sx * sy * sz);

  // 1) Solid fill: body shell + cabin
  for (let iz = 0; iz < sz; iz += 1) {
    const z = wz(iz);
    const az = Math.abs(z);
    for (let ix = 0; ix < sx; ix += 1) {
      const x = wx(ix);
      const top = bodyTop(x, z);
      for (let iy = 0; iy < sy; iy += 1) {
        const y = wy(iy);
        const inBody = y >= chinMin(x) && y <= top && az <= halfWidth(x, y);
        if (inBody) {
          setMicroVoxel(body, ix, iy, iz, ROLE.BODY);
        } else if (cabinSolid(x, y, z)) {
          setMicroVoxel(body, ix, iy, iz, ROLE.BODY);
          flags[idx(ix, iy, iz)] = 1;
        }
      }
    }
  }

  // 2) Open wheel arches with a dark well behind them
  const arches = [MCQUEEN_SPEC.wheels.front, MCQUEEN_SPEC.wheels.rear].map(([r, , x]) => ({
    x,
    y: voxelWheelVisualRadius(r) * 0.95,
    r: voxelWheelVisualRadius(r) + 0.06,
  }));
  for (let iz = 0; iz < sz; iz += 1) {
    const az = Math.abs(wz(iz));
    if (az < 0.6) continue;
    for (let iy = 0; iy < sy; iy += 1) {
      for (let ix = 0; ix < sx; ix += 1) {
        if (getMicroVoxel(body, ix, iy, iz) === 0) continue;
        for (const a of arches) {
          if (Math.hypot(wx(ix) - a.x, wy(iy) - a.y) >= a.r) continue;
          if (az > 0.85) setMicroVoxel(body, ix, iy, iz, 0);
          else flags[idx(ix, iy, iz)] = 2;
        }
      }
    }
  }

  // 2b) Bumper teeth: red points hang under every other column of the grey
  // band, with the columns between them notched up one voxel.
  for (let iz = 0; iz < sz; iz += 1) {
    if (Math.abs(wz(iz)) > 1.25) continue;
    for (let ix = 0; ix < sx; ix += 1) {
      if (wx(ix) < 2.45) continue;
      let low = -1;
      let count = 0;
      for (let iy = 0; iy < sy; iy += 1) {
        if (getMicroVoxel(body, ix, iy, iz) === 0) continue;
        if (low < 0) low = iy;
        count += 1;
      }
      if (low <= 0) continue;
      if (iz % 2 === 0) {
        setMicroVoxel(body, ix, low - 1, iz, ROLE.BODY);
        flags[idx(ix, low - 1, iz)] = 3;
      } else if (count >= 3) {
        setMicroVoxel(body, ix, low, iz, 0);
      }
    }
  }

  // 3) Ducktail (separate grid): sits on top of the deck, white cap
  for (let iz = 0; iz < sz; iz += 1) {
    const z = wz(iz);
    const az = Math.abs(z);
    for (let ix = 0; ix < sx; ix += 1) {
      const x = wx(ix);
      const lip = lipHeight(x, az);
      if (lip <= 0 || az > halfWidth(x, 1.0)) continue;
      const base = bodyTop(x, z);
      for (let iy = 0; iy < sy; iy += 1) {
        const y = wy(iy);
        if (y > base && y <= base + lip) setMicroVoxel(spoiler, ix, iy, iz, ROLE.BODY);
      }
    }
  }
  for (let iz = 0; iz < sz; iz += 1) {
    for (let ix = 0; ix < sx; ix += 1) {
      for (let iy = sy - 1; iy >= 0; iy -= 1) {
        if (getMicroVoxel(spoiler, ix, iy, iz) !== 0) {
          setMicroVoxel(spoiler, ix, iy, iz, Math.abs(wz(iz)) < halfWidth(wx(ix), 1.0) - 0.2 ? ROLE.WHITE : ROLE.BODY);
          break;
        }
      }
    }
  }

  // 4) Paint pass over exposed body cells
  const empty = (ix: number, iy: number, iz: number) => getMicroVoxel(body, ix, iy, iz) === 0;

  const swooshFront = (y: number) => lerp(0.0, 1.0, clamp01((y - 0.7) / 0.8));
  const inSwoosh = (x: number, y: number) => y >= 0.7 && x > -2.72 && x < swooshFront(y);

  const xFrontAt = (y: number) => lerp(WS_FRONT_X, ROOF_FRONT_X, clamp01((y - BELT) / (ROOF_Y - BELT)));
  const xRearAt = (y: number) => lerp(REAR_TOE_X, ROOF_REAR_X, clamp01((y - BELT) / (ROOF_Y - BELT)));
  const sideWindow = (x: number, y: number, m: number) =>
    y >= BELT + 0.05 + m &&
    y <= cabinTop(x) - 0.1 - m &&
    x >= xRearAt(y) + (x < -0.4 ? 0.3 : 0.16) + m &&
    x <= xFrontAt(y) - 0.14 - m &&
    !(x > -0.4 - m && x < -0.16 + m) &&
    (x >= -0.4 || y >= BELT + 0.16 + m);

  const liveryRole = (x: number, y: number): number => {
    if (y < 0.62) return ROLE.SHADE;
    if (y < 0.7) return x > -1.2 && x < 0.9 ? ROLE.GREY : ROLE.SHADE;
    return inSwoosh(x, y) ? ROLE.WHITE : ROLE.BODY;
  };

  const cellsToSet: Array<[number, number]> = [];
  for (let iz = 0; iz < sz; iz += 1) {
    const z = wz(iz);
    const az = Math.abs(z);
    for (let iy = 0; iy < sy; iy += 1) {
      const y = wy(iy);
      for (let ix = 0; ix < sx; ix += 1) {
        if (empty(ix, iy, iz)) continue;
        const x = wx(ix);
        const top = empty(ix, iy + 1, iz);
        const bottom = empty(ix, iy - 1, iz);
        const front = empty(ix + 1, iy, iz);
        const rear = empty(ix - 1, iy, iz);
        const side = empty(ix, iy, iz + 1) || empty(ix, iy, iz - 1);
        if (!top && !bottom && !front && !rear && !side) continue;
        const flag = flags[idx(ix, iy, iz)];
        let role: number = ROLE.BODY;

        if (flag === 3) {
          role = ROLE.BODY; // red bumper teeth
        } else if (flag === 2) {
          role = ROLE.DARK_TRIM;
        } else if (flag === 1) {
          // ----- cabin -----
          if (side) {
            if (sideWindow(x, y, 0)) role = sideWindow(x, y, 0.08) ? ROLE.DGLASS : ROLE.BLACK;
            else role = y < BELT + 0.05 ? liveryRole(x, y) : ROLE.BODY;
          } else if (x > ROOF_FRONT_X) {
            // windshield
            const half = cabinHalf(cabinTop(x));
            if (y < BELT + 0.06 || az > half - 0.1) role = ROLE.BODY; // thin red frame
            else if (y < BELT + 0.14 || az > half - 0.18 || x < ROOF_FRONT_X + 0.1) role = ROLE.BLACK;
            else role = Math.round(y / V) % 3 === 0 && z < 0.5 && az < half - 0.34 ? ROLE.GLINT : ROLE.DGLASS;
          } else if (x < ROOF_REAR_X) {
            // fastback rear glass
            const half = cabinHalf(cabinTop(x));
            role = y < BELT + 0.1 || az > half - 0.12 ? ROLE.BODY : ROLE.DGLASS;
          } else if (x > ROOF_FRONT_X - 0.12 || x < ROOF_REAR_X + 0.12 || az > cabinHalf(ROOF_Y) - 0.12) {
            role = ROLE.BODY; // red roof frame
          } else {
            role = ROLE.WHITE; // white roof panel
          }
        } else if (x > 2.45 && y < 0.88 && (az < 1.15 || x > 2.72) && !top && !(front && x > 2.5 && y >= 0.9)) {
          role = ROLE.GREY; // bumper band follows the curved chin on every face
        } else if (front && x > 2.5) {
          // ----- nose face -----
          if (y >= 0.5 && y < 0.88 && az < 1.08) role = ROLE.GREY; // inset mouth
          else if (y >= 0.9 && y < 1.22 && az > 0.45 && az < 1.17) {
            if (y >= 1.14) role = ROLE.BLACK; // eyelid
            else role = az > 0.94 ? ROLE.AMBER : ROLE.WHITE;
          } else role = y < 0.5 ? ROLE.SHADE : ROLE.BODY;
        } else if (rear && x < -2.85) {
          // ----- tail face -----
          if (y < 0.78 && az > 0.2 && az < 0.6) role = ROLE.BLACK; // exhausts
          else if (y >= 1.0 && y < 1.3 && az < 1.3) {
            if (az > 1.24) role = ROLE.AMBER;
            else if (az > 0.8) role = ROLE.TAIL;
            else role = ROLE.DARK_TRIM;
          } else role = y < 0.7 ? ROLE.SHADE : ROLE.BODY;
        } else if (bottom && !front && x > 2.4 && y < 0.9 && az < 1.08) {
          role = ROLE.GREY; // curved underside of the bumper
        } else if (side && x > 2.62 && y >= 0.5 && y < 0.88) {
          role = ROLE.GREY; // bumper wraps around the nose corners
        } else if (top && x > 1.02 && x < 2.95 && az < halfWidth(x, 1.0) - 0.1) {
          // ----- hood: white with two red stripes -----
          role = az > 0.45 && az < 0.58 ? ROLE.BODY : ROLE.WHITE;
        } else if (side) {
          role = liveryRole(x, y);
        } else if (bottom && !top) {
          role = ROLE.SHADE;
        }
        if (role !== ROLE.BODY) cellsToSet.push([idx(ix, iy, iz), role]);
      }
    }
  }
  for (const [i, r] of cellsToSet) body.cells[i] = r;

  // 5) Small details: mirrors, roof number
  for (const side of [-1, 1]) {
    fillLoftBox(
      body,
      mapping,
      [MCQUEEN_SPEC.mirrors.x, MCQUEEN_SPEC.mirrors.y, side * MCQUEEN_SPEC.mirrors.z],
      [0.18, 0.12, 0.26],
      ROLE.BODY,
    );
  }
  const label = String(number).padStart(2, '0');
  label.split('').forEach((ch, digitIdx) => {
    const glyph = DIGITS_3X5[ch] ?? DIGITS_3X5['?'];
    const centerZ = (digitIdx - (label.length - 1) / 2) * 4 * V;
    glyph.forEach((row, rowIdx) => {
      const x = MCQUEEN_SPEC.roofNumber.x + (2 - rowIdx) * V;
      row.split('').forEach((bit, colIdx) => {
        if (bit !== '1') return;
        const ix = Math.floor((x - mapping.minX) / V);
        const iz = Math.floor((centerZ + (colIdx - 1) * V - mapping.minZ) / V);
        for (let iy = sy - 1; iy >= 0; iy -= 1) {
          if (body.cells[idx(ix, iy, iz)] !== 0) {
            body.cells[idx(ix, iy, iz)] = ROLE.NUMBER;
            break;
          }
        }
      });
    });
  });

  return { body, spoiler, mapping };
}

// ---------------------------------------------------------------- meshes

function gridMesh(geo: THREE.BufferGeometry, sx: number, sz: number, mapping: CarGridMapping): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.position.set(
    mapping.minX + (sx * mapping.voxel) / 2,
    mapping.minY,
    mapping.minZ + (sz * mapping.voxel) / 2,
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Greedy meshing is not free; cache geometries per livery (car number +
// palette) and clone them per CarView instance.
const geometryCache = new Map<
  string,
  { body: THREE.BufferGeometry; spoiler: THREE.BufferGeometry; mapping: CarGridMapping; sx: number; sz: number }
>();

function getMcqueenGeometries(palette: CarPalette, number: number) {
  const key = `${number}|${rolePalette(palette).join(',')}`;
  let hit = geometryCache.get(key);
  if (!hit) {
    const { body, spoiler, mapping } = buildMcqueenVoxelGrids(palette, number);
    hit = {
      body: buildMicroVoxelGeometryGreedy(body, mapping.voxel),
      spoiler: buildMicroVoxelGeometryGreedy(spoiler, mapping.voxel),
      mapping,
      sx: body.sx,
      sz: body.sz,
    };
    geometryCache.set(key, hit);
  }
  return hit;
}

export function buildMcqueenVoxel(ctx: CarBuildContext): void {
  const cached = getMcqueenGeometries(ctx.palette, ctx.number);
  const { mapping, sx, sz } = cached;

  const bodyMesh = gridMesh(cached.body.clone(), sx, sz, mapping);
  ctx.body.add(bodyMesh);

  const spoilerMesh = gridMesh(cached.spoiler.clone(), sx, sz, mapping);
  ctx.body.add(spoilerMesh);
  ctx.stockParts['rear-wing'] = [spoilerMesh];

  ctx.hulls.push(MCQUEEN_SPEC.hull);

  // Voxel wheels: charcoal tire, solid rim with grey hub in the car's rim color.
  const rimColor = ctx.palette.rim?.color ?? ctx.palette.body;
  const addVoxelWheel = (radius: number, width: number, x: number, z: number, front: boolean) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, voxelWheelVisualRadius(radius) * 0.95, z);
    const mesh = buildVoxelWheelMesh(radius, width, rimColor);
    pivot.add(mesh);
    ctx.group.add(pivot);
    ctx.wheels.push({ pivot, mesh, front });
  };
  const [fr, fw, fx, fz] = MCQUEEN_SPEC.wheels.front;
  const [rr, rw, rx, rz] = MCQUEEN_SPEC.wheels.rear;
  for (const side of [-1, 1]) {
    addVoxelWheel(fr, fw, fx, side * fz, true);
    addVoxelWheel(rr, rw, rx, side * rz, false);
  }
  addFlames(ctx, MCQUEEN_SPEC.flamesX, 0);
}
