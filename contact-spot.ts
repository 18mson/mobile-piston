import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { voxelizeWorldPackage } from './src/game/world/voxelizeWorld';
import treesSeedJson from './src/game/world/packages/alpine/graph/raw/trees_seed.json';

const masks = await loadAlpineMasksNode();
const basePkg = loadAlpineWorldPackage();
const profile = PROFILES.L;
const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
const grid = voxelizeWorldPackage(pkg, masks, {
  profile,
  treeSeed: treesSeedJson as [number, number, number][],
  propDensity: 1,
});
const rx = 710.54;
const ry = 671.31;
const wx = rx * profile.pxToWu;
const wy = ry * profile.pxToWu;
const cx = grid.worldToColX(wx);
const cy = grid.worldToColY(wy);
console.log('col', cx, cy, 'heightWu', grid.getHeightWu(cx, cy), 'deckWu', grid.getDeckHeightWu(cx, cy), 'topWu', grid.columnTopWu(cx, cy), 'mat', grid.getMaterial(cx, cy), 'flags', grid.getFlags(cx, cy));
console.log('groundFor(top)', grid.groundHeightForWorld(wx, wy, grid.columnTopWu(cx, cy)));
for (let dy = -2; dy <= 2; dy += 1) {
  const row: string[] = [];
  for (let dx = -3; dx <= 3; dx += 1) {
    row.push(`${grid.getHeightWu(cx + dx, cy + dy)}${grid.deckLevels[(cy + dy) * grid.colsX + (cx + dx)] > 0 ? 'D' + grid.levelToHeight(grid.deckLevels[(cy + dy) * grid.colsX + (cx + dx)]) : ''}`);
  }
  console.log(row.join(' '));
}
