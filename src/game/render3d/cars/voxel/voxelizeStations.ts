import {
  createMicroGrid,
  getMicroVoxel,
  setMicroVoxel,
  type MicroVoxelGrid,
} from '../../../voxel/voxObject';
import type { LoftStation } from '../types';

/**
 * Turns the existing loft-station car profiles into micro-voxel grids.
 *
 * The station data is the source of truth (it is already locked in by the
 * silhouette tests), so voxel cars keep the same proportions as the smooth
 * bodies within one voxel. Cells store a palette *role* index (see ROLE)
 * rather than a fixed color, so a body recolor only changes the palette
 * hexes the grid was created with.
 */
/**
 * Voxel edge length in car-local (scene) units. 0.06 = fine voxels
 * (~100 along the car) that match the reference render: panel steps, window
 * frames and livery edges stay readable as individual blocks.
 */
export const CAR_VOXEL_SIZE = 0.06;

export const ROLE = {
  BODY: 1,
  SHADE: 2,
  HIGHLIGHT: 3,
  STRIPE: 4,
  GLASS: 5,
  CHROME: 6,
  DARK_TRIM: 7,
  LIGHT: 8,
  TAIL: 9,
  NUMBER: 10,
  WHITE: 11,
  GREY: 12,
  AMBER: 13,
  GLINT: 14,
  BLACK: 15,
  DGLASS: 16,
} as const;
export type VoxelRole = (typeof ROLE)[keyof typeof ROLE];

export interface CarGridMapping {
  /** Loft-space coordinates of the grid's minimum corner. */
  minX: number;
  minY: number;
  minZ: number;
  voxel: number;
}

export function createCarGrid(
  mapping: CarGridMapping,
  sx: number,
  sy: number,
  sz: number,
  paletteHexes: string[],
): MicroVoxelGrid {
  return createMicroGrid(sx, sy, sz, paletteHexes);
}

export function cellCenter(mapping: CarGridMapping, ix: number, iy: number, iz: number): [number, number, number] {
  const v = mapping.voxel;
  return [mapping.minX + (ix + 0.5) * v, mapping.minY + (iy + 0.5) * v, mapping.minZ + (iz + 0.5) * v];
}

function sortedStations(stations: LoftStation[]): LoftStation[] {
  return [...stations].sort((a, b) => b.x - a.x);
}

/** Linearly interpolates station parameters at car-local x (clamped at the ends). */
export function interpolateStation(stations: LoftStation[], x: number): LoftStation {
  const sorted = sortedStations(stations);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (x >= first.x) return first;
  if (x <= last.x) return last;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (x <= a.x && x >= b.x) {
      const t = a.x === b.x ? 0 : (a.x - x) / (a.x - b.x);
      const lerp = (u: number, v: number) => u + (v - u) * t;
      return {
        x,
        yBot: lerp(a.yBot, b.yBot),
        yTop: lerp(a.yTop, b.yTop),
        wBot: lerp(a.wBot, b.wBot),
        wMid: lerp(a.wMid, b.wMid),
        wTop: lerp(a.wTop, b.wTop),
        crown: lerp(a.crown ?? 0, b.crown ?? 0),
      };
    }
  }
  return last;
}

function halfWidthAt(st: LoftStation, wy: number): number {
  const span = Math.max(0.001, st.yTop - st.yBot);
  const t = Math.max(0, Math.min(1, (wy - st.yBot) / span));
  return t < 0.5 ? st.wBot + (st.wMid - st.wBot) * (t * 2) : st.wMid + (st.wTop - st.wMid) * ((t - 0.5) * 2);
}

export interface FillStationsOptions {
  /** Role used for the lowest band of the cross-section (tumblehome shading). */
  lowerBandRole?: VoxelRole;
  lowerBandFrac?: number;
}

/**
 * Fills a voxel shell solid for every x slice: a cell is filled when its
 * center lies between yBot and the crowned top, and within the interpolated
 * half-width profile at that height.
 */
export function fillStations(
  grid: MicroVoxelGrid,
  mapping: CarGridMapping,
  stations: LoftStation[],
  role: VoxelRole,
  opts: FillStationsOptions = {},
): void {
  const stationXs = stations.map((s) => s.x);
  const xFront = Math.max(...stationXs);
  const xRear = Math.min(...stationXs);
  for (let ix = 0; ix < grid.sx; ix += 1) {
    const wx = mapping.minX + (ix + 0.5) * mapping.voxel;
    // Outside the station range there is no cross-section: skip the slice
    // instead of clamping the end station into a flat slab extension.
    if (wx > xFront || wx < xRear) continue;
    const st = interpolateStation(stations, wx);
    for (let iz = 0; iz < grid.sz; iz += 1) {
      const wz = mapping.minZ + (iz + 0.5) * mapping.voxel;
      const crown = (st.crown ?? 0) * Math.max(0, 1 - (wz / Math.max(0.001, st.wTop)) ** 2);
      const top = st.yTop + crown;
      for (let iy = 0; iy < grid.sy; iy += 1) {
        const wy = mapping.minY + (iy + 0.5) * mapping.voxel;
        if (wy < st.yBot || wy > top) continue;
        if (Math.abs(wz) > halfWidthAt(st, wy)) continue;
        const inLowerBand =
          opts.lowerBandFrac !== undefined && wy < st.yBot + (st.yTop - st.yBot) * opts.lowerBandFrac;
        setMicroVoxel(grid, ix, iy, iz, inLowerBand && opts.lowerBandRole ? opts.lowerBandRole : role);
      }
    }
  }
}

/** Fills every cell whose AABB intersects the given car-local box (min thickness = 1 voxel). */
export function fillLoftBox(
  grid: MicroVoxelGrid,
  mapping: CarGridMapping,
  center: [number, number, number],
  size: [number, number, number],
  role: VoxelRole,
): void {
  const v = mapping.voxel;
  const lo: [number, number, number] = [center[0] - size[0] / 2, center[1] - size[1] / 2, center[2] - size[2] / 2];
  const hi: [number, number, number] = [center[0] + size[0] / 2, center[1] + size[1] / 2, center[2] + size[2] / 2];
  for (let iy = 0; iy < grid.sy; iy += 1) {
    const cy0 = mapping.minY + iy * v;
    if (cy0 + v < lo[1] || cy0 > hi[1]) continue;
    for (let iz = 0; iz < grid.sz; iz += 1) {
      const cz0 = mapping.minZ + iz * v;
      if (cz0 + v < lo[2] || cz0 > hi[2]) continue;
      for (let ix = 0; ix < grid.sx; ix += 1) {
        const cx0 = mapping.minX + ix * v;
        if (cx0 + v < lo[0] || cx0 > hi[0]) continue;
        setMicroVoxel(grid, ix, iy, iz, role);
      }
    }
  }
}

function pointInPolygon(x: number, y: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Fills cells intersecting an XY profile polygon (spoilers, fins). Thin blades
 * can miss every cell center, so each cell is probed at a 3x3 sub-grid and
 * filled when any sample lands inside.
 */
export function fillProfilePolygon(
  grid: MicroVoxelGrid,
  mapping: CarGridMapping,
  points: [number, number][],
  width: number,
  role: VoxelRole,
): void {
  const SUB = [0.25, 0.5, 0.75];
  for (let iy = 0; iy < grid.sy; iy += 1) {
    for (let ix = 0; ix < grid.sx; ix += 1) {
      let hit = false;
      for (const fx of SUB) {
        for (const fy of SUB) {
          const wx = mapping.minX + (ix + fx) * mapping.voxel;
          const wy = mapping.minY + (iy + fy) * mapping.voxel;
          if (pointInPolygon(wx, wy, points)) { hit = true; break; }
        }
        if (hit) break;
      }
      if (!hit) continue;
      for (let iz = 0; iz < grid.sz; iz += 1) {
        const wz = mapping.minZ + (iz + 0.5) * mapping.voxel;
        if (Math.abs(wz) <= width / 2) setMicroVoxel(grid, ix, iy, iz, role);
      }
    }
  }
}

/**
 * Repaints cells that sit on the given surface (top = empty above, side =
 * empty in ±z) inside an axis-aligned car-local region.
 */
export function paintSurfaceRegion(
  grid: MicroVoxelGrid,
  mapping: CarGridMapping,
  surface: 'top' | 'side' | 'front' | 'rear',
  region: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number },
  role: VoxelRole,
): void {
  for (let iy = 0; iy < grid.sy; iy += 1) {
    const wy = mapping.minY + (iy + 0.5) * mapping.voxel;
    if (wy < region.y0 || wy > region.y1) continue;
    for (let iz = 0; iz < grid.sz; iz += 1) {
      const wz = mapping.minZ + (iz + 0.5) * mapping.voxel;
      if (wz < region.z0 || wz > region.z1) continue;
      for (let ix = 0; ix < grid.sx; ix += 1) {
        const wx = mapping.minX + (ix + 0.5) * mapping.voxel;
        if (wx < region.x0 || wx > region.x1) continue;
        if (getMicroVoxel(grid, ix, iy, iz) === 0) continue;
        const exposed =
          surface === 'top'
            ? getMicroVoxel(grid, ix, iy + 1, iz) === 0
            : surface === 'front'
              ? getMicroVoxel(grid, ix + 1, iy, iz) === 0
              : surface === 'rear'
                ? getMicroVoxel(grid, ix - 1, iy, iz) === 0
                : getMicroVoxel(grid, ix, iy, iz + 1) === 0 || getMicroVoxel(grid, ix, iy, iz - 1) === 0;
        if (exposed) setMicroVoxel(grid, ix, iy, iz, role);
      }
    }
  }
}
