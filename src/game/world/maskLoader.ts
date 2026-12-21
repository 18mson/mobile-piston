import type { WorldMasks } from './voxelizeWorld';

/**
 * Browser-side mask decoding (W5/W13): PNGs are decoded via <img> +
 * canvas into 0/1 rasters for voxelizeWorldPackage. Asset URLs live in
 * maskAssets.ts (static imports) and are loaded lazily so Node/server
 * imports of the registry never evaluate PNG modules.
 */
async function decodeMask(url: string): Promise<{ data: Uint8Array; width: number; height: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`failed to load mask ${url}`));
    el.src = url;
  });
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2d canvas context unavailable for mask decode');
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = pixels[i * 4] > 127 ? 1 : 0;
  }
  return { data, width, height };
}

let alpineMasksPromise: Promise<WorldMasks> | null = null;

/** Decoded alpine masks in the browser (cached promise; decode once per session). */
export function loadAlpineMasks(): Promise<WorldMasks> {
  if (!alpineMasksPromise) {
    alpineMasksPromise = (async () => {
      const { ALPINE_MASK_URLS } = await import('./maskAssets');
      const [asphalt, dirt, water, waterUpper, mountain] = await Promise.all([
        decodeMask(ALPINE_MASK_URLS.asphalt),
        decodeMask(ALPINE_MASK_URLS.dirt),
        decodeMask(ALPINE_MASK_URLS.water),
        decodeMask(ALPINE_MASK_URLS.waterUpper),
        decodeMask(ALPINE_MASK_URLS.mountain),
      ]);
      return {
        width: asphalt.width,
        height: asphalt.height,
        asphalt: asphalt.data,
        dirt: dirt.data,
        water: water.data,
        waterUpper: waterUpper.data,
        mountain: mountain.data,
      };
    })();
  }
  return alpineMasksPromise;
}
