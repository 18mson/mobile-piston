import { access, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeDegreeTwoChains } from '../../src/game/world/graphCuration';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { distanceToBackground, iou } from './maskOps';
import {
  loadAlpineWorldPackage,
  validateWorldPackage,
  type EventDefinition,
  type RoadEdge,
  type RoadGraph,
} from '../../src/game/world/worldPackage';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const OUT_DIR = join(ROOT, 'docs/world/verify');
const CANDIDATE_PATH = join(OUT_DIR, 'graph-curated-candidate.json');
const REPORT_PATH = join(OUT_DIR, 'graph-curated-report.json');
const PKG_DIR = join(ROOT, 'src/game/world/packages/alpine');
const GRAPH_PATH = join(PKG_DIR, 'graph.json');
const EVENTS_PATH = join(PKG_DIR, 'events.json');
const BACKUP_DIR = join(OUT_DIR, 'pre-v4');

const pkg = loadAlpineWorldPackage();
const graph = pkg.graph;

function edgeLengthPx(points: { x: number; y: number }[]): number {
  return points.slice(1).reduce((sum, point, index) => {
    const previous = points[index];
    return sum + Math.hypot(point.x - previous.x, point.y - previous.y);
  }, 0);
}

function rdp(points: { x: number; y: number }[], epsilon: number): { x: number; y: number }[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length).fill(0);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    const a = points[first];
    const b = points[last];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby || 1;
    let maxDist = -1;
    let maxIndex = -1;
    for (let i = first + 1; i < last; i += 1) {
      const t = Math.max(0, Math.min(1, ((points[i].x - a.x) * abx + (points[i].y - a.y) * aby) / lenSq));
      const dist = Math.hypot(points[i].x - (a.x + abx * t), points[i].y - (a.y + aby * t));
      if (dist > maxDist) {
        maxDist = dist;
        maxIndex = i;
      }
    }
    if (maxDist > epsilon && maxIndex > 0) {
      keep[maxIndex] = 1;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }
  return points.filter((_, index) => keep[index] === 1);
}

// Nodes that must survive as endpoints: event routing/grid nodes and deck endpoints.
const preserveNodes = new Set<string>();
for (const ev of pkg.events) {
  for (const nodeId of ev.route.via) preserveNodes.add(nodeId);
  if (ev.grid?.nodeId) preserveNodes.add(ev.grid.nodeId);
}
const deckEdgeIds = new Set(pkg.decks.map((deck) => deck.edgeId));
const edgesById = new Map(graph.edges.map((edge) => [edge.id, edge]));
for (const deck of pkg.decks) {
  const edge = edgesById.get(deck.edgeId);
  if (edge) {
    preserveNodes.add(edge.a);
    preserveNodes.add(edge.b);
  }
}

let merged = mergeDegreeTwoChains(graph, { preserveNodes, barrierEdgeIds: deckEdgeIds });

// Contract non-deck edges shorter than 20 px (union-find; representative
// prefers preserved nodes). Contracting preserves connectivity, unlike
// dropping short connector edges.
const parent = new Map<string, string>(merged.nodes.map((node) => [node.id, node.id]));
const find = (id: string): string => {
  let root = id;
  while (parent.get(root) !== root) root = parent.get(root)!;
  let current = id;
  while (parent.get(current) !== current) {
    const next = parent.get(current)!;
    parent.set(current, root);
    current = next;
  }
  return root;
};
const union = (a: string, b: string): void => {
  const ra = find(a);
  const rb = find(b);
  if (ra === rb) return;
  // Never absorb one preserved (hub/via/deck) node into another: semantic
  // node ids such as east-junction/pit must stay edge endpoints.
  if (preserveNodes.has(ra) && preserveNodes.has(rb)) return;
  const rep = preserveNodes.has(rb) && !preserveNodes.has(ra) ? rb : ra;
  const other = rep === ra ? rb : ra;
  parent.set(other, rep);
};
for (const edge of merged.edges) {
  if (edge.layer === 0 && !deckEdgeIds.has(edge.id) && edgeLengthPx(edge.points) < 20) union(edge.a, edge.b);
}
const nodeRemap = new Map<string, string>();
for (const node of merged.nodes) nodeRemap.set(node.id, find(node.id));
const mergedNodeById = new Map(merged.nodes.map((node) => [node.id, node]));

let edges: RoadEdge[] = merged.edges
  .map((edge) => {
    const a = nodeRemap.get(edge.a) ?? edge.a;
    const b = nodeRemap.get(edge.b) ?? edge.b;
    const aNode = mergedNodeById.get(a);
    const bNode = mergedNodeById.get(b);
    const points = edge.points.map((point) => ({ ...point }));
    if (aNode && points.length > 0) points[0] = { x: aNode.x, y: aNode.y };
    if (bNode && points.length > 0) points[points.length - 1] = { x: bNode.x, y: bNode.y };
    return { ...edge, a, b, points };
  })
  .filter((edge) => edge.a !== edge.b);

// Prune leaf spurs under 30 px in a single pass (deck edges and preserved
// leaves excluded). One pass avoids cascading deletion of a whole branch.
{
  const degree = new Map<string, number>();
  for (const edge of edges) {
    degree.set(edge.a, (degree.get(edge.a) ?? 0) + 1);
    degree.set(edge.b, (degree.get(edge.b) ?? 0) + 1);
  }
  edges = edges.filter((edge) => {
    if (edge.layer !== 0 || deckEdgeIds.has(edge.id)) return true;
    const leafA = degree.get(edge.a) === 1 && !preserveNodes.has(edge.a);
    const leafB = degree.get(edge.b) === 1 && !preserveNodes.has(edge.b);
    if ((leafA || leafB) && edgeLengthPx(edge.points) < 30) return false;
    return true;
  });
}

// Drop remaining short edges under 20 px (deck/layered edges and links
// between two preserved nodes exempt) and RDP-simplify.
edges = edges
  .filter(
    (edge) =>
      edge.layer !== 0 ||
      deckEdgeIds.has(edge.id) ||
      edgeLengthPx(edge.points) >= 20 ||
      (preserveNodes.has(edge.a) && preserveNodes.has(edge.b)),
  )
  .map((edge) => ({ ...edge, points: rdp(edge.points, 1.5) }));

// Recompute each merged edge width from the mask distance transform so the
// buffered candidate keeps the original per-road widths (median along edge).
const masks = await loadAlpineMasksNode();
const dtBySurface = {
  asphalt: distanceToBackground(masks.asphalt, masks.width, masks.height),
  dirt: distanceToBackground(masks.dirt, masks.width, masks.height),
};
edges = edges.map((edge) => {
  const dt = dtBySurface[edge.surface];
  const widths: number[] = [];
  let samples = 0;
  const total = edgeLengthPx(edge.points);
  for (let d = 4; d < total; d += 8) {
    samples += 1;
    let remaining = d;
    let point = edge.points[edge.points.length - 1];
    for (let i = 0; i + 1 < edge.points.length; i += 1) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (remaining <= segLen) {
        const t = segLen === 0 ? 0 : remaining / segLen;
        point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        break;
      }
      remaining -= segLen;
    }
    const x = Math.max(0, Math.min(masks.width - 1, Math.round(point.x)));
    const y = Math.max(0, Math.min(masks.height - 1, Math.round(point.y)));
    const radius = dt[y * masks.width + x];
    if (radius > 1) widths.push(radius * 2);
  }
  // Mostly off-mask edges (groomed connectors) have too few DT samples for a
  // median; keep the constituent edge width there instead of a tiny median.
  if (widths.length === 0 || widths.length < Math.max(3, samples * 0.25)) return edge;
  widths.sort((a, b) => a - b);
  const median = widths[Math.floor(widths.length / 2)];
  return { ...edge, widthPx: Math.min(130, Math.max(12, median)) };
});

// Drop unused nodes entirely: the curated graph must be one component with
// no isolated preserved leftovers. Event remapping/validation below reports
// any referenced node that still ends up missing.
const usedNodes = new Set<string>();
for (const edge of edges) {
  usedNodes.add(edge.a);
  usedNodes.add(edge.b);
}
const nodes = merged.nodes.filter((node) => usedNodes.has(node.id));

// Heuristic naming by region/surface/layer.
const nameEdge = (edge: RoadEdge, index: number): string => {
  if (deckEdgeIds.has(edge.id)) return `Flyover ${edge.id}`;
  if (edge.layer !== 0) return `Dek ${edge.id}`;
  const mid = edge.points[Math.floor(edge.points.length / 2)];
  const first = edge.points[0];
  const last = edge.points[edge.points.length - 1];
  const headingDeg = (Math.atan2(last.y - first.y, last.x - first.x) * 180) / Math.PI;
  if (Math.abs(mid.x - 1647) < 180 && Math.abs(mid.y - 694) < 180) return 'Akses Pit';
  if (mid.x > 1950 && Math.abs(headingDeg) > 60 && Math.abs(headingDeg) < 120) return 'Highway N-S';
  if (mid.y < 450 && mid.x > 900 && mid.x < 2000) return 'Touge Utara';
  if (mid.x > 2200 && mid.y < 500) return 'Loop Timur Laut';
  if (mid.x > 1400 && mid.y > 900) return 'Jaringan Tenggara';
  if (mid.y > 1250) return 'Stub Selatan';
  if (mid.x < 450 && mid.y > 650 && mid.y < 1050) return 'Ramp Barat';
  if (mid.y > 1000 && mid.x < 1000) return 'Trunk Barat';
  if (mid.y > 450 && mid.y < 850 && Math.abs(headingDeg) > 25 && Math.abs(headingDeg) < 70) return 'Diagonal Utama';
  if (mid.y >= 450 && mid.y <= 850) return 'Jalur Tengah';
  if (mid.x > 1800 && edge.surface === 'asphalt') return 'Highway Timur';
  return `${edge.surface === 'asphalt' ? 'Aspal' : 'Tanah'} ${index + 1}`;
};
edges = edges.map((edge, index) => ({ ...edge, name: nameEdge(edge, index) }));

const candidate: RoadGraph = { nodes, edges };

// Remap event via/grid nodes through merged representatives.
const remappedEvents: EventDefinition[] = pkg.events.map((ev) => ({
  ...ev,
  route: { via: ev.route.via.map((id) => nodeRemap.get(id) ?? id) },
  ...(ev.grid ? { grid: { ...ev.grid, nodeId: nodeRemap.get(ev.grid.nodeId) ?? ev.grid.nodeId } } : {}),
}));

// Routability check: BFS between consecutive via nodes on the candidate graph.
function reachable(from: string, to: string): boolean {
  if (from === to) return true;
  const adjacency = new Map<string, string[]>();
  for (const edge of candidate.edges) {
    if (!adjacency.has(edge.a)) adjacency.set(edge.a, []);
    if (!adjacency.has(edge.b)) adjacency.set(edge.b, []);
    adjacency.get(edge.a)!.push(edge.b);
    adjacency.get(edge.b)!.push(edge.a);
  }
  const visited = new Set<string>([from]);
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const next of adjacency.get(current) ?? []) {
      if (next === to) return true;
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return false;
}
const unroutable: string[] = [];
for (const ev of remappedEvents) {
  const via = ev.route.via;
  for (let i = 0; i + 1 < via.length; i += 1) {
    if (!reachable(via[i], via[i + 1])) unroutable.push(`${ev.id}: ${via[i]} -> ${via[i + 1]}`);
  }
  if (ev.closed || ev.kind === 'circuit') {
    if (!reachable(via[via.length - 1], via[0])) unroutable.push(`${ev.id}: close ${via[via.length - 1]} -> ${via[0]}`);
  }
}

const validation = validateWorldPackage({
  manifest: pkg.manifest,
  graph: candidate,
  decks: pkg.decks,
  events: remappedEvents,
  landmarks: pkg.landmarks,
  props: pkg.props,
  tour: pkg.tour,
});

function bufferedIou(surface: 'asphalt' | 'dirt', useMaskDtRadius: boolean): number {
  const raster = new Uint8Array(masks.width * masks.height);
  for (const edge of candidate.edges) {
    if (edge.surface !== surface) continue;
    for (let i = 0; i + 1 < edge.points.length; i += 1) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(1, Math.ceil(len / 2));
      for (let s = 0; s <= steps; s += 1) {
        const cx = Math.round(a.x + ((b.x - a.x) * s) / steps);
        const cy = Math.round(a.y + ((b.y - a.y) * s) / steps);
        const clampedX = Math.max(0, Math.min(masks.width - 1, cx));
        const clampedY = Math.max(0, Math.min(masks.height - 1, cy));
        // DT mode buffers with the original image road width at this point;
        // single-width mode is what tools/world/verifyWorld.ts measures.
        const radius = useMaskDtRadius
          ? Math.max(1, Math.ceil(dtBySurface[surface][clampedY * masks.width + clampedX]))
          : Math.max(1, Math.ceil(edge.widthPx / 2));
        for (let dy = -radius; dy <= radius; dy += 1) {
          for (let dx = -radius; dx <= radius; dx += 1) {
            if (dx * dx + dy * dy > radius * radius) continue;
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || y < 0 || x >= masks.width || y >= masks.height) continue;
            raster[y * masks.width + x] = 1;
          }
        }
      }
    }
  }
  return Number(iou(raster, masks[surface]).toFixed(4));
}

const candidateIou: Record<string, number> = {};
const candidateSingleWidthIou: Record<string, number> = {};
for (const surface of ['asphalt', 'dirt'] as const) {
  candidateIou[surface] = bufferedIou(surface, true);
  candidateSingleWidthIou[surface] = bufferedIou(surface, false);
}

// Mean distance from candidate axis samples to the original graph segments (px).
const originalSegments: Array<{ ax: number; ay: number; bx: number; by: number; minX: number; maxX: number; minY: number; maxY: number }> = [];
for (const edge of graph.edges) {
  for (let i = 0; i + 1 < edge.points.length; i += 1) {
    const a = edge.points[i];
    const b = edge.points[i + 1];
    originalSegments.push({
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    });
  }
}
const axisDistances: number[] = [];
for (const edge of candidate.edges) {
  const total = edgeLengthPx(edge.points);
  for (let d = 0; d <= total; d += 4) {
    let remaining = d;
    let point = edge.points[edge.points.length - 1];
    for (let i = 0; i + 1 < edge.points.length; i += 1) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (remaining <= segLen) {
        const t = segLen === 0 ? 0 : remaining / segLen;
        point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        break;
      }
      remaining -= segLen;
    }
    let best = Infinity;
    for (const seg of originalSegments) {
      const dxBox = point.x < seg.minX ? seg.minX - point.x : point.x > seg.maxX ? point.x - seg.maxX : 0;
      if (dxBox >= best) continue;
      const dyBox = point.y < seg.minY ? seg.minY - point.y : point.y > seg.maxY ? point.y - seg.maxY : 0;
      if (dyBox >= best || Math.hypot(dxBox, dyBox) >= best) continue;
      const abx = seg.bx - seg.ax;
      const aby = seg.by - seg.ay;
      const lenSq = abx * abx + aby * aby || 1;
      const t = Math.max(0, Math.min(1, ((point.x - seg.ax) * abx + (point.y - seg.ay) * aby) / lenSq));
      best = Math.min(best, Math.hypot(point.x - (seg.ax + abx * t), point.y - (seg.ay + aby * t)));
    }
    axisDistances.push(best);
  }
}
axisDistances.sort((a, b) => a - b);
const meanAxisDistancePx = Number(
  (axisDistances.reduce((sum, value) => sum + value, 0) / Math.max(1, axisDistances.length)).toFixed(2),
);

const lengths = candidate.edges.map((edge) => edgeLengthPx(edge.points)).sort((a, b) => a - b);
const report = {
  current: { nodes: graph.nodes.length, edges: graph.edges.length },
  candidate: {
    nodes: candidate.nodes.length,
    edges: candidate.edges.length,
    medianLengthPx: Number((lengths[Math.floor(lengths.length / 2)] ?? 0).toFixed(1)),
    meanLengthPx: Number((lengths.reduce((sum, value) => sum + value, 0) / Math.max(1, lengths.length)).toFixed(1)),
    shortUnder20Px: lengths.filter((value) => value < 20).length,
    namedEdges: candidate.edges.filter((edge) => Boolean(edge.name)).length,
  },
  candidateIoUvsMask: candidateIou,
  candidateSingleWidthIoUvsMask: candidateSingleWidthIou,
  meanAxisDistanceToOriginalGraphPx: meanAxisDistancePx,
  p95AxisDistanceToOriginalGraphPx: Number((axisDistances[Math.floor(axisDistances.length * 0.95)] ?? 0).toFixed(2)),
  maxAxisDistanceToOriginalGraphPx: Number((axisDistances[axisDistances.length - 1] ?? 0).toFixed(2)),
  validation: { valid: validation.valid, errors: validation.errors.slice(0, 20) },
  unroutableEventLegs: unroutable,
  acceptance: {
    edgesAtMost350: candidate.edges.length <= 350,
    medianAtLeast60Px: (lengths[Math.floor(lengths.length / 2)] ?? 0) >= 60,
    allEdgesNamed: candidate.edges.every((edge) => Boolean(edge.name)),
    allEventsRoutable: unroutable.length === 0,
    packageValid: validation.valid,
    iouAtLeast90Percent: candidateIou.asphalt >= 0.9 && candidateIou.dirt >= 0.9,
    meanAxisDistanceAtMost3Px: meanAxisDistancePx <= 3,
  },
};

await mkdir(OUT_DIR, { recursive: true });
await writeFile(CANDIDATE_PATH, `${JSON.stringify(candidate, null, 2)}\n`);
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

if (process.argv.includes('--adopt')) {
  const failing = Object.entries(report.acceptance)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);
  if (failing.length > 0) {
    throw new Error(`Refusing to adopt candidate; failing acceptance: ${failing.join(', ')}`);
  }
  await mkdir(BACKUP_DIR, { recursive: true });
  for (const [source, name] of [
    [GRAPH_PATH, 'graph.json'],
    [EVENTS_PATH, 'events.json'],
  ] as const) {
    const backupPath = join(BACKUP_DIR, name);
    try {
      await access(backupPath);
    } catch {
      await copyFile(source, backupPath);
    }
  }
  await writeFile(GRAPH_PATH, `${JSON.stringify(candidate, null, 1)}\n`);
  await writeFile(EVENTS_PATH, `${JSON.stringify(remappedEvents, null, 1)}\n`);
  console.log(`Adopted curated graph (${candidate.edges.length} edges) into graph.json; pre-V4 files backed up in ${BACKUP_DIR}.`);
}

console.log(JSON.stringify(report, null, 2));
