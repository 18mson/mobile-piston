/**
 * Open-map diorama features for Crownline Mountain: a diagonal river and a
 * closed dirt loop that crosses it twice on wooden bridges. Pure data and
 * polyline math, consumed by the voxelizer (terrain stamps) and tests.
 * Coordinates are world units in the 3200x2600 Crownline world.
 */

export interface MapPoint {
  x: number;
  y: number;
}

export interface ResampledPoint extends MapPoint {
  /** Unit tangent along the polyline. */
  tx: number;
  ty: number;
  /** Cumulative distance along the polyline in world units. */
  dist: number;
}

export interface PolylineCrossing {
  x: number;
  y: number;
  /** Tangent angle of the loop at the crossing (radians, atan2(dy, dx)). */
  loopAngle: number;
  /** Index of the nearest resampled loop point. */
  loopIndex: number;
}

/** Meandering river from the north edge to the south edge, crossing the main ascent near the ravine. */
export const RIVER_POINTS: readonly MapPoint[] = [
  { x: 620, y: -80 },
  { x: 880, y: 300 },
  { x: 1080, y: 700 },
  { x: 1330, y: 1080 },
  { x: 1620, y: 1460 },
  { x: 1880, y: 1840 },
  { x: 2140, y: 2260 },
  { x: 2380, y: 2680 },
];

/**
 * Closed dirt loop on the west/central mountain. It crosses the river twice
 * (north-west arc and south-east arc), where wooden bridges are placed.
 */
export const DIRT_LOOP_POINTS: readonly MapPoint[] = [
  { x: 760, y: 980 },
  { x: 1150, y: 760 },
  { x: 1650, y: 720 },
  { x: 2050, y: 1050 },
  { x: 2150, y: 1500 },
  { x: 1850, y: 2050 },
  { x: 1300, y: 2250 },
  { x: 850, y: 1850 },
];

function catmullRomPoint(
  p0: MapPoint,
  p1: MapPoint,
  p2: MapPoint,
  p3: MapPoint,
  t: number,
): MapPoint {
  const t2 = t * t;
  const t3 = t2 * t;
  const cr = (v0: number, v1: number, v2: number, v3: number): number =>
    0.5 *
    (2 * v1 +
      (-v0 + v2) * t +
      (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
      (-v0 + 3 * v1 - 3 * v2 + v3) * t3);
  return {
    x: cr(p0.x, p1.x, p2.x, p3.x),
    y: cr(p0.y, p1.y, p2.y, p3.y),
  };
}

/**
 * Resamples a polyline with Catmull-Rom smoothing at roughly `step` world
 * units. Closed polylines wrap; open polylines clamp their end tangents.
 */
export function resamplePolyline(
  points: readonly MapPoint[],
  step: number,
  closed: boolean,
): ResampledPoint[] {
  const raw: MapPoint[] = [];
  const n = points.length;
  const segmentCount = closed ? n : n - 1;
  for (let i = 0; i < segmentCount; i += 1) {
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p0 = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
    const p3 = closed ? points[(i + 2) % n] : points[Math.min(n - 1, i + 2)];
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.max(1, Math.round(segLen / step));
    for (let s = 0; s < steps; s += 1) {
      raw.push(catmullRomPoint(p0, p1, p2, p3, s / steps));
    }
  }
  if (!closed) raw.push(points[n - 1]);

  const out: ResampledPoint[] = [];
  let dist = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const prev = raw[(i - 1 + raw.length) % raw.length];
    const next = raw[(i + 1) % raw.length];
    if (i > 0) dist += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    if (!closed && (i === 0 || i === raw.length - 1)) {
      const a = i === 0 ? raw[0] : raw[raw.length - 2];
      const b = i === 0 ? raw[1] : raw[raw.length - 1];
      tx = b.x - a.x;
      ty = b.y - a.y;
    }
    const len = Math.hypot(tx, ty) || 1;
    out.push({ x: raw[i].x, y: raw[i].y, tx: tx / len, ty: ty / len, dist });
  }
  return out;
}

function segmentsIntersect(
  a: MapPoint,
  b: MapPoint,
  c: MapPoint,
  d: MapPoint,
): { x: number; y: number; t: number } | null {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const cdx = d.x - c.x;
  const cdy = d.y - c.y;
  const denom = abx * cdy - aby * cdx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * cdy - (c.y - a.y) * cdx) / denom;
  const u = ((c.x - a.x) * aby - (c.y - a.y) * abx) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + abx * t, y: a.y + aby * t, t };
}

/** All crossings between a closed loop polyline and an open river polyline. */
export function findPolylineCrossings(
  loop: readonly ResampledPoint[],
  river: readonly ResampledPoint[],
): PolylineCrossing[] {
  const crossings: PolylineCrossing[] = [];
  for (let i = 0; i < loop.length; i += 1) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    for (let j = 0; j < river.length - 1; j += 1) {
      const hit = segmentsIntersect(a, b, river[j], river[j + 1]);
      if (!hit) continue;
      crossings.push({
        x: hit.x,
        y: hit.y,
        loopAngle: Math.atan2(b.ty + a.ty, b.tx + a.tx),
        loopIndex: i,
      });
    }
  }
  return crossings;
}
