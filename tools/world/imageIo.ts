import sharp from 'sharp';

/** Shared image IO for world tools: PNG masks as 0/1 arrays, JPG as RGB. */

export interface Raster {
  data: Uint8Array;
  width: number;
  height: number;
}

export async function loadMaskPng(path: string): Promise<Raster> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return { data: out, width: info.width, height: info.height };
}

export async function saveMaskPng(path: string, mask: Uint8Array, width: number, height: number): Promise<void> {
  const gray = Buffer.alloc(width * height);
  for (let i = 0; i < gray.length; i += 1) gray[i] = mask[i] ? 255 : 0;
  await sharp(gray, { raw: { width, height, channels: 1 } }).png().toFile(path);
}

export async function loadRgb(path: string): Promise<Raster> {
  const { data, info } = await sharp(path).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`Expected 3-channel image at ${path}, got ${info.channels}`);
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

export async function saveRgbPng(path: string, rgb: Uint8Array, width: number, height: number): Promise<void> {
  await sharp(Buffer.from(rgb), { raw: { width, height, channels: 3 } }).png().toFile(path);
}
