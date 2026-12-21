import { VOXEL_XY_SIZE, type VoxelScale } from '../voxel/constants';
import type { WorldPackage } from './worldPackage';

/**
 * The single place where reference-image pixels are converted to world units.
 * Every other module must go through these helpers/constants (plan §4).
 *
 * V1 separates three things that the legacy S profile conflated:
 * - px/wu: how large the world is relative to the reference image,
 * - voxel size: the storage/physics pitch of the heightfield grid,
 * - road width: how wide a road corridor should be in world units.
 *
 * The bundled runtime remains on the legacy S profile until the Scale Lab
 * gate decision in revision-log.md. M and L are fully measurable profiles:
 * voxelizing a package cloned with one of them yields the larger worlds and
 * the 75 to 120 second west-east travel times from the V1 acceptance.
 */
export const REF_W = 2576;
export const REF_H = 1449;

export interface WorldScaleProfile {
  id: 'S' | 'M' | 'L' | 'custom';
  pxToWu: number;
  voxelWu: number;
  heightScale: number;
  roadWidthWu: { dirt: number; asphaltCarriageway: number; asphaltLane: number };
  terraceLevels: number;
  mountainPeakWu: number;
}

export const PROFILES: Record<'S' | 'M' | 'L', WorldScaleProfile> = {
  S: {
    id: 'S',
    pxToWu: 2,
    voxelWu: 2,
    heightScale: 1,
    roadWidthWu: { dirt: 74, asphaltCarriageway: 104, asphaltLane: 34 },
    terraceLevels: 1,
    mountainPeakWu: 90,
  },
  M: {
    id: 'M',
    pxToWu: 6,
    voxelWu: 4,
    heightScale: 1,
    roadWidthWu: { dirt: 64, asphaltCarriageway: 96, asphaltLane: 32 },
    terraceLevels: 1,
    mountainPeakWu: 720,
  },
  L: {
    id: 'L',
    pxToWu: 8,
    voxelWu: 4,
    heightScale: 1,
    roadWidthWu: { dirt: 64, asphaltCarriageway: 96, asphaltLane: 32 },
    terraceLevels: 1,
    mountainPeakWu: 800,
  },
};

/** Legacy runtime default exports. New V1 code should pass a profile explicitly. */
export const PX_TO_WU = PROFILES.S.pxToWu;
export const WORLD_W_WU = REF_W * PX_TO_WU; // 5152
export const WORLD_H_WU = REF_H * PX_TO_WU; // 2898

export type WorldScaleProfileId = keyof typeof PROFILES;

export function getWorldScaleProfile(id: WorldScaleProfileId | string | null | undefined): WorldScaleProfile {
  if (id === 'M' || id === 'L' || id === 'S') return PROFILES[id];
  return PROFILES.S;
}

export interface ActiveProfileResolutionOptions {
  explicitId?: string | null;
  isMobileLow?: boolean;
  env?: Record<string, string | undefined>;
  isProduction?: boolean;
  isDevelopment?: boolean;
  isDebug?: boolean;
}

function readProcessEnv(): Record<string, string | undefined> {
  // Literal member accesses are required: Next inlines NODE_ENV and
  // NEXT_PUBLIC_* values at build/dev-compile time, while a dynamic
  // `process.env` object does not exist in the browser main world.
  if (typeof process === 'undefined') return {};
  return {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_WORLD_PROFILE: process.env.NEXT_PUBLIC_WORLD_PROFILE,
    NEXT_PUBLIC_WORLD_DEBUG: process.env.NEXT_PUBLIC_WORLD_DEBUG,
    VITE_WORLD_PROFILE: process.env.VITE_WORLD_PROFILE,
    VITE_WORLD_DEBUG: process.env.VITE_WORLD_DEBUG,
    WORLD_PROFILE: process.env.WORLD_PROFILE,
  };
}

/**
 * Runtime profile gate (V1 decision, applied in V2): production stays on the
 * legacy S profile until V6. Development builds (including dev:debug) use L
 * on desktop-class GPUs and M on mobile-low quality profiles. An explicit
 * NEXT_PUBLIC_WORLD_PROFILE / WORLD_PROFILE / VITE_WORLD_PROFILE value is
 * honored only outside production, so a production bundle cannot change
 * behavior accidentally. Tests (NODE_ENV=test) resolve to S.
 */
export function resolveActiveWorldScaleProfile(options: ActiveProfileResolutionOptions = {}): WorldScaleProfile {
  const env = options.env ?? readProcessEnv();
  const isProduction = options.isProduction ?? env.NODE_ENV === 'production';
  const isDevelopment = options.isDevelopment ?? env.NODE_ENV === 'development';
  const isDebug =
    options.isDebug ?? (env.NEXT_PUBLIC_WORLD_DEBUG === '1' || env.VITE_WORLD_DEBUG === '1');
  if (isProduction) return PROFILES.S;
  const explicit =
    options.explicitId ??
    env.NEXT_PUBLIC_WORLD_PROFILE ??
    env.VITE_WORLD_PROFILE ??
    env.WORLD_PROFILE ??
    null;
  if (explicit) return getWorldScaleProfile(explicit);
  if (isDevelopment || isDebug) return options.isMobileLow ? PROFILES.M : PROFILES.L;
  return PROFILES.S;
}

export function normalizeWorldScaleProfile(
  partial: Partial<WorldScaleProfile> | null | undefined,
  base: WorldScaleProfile = PROFILES.S,
): WorldScaleProfile {
  if (!partial) return base;
  const id = partial.id ?? base.id;
  const fromPreset = id === 'S' || id === 'M' || id === 'L' ? PROFILES[id] : base;
  return {
    ...fromPreset,
    ...partial,
    id,
    pxToWu: partial.pxToWu ?? fromPreset.pxToWu,
    voxelWu: partial.voxelWu ?? fromPreset.voxelWu,
    heightScale: partial.heightScale ?? fromPreset.heightScale,
    roadWidthWu: { ...fromPreset.roadWidthWu, ...partial.roadWidthWu },
    terraceLevels: partial.terraceLevels ?? fromPreset.terraceLevels,
    mountainPeakWu: partial.mountainPeakWu ?? fromPreset.mountainPeakWu,
  };
}

/** Voxel storage scale for a world profile. S keeps the legacy anisotropic z scale. */
export function voxelScaleForProfile(profile: WorldScaleProfile): VoxelScale {
  if (profile.id === 'S' && profile.voxelWu === PROFILES.S.voxelWu) {
    return {
      xySizeWu: VOXEL_XY_SIZE,
      zSizeWu: 0.5,
      zBaseWu: -16,
      maxClimbStepWu: 3.0,
    };
  }
  return {
    xySizeWu: profile.voxelWu,
    zSizeWu: profile.voxelWu,
    zBaseWu: -48,
    maxClimbStepWu: profile.voxelWu,
  };
}

export function profileWorldSizeWu(profile: WorldScaleProfile): { widthWu: number; heightWu: number } {
  return { widthWu: REF_W * profile.pxToWu, heightWu: REF_H * profile.pxToWu };
}

export function profileGridSize(profile: WorldScaleProfile): { colsX: number; colsY: number; columns: number } {
  const { widthWu, heightWu } = profileWorldSizeWu(profile);
  const colsX = Math.ceil(widthWu / profile.voxelWu);
  const colsY = Math.ceil(heightWu / profile.voxelWu);
  return { colsX, colsY, columns: colsX * colsY };
}

export function profileTypedArrayBytes(profile: WorldScaleProfile): number {
  // heights + materials + flags + deckLevels, one byte per column each.
  return profileGridSize(profile).columns * 4;
}

export function profileTravelTimeSec(profile: WorldScaleProfile, carTopSpeedWuPerSec = 244): number {
  return (REF_W * profile.pxToWu) / carTopSpeedWuPerSec;
}

export function roadWidthWuForSurface(
  profile: WorldScaleProfile | null | undefined,
  surface: 'asphalt' | 'dirt',
): number {
  if (!profile) return surface === 'asphalt' ? PROFILES.S.roadWidthWu.asphaltCarriageway : PROFILES.S.roadWidthWu.dirt;
  return surface === 'asphalt' ? profile.roadWidthWu.asphaltCarriageway : profile.roadWidthWu.dirt;
}

/**
 * Clone a package onto a scale profile. Graph/checkpoint/deck coordinates stay
 * in reference pixels; only manifest.pxToWu (and the package schema version)
 * change, which is exactly the conversion every consumer should read.
 */
export function cloneWorldPackageWithScaleProfile(
  pkg: WorldPackage,
  profile: WorldScaleProfile,
): WorldPackage {
  return {
    ...pkg,
    manifest: {
      ...pkg.manifest,
      pxToWu: profile.pxToWu,
      schemaVersion: Math.max(pkg.manifest.schemaVersion, 2),
    },
  };
}

export interface PxPoint {
  x: number;
  y: number;
}

export interface WuPoint {
  x: number;
  y: number;
}

export function pxToWu(p: PxPoint, scale: number = PX_TO_WU): WuPoint {
  return { x: p.x * scale, y: p.y * scale };
}

export function wuToPx(p: WuPoint, scale: number = PX_TO_WU): PxPoint {
  return { x: p.x / scale, y: p.y / scale };
}

/** Convert a length measured in px (widths, radii) to world units. */
export function pxSizeToWu(sizePx: number, scale: number = PX_TO_WU): number {
  return sizePx * scale;
}

export function wuSizeToPx(sizeWu: number, scale: number = PX_TO_WU): number {
  return sizeWu / scale;
}
