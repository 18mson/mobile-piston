import type { BoostPad, RacerState, Track } from '../types';

export interface Vec2 {
  x: number;
  y: number;
}

export interface WorldPoint {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  index: number;
}

export interface WorldHit {
  s: number;
  distance: number;
  side: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  index: number;
}

export interface SurfaceSample {
  dirt: number;
  puddle: number;
  /** Material-specific tire grip multiplier (default 1.0). */
  materialGrip?: number;
  /** Material-specific rolling drag addition (default 0). */
  materialDrag?: number;
  /** True when the voxel column under the car is a boost pad. */
  isBoost?: boolean;
  /** True when the voxel column is a water/fall hazard. */
  isHazard?: boolean;
}

export interface PropCollisionResult {
  x: number;
  y: number;
  vx: number;
  vy: number;
  impact: number;
  impactKind?: 'wall';
}

export interface BoundaryContact {
  /** Outward unit normal pointing from the track into the barrier/wall. */
  normalX: number;
  normalY: number;
  /** Racer center position clamped back to the valid side of the contact. */
  clampedX: number;
  clampedY: number;
  /** Normal impulse reflection factor (e.g. 1.2 for side walls, 1.3 for sprint caps). */
  restitution: number;
  /** Tangential velocity multiplier applied on impact (e.g. 0.68 for side walls, 1.0 for caps). */
  tangentDamping: number;
}

export interface WorldBoundaryQuery {
  contacts: BoundaryContact[];
  /** 0..1 shoulder penalty fraction when off the main road but not hitting a hard wall. */
  shoulderSlowdown: number;
  hit: WorldHit;
}

export interface WorldRaycastHit {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  dist: number;
}

export interface GateInfo {
  x: number;
  y: number;
  s: number;
  index: number;
  count: number;
}

export interface WorldCheckpointInfo {
  s: number;
  progress: number;
  lap: number;
  startedLap: boolean;
  passedHalf: boolean;
  finished: boolean;
  finishTime: number | null;
  lapStartTime: number;
  bestLapMs: number | null;
  lastLapMs: number | null;
  lapTimesCount: number;
}

/**
 * Simulation-facing abstraction over the world geometry.
 * Decouples physics, AI, lap progression, and arcade projectiles from spline vs voxel storage.
 */
export interface WorldQuery {
  readonly id: string;
  readonly track: Track;
  readonly length: number;
  readonly width: number;
  readonly shoulder: number;
  readonly sprint: boolean;
  readonly startS: number;
  readonly finishS: number | undefined;
  readonly hasSurfaces: boolean;
  /** Number of checkpoint gates in gate-driven worlds (W5 events); absent on spline worlds. */
  readonly checkpointGateCount?: number;
  /** World-event corridor behavior (W5); absent = open world. */
  readonly boundaryMode?: 'open' | 'corridor-warn' | 'corridor-wall';
  readonly corridorHalfWidthWu?: number;
  readonly boostPads: BoostPad[];
  readonly gridSlots: { distance: number; lateral: number }[];

  groundHeight(x: number, y: number): number;
  /**
   * Deck-aware ground height for a body at elevation zHint (W4, plan §6):
   * the highest surface (ground or deck slab) not more than a climb step
   * above zHint. Physics/projectiles/raycast/respawn must use this with
   * the body's current z so cars under overpasses stay on the ground
   * while cars on decks ride the slab. Spline worlds pass through to
   * groundHeight.
   */
  groundHeightFor(x: number, y: number, zHint: number): number;
  /** Voxel material id at a point, when the backing store has one. */
  surfaceMaterialIdAt?(x: number, y: number): number | null;
  nearestRoadPoint(x: number, y: number, zHint?: number): WorldHit;
  /** Optional water/fall hazard check for auto-reset when driving off unguarded edges. */
  isInWaterHazard?(x: number, y: number, z: number): boolean;
  sampleAtDistance(distance: number): WorldPoint;
  pointAtDistance(distance: number, lateral?: number): Vec2;
  curvatureAt(distance: number, lookAhead?: number): number;
  surfaceAt(x: number, y: number, wetness?: number, hitHint?: WorldHit, zHint?: number): SurfaceSample;
  surfaceAtDistance(s: number, side: number, wetness?: number): SurfaceSample;
  queryBoundary(x: number, y: number, z: number, carRadius: number): WorldBoundaryQuery;
  resolveProps?(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    carRadius: number,
  ): PropCollisionResult | null;
  isProjectileBlocked(x: number, y: number, z: number): boolean;
  raycast(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
  ): WorldRaycastHit | null;
  advanceProgress(
    racer: RacerState,
    prevS: number,
    hit: WorldHit,
    elapsed: number,
    totalLaps: number,
  ): WorldCheckpointInfo;
  avoidObstacles?(
    racer: RacerState,
    baseS: number,
    desiredLateral: number,
    maxLateral: number,
  ): number;
  getRespawnPose?(racer: RacerState): { x: number; y: number; z: number; angle: number; s: number } | null;
  /** Next checkpoint gate info for HUD/minimap guidance (W6); gate worlds only. */
  getNextGateInfo?(racer: RacerState): GateInfo | null;
  validateConnectivity?(): { connected: boolean; brokenGateIndex?: number };
  onWallImpact?(x: number, y: number, z: number, impactSpeed: number): void;
  onExplosion?(x: number, y: number, z: number, radius: number, depth: number): void;
}

export type WorldLike = Track | WorldQuery;

export function isWorldQuery(value: WorldLike): value is WorldQuery {
  return typeof (value as WorldQuery).nearestRoadPoint === 'function';
}
