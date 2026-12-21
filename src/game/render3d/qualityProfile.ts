import type * as THREE from 'three';

export type QualityTier = 'desktop-high' | 'mobile-low';

export interface QualityProfile {
  tier: QualityTier;
  baseWidth: number;
  baseHeight: number;
  minWidth: number;
  minHeight: number;
  shadowMapEnabled: boolean;
  shadowMapSize: number;
  chunkViewRadiusChunks: number;
  lodDistanceChunks: number;
  remeshBudgetPerFrame: number;
  maxActiveDebris: number;
  /**
   * Coarse voxel size for visual-only offroad hills (LOD 0; LOD 1 doubles both).
   * Hills stay blocky voxels, just bigger (fighter-style terraces: flat
   * treads + tall risers): 8 wu blocks with 4 wu risers on mobile-low,
   * 8 wu blocks with 2 wu risers on desktop.
   * Road corridor columns always render at full 1-column resolution.
   */
  hillVoxelStepCols: number;
  hillVoxelStepLevels: number;
  /**
   * Procedural dressing density for the shared world grid (W14, offline
   * primes only): scales scattered trees/rocks so low-end devices build a
   * lighter world. Terrain/decks are density-invariant; multiplayer
   * always primes at density 1 on server and clients alike (W13).
   */
  propDensity: number;
}

export const DESKTOP_HIGH_PROFILE: QualityProfile = {
  tier: 'desktop-high',
  baseWidth: 960,
  baseHeight: 540,
  minWidth: 720,
  minHeight: 405,
  shadowMapEnabled: true,
  shadowMapSize: 1024,
  chunkViewRadiusChunks: 16,
  lodDistanceChunks: 9,
  remeshBudgetPerFrame: 8,
  maxActiveDebris: 800,
  hillVoxelStepCols: 4,
  hillVoxelStepLevels: 4,
  propDensity: 1,
};

export const MOBILE_LOW_PROFILE: QualityProfile = {
  tier: 'mobile-low',
  baseWidth: 720,
  baseHeight: 405,
  minWidth: 640,
  minHeight: 360,
  shadowMapEnabled: false,
  shadowMapSize: 0,
  chunkViewRadiusChunks: 10,
  lodDistanceChunks: 5,
  remeshBudgetPerFrame: 4,
  maxActiveDebris: 300,
  hillVoxelStepCols: 4,
  hillVoxelStepLevels: 8,
  propDensity: 0.45,
};

/**
 * Selects a graphics profile tuned for 4 GB RAM / Helio G99 (Mali-G57 MC2) devices
 * vs desktop GPUs using WebGL renderer string, deviceMemory, and coarse pointer hints.
 */
export function detectQualityProfile(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): QualityProfile {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return DESKTOP_HIGH_PROFILE;
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const mobileUa = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

  let gpuLowTier = false;
  if (gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
      gpuLowTier = /Mali-G5|Mali-G3|Mali-T|Adreno \(TM\) [3456]0|PowerVR/i.test(renderer);
    }
  }

  if (gpuLowTier || (lowMemory && (isCoarse || mobileUa)) || (isCoarse && mobileUa)) {
    return { ...MOBILE_LOW_PROFILE };
  }
  return { ...DESKTOP_HIGH_PROFILE };
}

/**
 * Rolling frame-time controller that steps internal render resolution down
 * when Mali-G57 / mobile frames exceed 17.5 ms and restores it when headroom returns.
 */
export class AdaptiveResolutionScaler {
  private readonly profile: QualityProfile;
  private avgFrameMs = 16.6;
  private scale = 1.0;
  private cooldown = 0;

  constructor(profile: QualityProfile) {
    this.profile = profile;
  }

  get currentWidth(): number {
    return Math.max(
      this.profile.minWidth,
      Math.round((this.profile.baseWidth * this.scale) / 8) * 8,
    );
  }

  get currentHeight(): number {
    return Math.max(
      this.profile.minHeight,
      Math.round((this.profile.baseHeight * this.scale) / 8) * 8,
    );
  }

  recordFrame(dtSeconds: number, renderer: THREE.WebGLRenderer): boolean {
    const frameMs = Math.min(100, Math.max(1, dtSeconds * 1000));
    this.avgFrameMs = this.avgFrameMs * 0.9 + frameMs * 0.1;
    if (this.cooldown > 0) {
      this.cooldown -= dtSeconds;
      return false;
    }

    const prevW = this.currentWidth;
    if (this.avgFrameMs > 18.5 && this.scale > 0.72) {
      this.scale = Math.max(0.72, this.scale - 0.1);
      this.cooldown = 1.5;
    } else if (this.avgFrameMs < 13.0 && this.scale < 1.0) {
      this.scale = Math.min(1.0, this.scale + 0.1);
      this.cooldown = 2.5;
    }

    const nextW = this.currentWidth;
    if (nextW !== prevW) {
      renderer.setSize(nextW, this.currentHeight, false);
      return true;
    }
    return false;
  }
}
