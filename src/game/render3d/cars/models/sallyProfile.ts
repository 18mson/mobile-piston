/**
 * Reference profile for Sally (Carrera Coupe #99, Porsche 911/996 fastback).
 *
 * Normalized coordinates:
 * - u: 0.0 at tail tip to 1.0 at nose tip (along car length L)
 * - y: 0.0 at ground to 1.0 at roof peak (world Y / maxHeight)
 * - width fractions are relative to SALLY_DIMENSIONS.maxHalfW
 *
 * Every outline is a smooth monotone cubic (PCHIP) through a handful of control points,
 * so there are no linear kinks in the roof, pillars or fenders.
 */
export const SALLY_DIMENSIONS = {
  length: 5.26,
  maxHalfW: 1.38,
  maxHeight: 2.08,
  bodyScaleY: 1.14,
  xTail: -2.63,
  xNose: 2.63,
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

/** Lower body (deck, flanks, fenders, hood). */
export const SALLY_BODY = {
  halfW: makeCurve([
    [0, 0.6], [0.03, 0.78], [0.09, 0.9], [0.17, 0.97], [0.27, 0.965], [0.4, 0.935],
    [0.55, 0.93], [0.68, 0.945], [0.79, 0.965], [0.88, 0.94], [0.95, 0.84], [1, 0.62],
  ]),
  /** Top of the lower body in yFrac: rear deck, belt line, cowl, hood and nose. */
  top: makeCurve([
    [0, 0.44], [0.03, 0.52], [0.07, 0.575], [0.13, 0.612], [0.2, 0.628], [0.4, 0.634],
    [0.6, 0.634], [0.7, 0.638], [0.78, 0.632], [0.86, 0.6], [0.93, 0.545], [0.975, 0.48], [1, 0.42],
  ]),
  bottom: makeCurve([
    [0, 0.27], [0.04, 0.22], [0.2, 0.17], [0.45, 0.13], [0.65, 0.13], [0.8, 0.16], [0.93, 0.2], [1, 0.25],
  ]),
  /** Superellipse exponent above / below the widest point. Firm shoulder along cabin belt. */
  expUpper: makeCurve([[0, 2.6], [0.1, 4.2], [0.22, 5.5], [0.5, 5.5], [0.72, 5.2], [0.88, 3.3], [1, 2.7]]),
  expLower: makeCurve([[0, 2.4], [0.1, 2.6], [0.5, 2.7], [0.9, 2.6], [1, 2.4]]),
  /** Center crown (local Y units). Kept small so the deck/hood does not hump. */
  crown: makeCurve([[0, 0.02], [0.2, 0.04], [0.5, 0.03], [0.8, 0.045], [1, 0.02]]),
  capLength: 0.045,
} as const;

const wsHeaderU = 0.55;
const wsHeaderY = 0.964;
const wsCowlU = 0.735;
const wsCowlY = 0.638;
const wsLineY = (u: number): number =>
  wsHeaderY + ((u - wsHeaderU) / (wsCowlU - wsHeaderU)) * (wsCowlY - wsHeaderY);

/** Greenhouse (cabin): smooth roof arc, straight raked windshield from header to cowl. */
export const SALLY_CABIN = {
  uStart: 0.06,
  uEnd: 0.735,
  /** Belt height inside the body shoulder so cabin meets body cleanly without V-groove. */
  beltY: 0.585,
  top: makeCurve([
    [0.06, 0.6], [0.1, 0.635], [0.15, 0.705], [0.2, 0.785], [0.26, 0.865], [0.33, 0.93],
    [0.4, 0.975], [0.47, 0.998], [0.515, 0.991], [0.55, wsHeaderY],
    [0.585, wsLineY(0.585)], [0.625, wsLineY(0.625)], [0.665, wsLineY(0.665)],
    [0.705, wsLineY(0.705)], [0.735, wsCowlY],
  ]),
  /** Half width at the belt as a fraction of maxHalfW (<= body width at belt). */
  halfW: makeCurve([
    [0.06, 0.64], [0.12, 0.71], [0.2, 0.755], [0.3, 0.765], [0.5, 0.765], [0.62, 0.77], [0.7, 0.78], [0.735, 0.79],
  ]),
  crown: makeCurve([[0.06, 0.01], [0.2, 0.032], [0.47, 0.04], [0.58, 0.013], [0.66, 0.011], [0.735, 0.01]]),
  wallSlope: 0.23,
  exponent: 3.1,
} as const;

export function sallyUtoX(u: number): number {
  return SALLY_DIMENSIONS.xTail + u * SALLY_DIMENSIONS.length;
}

export function sallyXtoU(x: number): number {
  return (x - SALLY_DIMENSIONS.xTail) / SALLY_DIMENSIONS.length;
}
