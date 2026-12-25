import type { SurfaceKind, SurfaceZone, Track, TrackId, TrackRegionMeta, TrackSample, TrackTheme } from '../types';
import { clamp, mod } from '../utils';

interface Vec2 {
  x: number;
  y: number;
}

export interface TrackControlPoint {
  x: number;
  y: number;
  /** Optional road elevation in world units (default 0). */
  z?: number;
  /** True when this segment rides an elevated bridge/overpass deck. */
  deck?: boolean;
  /** True when this segment passes inside a tunnel. */
  tunnel?: boolean;
  /** True when outer barrier walls are omitted (unguarded bridge/cliff edge). */
  openEdge?: boolean;
}

export interface TrackHit {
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

export interface TrackPoint {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  index: number;
}

export interface BuildTrackOptions {
  id: TrackId;
  name: string;
  subtitle: string;
  theme?: TrackTheme;
  worldWidth: number;
  worldHeight: number;
  width: number;
  shoulder: number;
  points: TrackControlPoint[];
  /** Circuits only (sprint tracks start at `sprint.runway`) */
  startPoint?: Vec2;
  /** Circuits only */
  startHeading?: number;
  /**
   * Makes the track a point-to-point sprint: `points` is an OPEN line (the last point does not join the first).
   * `runway` = road length behind the start line (where the grid sits), `runout` = road left after the finish line.
   */
  sprint?: { runway: number; runout: number };
  gridSlots: { distance: number; lateral: number }[];
  boostPadFractions: { fraction: number; lateral: number; length: number }[];
  /** Boost pads placed by world position (resolved to the nearest point of the road) */
  boostPadAnchors?: { x: number; y: number; lateral: number; length: number }[];
  /**
   * Dirt sections and puddles, placed by world position: `from`/`to` are points on (or next to) the road,
   * in driving direction. Puddles use the middle of the range as their centre.
   */
  surfaces?: {
    kind: SurfaceKind;
    from: Vec2;
    to: Vec2;
    lateral?: number;
    halfWidth?: number;
  }[];
  attract: { fraction: number; offsetX: number; offsetY: number };
  light?: { color: string; alpha: number } | null;
  /** Optional AI lookahead scale data (default 1 = legacy behavior). */
  aiLookaheadScale?: number;
  /** Optional modular region & connector metadata for future Open-World stitching. */
  region?: TrackRegionMeta;
}

function catmullRomScalar(v0: number, v1: number, v2: number, v3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * v1 +
      (-v0 + v2) * t +
      (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
      (-v0 + 3 * v1 - 3 * v2 + v3) * t3)
  );
}

function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function pointDistance(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function buildSprintTrack(options: BuildTrackOptions): Track {
  const points = options.points;
  const sprint = options.sprint as { runway: number; runout: number };
  const stepsPerSegment = 40;
  const raw: TrackControlPoint[] = [];
  const last = points.length - 1;
  for (let i = 0; i < last; i += 1) {
    // open spline: the first / last point are repeated so the road does not curl at its ends
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(last, i + 2)];
    for (let step = 0; step < stepsPerSegment; step += 1) {
      const t = step / stepsPerSegment;
      const xy = catmullRom(p0, p1, p2, p3, t);
      raw.push({ ...xy, z: catmullRomScalar(p0.z ?? 0, p1.z ?? 0, p2.z ?? 0, p3.z ?? 0, t) });
    }
  }
  raw.push(points[last]);

  const rawDistances: number[] = [0];
  for (let i = 1; i < raw.length; i += 1) {
    rawDistances.push(rawDistances[i - 1] + pointDistance(raw[i - 1], raw[i]));
  }
  const total = rawDistances[raw.length - 1];
  const count = Math.max(160, Math.round(total / 4) + 1);
  const uniformStep = total / (count - 1);
  const ordered: TrackControlPoint[] = [];
  let segment = 0;
  for (let i = 0; i < count; i += 1) {
    const target = i * uniformStep;
    while (segment < raw.length - 2 && rawDistances[segment + 1] < target) segment += 1;
    const startDistance = rawDistances[segment];
    const endDistance = rawDistances[segment + 1];
    const t = endDistance === startDistance ? 0 : Math.min(1, (target - startDistance) / (endDistance - startDistance));
    const a = raw[segment];
    const b = raw[segment + 1];
    ordered.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t,
    });
  }

  const samples: TrackSample[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const previous = ordered[Math.max(0, i - 1)];
    const next = ordered[Math.min(ordered.length - 1, i + 1)];
    const txRaw = next.x - previous.x;
    const tyRaw = next.y - previous.y;
    const magnitude = Math.hypot(txRaw, tyRaw) || 1;
    const tx = txRaw / magnitude;
    const ty = tyRaw / magnitude;
    samples.push({ x: ordered[i].x, y: ordered[i].y, z: ordered[i].z, tx, ty, nx: -ty, ny: tx, dist: i * uniformStep });
  }

  // NOTE: `length` is samples.length * step (like circuits) so `length / samples.length` stays the sample step everywhere.
  // The last real sample sits at (samples.length - 1) * step; sampleAtDistance / nearestOnTrack never wrap on sprint tracks.
  const length = samples.length * uniformStep;
  const roadEnd = (samples.length - 1) * uniformStep;
  const startS = sprint.runway;
  const finishS = Math.max(startS + 100, roadEnd - sprint.runout);
  const distanceOf = (point: Vec2): number => {
    let best = Number.POSITIVE_INFINITY;
    let bestDist = 0;
    for (const sample of samples) {
      const d = (sample.x - point.x) ** 2 + (sample.y - point.y) ** 2;
      if (d < best) {
        best = d;
        bestDist = sample.dist;
      }
    }
    return bestDist;
  };
  const surfaces: SurfaceZone[] = (options.surfaces ?? []).map((zone) => {
    const a = distanceOf(zone.from);
    const b = distanceOf(zone.to);
    return {
      kind: zone.kind,
      start: Math.min(a, b),
      length: Math.max(8, Math.abs(b - a)),
      lateral: zone.lateral ?? 0,
      halfWidth: zone.halfWidth ?? options.width / 2 + options.shoulder,
    };
  });
  const startIndex = Math.min(samples.length - 1, Math.round(startS / uniformStep));
  const startSample = samples[startIndex];
  return {
    id: options.id,
    theme: options.theme ?? 'mountain',
    name: options.name,
    subtitle: options.subtitle,
    width: options.width,
    shoulder: options.shoulder,
    worldWidth: options.worldWidth,
    worldHeight: options.worldHeight,
    samples,
    length,
    sprint: true,
    startS,
    finishS,
    startPoint: { x: startSample.x, y: startSample.y },
    startHeading: Math.atan2(startSample.ty, startSample.tx),
    boostPads: [
      ...options.boostPadFractions.map((pad) => ({
        distance: startS + pad.fraction * (finishS - startS),
        lateral: pad.lateral,
        length: pad.length,
      })),
      ...(options.boostPadAnchors ?? []).map((pad) => ({
        distance: distanceOf(pad),
        lateral: pad.lateral,
        length: pad.length,
      })),
    ],
    ...(surfaces.length > 0 ? { surfaces } : {}),
    ...(options.aiLookaheadScale !== undefined ? { aiLookaheadScale: options.aiLookaheadScale } : {}),
    ...(options.region ? { region: options.region } : {}),
    gridSlots: options.gridSlots,
    attract: options.attract,
    light: options.light ?? null,
  };
}

/** Furthest distance a position on the road can have (open tracks stop here, circuits wrap) */
export function roadEndDistance(track: Track): number {
  return track.sprint ? track.length - track.length / track.samples.length : track.length;
}

export function buildTrack(options: BuildTrackOptions): Track {
  if (options.sprint) return buildSprintTrack(options);
  const points = options.points;
  const startPoint = options.startPoint as Vec2;
  const startHeading = options.startHeading as number;
  const has3D = points.some((p) => (p.z ?? 0) !== 0 || p.deck || p.tunnel || p.openEdge);
  const stepsPerSegment = 72;
  const raw: TrackControlPoint[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const p0 = points[(i - 1 + points.length) % points.length];
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    const p3 = points[(i + 2) % points.length];
    for (let step = 0; step < stepsPerSegment; step += 1) {
      const t = step / stepsPerSegment;
      const xy = catmullRom(p0, p1, p2, p3, t);
      if (!has3D) {
        raw.push(xy);
      } else {
        const z = catmullRomScalar(p0.z ?? 0, p1.z ?? 0, p2.z ?? 0, p3.z ?? 0, t);
        const ref = t < 0.5 ? p1 : p2;
        raw.push({
          x: xy.x,
          y: xy.y,
          z,
          deck: Boolean(p1.deck && p2.deck) || Boolean(ref.deck),
          tunnel: Boolean(p1.tunnel && p2.tunnel) || Boolean(ref.tunnel),
          openEdge: Boolean(p1.openEdge && p2.openEdge) || Boolean(ref.openEdge),
        });
      }
    }
  }

  const rawDistances: number[] = [0];
  for (let i = 1; i <= raw.length; i += 1) {
    const previous = raw[i - 1];
    const current = raw[i % raw.length];
    rawDistances.push(rawDistances[i - 1] + pointDistance(previous, current));
  }
  const totalLength = rawDistances[raw.length];
  const spacing = 4;
  const sampleCount = Math.max(160, Math.round(totalLength / spacing));
  const uniformStep = totalLength / sampleCount;
  const resampled: TrackControlPoint[] = [];

  let segment = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const target = i * uniformStep;
    while (segment < raw.length - 1 && rawDistances[segment + 1] < target) segment += 1;
    const startDistance = rawDistances[segment];
    const endDistance = rawDistances[segment + 1];
    const t = endDistance === startDistance ? 0 : (target - startDistance) / (endDistance - startDistance);
    const a = raw[segment];
    const b = raw[(segment + 1) % raw.length];
    if (!has3D) {
      resampled.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    } else {
      const ref = t < 0.5 ? a : b;
      resampled.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t,
        deck: ref.deck,
        tunnel: ref.tunnel,
        openEdge: ref.openEdge,
      });
    }
  }

  let startIndex = 0;
  let closest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < resampled.length; i += 1) {
    const d = pointDistance(resampled[i], startPoint);
    if (d < closest) {
      closest = d;
      startIndex = i;
    }
  }

  let ordered = [...resampled.slice(startIndex), ...resampled.slice(0, startIndex)];
  const headingA = ordered[0];
  const headingB = ordered[1];
  const rawHeading = Math.atan2(headingB.y - headingA.y, headingB.x - headingA.x);
  const wantsReverse =
    Math.cos(rawHeading - startHeading) < 0;
  if (wantsReverse) ordered = [ordered[0], ...ordered.slice(1).reverse()];

  const samples: TrackSample[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const previous = ordered[(i - 1 + ordered.length) % ordered.length];
    const next = ordered[(i + 1) % ordered.length];
    const txRaw = next.x - previous.x;
    const tyRaw = next.y - previous.y;
    const magnitude = Math.hypot(txRaw, tyRaw) || 1;
    const tx = txRaw / magnitude;
    const ty = tyRaw / magnitude;
    const pt = ordered[i];
    samples.push({
      x: pt.x,
      y: pt.y,
      ...(has3D ? { z: pt.z ?? 0 } : {}),
      ...(pt.deck ? { deck: true } : {}),
      ...(pt.tunnel ? { tunnel: true } : {}),
      ...(pt.openEdge ? { openEdge: true } : {}),
      tx,
      ty,
      nx: -ty,
      ny: tx,
      dist: i * uniformStep,
    });
  }

  const length = samples.length * uniformStep;
  const distanceOf = (point: Vec2): number => {
    let best = Number.POSITIVE_INFINITY;
    let bestDist = 0;
    for (const sample of samples) {
      const d = (sample.x - point.x) ** 2 + (sample.y - point.y) ** 2;
      if (d < best) {
        best = d;
        bestDist = sample.dist;
      }
    }
    return bestDist;
  };
  const surfaces: SurfaceZone[] = (options.surfaces ?? []).map((zone) => {
    const a = distanceOf(zone.from);
    const b = distanceOf(zone.to);
    return {
      kind: zone.kind,
      start: a,
      length: Math.max(8, mod(b - a, length)),
      lateral: zone.lateral ?? 0,
      halfWidth: zone.halfWidth ?? options.width / 2 + options.shoulder,
    };
  });
  const track: Track = {
    id: options.id,
    theme: options.theme ?? 'mountain',
    name: options.name,
    subtitle: options.subtitle,
    width: options.width,
    shoulder: options.shoulder,
    worldWidth: options.worldWidth,
    worldHeight: options.worldHeight,
    samples,
    length,
    startPoint: { x: samples[0].x, y: samples[0].y },
    startHeading: Math.atan2(samples[0].ty, samples[0].tx),
    boostPads: [
      ...options.boostPadFractions.map((pad) => ({
        distance: pad.fraction * length,
        lateral: pad.lateral,
        length: pad.length,
      })),
      ...(options.boostPadAnchors ?? []).map((pad) => ({
        distance: distanceOf(pad),
        lateral: pad.lateral,
        length: pad.length,
      })),
    ],
    ...(surfaces.length > 0 ? { surfaces } : {}),
    ...(options.aiLookaheadScale !== undefined ? { aiLookaheadScale: options.aiLookaheadScale } : {}),
    ...(options.region ? { region: options.region } : {}),
    gridSlots: options.gridSlots,
    attract: options.attract,
    light: options.light ?? null,
  };

  return track;
}

export function sampleAtDistance(track: Track, distance: number): TrackPoint {
  const step = track.length / track.samples.length;
  if (track.sprint) {
    // open road: no wrapping. Before the first / after the last sample the road is extended straight along its end tangent
    const count = track.samples.length;
    const maxS = (count - 1) * step;
    if (distance <= 0 || distance >= maxS) {
      const end = distance <= 0 ? track.samples[0] : track.samples[count - 1];
      const extra = distance <= 0 ? distance : distance - maxS;
      return {
        x: end.x + end.tx * extra,
        y: end.y + end.ty * extra,
        tx: end.tx,
        ty: end.ty,
        nx: end.nx,
        ny: end.ny,
        index: distance <= 0 ? 0 : count - 1,
      };
    }
    const index = Math.min(count - 2, Math.floor(distance / step));
    const current = track.samples[index];
    const next = track.samples[index + 1];
    const local = (distance - current.dist) / step;
    const txRaw = current.tx + (next.tx - current.tx) * local;
    const tyRaw = current.ty + (next.ty - current.ty) * local;
    const magnitude = Math.hypot(txRaw, tyRaw) || 1;
    return {
      x: current.x + (next.x - current.x) * local,
      y: current.y + (next.y - current.y) * local,
      tx: txRaw / magnitude,
      ty: tyRaw / magnitude,
      nx: -tyRaw / magnitude,
      ny: txRaw / magnitude,
      index,
    };
  }
  const s = mod(distance, track.length);
  const index = Math.floor(s / step) % track.samples.length;
  const nextIndex = (index + 1) % track.samples.length;
  const current = track.samples[index];
  const next = track.samples[nextIndex];
  const local = (s - current.dist) / step;
  const txRaw = current.tx + (next.tx - current.tx) * local;
  const tyRaw = current.ty + (next.ty - current.ty) * local;
  const magnitude = Math.hypot(txRaw, tyRaw) || 1;
  const tx = txRaw / magnitude;
  const ty = tyRaw / magnitude;
  return {
    x: current.x + (next.x - current.x) * local,
    y: current.y + (next.y - current.y) * local,
    tx,
    ty,
    nx: -ty,
    ny: tx,
    index,
  };
}

export function pointAtDistance(track: Track, distance: number, lateral = 0): Vec2 {
  const point = sampleAtDistance(track, distance);
  return { x: point.x + point.nx * lateral, y: point.y + point.ny * lateral };
}

// ---------------------------------------------------------------------------
// Spatial index: nearest sample lookup without scanning every sample (long tracks have thousands of them)
// ---------------------------------------------------------------------------

interface SampleGrid {
  minX: number;
  minY: number;
  cell: number;
  cols: number;
  rows: number;
  cells: number[][];
}

const GRID_CELL = 128;
const sampleGrids = new WeakMap<Track, SampleGrid>();

function getSampleGrid(track: Track): SampleGrid {
  const cached = sampleGrids.get(track);
  if (cached && cached.cells.length > 0) return cached;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const sample of track.samples) {
    if (sample.x < minX) minX = sample.x;
    if (sample.y < minY) minY = sample.y;
    if (sample.x > maxX) maxX = sample.x;
    if (sample.y > maxY) maxY = sample.y;
  }
  const cols = Math.floor((maxX - minX) / GRID_CELL) + 1;
  const rows = Math.floor((maxY - minY) / GRID_CELL) + 1;
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  track.samples.forEach((sample, index) => {
    const cx = Math.floor((sample.x - minX) / GRID_CELL);
    const cy = Math.floor((sample.y - minY) / GRID_CELL);
    cells[cy * cols + cx].push(index);
  });
  const grid = { minX, minY, cell: GRID_CELL, cols, rows, cells };
  sampleGrids.set(track, grid);
  return grid;
}

/** Index of the sample closest to (x, y). Same answer as scanning every sample, but only looks at nearby grid cells. */
export function nearestSampleIndex(track: Track, x: number, y: number, zHint?: number): number {
  const grid = getSampleGrid(track);
  const { cell, cols, rows, cells, minX, minY } = grid;
  const cx = Math.floor((x - minX) / cell);
  const cy = Math.floor((y - minY) / cell);
  const outside = Math.max(0, -cx, cx - (cols - 1), -cy, cy - (rows - 1));
  const maxRing = Math.max(cols, rows) + outside;
  const useZ = zHint !== undefined;
  let best = Number.POSITIVE_INFINITY;
  let bestIndex = 0;
  for (let r = 0; r <= maxRing; r += 1) {
    if (best <= (r - 1) * (r - 1) * cell * cell && r > 0) break;
    const y0 = cy - r;
    const y1 = cy + r;
    const x0 = cx - r;
    const x1 = cx + r;
    for (let gy = Math.max(0, y0); gy <= Math.min(rows - 1, y1); gy += 1) {
      const edgeRow = gy === y0 || gy === y1;
      for (let gx = Math.max(0, x0); gx <= Math.min(cols - 1, x1); gx += 1) {
        if (!edgeRow && gx !== x0 && gx !== x1) continue;
        const bucket = cells[gy * cols + gx];
        for (let k = 0; k < bucket.length; k += 1) {
          const i = bucket[k];
          const sample = track.samples[i];
          const dx = x - sample.x;
          const dy = y - sample.y;
          let d = dx * dx + dy * dy;
          if (useZ && sample.z !== undefined) {
            const dz = (sample.z - zHint) * 12;
            d += dz * dz;
          }
          if (d < best || (d === best && i < bestIndex)) {
            best = d;
            bestIndex = i;
          }
        }
      }
    }
  }
  return bestIndex;
}

export function nearestOnTrack(track: Track, x: number, y: number, zHint?: number): TrackHit {
  const bestIndex = nearestSampleIndex(track, x, y, zHint);

  let best: TrackHit | null = null;
  const length = track.samples.length;
  const open = Boolean(track.sprint);
  for (const startIndex of [bestIndex - 1, bestIndex]) {
    // open road: the last sample does not join the first, so there is no segment across the seam
    if (open && (startIndex < 0 || startIndex > length - 2)) continue;
    const a = track.samples[(startIndex + length) % length];
    const b = track.samples[(startIndex + 1) % length];
    const segX = b.x - a.x;
    const segY = b.y - a.y;
    const segLengthSq = segX * segX + segY * segY || 1;
    const t = clamp(((x - a.x) * segX + (y - a.y) * segY) / segLengthSq, 0, 1);
    const px = a.x + segX * t;
    const py = a.y + segY * t;
    const distance = Math.hypot(x - px, y - py);
    if (best == null || distance < best.distance) {
      const segLength = Math.sqrt(segLengthSq);
      const tx = segX / segLength;
      const ty = segY / segLength;
      const nx = -ty;
      const ny = tx;
      const side = (x - px) * nx + (y - py) * ny;
      const sampleStep = track.length / track.samples.length;
      const s = a.dist + t * sampleStep;
      best = {
        s,
        distance,
        side,
        x: px,
        y: py,
        tx,
        ty,
        nx,
        ny,
        index: (startIndex + length) % length,
      };
    }
  }

  return best as TrackHit;
}

/** How much of each special surface is under a point of the road (0..1): `s` along the track, `side` = lateral offset. */
export function surfaceAt(track: Track, s: number, side: number, wetness = 0): { dirt: number; puddle: number } {
  let dirt = 0;
  let puddle = 0;
  const zones = track.surfaces;
  if (!zones) return { dirt, puddle };
  const puddleScale = 0.42 + 0.58 * clamp(wetness, 0, 1);
  for (const zone of zones) {
    const rel = mod(s - zone.start, track.length);
    if (rel > zone.length) continue;
    if (zone.kind === 'dirt') {
      // soft edges so the road does not change grip like a switch
      const edge = clamp(Math.min(rel, zone.length - rel) / 26, 0, 1);
      dirt = Math.max(dirt, edge * edge * (3 - 2 * edge));
    } else {
      const u = (rel - zone.length / 2) / ((zone.length / 2) * puddleScale);
      const v = (side - zone.lateral) / (zone.halfWidth * puddleScale);
      const e = u * u + v * v;
      if (e < 1) puddle = Math.max(puddle, clamp((1 - e) * 2.4, 0, 1));
    }
  }
  return { dirt, puddle };
}

export function curvatureAt(track: Track, distance: number, lookAhead = 48): number {
  const a = sampleAtDistance(track, distance);
  const b = sampleAtDistance(track, distance + lookAhead);
  const angleA = Math.atan2(a.ty, a.tx);
  const angleB = Math.atan2(b.ty, b.tx);
  let delta = angleB - angleA;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta / lookAhead;
}
