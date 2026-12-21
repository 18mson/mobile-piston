import asphaltUrl from './packages/alpine/masks/asphalt.png';
import dirtUrl from './packages/alpine/masks/dirt.png';
import waterUrl from './packages/alpine/masks/water.png';
import waterUpperUrl from './packages/alpine/masks/water_upper.png';
import mountainUrl from './packages/alpine/masks/mountain.png';

/**
 * Browser-only static asset URLs for the alpine masks. Kept separate from
 * maskLoader.ts so Node (the multiplayer server) never evaluates these
 * PNG imports — the registry dynamically imports this module only in
 * browser environments.
 */
export const ALPINE_MASK_URLS = {
  asphalt: asphaltUrl.src,
  dirt: dirtUrl.src,
  water: waterUrl.src,
  waterUpper: waterUpperUrl.src,
  mountain: mountainUrl.src,
};
