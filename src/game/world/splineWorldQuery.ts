import type { BoostPad, RacerState, Track } from '../types';
import { curvatureAt, nearestOnTrack, pointAtDistance, sampleAtDistance, surfaceAt } from '../track/geometry';
import { clamp } from '../utils';
import {
  isWorldQuery,
  type BoundaryContact,
  type SurfaceSample,
  type Vec2,
  type WorldBoundaryQuery,
  type WorldCheckpointInfo,
  type WorldHit,
  type WorldLike,
  type WorldPoint,
  type WorldQuery,
  type WorldRaycastHit,
} from './worldQuery';

const SPLINE_QUERY_CACHE = new WeakMap<Track, WorldQuery>();

/**
 * Wraps the existing 2D spline `Track` in a `WorldQuery` implementation so
 * physics, AI, and race progression behave identically without direct spline coupling.
 */
export class SplineWorldQuery implements WorldQuery {
  readonly id: string;
  readonly track: Track;
  readonly length: number;
  readonly width: number;
  readonly shoulder: number;
  readonly sprint: boolean;
  readonly startS: number;
  readonly finishS: number | undefined;
  readonly hasSurfaces: boolean;
  readonly boostPads: BoostPad[];
  readonly gridSlots: { distance: number; lateral: number }[];

  constructor(track: Track) {
    this.track = track;
    this.id = track.id;
    this.length = track.length;
    this.width = track.width;
    this.shoulder = track.shoulder;
    this.sprint = Boolean(track.sprint);
    this.startS = track.startS ?? 0;
    this.finishS = track.finishS;
    this.hasSurfaces = Boolean(track.surfaces && track.surfaces.length > 0);
    this.boostPads = track.boostPads;
    this.gridSlots = track.gridSlots;
  }

  groundHeight(_x: number, _y: number): number {
    return 0;
  }

  groundHeightFor(x: number, y: number, _zHint: number): number {
    return this.groundHeight(x, y);
  }

  nearestRoadPoint(x: number, y: number, zHint?: number): WorldHit {
    return nearestOnTrack(this.track, x, y, zHint);
  }

  sampleAtDistance(distance: number): WorldPoint {
    return sampleAtDistance(this.track, distance);
  }

  pointAtDistance(distance: number, lateral = 0): Vec2 {
    return pointAtDistance(this.track, distance, lateral);
  }

  curvatureAt(distance: number, lookAhead = 48): number {
    return curvatureAt(this.track, distance, lookAhead);
  }

  surfaceAt(x: number, y: number, wetness = 0, hitHint?: WorldHit): SurfaceSample {
    if (!this.hasSurfaces) return { dirt: 0, puddle: 0 };
    const hit = hitHint ?? nearestOnTrack(this.track, x, y);
    if (hit.distance > this.width / 2 + 4) return { dirt: 0, puddle: 0 };
    return surfaceAt(this.track, hit.s, hit.side, wetness);
  }

  surfaceAtDistance(s: number, side: number, wetness = 0): SurfaceSample {
    if (!this.hasSurfaces) return { dirt: 0, puddle: 0 };
    return surfaceAt(this.track, s, side, wetness);
  }

  queryBoundary(x: number, y: number, _z: number, carRadius: number): WorldBoundaryQuery {
    let cx = x;
    let cy = y;
    const contacts: BoundaryContact[] = [];

    if (this.sprint) {
      const first = this.track.samples[0];
      const last = this.track.samples[this.track.samples.length - 1];
      const past = (cx - last.x) * last.tx + (cy - last.y) * last.ty + carRadius;
      if (past > 0) {
        cx -= last.tx * past;
        cy -= last.ty * past;
        contacts.push({
          normalX: last.tx,
          normalY: last.ty,
          clampedX: cx,
          clampedY: cy,
          restitution: 1.3,
          tangentDamping: 1,
        });
      }
      const behind = (first.x - cx) * first.tx + (first.y - cy) * first.ty + carRadius;
      if (behind > 0) {
        cx += first.tx * behind;
        cy += first.ty * behind;
        contacts.push({
          normalX: -first.tx,
          normalY: -first.ty,
          clampedX: cx,
          clampedY: cy,
          restitution: 1.3,
          tangentDamping: 1,
        });
      }
    }

    const hit = nearestOnTrack(this.track, cx, cy);
    const hardLimit = this.width / 2 + this.shoulder - carRadius;
    const softLimit = this.width / 2 - carRadius;
    let shoulderSlowdown = 0;

    if (hit.distance > hardLimit) {
      const side = hit.side >= 0 ? 1 : -1;
      cx = hit.x + hit.nx * hardLimit * side;
      cy = hit.y + hit.ny * hardLimit * side;
      contacts.push({
        normalX: hit.nx * side,
        normalY: hit.ny * side,
        clampedX: cx,
        clampedY: cy,
        restitution: 1.2,
        tangentDamping: 0.68,
      });
    } else if (hit.distance > softLimit) {
      shoulderSlowdown = clamp((hit.distance - softLimit) / Math.max(1, this.shoulder), 0, 1);
    }

    return { contacts, shoulderSlowdown, hit };
  }

  isProjectileBlocked(x: number, y: number, _z: number): boolean {
    const trackHit = nearestOnTrack(this.track, x, y);
    return trackHit.distance > this.width * 0.58;
  }

  raycast(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
  ): WorldRaycastHit | null {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6 || maxDist <= 0) return null;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    const step = 4;
    const hardLimit = this.width / 2 + this.shoulder;
    for (let dist = step; dist <= maxDist; dist += step) {
      const px = x + ux * dist;
      const py = y + uy * dist;
      const pz = z + uz * dist;
      if (pz < 0) {
        return { x: px, y: py, z: 0, nx: 0, ny: 0, nz: 1, dist };
      }
      const hit = nearestOnTrack(this.track, px, py);
      if (hit.distance > hardLimit) {
        const side = hit.side >= 0 ? 1 : -1;
        return { x: px, y: py, z: pz, nx: -hit.nx * side, ny: -hit.ny * side, nz: 0, dist };
      }
    }
    return null;
  }

  advanceProgress(
    racer: RacerState,
    prevS: number,
    hit: WorldHit,
    elapsed: number,
    totalLaps: number,
  ): WorldCheckpointInfo {
    racer.s = hit.s;
    if (this.sprint) {
      if (!racer.finished) {
        racer.progress = racer.s;
        const finishS = this.finishS ?? this.length;
        if (racer.s >= finishS) {
          const span = racer.s - prevS;
          const frac = span > 1e-6 ? clamp((finishS - prevS) / span, 0, 1) : 1;
          const crossTime = elapsed - (1 - frac) / 120;
          const runMs = Math.max(1, Math.round((crossTime - racer.lapStartTime) * 1000));
          racer.lapTimes.push(runMs);
          racer.lastLapMs = runMs;
          racer.bestLapMs = runMs;
          racer.lap = 1;
          racer.finished = true;
          racer.finishTime = crossTime;
          racer.progress = finishS;
        }
      }
    } else if (!racer.finished) {
      if (!racer.passedHalf && racer.s > this.length * 0.52) {
        racer.passedHalf = true;
      }

      const crossedLine = prevS > this.length * 0.78 && racer.s < this.length * 0.22;

      if (crossedLine && !racer.startedLap) {
        racer.startedLap = true;
        racer.lapStartTime = elapsed;
        racer.passedHalf = false;
      } else if (crossedLine && racer.passedHalf) {
        const lapSeconds = elapsed - racer.lapStartTime;
        const lapMs = Math.max(1, Math.round(lapSeconds * 1000));
        racer.lapTimes.push(lapMs);
        racer.lastLapMs = lapMs;
        racer.bestLapMs = racer.bestLapMs == null ? lapMs : Math.min(racer.bestLapMs, lapMs);
        racer.lapStartTime = elapsed;
        racer.passedHalf = false;
        racer.lap += 1;

        if (racer.lap >= totalLaps) {
          racer.finished = true;
          racer.finishTime = elapsed;
          racer.progress = totalLaps * this.length;
        }
      }

      if (!racer.finished) {
        racer.progress = racer.startedLap ? racer.lap * this.length + racer.s : racer.s - this.length;
      }
    }

    return {
      s: racer.s,
      progress: racer.progress,
      lap: racer.lap,
      startedLap: racer.startedLap,
      passedHalf: racer.passedHalf,
      finished: racer.finished,
      finishTime: racer.finishTime,
      lapStartTime: racer.lapStartTime,
      bestLapMs: racer.bestLapMs,
      lastLapMs: racer.lastLapMs,
      lapTimesCount: racer.lapTimes.length,
    };
  }
}

export function createSplineWorldQuery(track: Track): WorldQuery {
  return new SplineWorldQuery(track);
}

/** Returns a cached `WorldQuery` for a `Track`, or returns an existing `WorldQuery` as-is. */
export function asWorldQuery(trackOrWorld: WorldLike): WorldQuery {
  if (isWorldQuery(trackOrWorld)) return trackOrWorld;
  const cached = SPLINE_QUERY_CACHE.get(trackOrWorld);
  if (cached) return cached;
  const query = new SplineWorldQuery(trackOrWorld);
  SPLINE_QUERY_CACHE.set(trackOrWorld, query);
  return query;
}
