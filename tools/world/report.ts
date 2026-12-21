import { CARS } from '../../src/game/data/cars';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { PX_TO_WU } from '../../src/game/world/worldScale';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';

const pkg = loadAlpineWorldPackage();
const masks = await loadAlpineMasksNode();
const buildStartedAt = performance.now();
const grid = voxelizeWorldPackage(pkg, masks);
const voxelizeMs = performance.now() - buildStartedAt;

const edgeLengths = pkg.graph.edges
  .map((edge) => edge.points.slice(1).reduce((sum, point, i) => {
    const prev = edge.points[i];
    return sum + Math.hypot(point.x - prev.x, point.y - prev.y);
  }, 0))
  .sort((a, b) => a - b);
const median = edgeLengths.length === 0 ? 0 : edgeLengths[Math.floor(edgeLengths.length / 2)];
const namedEdges = pkg.graph.edges.filter((edge) => Boolean(edge.name)).length;
const activeCarSpeedWuPerSec = CARS.mcqueen.stats.topSpeed;
const typedArrayBytes =
  grid.heights.byteLength +
  grid.materials.byteLength +
  grid.flags.byteLength +
  grid.deckLevels.byteLength;
let minHeightWu = Infinity;
let maxHeightWu = -Infinity;
for (let i = 0; i < grid.heights.length; i += 1) {
  const z = grid.getHeightWu(i % grid.colsX, Math.floor(i / grid.colsX));
  minHeightWu = Math.min(minHeightWu, z);
  maxHeightWu = Math.max(maxHeightWu, z);
}
let dirtRoadLengthWu = 0;
let dirtOverThreePercentWu = 0;
let maxRoadGradePercent = 0;
let maxAsphaltGradePercent = 0;
let maxDirtGradePercent = 0;
for (const edge of pkg.graph.edges) {
  for (let i = 1; i < edge.points.length; i += 1) {
    const a = edge.points[i - 1];
    const b = edge.points[i];
    const lengthWu = Math.hypot(b.x - a.x, b.y - a.y) * PX_TO_WU;
    if (lengthWu <= 0) continue;
    const ax = Math.min(grid.colsX - 1, Math.max(0, grid.worldToColX(a.x * PX_TO_WU)));
    const ay = Math.min(grid.colsY - 1, Math.max(0, grid.worldToColY(a.y * PX_TO_WU)));
    const bx = Math.min(grid.colsX - 1, Math.max(0, grid.worldToColX(b.x * PX_TO_WU)));
    const by = Math.min(grid.colsY - 1, Math.max(0, grid.worldToColY(b.y * PX_TO_WU)));
    const riseWu = Math.abs(grid.getHeightWu(bx, by) - grid.getHeightWu(ax, ay));
    const gradePercent = (riseWu / lengthWu) * 100;
    maxRoadGradePercent = Math.max(maxRoadGradePercent, gradePercent);
    if (edge.surface === 'dirt') {
      dirtRoadLengthWu += lengthWu;
      maxDirtGradePercent = Math.max(maxDirtGradePercent, gradePercent);
      if (gradePercent > 3) dirtOverThreePercentWu += lengthWu;
    } else {
      maxAsphaltGradePercent = Math.max(maxAsphaltGradePercent, gradePercent);
    }
  }
}

const report = {
  profile: 'legacy-S',
  world: {
    referencePx: { width: pkg.manifest.refWidthPx, height: pkg.manifest.refHeightPx },
    pxToWu: PX_TO_WU,
    wu: { width: grid.worldWidth, height: grid.worldHeight },
    carLengthWu: 25.4,
    widthInCarLengths: grid.worldWidth / 25.4,
    westEastAtMaxSpeedSec: grid.worldWidth / activeCarSpeedWuPerSec,
    activeCarTopSpeedWuPerSec: activeCarSpeedWuPerSec,
  },
  grid: {
    colsX: grid.colsX,
    colsY: grid.colsY,
    columns: grid.colsX * grid.colsY,
    typedArrayBytes,
    typedArrayMiB: Number((typedArrayBytes / (1024 * 1024)).toFixed(2)),
    voxelXYWu: 2,
    voxelZWu: 0.5,
    heightRangeWu: { min: minHeightWu, max: maxHeightWu, span: maxHeightWu - minHeightWu },
    voxelizeMs: Number(voxelizeMs.toFixed(1)),
  },
  roads: {
    graphNodes: pkg.graph.nodes.length,
    graphEdges: pkg.graph.edges.length,
    medianEdgeLengthPx: Number(median.toFixed(1)),
    namedEdges,
    medianEdgeLengthWu: Number((median * PX_TO_WU).toFixed(1)),
    medianRoadWidthInCarLengths:
      pkg.graph.edges.length === 0
        ? 0
        : Number(
            (
              pkg.graph.edges
                .map((edge) => edge.widthPx * PX_TO_WU / 25.4)
                .sort((a, b) => a - b)[Math.floor(pkg.graph.edges.length / 2)]
            ).toFixed(2),
          ),
    maxGradePercent: Number(maxRoadGradePercent.toFixed(2)),
    maxAsphaltGradePercent: Number(maxAsphaltGradePercent.toFixed(2)),
    maxDirtGradePercent: Number(maxDirtGradePercent.toFixed(2)),
    dirtLengthAboveThreePercentShare:
      dirtRoadLengthWu === 0 ? 0 : Number((dirtOverThreePercentWu / dirtRoadLengthWu).toFixed(4)),
  },
  targets: {
    crossWorldSeconds75to120:
      grid.worldWidth / activeCarSpeedWuPerSec >= 75 && grid.worldWidth / activeCarSpeedWuPerSec <= 120,
    cubeVoxel4Wu: false,
    elevationSpanAtLeast700Wu: maxHeightWu - minHeightWu >= 700,
    mountainPeakAtLeast600Wu: maxHeightWu >= 600,
    graphAtMost350Edges: pkg.graph.edges.length <= 350,
    medianEdgeAtLeast60Px: median >= 60,
    namedRoadEdges: namedEdges > 0,
    typedArrayMemoryAtMost70MiB: typedArrayBytes <= 70 * 1024 * 1024,
    dirtGradeShareAtLeast40Percent: dirtRoadLengthWu > 0 && dirtOverThreePercentWu / dirtRoadLengthWu >= 0.4,
  },
};

console.log(JSON.stringify(report, null, 2));
