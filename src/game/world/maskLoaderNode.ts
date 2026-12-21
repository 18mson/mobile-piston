import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { WorldMasks } from './voxelizeWorld';

/**
 * Node mask decoding for the multiplayer server (W13): sharp decodes the
 * same PNG assets the browser bundle ships, so server and clients build
 * bit-identical grids from the same package version.
 */
async function decodeMaskFile(name: string): Promise<{ data: Uint8Array; width: number; height: number }> {
  const path = fileURLToPath(new URL(`./packages/alpine/masks/${name}.png`, import.meta.url));
  const bytes = await readFile(path);
  const { data, info } = await sharp(bytes).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return { data: out, width: info.width, height: info.height };
}

let alpineMasksPromise: Promise<WorldMasks> | null = null;

export function loadAlpineMasksNode(): Promise<WorldMasks> {
  if (!alpineMasksPromise) {
    alpineMasksPromise = (async () => {
      const [asphalt, dirt, water, waterUpper, mountain] = await Promise.all([
        decodeMaskFile('asphalt'),
        decodeMaskFile('dirt'),
        decodeMaskFile('water'),
        decodeMaskFile('water_upper'),
        decodeMaskFile('mountain'),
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
