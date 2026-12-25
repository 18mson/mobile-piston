/**
 * Hybrid 2-tier voxel constants calibrated for 4 GB RAM / Helio G99 devices.
 * Tier 1 terrain uses anisotropic voxels (XY = 2.0 wu, Z = 0.5 wu) so slopes stay smooth
 * while keeping even the 3200x2600 Crownline world under ~12 MB in typed arrays.
 * Tier 2 props and cars use micro-voxels (0.5-0.75 wu) for a fine Teardown-style look.
 */

export const VOXEL_XY_SIZE = 2;
export const VOXEL_Z_SIZE = 0.5;
/** World-space elevation represented by uint8 height level 0 (range: -16 to +111.5 wu). */
export const VOXEL_Z_BASE = -16;

export interface VoxelScale {
  /** Horizontal voxel pitch in world units. */
  xySizeWu: number;
  /** Vertical voxel size in world units per uint8 level. */
  zSizeWu: number;
  /** World-space elevation represented by uint8 height level 0. */
  zBaseWu: number;
  /** Maximum single-column rise (wu) treated as climbable rather than a wall. */
  maxClimbStepWu: number;
}

/** Legacy S-profile voxel scale used by spline tracks and the bundled alpine package by default. */
export const LEGACY_VOXEL_SCALE: VoxelScale = {
  xySizeWu: VOXEL_XY_SIZE,
  zSizeWu: VOXEL_Z_SIZE,
  zBaseWu: VOXEL_Z_BASE,
  maxClimbStepWu: 3.0,
};

export const MICRO_VOXEL_SIZE = 0.625;

export const CHUNK_SIZE = 32;

/**
 * Maximum vertical rise (world units) per voxel column a car can climb
 * without colliding as a wall. 3.0 wu matches the 3 wu mountain terrace
 * risers so offroad hills are drivable; queryBoundary additionally
 * normalizes by column distance so uniform steep banks stay climbable
 * (the allowance scales with distance from the car).
 */
export const MAX_CLIMB_STEP_WU = 3.0;

/** Default road elevation in world units (z = 0 corresponds to ROAD_Y in the 3D scene). */
export const ROAD_HEIGHT_WU = 0;

export function heightWuToLevel(zWu: number): number {
  const raw = Math.round((zWu - VOXEL_Z_BASE) / VOXEL_Z_SIZE);
  if (raw < 0) return 0;
  if (raw > 255) return 255;
  return raw;
}

export function levelToHeightWu(level: number): number {
  return VOXEL_Z_BASE + level * VOXEL_Z_SIZE;
}

export function heightWuToLevelForScale(zWu: number, scale: VoxelScale): number {
  const raw = Math.round((zWu - scale.zBaseWu) / scale.zSizeWu);
  if (raw < 0) return 0;
  if (raw > 255) return 255;
  return raw;
}

export function levelToHeightWuForScale(level: number, scale: VoxelScale): number {
  return scale.zBaseWu + level * scale.zSizeWu;
}
