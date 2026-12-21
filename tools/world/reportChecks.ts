import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectWorldChecks } from '../../src/debug/worldChecks';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import treesSeedJson from '../../src/game/world/packages/alpine/graph/raw/trees_seed.json';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const OUTPUT = join(ROOT, 'docs/world/verify/checks-report.json');

const pkg = loadAlpineWorldPackage();
const masks = await loadAlpineMasksNode();
const grid = voxelizeWorldPackage(pkg, masks, {
  treeSeed: treesSeedJson as [number, number, number][],
  propDensity: 1,
});
const checks = collectWorldChecks(pkg, grid, masks);
const report = {
  profile: 'legacy-S',
  thresholds: {
    asphaltGradePercent: 8,
    dirtGradePercent: 12,
    roadWallStepWu: 3,
    deckClearanceWu: 24,
    deckRampPercent: 8,
    graphShortEdgePx: 20,
    roadAxisMaskDistancePx: 6,
    uint8MinHeadroomLevels: 20,
  },
  countMeaning: 'Counts are violating samples/findings. Degree-2 nodes are informational merge candidates and are excluded from violationsTotal.',
  checks,
  violationsTotal: checks.reduce((sum, check) => sum + (check.informational ? 0 : check.violations), 0),
  informationalTotal: checks.reduce((sum, check) => sum + (check.informational ? check.violations : 0), 0),
};

await mkdir(dirname(OUTPUT), { recursive: true });
await writeFile(OUTPUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
