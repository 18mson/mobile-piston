import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { loadAlpineWorldPackage, loadWorldPackage, type WorldPackage } from '../src/game/world/worldPackage';
import { voxelizeWorldPackage, type WorldMasks } from '../src/game/world/voxelizeWorld';
import { FLAG_PROTECTED, FLAG_ROAD } from '../src/game/voxel/grid';
import { MAT_ASPHALT, MAT_DIRT, MAT_POND, MAT_ROCK, MAT_SAND, MAT_SHOULDER, MAT_SNOW } from '../src/game/voxel/materials';
import { getMaterialDef, MAT_DECK, MAT_RIVERBED } from '../src/game/voxel/materials';
import { mergeDegreeTwoChains } from '../src/game/world/graphCuration';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  profileTravelTimeSec,
  profileTypedArrayBytes,
} from '../src/game/world/worldScale';

/**
 * W3 guards (plan §9.3, §11): mask-pixel fidelity (<=1% diff), runtime and
 * memory budgets, mountain/river/road-corridor height rules, determinism.
 */

function syntheticWorld(pxToWu: number): { pkg: WorldPackage; masks: WorldMasks } {
  const w = 64;
  const h = 48;
  const asphalt = new Uint8Array(w * h);
  const dirt = new Uint8Array(w * h);
  const water = new Uint8Array(w * h);
  const mountain = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (y >= 22 && y <= 25) dirt[i] = 1;
      if (x >= 30 && x <= 33) asphalt[i] = 1;
      if (Math.hypot(x - 48, y - 36) <= 5) water[i] = 1;
      if (Math.hypot(x - 4, y - 4) <= 7) mountain[i] = 1;
    }
  }
  const manifest = {
    ...loadAlpineWorldPackage().manifest,
    id: 'synthetic',
    refWidthPx: w,
    refHeightPx: h,
    pxToWu,
    seed: 7,
  };
  const pkg = loadWorldPackage({
    manifest,
    graph: {
      nodes: [
        { id: 'west', x: 2, y: 24, layer: 0 },
        { id: 'east', x: 61, y: 24, layer: 0 },
      ],
      edges: [
        {
          id: 'dirt-run',
          a: 'west',
          b: 'east',
          surface: 'dirt' as const,
          widthPx: 8,
          layer: 0,
          points: [
            { x: 2, y: 24 },
            { x: 61, y: 24 },
          ],
        },
      ],
    },
  });
  return { pkg, masks: { width: w, height: h, asphalt, dirt, water, waterUpper: new Uint8Array(w * h), mountain } };
}

describe('voxelizeWorldPackage synthetic world', () => {
  it('assigns road, shoulder, sand, pond and mountain materials with flags', () => {
    const { pkg, masks } = syntheticWorld(2);
    const grid = voxelizeWorldPackage(pkg, masks);
    expect(grid.colsX).toBe(64);
    expect(grid.colsY).toBe(48);
    const at = (x: number, y: number): number => grid.getMaterial(x, y);
    expect(at(5, 23)).toBe(MAT_DIRT);
    expect(grid.getFlags(5, 23)).toBe(FLAG_ROAD | FLAG_PROTECTED);
    expect(at(31, 5)).toBe(MAT_ASPHALT);
    expect(at(31, 23)).toBe(MAT_ASPHALT); // crossing: asphalt wins over dirt
    expect(at(5, 26)).toBe(MAT_SHOULDER);
    expect(at(48, 36)).toBe(MAT_POND);
    expect(at(55, 36)).toBe(MAT_SAND);
    expect(at(2, 2)).toBe(MAT_ROCK);
    expect(grid.getHeightWu(48, 36)).toBeLessThan(0);
    expect(grid.getHeightWu(48, 36)).toBeLessThan(grid.getHeightWu(10, 23));
  });

  it('is deterministic for the same seed', () => {
    const { pkg, masks } = syntheticWorld(2);
    const first = voxelizeWorldPackage(pkg, masks);
    const second = voxelizeWorldPackage(pkg, masks);
    expect(second.heights).toEqual(first.heights);
    expect(second.materials).toEqual(first.materials);
  });

  it('resamples masks when pxToWu differs from the voxel pitch', () => {
    const { pkg, masks } = syntheticWorld(4);
    const grid = voxelizeWorldPackage(pkg, masks);
    expect(grid.colsX).toBe(128);
    expect(grid.colsY).toBe(96);
    expect(grid.getMaterial(21, 47)).toBe(MAT_DIRT);
    let diff = 0;
    for (let y = 0; y < 96; y += 1) {
      for (let x = 0; x < 128; x += 1) {
        const expectedDirt = masks.dirt[((y >> 1) * 64 + (x >> 1))] === 1 && masks.asphalt[((y >> 1) * 64 + (x >> 1))] !== 1;
        if ((grid.getMaterial(x, y) === MAT_DIRT) !== expectedDirt) diff += 1;
      }
    }
    expect(diff / (128 * 96)).toBeLessThanOrEqual(0.01);
  });

  it('voxelizes the L profile with 4 wu voxels and profile road raster', () => {
    const base = syntheticWorld(8);
    const pkg = cloneWorldPackageWithScaleProfile(base.pkg, PROFILES.L);
    expect(pkg.manifest.pxToWu).toBe(8);
    expect(pkg.manifest.schemaVersion).toBeGreaterThanOrEqual(2);
    const grid = voxelizeWorldPackage(pkg, base.masks, { profile: PROFILES.L });
    expect(grid.colsX).toBe(128);
    expect(grid.colsY).toBe(96);
    expect(grid.worldWidth).toBe(512);
    expect(grid.voxelXYSizeWu).toBe(4);
    expect(grid.voxelZSizeWu).toBe(4);
    expect(grid.getMaterial(10, 48)).toBe(MAT_DIRT);
    expect(grid.getFlags(10, 48) & FLAG_ROAD).toBe(FLAG_ROAD);
    let maxLevel = 0;
    for (const level of grid.heights) if (level > maxLevel) maxLevel = level;
    expect(maxLevel).toBeLessThanOrEqual(255);
  });

  it('merges degree-two chains for the temporary V1 raster graph', () => {
    const { pkg } = syntheticWorld(2);
    const merged = mergeDegreeTwoChains({
      nodes: [
        { id: 'a', x: 0, y: 0, layer: 0 },
        { id: 'm', x: 5, y: 0, layer: 0 },
        { id: 'b', x: 10, y: 0, layer: 0 },
      ],
      edges: [
        { id: 'e1', a: 'a', b: 'm', surface: 'dirt', widthPx: 8, layer: 0, points: [{ x: 0, y: 0 }, { x: 5, y: 0 }] },
        { id: 'e2', a: 'm', b: 'b', surface: 'dirt', widthPx: 8, layer: 0, points: [{ x: 5, y: 0 }, { x: 10, y: 0 }] },
      ],
    });
    expect(merged.edges).toHaveLength(1);
    expect(merged.edges[0].points).toHaveLength(3);
    expect(pkg.graph.edges.length).toBeGreaterThan(0);
  });

  it('keeps L travel time and typed-array memory inside the V1 envelope', () => {
    expect(profileTravelTimeSec(PROFILES.L)).toBeGreaterThanOrEqual(75);
    expect(profileTravelTimeSec(PROFILES.L)).toBeLessThanOrEqual(120);
    expect(profileTypedArrayBytes(PROFILES.L)).toBeLessThanOrEqual(70 * 1024 * 1024);
    expect(profileTypedArrayBytes(PROFILES.M)).toBeLessThanOrEqual(40 * 1024 * 1024);
  });

  it('defines snow, riverbed and deck materials with sane physics', () => {
    expect(getMaterialDef(MAT_SNOW).grip).toBeLessThan(getMaterialDef(MAT_ASPHALT).grip);
    expect(getMaterialDef(MAT_RIVERBED).drag).toBeGreaterThan(getMaterialDef(MAT_ASPHALT).drag);
    expect(getMaterialDef(MAT_DECK).grip).toBeGreaterThan(0.9);
    expect(getMaterialDef(MAT_DECK).hazard).toBe(false);
  });
});

async function loadPngMask(path: string): Promise<Uint8Array> {
  const { data, info } = await sharp(path).grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i] > 127 ? 1 : 0;
  return out;
}

describe('voxelizeWorldPackage alpine package (real masks)', () => {
  it(
    'matches masks pixel-for-pixel within 1% inside time/memory budgets',
    async () => {
      const pkgDir = new URL('../src/game/world/packages/alpine/masks/', import.meta.url).pathname;
      const readMask = async (name: string): Promise<Uint8Array> => loadPngMask(`${pkgDir}${name}.png`);
      const [asphalt, dirt, water, waterUpper, mountain] = await Promise.all([
        readMask('asphalt'),
        readMask('dirt'),
        readMask('water'),
        readMask('water_upper'),
        readMask('mountain'),
      ]);
      const pkg = loadAlpineWorldPackage();
      const masks: WorldMasks = {
        width: pkg.manifest.refWidthPx,
        height: pkg.manifest.refHeightPx,
        asphalt,
        dirt,
        water,
        waterUpper,
        mountain,
      };
      const started = performance.now();
      const grid = voxelizeWorldPackage(pkg, masks);
      const elapsed = performance.now() - started;
      console.log(`voxelize alpine: ${Math.round(elapsed)}ms, ${(grid.memoryBytes() / 1048576).toFixed(2)} MB`);
      expect(elapsed).toBeLessThan(3000);
      expect(grid.memoryBytes()).toBeLessThan(20 * 1024 * 1024);
      expect(grid.colsX).toBe(2576);
      expect(grid.colsY).toBe(1449);

      const diffFor = (material: number, mask: Uint8Array): number => {
        let diff = 0;
        for (let i = 0; i < mask.length; i += 1) {
          if ((grid.materials[i] === material) !== (mask[i] === 1)) diff += 1;
        }
        return diff / mask.length;
      };
      expect(diffFor(MAT_ASPHALT, asphalt)).toBeLessThanOrEqual(0.01);
      expect(diffFor(MAT_DIRT, dirt)).toBeLessThanOrEqual(0.01);

      let maxHeight = -Infinity;
      let minHeight = Infinity;
      let snowCount = 0;
      let pondCount = 0;
      let roadFlagCount = 0;
      for (let i = 0; i < grid.materials.length; i += 1) {
        const h = grid.getHeightWu(i % grid.colsX, (i / grid.colsX) | 0);
        if (h > maxHeight) maxHeight = h;
        if (h < minHeight) minHeight = h;
        if (grid.materials[i] === MAT_SNOW) snowCount += 1;
        if (grid.materials[i] === MAT_POND) pondCount += 1;
        if ((grid.flags[i] & FLAG_ROAD) !== 0) roadFlagCount += 1;
      }
      expect(maxHeight).toBeGreaterThanOrEqual(80);
      expect(maxHeight).toBeLessThanOrEqual(111.5);
      expect(minHeight).toBeLessThanOrEqual(-2);
      expect(snowCount).toBeGreaterThan(0);
      expect(pondCount).toBeGreaterThan(10_000);
      let maskRoadCount = 0;
      for (let i = 0; i < asphalt.length; i += 1) {
        if (asphalt[i] || dirt[i]) maskRoadCount += 1;
      }
      expect(Math.abs(roadFlagCount - maskRoadCount) / maskRoadCount).toBeLessThanOrEqual(0.01);
    },
    30_000,
  );

  it('keeps the seed reference file readable for provenance', () => {
    const bytes = readFileSync(new URL('../docs/world/reference_topdown.jpg', import.meta.url));
    expect(bytes.length).toBeGreaterThan(900_000);
  });
});
