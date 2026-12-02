/**
 * Reference profile for The King (1970 Plymouth Road Runner Superbird #43).
 *
 * Normalized coordinates:
 * - u: 0.0 at tail tip to 1.0 at aero nose tip (along car length)
 * - y: 0.0 at ground to 1.0 at roof peak (world Y / maxHeight)
 * - width fractions are relative to KING_DIMENSIONS.maxHalfW
 */
export const KING_DIMENSIONS = {
  length: 6.18,
  maxHalfW: 1.64,
  maxHeight: 1.84,
  bodyScaleY: 1.14,
  xTail: -3.02,
  xNose: 3.16,
} as const;

export type CurvePoint = readonly [number, number];

/** Monotone cubic Hermite (PCHIP) interpolation: smooth, never overshoots its control points. */
export function makeCurve(points: readonly CurvePoint[]): (x: number) => number {
  const n = points.length;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    h.push(xs[i + 1] - xs[i]);
    d.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (x: number): number => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i += 1;
    const t = (x - xs[i]) / h[i];
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h[i] * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h[i] * m[i + 1]
    );
  };
}

/** Lower body: fat rounded rear haunches, flat muscular waist, long pointed aero wedge nose. */
export const KING_BODY = {
  halfW: makeCurve([
    [0, 0.72],
    [0.04, 0.85],
    [0.11, 0.96],
    [0.2, 0.99],
    [0.45, 0.99],
    [0.7, 0.985],
    [0.82, 0.975],
    [0.91, 0.87],
    [0.97, 0.72],
    [1, 0.58],
  ]),
  /** Top of the lower body in yFrac: short rear deck, muscular fenders, long sloped aero nosecone. */
  top: makeCurve([
    [0, 0.52],
    [0.04, 0.60],
    [0.1, 0.66],
    [0.2, 0.68],
    [0.5, 0.675],
    [0.7, 0.67],
    [0.8, 0.66],
    [0.88, 0.56],
    [0.94, 0.445],
    [0.98, 0.37],
    [1, 0.325],
  ]),
  bottom: makeCurve([
    [0, 0.28],
    [0.05, 0.24],
    [0.18, 0.16],
    [0.5, 0.145],
    [0.8, 0.155],
    [0.94, 0.18],
    [1, 0.21],
  ]),
  expUpper: makeCurve([
    [0, 2.8],
    [0.1, 3.8],
    [0.22, 5.2],
    [0.5, 5.2],
    [0.74, 4.8],
    [0.82, 4.0],
    [0.88, 3.3],
    [1, 2.4],
  ]),
  expLower: makeCurve([
    [0, 2.5],
    [0.12, 2.7],
    [0.5, 2.8],
    [0.88, 2.6],
    [1, 2.3],
  ]),
  crown: makeCurve([
    [0, 0.015],
    [0.2, 0.03],
    [0.55, 0.035],
    [0.82, 0.035],
    [1, 0.015],
  ]),
  capLength: 0.038,
} as const;

/** Low, wide stock-car greenhouse with steeply raked windshield and fastback rear slope. */
export const KING_CABIN = {
  uStart: 0.14,
  uEnd: 0.68,
  beltY: 0.625,
  top: makeCurve([
    [0.14, 0.645],
    [0.19, 0.72],
    [0.25, 0.84],
    [0.31, 0.945],
    [0.37, 0.988],
    [0.44, 0.996],
    [0.52, 0.985],
    [0.58, 0.91],
    [0.63, 0.79],
    [0.68, 0.66],
  ]),
  /** Widest at beltline (<= body width at belt), leaning inward linearly above it. */
  halfW: makeCurve([
    [0.14, 0.75],
    [0.24, 0.78],
    [0.42, 0.795],
    [0.58, 0.795],
    [0.68, 0.805],
  ]),
  crown: makeCurve([
    [0.14, 0.008],
    [0.32, 0.018],
    [0.45, 0.02],
    [0.68, 0.01],
  ]),
  wallSlope: 0.24,
  exponent: 3.1,
} as const;

export const kingUtoX = (u: number): number =>
  KING_DIMENSIONS.xTail + u * (KING_DIMENSIONS.xNose - KING_DIMENSIONS.xTail);

export const kingXtoU = (x: number): number =>
  Math.min(1, Math.max(0, (x - KING_DIMENSIONS.xTail) / (KING_DIMENSIONS.xNose - KING_DIMENSIONS.xTail)));
