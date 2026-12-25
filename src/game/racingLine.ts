import type { CarSpec, TrackId } from './types';
import { clamp, mod } from './utils';
import { CAR_RADIUS, lateralGripAt } from './physics';
import { tireGripMultiplier, type TireSpec } from './data/tires';
import { asWorldQuery } from './world/splineWorldQuery';
import type { WorldLike } from './world/worldQuery';

export type DrivingLineMode = 'off' | 'brake' | 'full';
export type RacingLineColor = 'green' | 'yellow' | 'red';

export interface OptimalLineSample {
  /** Arc length along the track centreline */
  centerS: number;
  /** Arc length along the optimal racing line */
  s: number;
  /** World X/Y of the optimal line */
  x: number;
  y: number;
  /** Unit tangent along the optimal line */
  tx: number;
  ty: number;
  /** Unit normal (right-hand perpendicular to tangent, matching track nx/ny convention) */
  nx: number;
  ny: number;
  /** Signed curvature of the optimal line (1 / world units) */
  kappaLine: number;
  /** Signed curvature of the centreline at this station */
  kappaCenter: number;
  /** Half road width at this station */
  halfWidth: number;
  /** Lateral offset from the centreline along centreline normal */
  d: number;
  /** Whether this sample lies on a full-road dirt section */
  isDirt: boolean;
  /** Puddle intensity at the optimal line position (0..1) */
  puddleAtDry: number;
}

export interface CornerSummary {
  startS: number;
  endS: number;
  apexCenterS: number;
  /** Turn direction (+1 or -1 matching curvature sign) */
  turnSign: number;
  maxCenterKappa: number;
  maxLineKappa: number;
  entryOffset: number;
  apexOffset: number;
  exitOffset: number;
  onDirt?: boolean;
}

export interface OptimalRacingLine {
  trackId: TrackId;
  /** Open (sprint) road: the line does not wrap from its last sample back to its first */
  open?: boolean;
  /** Total arc length of the optimal racing line */
  length: number;
  /** Total arc length of the track centreline */
  centerLength: number;
  /** Mean spacing between samples along the centreline */
  step: number;
  /** Margin from road edge kept clear for the car */
  margin: number;
  samples: OptimalLineSample[];
  corners: CornerSummary[];
}

export interface TargetSpeedProfile {
  vTarget: Float32Array;
  aBrake: number;
  aAccel: number;
  vTop: number;
}

const LINE_CACHE = new Map<TrackId, OptimalRacingLine>();

/** Margin from the road edge: car half-width + 0.5 * car width = 2 * CAR_RADIUS. */
export const RACING_LINE_MARGIN = CAR_RADIUS + 0.5 * (CAR_RADIUS * 2);

function signedMengerCurvature(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const bcx = cx - bx;
  const bcy = cy - by;
  const acx = cx - ax;
  const acy = cy - ay;
  const cross = abx * bcy - aby * bcx;
  const denom = Math.hypot(abx, aby) * Math.hypot(bcx, bcy) * Math.hypot(acx, acy);
  if (denom < 1e-6) return 0;
  return (2 * cross) / denom;
}

/**
 * Computes (without caching) the minimum-curvature, surface-aware optimal racing line for a track.
 * Pure TS — independent of Three.js and car stats.
 */
export function computeOptimalRacingLine(trackOrWorld: WorldLike): OptimalRacingLine {
  const world = asWorldQuery(trackOrWorld);
  const track = world.track;
  const targetSpacing = 1.8;
  const open = world.sprint;
  const n = Math.max(240, Math.round(world.length / targetSpacing));
  const ds = world.length / n;
  const halfW = world.width * 0.5;
  const margin = Math.min(RACING_LINE_MARGIN, halfW * 0.45);
  const maxD = Math.max(1, halfW - margin);

  // circuits wrap round the lap seam; open (sprint) roads clamp at both ends
  const wrap = (k: number): number => (open ? Math.min(n - 1, Math.max(0, k)) : ((k % n) + n) % n);
  const cx = new Float64Array(n);
  const cy = new Float64Array(n);
  const cnx = new Float64Array(n);
  const cny = new Float64Array(n);
  const centerS = new Float64Array(n);
  const isDirt = new Uint8Array(n);

  for (let i = 0; i < n; i += 1) {
    const s = i * ds;
    centerS[i] = s;
    const pt = world.sampleAtDistance(s);
    cx[i] = pt.x;
    cy[i] = pt.y;
    cnx[i] = pt.nx;
    cny[i] = pt.ny;
    const surf = world.hasSurfaces ? world.surfaceAtDistance(s, 0, 0.5) : null;
    if (surf && surf.dirt > 0.35) {
      isDirt[i] = 1;
    }
  }

  // Smooth centreline curvature over a ~18-unit chord (car-length scale) so spline discretization does not add noise
  const kStep = Math.max(4, Math.round(18 / ds));
  const kappaCenter = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const im = wrap(i - kStep);
    const ip = wrap(i + kStep);
    kappaCenter[i] = signedMengerCurvature(cx[im], cy[im], cx[i], cy[i], cx[ip], cy[ip]);
  }

  // Precompute puddle avoidance intervals per sample
  const puddleZones = (track.surfaces ?? []).filter((z) => z.kind === 'puddle');
  const d = new Float64Array(n);
  const dNext = new Float64Array(n);

  // Peak centreline curvature near each sample (chord smoothing underestimates
  // tight-hairpin peaks, so apex limits use the windowed maximum).
  const kappaPeak = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let peak = 0;
    for (let j = i - kStep; j <= i + kStep; j += 1) {
      peak = Math.max(peak, Math.abs(kappaCenter[wrap(j)]));
    }
    kappaPeak[i] = peak;
  }
  const clampCusp = (i: number, val: number): number => {
    // Inside-apex offset must stay below the corner radius, otherwise the
    // line folds across the turn centre and gains a curvature spike.
    const k = kappaPeak[i];
    const limit = k > 1e-4 ? Math.min(maxD, 0.55 / k) : maxD;
    return clamp(val, -limit, limit);
  };

  const clampWithSurfaces = (i: number, val: number): number => {
    let clamped = clampCusp(i, val);
    if (isDirt[i]) {
      // Full-road dirt section: keep line centred
      clamped *= 0.85;
    }
    if (puddleZones.length > 0) {
      const s = centerS[i];
      for (const zone of puddleZones) {
        const rel = mod(s - zone.start, track.length);
        if (rel > zone.length) continue;
        const pMin = zone.lateral - zone.halfWidth - CAR_RADIUS * 0.7;
        const pMax = zone.lateral + zone.halfWidth + CAR_RADIUS * 0.7;
        if (clamped > pMin && clamped < pMax) {
          // Pick whichever side of the puddle stays inside the road with more room
          const leftRoom = pMin - -maxD;
          const rightRoom = maxD - pMax;
          if (leftRoom >= 0 && (rightRoom < 0 || Math.abs(clamped - pMin) <= Math.abs(clamped - pMax))) {
            clamped = pMin;
          } else if (rightRoom >= 0) {
            clamped = pMax;
          }
        }
      }
    }
    return clamp(clamped, -maxD, maxD);
  };

  // Coarse-to-fine minimum-curvature relaxation (converges rapidly across long corners & chicanes)
  const maxSlope = 1.15 * ds;
  const stages: Array<{ span: number; iters: number; omega: number }> = [
    { span: 20, iters: 50, omega: 0.5 },
    { span: 10, iters: 50, omega: 0.45 },
    { span: 5, iters: 40, omega: 0.4 },
    { span: 1, iters: 40, omega: 0.35 },
  ];
  for (const stage of stages) {
    const sp = stage.span;
    for (let iter = 0; iter < stage.iters; iter += 1) {
      for (let i = 0; i < n; i += 1) {
        const i1 = wrap(i - sp);
        const i2 = wrap(i + sp);
        const j1 = wrap(i - sp * 2);
        const j2 = wrap(i + sp * 2);

        const p1x = cx[i1] + cnx[i1] * d[i1];
        const p1y = cy[i1] + cny[i1] * d[i1];
        const p2x = cx[i2] + cnx[i2] * d[i2];
        const p2y = cy[i2] + cny[i2] * d[i2];
        const midX = 0.5 * (p1x + p2x);
        const midY = 0.5 * (p1y + p2y);
        const dChord = (midX - cx[i]) * cnx[i] + (midY - cy[i]) * cny[i];
        const dAvg = 0.5 * (d[i1] + d[i2]);
        const target = 0.94 * dChord + 0.06 * dAvg;
        let val = d[i] + stage.omega * (target - d[i]);
        if (isDirt[i]) val *= 0.72;
        dNext[i] = clampWithSurfaces(i, val);
      }

      for (let i = 0; i < n; i += 1) {
        const prev = dNext[wrap(i - 1)];
        d[i] = clampWithSurfaces(i, clamp(dNext[i], prev - maxSlope, prev + maxSlope));
      }
    }
  }

  // Short blend at the start grid so the line begins from s=0 (d=0) and merges smoothly within ~40 units
  const blendFwd = Math.min(45, track.length * 0.05);
  const blendBack = Math.min(45, track.length * 0.05);
  for (let i = 0; i < n; i += 1) {
    const s = centerS[i];
    if (s < blendFwd) {
      const t = s / blendFwd;
      const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
      d[i] *= w * w;
    } else if (s > track.length - blendBack) {
      const t = (track.length - s) / blendBack;
      const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
      d[i] *= w * w;
    }
  }

  // Final periodic smoothing pass (zero kinks, smooth loop seam; keep d[0] anchored at 0)
  for (let pass = 0; pass < 80; pass += 1) {
    for (let i = 0; i < n; i += 1) {
      if (i === 0) {
        dNext[i] = 0;
        continue;
      }
      const im = wrap(i - 1);
      const ip = wrap(i + 1);
      dNext[i] = clampCusp(i, 0.25 * d[im] + 0.5 * d[i] + 0.25 * d[ip]);
    }
    for (let i = 0; i < n; i += 1) d[i] = dNext[i];
  }

  // Build final positions and smooth d(s) without decoupled coordinate-descent ripples
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let pass = 0; pass < 80; pass += 1) {
    for (let i = 1; i < n; i += 1) {
      if (centerS[i] < blendFwd || centerS[i] > track.length - blendBack) {
        dNext[i] = d[i];
        continue;
      }
      const im = wrap(i - 1);
      const ip = wrap(i + 1);
      dNext[i] = clampCusp(i, 0.25 * d[im] + 0.5 * d[i] + 0.25 * d[ip]);
    }
    for (let i = 1; i < n; i += 1) {
      d[i] = dNext[i];
    }
  }
  for (let i = 0; i < n; i += 1) {
    px[i] = cx[i] + cnx[i] * d[i];
    py[i] = cy[i] + cny[i] * d[i];
  }

  const lineS = new Float64Array(n);
  let totalLineLength = 0;
  for (let i = 1; i < n; i += 1) {
    totalLineLength += Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1]);
    lineS[i] = totalLineLength;
  }
  if (!open) totalLineLength += Math.hypot(px[0] - px[n - 1], py[0] - py[n - 1]);

  const samples: OptimalLineSample[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const im = wrap(i - 1);
    const ip = wrap(i + 1);
    const dx = px[ip] - px[im];
    const dy = py[ip] - py[im];
    const mag = Math.hypot(dx, dy) || 1;
    const tx = dx / mag;
    const ty = dy / mag;
    const nx = -ty;
    const ny = tx;

    const km = wrap(i - kStep);
    const kp = wrap(i + kStep);
    const kappaLine = signedMengerCurvature(px[km], py[km], px[i], py[i], px[kp], py[kp]);
    const surf = world.hasSurfaces ? world.surfaceAtDistance(centerS[i], d[i], 0.5) : null;

    samples[i] = {
      centerS: centerS[i],
      s: lineS[i],
      x: px[i],
      y: py[i],
      tx,
      ty,
      nx,
      ny,
      kappaLine,
      kappaCenter: kappaCenter[i],
      halfWidth: halfW,
      d: d[i],
      isDirt: isDirt[i] === 1,
      puddleAtDry: surf?.puddle ?? 0,
    };
  }

  const corners = detectCorners(samples, track.length, ds);

  return {
    trackId: track.id,
    open,
    length: totalLineLength,
    centerLength: track.length,
    step: ds,
    margin,
    samples,
    corners,
  };
}

function detectCorners(samples: OptimalLineSample[], trackLength: number, ds: number): CornerSummary[] {
  const n = samples.length;
  const thresh = 0.0025;
  const corners: CornerSummary[] = [];

  let i = 0;
  while (i < n) {
    if (Math.abs(samples[i].kappaCenter) < thresh) {
      i += 1;
      continue;
    }
    const sign = Math.sign(samples[i].kappaCenter);
    const startIdx = i;
    let maxCenterKappa = 0;
    let maxLineKappa = 0;
    let apexIdx = i;
    let lineApexIdx = i;
    let bestInside = -Infinity;
    while (i < n && Math.sign(samples[i].kappaCenter) === sign && Math.abs(samples[i].kappaCenter) >= thresh * 0.7) {
      const kc = Math.abs(samples[i].kappaCenter);
      const kl = Math.abs(samples[i].kappaLine);
      const inside = samples[i].d * sign;
      if (kc > maxCenterKappa) {
        maxCenterKappa = kc;
        apexIdx = i;
      }
      if (inside > bestInside) {
        bestInside = inside;
        lineApexIdx = i;
      }
      if (kl > maxLineKappa) maxLineKappa = kl;
      i += 1;
    }
    const endIdx = i - 1;
    if ((endIdx - startIdx + 1) * ds < 18) continue;

    const entryLead = Math.round(28 / ds);
    const entryIdx = (startIdx - entryLead + n) % n;
    const exitIdx = (endIdx + entryLead) % n;
    corners.push({
      startS: samples[startIdx].centerS,
      endS: samples[endIdx].centerS,
      apexCenterS: samples[apexIdx].centerS,
      turnSign: sign,
      maxCenterKappa,
      maxLineKappa,
      entryOffset: samples[entryIdx].d,
      apexOffset: samples[lineApexIdx].d,
      exitOffset: samples[exitIdx].d,
      onDirt: samples[lineApexIdx].isDirt,
    });
  }

  // Merge wrap-around corner if first & last touch
  if (corners.length >= 2) {
    const first = corners[0];
    const last = corners[corners.length - 1];
    if (first.startS < ds * 2 && trackLength - last.endS < ds * 2 && first.turnSign === last.turnSign) {
      last.endS = first.endS;
      last.maxCenterKappa = Math.max(last.maxCenterKappa, first.maxCenterKappa);
      last.maxLineKappa = Math.max(last.maxLineKappa, first.maxLineKappa);
      last.exitOffset = first.exitOffset;
      corners.shift();
    }
  }
  return corners;
}

/** Returns the cached optimal racing line for a track (computed once per track). */
export function getOptimalRacingLine(trackOrWorld: WorldLike): OptimalRacingLine {
  const world = asWorldQuery(trackOrWorld);
  const cached = LINE_CACHE.get(world.track.id);
  if (cached) return cached;
  const computed = computeOptimalRacingLine(world);
  LINE_CACHE.set(world.track.id, computed);
  return computed;
}

/**
 * Computes the physically reachable target speed profile along the optimal racing line
 * using the exact physics grip, acceleration, braking, tyre, and weather constants.
 */
export function computeTargetSpeedProfile(
  line: OptimalRacingLine,
  spec: CarSpec,
  tire: TireSpec,
  wetness: number,
): TargetSpeedProfile {
  const n = line.samples.length;
  const w = clamp(wetness, 0, 1);
  const gripMul = tireGripMultiplier(tire, w);
  const wetFactor = 1 - tire.wetLoss * w;
  const vTop = spec.stats.topSpeed * tire.topSpeed;
  // Same braking deceleration formula as physics.ts (full brake, no throttle)
  const aBrake = 210 * (0.55 + 0.45 * gripMul);
  // Effective forward acceleration accounting for the power curve & wet wheelspin
  const aAccel = spec.stats.acceleration * 0.72 * (0.8 + 0.2 * wetFactor);

  const vTarget = new Float32Array(n);
  const safety = 0.92;
  const dirtPenalty = clamp(tire.offroadPenalty, 0.45, 1.25);
  const dirtMud = 1 + w * 0.65;
  const wetRelative = tire.wetLoss / 0.3;

  for (let i = 0; i < n; i += 1) {
    const s = line.samples[i];
    const dirtGrip = s.isDirt ? 1 - 0.27 * dirtPenalty * dirtMud : 1;
    const puddleGrip = s.puddleAtDry > 0 ? 1 - s.puddleAtDry * 0.34 * (0.35 + 0.65 * wetRelative) : 1;
    const effGrip = gripMul * dirtGrip * puddleGrip;
    const aLat = lateralGripAt(spec, spec.stats.topSpeed * 0.65) * effGrip * safety;
    const k = Math.max(Math.abs(s.kappaLine), 1e-5);
    const localTop = s.isDirt ? vTop * (1 - 0.16 * dirtPenalty) : vTop;
    vTarget[i] = Math.min(localTop, Math.sqrt(aLat / k));
  }

  // Forward acceleration pass (twice around the closed loop)
  const openLine = Boolean(line.open);
  if (openLine) vTarget[0] = Math.min(vTarget[0], 30); // standing start
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < n; i += 1) {
      if (openLine && i === 0) continue;
      const prev = (i - 1 + n) % n;
      const ds = mod(line.samples[i].s - line.samples[prev].s, line.length) || line.step;
      const vReach = Math.sqrt(vTarget[prev] * vTarget[prev] + 2 * aAccel * ds);
      if (vReach < vTarget[i]) vTarget[i] = vReach;
    }
  }

  // Backward braking pass (twice around the closed loop)
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = n - 1; i >= 0; i -= 1) {
      if (openLine && i === n - 1) continue;
      const next = (i + 1) % n;
      const ds = mod(line.samples[next].s - line.samples[i].s, line.length) || line.step;
      const vSafe = Math.sqrt(vTarget[next] * vTarget[next] + 2 * aBrake * ds);
      if (vSafe < vTarget[i]) vTarget[i] = vSafe;
    }
  }

  return { vTarget, aBrake, aAccel, vTop };
}

/**
 * Pure color classification matching the Forza racing-line shader:
 * ratio = playerSpeed^2 / (targetSpeed^2 + 2 * aBrake * distanceAhead)
 * > 1.0 -> red (brake), 0.8..1.0 -> yellow (lift), < 0.8 -> green (throttle).
 */
export function evaluateRacingLineColor(
  playerSpeed: number,
  targetSpeed: number,
  brakeDecel: number,
  distanceAhead: number,
): RacingLineColor {
  const req2 = targetSpeed * targetSpeed + 2 * brakeDecel * Math.max(0, distanceAhead);
  const ratio = (playerSpeed * playerSpeed) / Math.max(1, req2);
  if (ratio > 1.0) return 'red';
  if (ratio >= 0.8) return 'yellow';
  return 'green';
}

/**
 * Projects (x, y) onto the optimal racing line using a local search around `hintIndex`
 * (O(1) per frame) with automatic fallback to global search if far from hint.
 */
export function projectOntoOptimalLine(
  line: OptimalRacingLine,
  x: number,
  y: number,
  hintIndex: number,
  searchRadius = 120,
): { index: number; s: number; distance: number; tx: number; ty: number } {
  const samples = line.samples;
  const n = samples.length;
  const open = Boolean(line.open);
  const at = (k: number): number => (open ? Math.min(n - 1, Math.max(0, k)) : ((k % n) + n) % n);
  let bestIdx = at(hintIndex);
  let bestDist2 = Number.POSITIVE_INFINITY;

  const span = Math.min(n, searchRadius * 2 + 1);
  for (let offset = -searchRadius; offset <= searchRadius && offset < span; offset += 1) {
    const idx = at(bestIdx + offset);
    const dx = x - samples[idx].x;
    const dy = y - samples[idx].y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      bestIdx = idx;
    }
  }

  // Fallback global search if very far off the hint (e.g. teleport / respawn / lap reset)
  if (bestDist2 > 140 * 140) {
    for (let i = 0; i < n; i += 1) {
      const dx = x - samples[i].x;
      const dy = y - samples[i].y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDist2) {
        bestDist2 = d2;
        bestIdx = i;
      }
    }
  }

  const cur = samples[bestIdx];
  const next = samples[at(bestIdx + 1)];
  const segX = next.x - cur.x;
  const segY = next.y - cur.y;
  const segLen2 = segX * segX + segY * segY || 1;
  const t = clamp(((x - cur.x) * segX + (y - cur.y) * segY) / segLen2, 0, 1);
  const px = cur.x + segX * t;
  const py = cur.y + segY * t;
  const segLen = Math.sqrt(segLen2);

  return {
    index: bestIdx,
    s: open ? cur.s + t * segLen : mod(cur.s + t * segLen, line.length),
    distance: Math.hypot(x - px, y - py),
    tx: cur.tx,
    ty: cur.ty,
  };
}
