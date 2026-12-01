/**
 * Traced 3D reference profile for Sally (Carrera Coupe #99, Porsche 911/996 fastback).
 * Normalized coordinates:
 * - u: 0.0 at tail tip to 1.0 at nose tip (along car length L)
 * - y: 0.0 at ground to 1.0 at roof peak (world Y / maxHeight)
 * - widthFrac: half-width at station as fraction of maxHalfW
 */
export interface SallyLandmark {
  name: string;
  u: number;
  yTop: number;
  yBot: number;
  widthFrac: number;
}

export const SALLY_DIMENSIONS = {
  length: 5.26,
  maxHalfW: 1.38,
  maxHeight: 2.08,
  bodyScaleY: 1.14,
  xTail: -2.63,
  xNose: 2.63,
} as const;

export const SALLY_CROSS_SECTION = {
  /** Superellipse exponent range (2.4 - 3.0, never rectangular). */
  lowerExponent: 2.85,
  greenhouseExponent: 2.5,
  bottomCornerRadiusFrac: 0.12,
  /** Roof center crown above roof edges as fraction of roof width (>= 0.04). */
  roofCrownFrac: 0.055,
  /** Greenhouse width as fraction of maxHalfW at beltline vs roof. */
  greenhouseBeltWidthFrac: 0.74,
  greenhouseRoofWidthFrac: 0.54,
} as const;

export const SALLY_SIDE_LANDMARKS: SallyLandmark[] = [
  { name: 'tail-tip', u: 0.0, yTop: 0.42, yBot: 0.24, widthFrac: 0.7 },
  { name: 'ducktail', u: 0.06, yTop: 0.56, yBot: 0.22, widthFrac: 0.84 },
  { name: 'rear-haunch', u: 0.16, yTop: 0.62, yBot: 0.2, widthFrac: 1.0 },
  { name: 'fastback-mid', u: 0.3, yTop: 0.86, yBot: 0.17, widthFrac: 0.94 },
  { name: 'roof-peak', u: 0.46, yTop: 1.0, yBot: 0.14, widthFrac: 0.92 },
  { name: 'windshield-top', u: 0.6, yTop: 0.95, yBot: 0.14, widthFrac: 0.92 },
  { name: 'windshield-base', u: 0.74, yTop: 0.61, yBot: 0.17, widthFrac: 0.94 },
  { name: 'front-fender', u: 0.83, yTop: 0.61, yBot: 0.2, widthFrac: 0.96 },
  { name: 'hood-slope', u: 0.93, yTop: 0.5, yBot: 0.21, widthFrac: 0.82 },
  { name: 'nose-tip', u: 0.99, yTop: 0.4, yBot: 0.23, widthFrac: 0.58 },
];

export function sallyUtoX(u: number): number {
  return SALLY_DIMENSIONS.xTail + u * SALLY_DIMENSIONS.length;
}
