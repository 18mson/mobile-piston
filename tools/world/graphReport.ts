import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAlpineWorldPackage, type RoadGraph } from '../../src/game/world/worldPackage';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function edgeLengthPx(points: { x: number; y: number }[]): number {
  return points.slice(1).reduce((sum, point, index) => {
    const previous = points[index];
    return sum + Math.hypot(point.x - previous.x, point.y - previous.y);
  }, 0);
}

function componentSizes(graph: RoadGraph): number[] {
  const adjacency = new Map<string, string[]>();
  for (const node of graph.nodes) adjacency.set(node.id, []);
  for (const edge of graph.edges) {
    adjacency.get(edge.a)?.push(edge.b);
    adjacency.get(edge.b)?.push(edge.a);
  }
  const visited = new Set<string>();
  const sizes: number[] = [];
  for (const node of graph.nodes) {
    if (visited.has(node.id)) continue;
    let size = 0;
    const queue = [node.id];
    visited.add(node.id);
    while (queue.length > 0) {
      const id = queue.pop()!;
      size += 1;
      for (const next of adjacency.get(id) ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    sizes.push(size);
  }
  return sizes.sort((a, b) => b - a);
}

/** Main-route names from the V4 plan table; acceptance asks that all main routes are named. */
const MAIN_ROUTE_NAMES = [
  'Trunk Barat',
  'Diagonal Utama',
  'Highway Timur',
  'Highway N-S',
  'Flyover',
  'Ramp Barat',
  'Touge Utara',
  'Jalur Tengah',
  'Loop Timur Laut',
  'Jaringan Tenggara',
  'Stub Selatan',
  'Akses Pit',
] as const;

function summarize(label: string, graph: RoadGraph) {
  const lengths = graph.edges.map((edge) => edgeLengthPx(edge.points)).sort((a, b) => a - b);
  const median = lengths.length === 0 ? 0 : lengths[Math.floor(lengths.length / 2)];
  const comps = componentSizes(graph);
  const degree = new Map<string, number>();
  for (const edge of graph.edges) {
    degree.set(edge.a, (degree.get(edge.a) ?? 0) + 1);
    degree.set(edge.b, (degree.get(edge.b) ?? 0) + 1);
  }
  const names = new Set(graph.edges.flatMap((edge) => (edge.name ? [edge.name] : [])));
  return {
    label,
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    asphaltEdges: graph.edges.filter((edge) => edge.surface === 'asphalt').length,
    dirtEdges: graph.edges.filter((edge) => edge.surface === 'dirt').length,
    layeredEdges: graph.edges.filter((edge) => edge.layer !== 0).length,
    medianLengthPx: Number(median.toFixed(1)),
    meanLengthPx: Number((lengths.reduce((sum, value) => sum + value, 0) / Math.max(1, lengths.length)).toFixed(1)),
    shortUnder20Px: lengths.filter((value) => value < 20).length,
    namedEdges: graph.edges.filter((edge) => Boolean(edge.name)).length,
    mainRouteNamesPresent: MAIN_ROUTE_NAMES.filter((name) =>
      [...names].some((present) => present === name || present.startsWith(`${name} `)),
    ),
    isolatedNodes: graph.nodes.filter((node) => (degree.get(node.id) ?? 0) === 0).length,
    components: comps.length,
    largestComponentNodes: comps[0] ?? 0,
    cycleRank: Math.max(0, graph.edges.length - graph.nodes.length + comps.length),
  };
}

const pkg = loadAlpineWorldPackage();
const report: Record<string, unknown> = {
  current: summarize('current graph.json', pkg.graph),
};

const preV4Path = join(ROOT, 'docs/world/verify/pre-v4/graph.json');
if (existsSync(preV4Path)) {
  const preV4 = JSON.parse(readFileSync(preV4Path, 'utf8')) as RoadGraph;
  report.preV4Backup = summarize('pre-V4 graph.json (backup)', preV4);
}

console.log(JSON.stringify(report, null, 2));
