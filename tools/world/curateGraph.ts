/**
 * Graph curation (W2 + W2.1): builds packages/alpine/graph.json plus a
 * first-draft packages/alpine/decks.json (plan §9.2, §6).
 *
 * Source (default, W2.1): thin the FINAL masks (Zhang-Suen) and trace the
 * skeleton per-pixel (no junction dilation — curate phases merge), saving
 * the skeleton raster to graph/raw-final/ for verifyWorld. The seed RAW
 * skeleton remains available with WORLD_GRAPH_SOURCE=raw for comparison.
 *
 * Pipeline (deterministic, no hand editing of the output):
 *  1. trace skeleton -> nodes/edges (per-pixel junctions/endpoints)
 *  2. merge nodes <= 2 px apart, contract edges < 2 px
 *  3. prune leaf spur PATHS < 16 px (deck approaches protected),
 *     dissolve degree-2 nodes, split long edges into <= 8 px pieces so
 *     widthPx adapts locally (micro-edge fidelity vs IoU)
 *  4. drop edges mostly outside their final mask,
 *     measure widthPx from mask DT (interior samples only)
 *  5. reconnect components/surfaces across mask gaps (marked
 *     connector:true), then groom connectors onto skeleton/mask routes
 *     (scored per edge — never worse than straight)
 *  6. split edges at the D1..D10 crossings, assign deck/underpass layers,
 *     groom again
 *  7. snap the Appendix-A hubs, name edges by feature proximity
 *
 * Usage: npm run world:curate
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMaskPng, saveMaskPng } from './imageIo';
import { rdp, traceSkeleton, zhangSuenThinning } from './skeletonize';
import { distanceToBackground } from './maskOps';
import { validateWorldPackage, type DeckSegment, type RoadGraph, type Surface } from '../../src/game/world/worldPackage';
import manifestJson from '../../src/game/world/packages/alpine/world.json';

interface Pt {
  x: number;
  y: number;
}

interface GNode {
  key: string;
  x: number;
  y: number;
}

interface GEdge {
  a: string;
  b: string;
  surface: Surface;
  points: Pt[];
  widthPx: number;
  layer: number;
  name?: string;
  deckId?: string;
  /** True when synthesized by a connect phase to bridge a mask gap. */
  connector?: boolean;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const PKG = join(ROOT, 'src/game/world/packages/alpine');

const MERGE_RADIUS_PX = 2;
const CONTRACT_EDGE_PX = 2;
const SPUR_PX = 16;
const OFF_MASK_MIN_FRACTION = 0.35;
const SAME_SURFACE_GAP_PX = 80;
const CROSS_EDGE_PX = 30;
const CROSS_LEAF_PX = 60;
const DECK_EXCLUSION_PX = 80;

interface DeckSpec {
  id: string;
  cx: number;
  cy: number;
  upperSurface: Surface;
  lowerSurface: Surface | 'river';
  halfPx: number;
  zDeckWu: number;
  pillars: boolean;
  rails: boolean;
  upperDir?: [number, number];
  lowerDir?: [number, number];
}

const DECKS: DeckSpec[] = [
  { id: 'D1', cx: 2100, cy: 143, upperSurface: 'dirt', lowerSurface: 'asphalt', halfPx: 70, zDeckWu: 8, pillars: true, rails: true },
  { id: 'D2', cx: 2100, cy: 530, upperSurface: 'asphalt', lowerSurface: 'asphalt', halfPx: 100, zDeckWu: 10, pillars: true, rails: true, upperDir: [0, 1], lowerDir: [1, 0] },
  // Plan table center (2370,600) sits on a vertical asphalt fragment south
  // of the crossing; the actual dirt-under-EW crossing is at ~(2400,530).
  { id: 'D3', cx: 2400, cy: 530, upperSurface: 'asphalt', lowerSurface: 'dirt', halfPx: 70, zDeckWu: 8, pillars: false, rails: true, upperDir: [1, 0], lowerDir: [0, 1] },
  { id: 'D4', cx: 400, cy: 1215, upperSurface: 'asphalt', lowerSurface: 'dirt', halfPx: 70, zDeckWu: 8, pillars: false, rails: false },
  { id: 'D5', cx: 1000, cy: 1110, upperSurface: 'asphalt', lowerSurface: 'asphalt', halfPx: 130, zDeckWu: 12, pillars: true, rails: true, upperDir: [0.73, 0.69], lowerDir: [0.8, -0.6] },
  { id: 'D6', cx: 805, cy: 545, upperSurface: 'dirt', lowerSurface: 'river', halfPx: 60, zDeckWu: 6, pillars: true, rails: true },
  { id: 'D7', cx: 945, cy: 745, upperSurface: 'dirt', lowerSurface: 'river', halfPx: 60, zDeckWu: 6, pillars: true, rails: true },
  // D8 bridge deck is unclassified in the mask (bright concrete); its west
  // approach is asphalt, east end meets dirt. Deck piece is built as an
  // asphalt connector across the center (see createDeckConnector).
  { id: 'D8', cx: 1400, cy: 1150, upperSurface: 'asphalt', lowerSurface: 'river', halfPx: 70, zDeckWu: 8, pillars: true, rails: true },
  // D9 truss bridge deck classifies as asphalt in the mask (verified at the center).
  { id: 'D9', cx: 1760, cy: 1312, upperSurface: 'asphalt', lowerSurface: 'river', halfPx: 60, zDeckWu: 6, pillars: true, rails: true },
  { id: 'D10', cx: 1270, cy: 930, upperSurface: 'asphalt', lowerSurface: 'river', halfPx: 80, zDeckWu: 8, pillars: true, rails: true },
];

const HUBS: { id: string; x: number; y: number }[] = [
  { id: 'west-gate', x: 60, y: 1215 },
  { id: 'pit', x: 1650, y: 700 },
  { id: 'east-junction', x: 2090, y: 540 },
  { id: 'west-hairpin', x: 260, y: 940 },
  { id: 'east-forest', x: 2380, y: 260 },
  { id: 'south-rim', x: 2000, y: 1100 },
];

const FEATURES: { name: string; points: Pt[] }[] = [
  { name: 'trunk-west', points: [{ x: 0, y: 1215 }, { x: 420, y: 1215 }, { x: 560, y: 1205 }] },
  {
    name: 'diagonal', points: [
      { x: 560, y: 1205 }, { x: 700, y: 1180 }, { x: 850, y: 1125 }, { x: 1000, y: 1075 },
      { x: 1150, y: 1000 }, { x: 1288, y: 915 }, { x: 1500, y: 700 }, { x: 1700, y: 620 }, { x: 2050, y: 530 },
    ],
  },
  { name: 'ew-east', points: [{ x: 2150, y: 528 }, { x: 2576, y: 528 }] },
  { name: 'ns-highway', points: [{ x: 2100, y: 0 }, { x: 2100, y: 910 }] },
  { name: 'ramp-left', points: [{ x: 2100, y: 330 }, { x: 2020, y: 430 }, { x: 1950, y: 500 }] },
  { name: 'ramp-right', points: [{ x: 2100, y: 330 }, { x: 2180, y: 420 }, { x: 2250, y: 470 }] },
  { name: 'flyover', points: [{ x: 830, y: 860 }, { x: 1000, y: 1090 }, { x: 1130, y: 1250 }, { x: 1330, y: 1330 }] },
  { name: 'west-ramp-loop', points: [{ x: 800, y: 850 }, { x: 840, y: 1050 }, { x: 860, y: 1260 }] },
  {
    name: 'dirt-upper-snake', points: [
      { x: 660, y: 730 }, { x: 805, y: 545 }, { x: 950, y: 420 }, { x: 1150, y: 450 },
      { x: 1250, y: 350 }, { x: 1500, y: 250 }, { x: 1800, y: 200 }, { x: 2100, y: 143 },
    ],
  },
  {
    name: 'dirt-lower-scurve', points: [
      { x: 720, y: 870 }, { x: 880, y: 740 }, { x: 1100, y: 720 },
      { x: 1500, y: 660 }, { x: 1750, y: 650 }, { x: 1800, y: 430 }, { x: 1850, y: 300 },
    ],
  },
  {
    name: 'dirt-ne-loop', points: [
      { x: 2100, y: 143 }, { x: 2350, y: 140 }, { x: 2480, y: 190 },
      { x: 2520, y: 250 }, { x: 2400, y: 430 }, { x: 2370, y: 600 }, { x: 2400, y: 800 },
    ],
  },
  {
    name: 'dirt-se-network', points: [
      { x: 1400, y: 1150 }, { x: 1800, y: 1000 }, { x: 2000, y: 1100 }, { x: 2200, y: 1000 },
      { x: 2400, y: 1100 }, { x: 2300, y: 1300 }, { x: 1900, y: 1320 }, { x: 1760, y: 1312 },
    ],
  },
  { name: 'dirt-south-stub', points: [{ x: 400, y: 1050 }, { x: 400, y: 1215 }, { x: 400, y: 1449 }] },
  { name: 'dirt-hairpin-west', points: [{ x: 200, y: 950 }, { x: 260, y: 830 }, { x: 450, y: 810 }, { x: 660, y: 800 }] },
];

// ---------- geometry helpers ----------

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function edgeLength(points: Pt[]): number {
  let len = 0;
  for (let i = 0; i + 1 < points.length; i += 1) len += dist(points[i], points[i + 1]);
  return len;
}

function pointAtS(points: Pt[], sTarget: number): Pt {
  let acc = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const segLen = dist(points[i], points[i + 1]);
    if (acc + segLen >= sTarget || i + 2 === points.length) {
      const t = segLen === 0 ? 0 : Math.min(1, Math.max(0, (sTarget - acc) / segLen));
      return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
    }
    acc += segLen;
  }
  return points[points.length - 1];
}

interface NearestOnEdge {
  dist: number;
  s: number;
  point: Pt;
  /** Unit direction of the segment at the nearest point. */
  dir: [number, number];
}

function nearestOnPolyline(points: Pt[], target: Pt): NearestOnEdge {
  let best: NearestOnEdge = { dist: Infinity, s: 0, point: points[0], dir: [1, 0] };
  let acc = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    const len = Math.sqrt(len2);
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((target.x - a.x) * abx + (target.y - a.y) * aby) / len2));
    const px = a.x + abx * t;
    const py = a.y + aby * t;
    const d = Math.hypot(target.x - px, target.y - py);
    if (d < best.dist) {
      best = {
        dist: d,
        s: acc + len * t,
        point: { x: px, y: py },
        dir: len === 0 ? [1, 0] : [abx / len, aby / len],
      };
    }
    acc += len;
  }
  return best;
}

function polylineSlice(points: Pt[], fromS: number, toS: number): Pt[] {
  const out: Pt[] = [pointAtS(points, fromS)];
  let acc = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    acc += dist(points[i], points[i + 1]);
    if (acc > fromS && acc < toS) out.push(points[i + 1]);
  }
  out.push(pointAtS(points, toS));
  return out;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// ---------- graph state ----------

interface GraphState {
  nodes: Map<string, GNode>;
  edges: GEdge[];
  tmpCounter: number;
  nodeLabels: Map<string, { id: string; layer: number }>;
}

function newNode(state: GraphState, x: number, y: number): string {
  state.tmpCounter += 1;
  const key = `tmp${state.tmpCounter}`;
  state.nodes.set(key, { key, x, y });
  return key;
}

function degrees(state: GraphState, surface?: Surface): Map<string, number> {
  const deg = new Map<string, number>();
  for (const node of state.nodes.keys()) deg.set(node, 0);
  for (const edge of state.edges) {
    if (surface && edge.surface !== surface) continue;
    deg.set(edge.a, (deg.get(edge.a) ?? 0) + 1);
    deg.set(edge.b, (deg.get(edge.b) ?? 0) + 1);
  }
  return deg;
}

function incidentEdges(state: GraphState, key: string): GEdge[] {
  return state.edges.filter((e) => e.a === key || e.b === key);
}

function orient(edge: GEdge, fromKey: string): Pt[] {
  return edge.a === fromKey ? edge.points : [...edge.points].reverse();
}

function components(state: GraphState, surface?: Surface): Map<string, number> {
  const comp = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  for (const node of state.nodes.keys()) adjacency.set(node, []);
  for (const edge of state.edges) {
    if (surface && edge.surface !== surface) continue;
    adjacency.get(edge.a)?.push(edge.b);
    adjacency.get(edge.b)?.push(edge.a);
  }
  let compId = 0;
  for (const start of state.nodes.keys()) {
    if (comp.has(start)) continue;
    compId += 1;
    const stack = [start];
    comp.set(start, compId);
    while (stack.length) {
      const cur = stack.pop()!;
      for (const next of adjacency.get(cur) ?? []) {
        if (!comp.has(next)) {
          comp.set(next, compId);
          stack.push(next);
        }
      }
    }
  }
  return comp;
}

function splitEdge(state: GraphState, edge: GEdge, positions: number[]): { pieces: GEdge[]; keys: string[] } {
  const total = edgeLength(edge.points);
  const cuts = [...new Set(positions.map((s) => Math.min(total, Math.max(0, s))))].filter((s) => s > 0.01 && s < total - 0.01).sort((x, y) => x - y);
  const keys: string[] = [];
  const cutPoints = cuts.map((s) => {
    const p = pointAtS(edge.points, s);
    const key = cuts.length === positions.length ? newNode(state, p.x, p.y) : newNode(state, p.x, p.y);
    keys.push(key);
    return { s, key, point: p };
  });
  const boundaries = [
    { s: 0, key: edge.a },
    ...cutPoints,
    { s: total, key: edge.b },
  ];
  const pieces: GEdge[] = [];
  for (let i = 0; i + 1 < boundaries.length; i += 1) {
    pieces.push({
      a: boundaries[i].key,
      b: boundaries[i + 1].key,
      surface: edge.surface,
      points: polylineSlice(edge.points, boundaries[i].s, boundaries[i + 1].s),
      widthPx: edge.widthPx,
      layer: edge.layer,
      name: edge.name,
      deckId: edge.deckId,
      connector: edge.connector,
    });
  }
  return { pieces, keys };
}

/**
 * Split long edges into <= maxLen pieces (degree-2 nodes at the cuts).
 * A single widthPx per long edge cannot follow width variation along a
 * road (traced micro-edges reach IoU 0.91; merged long edges drop to
 * ~0.78). Shorter pieces let widthPx adapt locally while staying a
 * valid event-routing graph.
 */
function splitLongEdges(state: GraphState, maxLen: number): number {
  let splits = 0;
  for (const edge of [...state.edges]) {
    const len = edgeLength(edge.points);
    if (len <= maxLen) continue;
    const positions: number[] = [];
    for (let s = maxLen; s < len - 1; s += maxLen) positions.push(s);
    if (positions.length === 0) continue;
    const { pieces } = splitEdge(state, edge, positions);
    replaceEdge(state, edge, pieces);
    splits += pieces.length - 1;
  }
  return splits;
}

function replaceEdge(state: GraphState, old: GEdge, pieces: GEdge[]): void {
  const index = state.edges.indexOf(old);
  state.edges.splice(index, 1, ...pieces);
}

// ---------- RAW parsing ----------

function parseRawNodeKey(raw: string): { kind: 'j' | 'e'; key: string; endpoint?: Pt } {
  const junction = raw.match(/\('j',\s*(\d+)\)/);
  if (junction) return { kind: 'j', key: `j${junction[1]}` };
  const endpoint = raw.match(/\('e',\s*np\.int64\((\d+)\),\s*np\.int64\((\d+)\)\)/);
  if (endpoint) {
    const y = Number(endpoint[1]);
    const x = Number(endpoint[2]);
    return { kind: 'e', key: `e${y}:${x}`, endpoint: { x, y } };
  }
  throw new Error(`Unrecognized RAW node: ${raw}`);
}

interface RawEdgeJson {
  a: string;
  b: string;
  width: number;
  pts: [number, number][];
}

function loadRaw(state: GraphState, file: string, surface: Surface): void {
  const rawEdges = JSON.parse(readFileSync(file, 'utf8')) as RawEdgeJson[];
  // Junction numbers in the RAW files are per-surface (dirt j1 != asphalt j1),
  // so namespace every key by surface before merging both into one graph.
  const prefix = surface === 'dirt' ? 'd' : 'a';
  for (const raw of rawEdges) {
    const a = parseRawNodeKey(raw.a);
    const b = parseRawNodeKey(raw.b);
    const aKey = `${prefix}-${a.key}`;
    const bKey = `${prefix}-${b.key}`;
    const points = raw.pts.map(([x, y]) => ({ x, y })); // RAW pts are [x, y] pairs
    if (!state.nodes.has(aKey)) {
      state.nodes.set(aKey, { key: aKey, ...(a.endpoint ?? points[0]) });
    }
    if (!state.nodes.has(bKey)) {
      state.nodes.set(bKey, { key: bKey, ...(b.endpoint ?? points[points.length - 1]) });
    }
    state.edges.push({ a: aKey, b: bKey, surface, points, widthPx: raw.width, layer: 0 });
  }
}

/**
 * W2.1: build the initial graph by thinning the FINAL mask (Zhang-Suen) and
 * tracing its skeleton, instead of the seed RAW skeleton. The skeleton
 * raster is saved next to the package so verifyWorld can measure axis
 * distances against the same skeleton.
 */
async function loadTraced(
  state: GraphState,
  surface: Surface,
  mask: Uint8Array,
  dt: Float32Array,
  w: number,
  h: number,
): Promise<Uint8Array> {
  const started = Date.now();
  const skeleton = zhangSuenThinning(mask, w, h);
  const outDir = join(PKG, 'graph/raw-final');
  mkdirSync(outDir, { recursive: true });
  await saveMaskPng(join(outDir, `skeleton-${surface}.png`), skeleton, w, h);
  const traced = traceSkeleton(skeleton, dt, w, h);
  const prefix = surface === 'dirt' ? 'd' : 'a';
  for (const [key, pt] of traced.nodes) {
    const namespaced = `${prefix}-${key}`;
    state.nodes.set(namespaced, { key: namespaced, x: pt.x, y: pt.y });
  }
  for (const edge of traced.edges) {
    state.edges.push({
      a: `${prefix}-${edge.aKey}`,
      b: `${prefix}-${edge.bKey}`,
      surface,
      points: edge.points,
      widthPx: edge.widthPx,
      layer: 0,
    });
  }
  console.log(
    `traced ${surface} from final mask: ${traced.nodes.size} nodes, ${traced.edges.length} edges ` +
      `(clusters ${traced.stats.clusters}, endpoints ${traced.stats.endpoints}, selfloops skipped ${traced.stats.selfLoopsSkipped}) in ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
  return skeleton;
}

/**
 * Groom connector edges: route them ALONG the skeleton raster when both
 * endpoints touch the same skeleton component (A* over skeleton pixels),
 * so the connector follows the road instead of cutting a straight chord
 * across junctions/medians. When no skeleton path exists (bridge over
 * water, unclassified deck), keep the straight line but snap interior
 * samples to nearby skeleton pixels where available.
 */
function nearestSkeletonPixel(skel: Uint8Array, w: number, h: number, p: Pt, maxDist: number): number {
  let best = -1;
  let bestD = maxDist;
  const x0 = Math.max(0, Math.floor(p.x - maxDist));
  const x1 = Math.min(w - 1, Math.ceil(p.x + maxDist));
  const y0 = Math.max(0, Math.floor(p.y - maxDist));
  const y1 = Math.min(h - 1, Math.ceil(p.y + maxDist));
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = y * w + x;
      if (!skel[i]) continue;
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  return best;
}

function routeAlongSkeleton(skel: Uint8Array, w: number, h: number, a: Pt, b: Pt): Pt[] | null {
  const start = nearestSkeletonPixel(skel, w, h, a, 20);
  const goal = nearestSkeletonPixel(skel, w, h, b, 20);
  if (start < 0 || goal < 0 || start === goal) return null;
  const n = w * h;
  const dist = new Float32Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const gx = goal % w;
  const gy = (goal / w) | 0;
  const heuristic = (i: number): number => Math.hypot((i % w) - gx, ((i / w) | 0) - gy);
  // Binary heap of [f, index].
  const heapF: number[] = [];
  const heapI: number[] = [];
  const push = (f: number, i: number): void => {
    heapF.push(f);
    heapI.push(i);
    let c = heapF.length - 1;
    while (c > 0) {
      const parent = (c - 1) >> 1;
      if (heapF[parent] <= heapF[c]) break;
      [heapF[parent], heapF[c]] = [heapF[c], heapF[parent]];
      [heapI[parent], heapI[c]] = [heapI[c], heapI[parent]];
      c = parent;
    }
  };
  const pop = (): number => {
    const top = heapI[0];
    const lastF = heapF.pop()!;
    const lastI = heapI.pop()!;
    if (heapF.length > 0) {
      heapF[0] = lastF;
      heapI[0] = lastI;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let smallest = c;
        if (l < heapF.length && heapF[l] < heapF[smallest]) smallest = l;
        if (r < heapF.length && heapF[r] < heapF[smallest]) smallest = r;
        if (smallest === c) break;
        [heapF[smallest], heapF[c]] = [heapF[c], heapF[smallest]];
        [heapI[smallest], heapI[c]] = [heapI[c], heapI[smallest]];
        c = smallest;
      }
    }
    return top;
  };
  dist[start] = 0;
  push(heuristic(start), start);
  while (heapF.length > 0) {
    const cur = pop();
    if (done[cur]) continue;
    done[cur] = 1;
    if (cur === goal) break;
    const cx = cur % w;
    const cy = (cur / w) | 0;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const ni = ny * w + nx;
        if (!skel[ni] || done[ni]) continue;
        const nd = dist[cur] + (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1);
        if (nd < dist[ni] - 1e-9) {
          dist[ni] = nd;
          prev[ni] = cur;
          push(nd + heuristic(ni), ni);
        }
      }
    }
  }
  if (prev[goal] === -1) return null;
  const path: Pt[] = [];
  for (let cur = goal; cur !== -1; cur = prev[cur]) {
    path.push({ x: cur % w, y: (cur / w) | 0 });
    if (cur === start) break;
  }
  path.reverse();
  return path;
}

/**
 * Fallback routing through the surface MASK (DT-weighted least cost) for
 * connectors whose skeleton path is disconnected (junction shadows,
 * median crossings). Stays inside the road and near its centerline.
 */
function routeThroughMask(
  mask: Uint8Array,
  dt: Float32Array,
  distToSkel: Float32Array,
  w: number,
  h: number,
  a: Pt,
  b: Pt,
): Pt[] | null {
  const nearestMask = (p: Pt, maxDist: number): number => {
    let best = -1;
    let bestD = maxDist;
    const x0 = Math.max(0, Math.floor(p.x - maxDist));
    const x1 = Math.min(w - 1, Math.ceil(p.x + maxDist));
    const y0 = Math.max(0, Math.floor(p.y - maxDist));
    const y1 = Math.min(h - 1, Math.ceil(p.y + maxDist));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const i = y * w + x;
        if (!mask[i]) continue;
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    return best;
  };
  const start = nearestMask(a, 90);
  const goal = nearestMask(b, 90);
  if (start < 0 || goal < 0 || start === goal) return null;
  const pad = 90;
  const xMin = Math.max(0, Math.floor(Math.min(a.x, b.x)) - pad);
  const xMax = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x)) + pad);
  const yMin = Math.max(0, Math.floor(Math.min(a.y, b.y)) - pad);
  const yMax = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y)) + pad);
  const gx = goal % w;
  const gy = (goal / w) | 0;
  const dist = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const done = new Set<number>();
  const heapF: number[] = [];
  const heapI: number[] = [];
  const push = (f: number, i: number): void => {
    heapF.push(f);
    heapI.push(i);
    let c = heapF.length - 1;
    while (c > 0) {
      const parent = (c - 1) >> 1;
      if (heapF[parent] <= heapF[c]) break;
      [heapF[parent], heapF[c]] = [heapF[c], heapF[parent]];
      [heapI[parent], heapI[c]] = [heapI[c], heapI[parent]];
      c = parent;
    }
  };
  const pop = (): number => {
    const top = heapI[0];
    const lastF = heapF.pop()!;
    const lastI = heapI.pop()!;
    if (heapF.length > 0) {
      heapF[0] = lastF;
      heapI[0] = lastI;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let smallest = c;
        if (l < heapF.length && heapF[l] < heapF[smallest]) smallest = l;
        if (r < heapF.length && heapF[r] < heapF[smallest]) smallest = r;
        if (smallest === c) break;
        [heapF[smallest], heapF[c]] = [heapF[c], heapF[smallest]];
        [heapI[smallest], heapI[c]] = [heapI[c], heapI[smallest]];
        c = smallest;
      }
    }
    return top;
  };
  push(Math.hypot((start % w) - gx, ((start / w) | 0) - gy), start);
  while (heapF.length > 0) {
    const cur = pop();
    if (done.has(cur)) continue;
    done.add(cur);
    if (cur === goal) break;
    const cx = cur % w;
    const cy = (cur / w) | 0;
    const curDist = dist.get(cur) ?? Infinity;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < xMin || nx > xMax || ny < yMin || ny > yMax) continue;
        const ni = ny * w + nx;
        if (!mask[ni] || done.has(ni)) continue;
        // Hug the skeleton where one exists (cost grows with distance to
        // it), stay on the road elsewhere (small DT term).
        const stepCost =
          (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1) * (1 + distToSkel[ni] * 0.35 + 2 / (dt[ni] + 1));
        const nd = curDist + stepCost;
        if (nd < (dist.get(ni) ?? Infinity) - 1e-9) {
          dist.set(ni, nd);
          prev.set(ni, cur);
          push(nd + Math.hypot(nx - gx, ny - gy), ni);
        }
      }
    }
  }
  if (!prev.has(goal)) return null;
  const path: Pt[] = [];
  for (let cur: number | undefined = goal; cur !== undefined; cur = prev.get(cur)) {
    path.push({ x: cur % w, y: (cur / w) | 0 });
    if (cur === start) break;
  }
  path.reverse();
  return path;
}

function groomConnectors(
  state: GraphState,
  skeletons: Record<Surface, Uint8Array>,
  masks: Record<Surface, Uint8Array>,
  dists: Record<Surface, Float32Array>,
  w: number,
  h: number,
): number {
  // Distance-to-skeleton raster per surface, for scoring candidates with
  // the same quantity verifyWorld reports (worst on-road sample).
  const distToSkel: Record<Surface, Float32Array> = {} as Record<Surface, Float32Array>;
  for (const surface of ['asphalt', 'dirt'] as Surface[]) {
    const inverted = new Uint8Array(w * h);
    for (let i = 0; i < inverted.length; i += 1) inverted[i] = skeletons[surface][i] ? 0 : 1;
    distToSkel[surface] = distanceToBackground(inverted, w, h);
  }
  const scoreCandidate = (surface: Surface, points: Pt[]): number => {
    let worst = 0;
    for (const p of samplePoints(points, 5)) {
      const x = Math.min(w - 1, Math.max(0, Math.round(p.x)));
      const y = Math.min(h - 1, Math.max(0, Math.round(p.y)));
      if (!masks[surface][y * w + x]) continue;
      worst = Math.max(worst, distToSkel[surface][y * w + x]);
    }
    return worst;
  };
  const withEndpoints = (first: Pt, pts: Pt[], last: Pt): Pt[] =>
    [first, ...pts, last].filter((p, i, arr) => i === 0 || p.x !== arr[i - 1].x || p.y !== arr[i - 1].y);

  let groomed = 0;
  for (const edge of state.edges) {
    // Connectors and underpass pieces (layer -1) are the approximations.
    if (!(edge.connector || edge.layer === -1) || edge.points.length < 2) continue;
    const first = edge.points[0];
    const last = edge.points[edge.points.length - 1];
    const candidates: Pt[][] = [edge.points];
    const skeletonRouted = routeAlongSkeleton(skeletons[edge.surface], w, h, first, last);
    if (skeletonRouted && skeletonRouted.length >= 2) {
      candidates.push(withEndpoints(first, rdp(skeletonRouted, 2), last));
    }
    const maskRouted = routeThroughMask(masks[edge.surface], dists[edge.surface], distToSkel[edge.surface], w, h, first, last);
    if (maskRouted && maskRouted.length >= 2) {
      candidates.push(withEndpoints(first, rdp(maskRouted, 2), last));
    }
    const samples = samplePoints(edge.points, 6);
    if (samples.length > 2) {
      const snapped: Pt[] = [samples[0]];
      let snappedAny = false;
      for (let i = 1; i + 1 < samples.length; i += 1) {
        const hitIdx = nearestSkeletonPixel(skeletons[edge.surface], w, h, samples[i], 30);
        if (hitIdx >= 0) {
          snapped.push({ x: hitIdx % w, y: (hitIdx / w) | 0 });
          snappedAny = true;
        } else {
          snapped.push(samples[i]);
        }
      }
      snapped.push(samples[samples.length - 1]);
      if (snappedAny) {
        candidates.push(snapped.filter((p, i, arr) => i === 0 || p.x !== arr[i - 1].x || p.y !== arr[i - 1].y));
      }
    }
    let best = candidates[0];
    let bestScore = scoreCandidate(edge.surface, best);
    const candidateScores = [bestScore];
    for (let i = 1; i < candidates.length; i += 1) {
      const score = scoreCandidate(edge.surface, candidates[i]);
      candidateScores.push(score);
      if (score < bestScore - 1e-9) {
        best = candidates[i];
        bestScore = score;
      }
    }
    if (process.env.WORLD_DEBUG && bestScore > 15) {
      console.log(
        `groom debug ${edge.surface} layer=${edge.layer} conn=${edge.connector === true} scores=${candidateScores.map((s) => s.toFixed(1)).join(',')} pts=${edge.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')}`,
      );
    }
    if (best !== edge.points) {
      edge.points = best;
      groomed += 1;
    }
  }
  return groomed;
}

// ---------- curation phases ----------

function mergeCloseNodes(state: GraphState, radius: number): void {
  const parent = new Map<string, string>();
  for (const key of state.nodes.keys()) parent.set(key, key);
  const find = (k: string): string => {
    let root = k;
    while (parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  const keys = [...state.nodes.keys()];
  const grid = new Map<string, string[]>();
  const cellOf = (n: GNode): string => `${Math.floor(n.x / radius)}:${Math.floor(n.y / radius)}`;
  for (const key of keys) {
    const node = state.nodes.get(key)!;
    const [cx, cy] = cellOf(node).split(':').map(Number);
    for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
      for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
        for (const otherKey of grid.get(`${gx}:${gy}`) ?? []) {
          const other = state.nodes.get(otherKey)!;
          if (dist(node, other) <= radius && find(key) !== find(otherKey)) {
            parent.set(find(otherKey), find(key));
          }
        }
      }
    }
    const cell = cellOf(node);
    if (!grid.has(cell)) grid.set(cell, []);
    grid.get(cell)!.push(key);
  }
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const root = find(key);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(key);
  }
  const remap = new Map<string, string>();
  const merged = new Map<string, GNode>();
  for (const [root, members] of groups) {
    let x = 0;
    let y = 0;
    for (const member of members) {
      x += state.nodes.get(member)!.x;
      y += state.nodes.get(member)!.y;
    }
    x /= members.length;
    y /= members.length;
    merged.set(root, { key: root, x, y });
    for (const member of members) remap.set(member, root);
  }
  state.nodes = merged;
  state.edges = state.edges
    .map((e) => ({ ...e, a: remap.get(e.a)!, b: remap.get(e.b)! }))
    .filter((e) => e.a !== e.b);
}

function contractShortEdges(state: GraphState, maxLen: number): void {
  for (;;) {
    let candidate: GEdge | null = null;
    let candidateLen = Infinity;
    for (const edge of state.edges) {
      const len = edgeLength(edge.points);
      if (len < maxLen && len < candidateLen) {
        candidate = edge;
        candidateLen = len;
      }
    }
    if (!candidate) return;
    const [keep, drop] = candidate.a === candidate.b ? [candidate.a, candidate.b] : [candidate.a, candidate.b];
    state.edges = state.edges.filter((e) => e !== candidate);
    for (const edge of state.edges) {
      if (edge.a === drop) edge.a = keep;
      if (edge.b === drop) edge.b = keep;
    }
    state.edges = state.edges.filter((e) => e.a !== e.b);
    state.nodes.delete(drop);
  }
}

function pruneSpurs(state: GraphState, maxLen: number): number {
  // Path-based pruning: walk from each leaf through degree-2 nodes; only
  // remove the whole path when its TOTAL length is < maxLen. Per-edge
  // pruning cascades and eats real road segments that the tracer fragmented
  // into short pieces between junction clusters (W2.1 traced skeleton).
  let removed = 0;
  for (;;) {
    const deg = degrees(state);
    let prunedThisRound = false;
    for (const [leafKey, degree] of deg) {
      if (degree !== 1) continue;
      const path: GEdge[] = [];
      let current = leafKey;
      let total = 0;
      for (;;) {
        const next = incidentEdges(state, current).find((e) => !path.includes(e));
        if (!next) break;
        path.push(next);
        total += edgeLength(next.points);
        const other = next.a === current ? next.b : next.a;
        if ((deg.get(other) ?? 0) !== 2) {
          current = other;
          break;
        }
        current = other;
        if (total >= maxLen) break;
      }
      if (path.length === 0 || total >= maxLen) continue;
      // Never prune bridge/deck approaches: mask breaks there leave short
      // leaf fragments that are real road pieces (e.g. D7 truss).
      if (path.some((e) => e.points.some((p) => nearDeck(p.x, p.y)))) continue;
      const pathSet = new Set(path);
      state.edges = state.edges.filter((e) => !pathSet.has(e));
      // Delete interior degree-2 nodes of the path (not the junction end).
      for (const edge of path) {
        for (const key of [edge.a, edge.b]) {
          if (key !== current && incidentEdges(state, key).every((e) => pathSet.has(e))) {
            state.nodes.delete(key);
          }
        }
      }
      removed += path.length;
      prunedThisRound = true;
      break;
    }
    if (!prunedThisRound) return removed;
  }
}

function dissolveDegree2(state: GraphState): number {
  let dissolved = 0;
  for (;;) {
    const deg = degrees(state);
    const adjacency = new Map<string, GEdge[]>();
    for (const edge of state.edges) {
      if (!adjacency.has(edge.a)) adjacency.set(edge.a, []);
      if (!adjacency.has(edge.b)) adjacency.set(edge.b, []);
      adjacency.get(edge.a)!.push(edge);
      adjacency.get(edge.b)!.push(edge);
    }
    let did = false;
    for (const [key, degree] of deg) {
      if (degree !== 2) continue;
      const [e1, e2] = adjacency.get(key) ?? [];
      if (!e1 || !e2) continue;
      const other1 = e1.a === key ? e1.b : e1.a;
      const other2 = e2.a === key ? e2.b : e2.a;
      if (other1 === other2) continue; // parallel pair / loop: leave it
      const p1 = orient(e1, other1); // ends at key
      const p2 = orient(e2, key); // starts at key
      const len1 = edgeLength(p1);
      const len2 = edgeLength(p2);
      const merged: GEdge = {
        a: other1,
        b: other2,
        surface: e1.surface,
        points: [...p1, ...p2.slice(1)],
        widthPx: (e1.widthPx * len1 + e2.widthPx * len2) / Math.max(1, len1 + len2),
        layer: e1.layer,
        name: e1.name ?? e2.name,
        deckId: e1.deckId ?? e2.deckId,
        connector: e1.connector || e2.connector,
      };
      if (merged.surface !== e2.surface) continue; // never dissolve across surfaces
      state.edges = state.edges.filter((e) => e !== e1 && e !== e2);
      state.edges.push(merged);
      state.nodes.delete(key);
      dissolved += 1;
      did = true;
      break;
    }
    if (!did) return dissolved;
  }
}

function samplePoints(points: Pt[], stepPx: number): Pt[] {
  const out: Pt[] = [];
  const total = edgeLength(points);
  const steps = Math.max(1, Math.round(total / stepPx));
  for (let i = 0; i <= steps; i += 1) out.push(pointAtS(points, (total / steps) * i));
  return out;
}

function pruneOffMask(state: GraphState, masks: Record<Surface, Uint8Array>, w: number, h: number): number {
  let removed = 0;
  state.edges = state.edges.filter((edge) => {
    const mask = masks[edge.surface];
    const samples = samplePoints(edge.points, 10);
    let inside = 0;
    for (const p of samples) {
      const x = Math.min(w - 1, Math.max(0, Math.round(p.x)));
      const y = Math.min(h - 1, Math.max(0, Math.round(p.y)));
      if (mask[y * w + x]) inside += 1;
    }
    const keep = samples.length === 0 || inside / samples.length >= OFF_MASK_MIN_FRACTION;
    if (!keep) removed += 1;
    return keep;
  });
  return removed;
}

function measureWidths(state: GraphState, dists: Record<Surface, Float32Array>, w: number, h: number): void {
  for (const edge of state.edges) {
    const dt = dists[edge.surface];
    const samples: number[] = [];
    // Sample uniformly by arc length, excluding junction zones near the
    // endpoints where DT is inflated by the junction blob. (W2.1 tried
    // area/length widths: junction Voronoi wedges inflate short edges
    // far more than DT sampling does — see w2-report.)
    const totalLen = edgeLength(edge.points);
    const margin = Math.min(14, totalLen * 0.25);
    const steps = Math.max(1, Math.ceil(totalLen / 6));
    for (let s = 0; s <= steps; s += 1) {
      const arc = (totalLen / steps) * s;
      if (arc < margin || arc > totalLen - margin) continue;
      const p = pointAtS(edge.points, arc);
      const x = Math.min(w - 1, Math.max(0, Math.round(p.x)));
      const y = Math.min(h - 1, Math.max(0, Math.round(p.y)));
      const value = dt[y * w + x];
      if (value > 0 && value < 1000) samples.push(value * 2);
    }
    if (samples.length === 0) continue;
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];
    edge.widthPx = round1(Math.min(130, Math.max(12, median)));
  }
}

function pruneOrphanNodes(state: GraphState): number {
  const deg = degrees(state);
  let removed = 0;
  for (const [key, degree] of deg) {
    if (degree === 0) {
      state.nodes.delete(key);
      removed += 1;
    }
  }
  return removed;
}

function connectSameSurface(state: GraphState): number {
  let added = 0;
  for (;;) {
    const compAsphalt = components(state, 'asphalt');
    const compDirt = components(state, 'dirt');
    const compOf = (key: string, surface: Surface): number =>
      (surface === 'asphalt' ? compAsphalt : compDirt).get(key) ?? -1;
    // Candidates are surface-leaves (degree 1 within their own surface),
    // which includes junction nodes where the other surface already meets.
    let best: { a: string; b: string; d: number; surface: Surface } | null = null;
    for (const surface of ['asphalt', 'dirt'] as Surface[]) {
      const degSurface = degrees(state, surface);
      const surfLeaves = [...degSurface].filter(([, d]) => d === 1).map(([k]) => k);
      const edgeOf = (k: string): GEdge | undefined => incidentEdges(state, k).find((e) => e.surface === surface);
      for (let i = 0; i < surfLeaves.length; i += 1) {
        for (let j = i + 1; j < surfLeaves.length; j += 1) {
          const ka = surfLeaves[i];
          const kb = surfLeaves[j];
          if (compOf(ka, surface) === compOf(kb, surface)) continue;
          if (state.edges.some((e) => (e.a === ka && e.b === kb) || (e.a === kb && e.b === ka))) continue;
          const na = state.nodes.get(ka)!;
          const nb = state.nodes.get(kb)!;
          const d = dist(na, nb);
          // Wider gaps are allowed only across a deck crossing (bridge/underpass
          // breaks the surface mask there, e.g. D1 dirt gap and the D8 bridge).
          const midX = (na.x + nb.x) / 2;
          const midY = (na.y + nb.y) / 2;
          const acrossDeck = DECKS.some((deck) => Math.hypot(midX - deck.cx, midY - deck.cy) <= 95);
          const allowed = d <= SAME_SURFACE_GAP_PX || (acrossDeck && d <= 340);
          if (allowed && (!best || d < best.d)) best = { a: ka, b: kb, d, surface };
          void edgeOf;
        }
      }
    }
    if (!best) {
      // Diagnostics: smallest remaining cross-component leaf gaps per surface.
      for (const surface of ['asphalt', 'dirt'] as Surface[]) {
        const pairs: { d: number; a: Pt; b: Pt }[] = [];
        const degSurface = degrees(state, surface);
        const surfaceLeaves = [...degSurface].filter(([, d]) => d === 1).map(([k]) => k);
        for (let i = 0; i < surfaceLeaves.length; i += 1) {
          for (let j = i + 1; j < surfaceLeaves.length; j += 1) {
            const ka = surfaceLeaves[i];
            const kb = surfaceLeaves[j];
            if (compOf(ka, surface) === compOf(kb, surface)) continue;
            pairs.push({ d: dist(state.nodes.get(ka)!, state.nodes.get(kb)!), a: state.nodes.get(ka)!, b: state.nodes.get(kb)! });
          }
        }
        pairs.sort((x, y) => x.d - y.d);
        const shown = pairs.slice(0, 6).map((p) => `${p.d.toFixed(0)}px (${Math.round(p.a.x)},${Math.round(p.a.y)})->(${Math.round(p.b.x)},${Math.round(p.b.y)})`);
        console.log(`gap candidates ${surface} (threshold ${SAME_SURFACE_GAP_PX}): ${shown.join('; ') || 'none'}`);
      }
      return added;
    }
    const ea = incidentEdges(state, best.a).find((e) => e.surface === best.surface)!;
    const eb = incidentEdges(state, best.b).find((e) => e.surface === best.surface)!;
    state.edges.push({
      a: best.a,
      b: best.b,
      surface: best.surface,
      points: [state.nodes.get(best.a)!, state.nodes.get(best.b)!].map((n) => ({ x: n.x, y: n.y })),
      widthPx: round1((ea.widthPx + eb.widthPx) / 2),
      layer: 0,
      connector: true,
    });
    added += 1;
  }
}

function pruneTinyComponents(state: GraphState): number {
  const comp = components(state);
  const byComp = new Map<number, string[]>();
  for (const [key, id] of comp) {
    if (!byComp.has(id)) byComp.set(id, []);
    byComp.get(id)!.push(key);
  }
  let largest = 0;
  let largestSize = 0;
  for (const [id, members] of byComp) {
    if (members.length > largestSize) {
      largestSize = members.length;
      largest = id;
    }
  }
  let removedEdges = 0;
  for (const [id, members] of byComp) {
    if (id === largest) continue;
    const memberSet = new Set(members);
    const compEdges = state.edges.filter((e) => memberSet.has(e.a));
    const totalLen = compEdges.reduce((sum, e) => sum + edgeLength(e.points), 0);
    if (compEdges.length <= 2 && totalLen < 80) {
      state.edges = state.edges.filter((e) => !memberSet.has(e.a));
      for (const member of members) state.nodes.delete(member);
      removedEdges += compEdges.length;
    }
  }
  return removedEdges;
}

/** Connect small surviving components to the main graph at their nearest approach. */
function connectSmallComponents(state: GraphState): number {
  let added = 0;
  for (;;) {
    const comp = components(state);
    const byComp = new Map<number, string[]>();
    for (const [key, id] of comp) {
      if (!byComp.has(id)) byComp.set(id, []);
      byComp.get(id)!.push(key);
    }
    if (byComp.size <= 1) return added;
    let largestId = 0;
    let largestSize = 0;
    for (const [id, members] of byComp) {
      if (members.length > largestSize) {
        largestSize = members.length;
        largestId = id;
      }
    }
    let best: { nodeKey: string; edge: GEdge; near: NearestOnEdge; d: number; compId: number } | null = null;
    for (const [id, members] of byComp) {
      if (id === largestId) continue;
      const memberSet = new Set(members);
      for (const key of members) {
        const node = state.nodes.get(key)!;
        for (const edge of state.edges) {
          if (memberSet.has(edge.a) || memberSet.has(edge.b)) continue;
          const near = nearestOnPolyline(edge.points, node);
          if (near.dist <= 450 && (!best || near.dist < best.d)) best = { nodeKey: key, edge, near, d: near.dist, compId: id };
        }
      }
    }
    if (!best) return added;
    const joinKey = splitAtNearest(state, best.edge, best.near);
    const ownEdge = incidentEdges(state, best.nodeKey)[0];
    const node = state.nodes.get(best.nodeKey)!;
    state.edges.push({
      a: best.nodeKey,
      b: joinKey,
      surface: ownEdge.surface,
      points: [{ x: node.x, y: node.y }, best.near.point],
      widthPx: ownEdge.widthPx,
      layer: 0,
      connector: true,
    });
    added += 1;
    if (added > 20) throw new Error('small-component connect did not converge');
  }
}

function nearDeck(x: number, y: number): boolean {
  return DECKS.some((deck) => Math.hypot(x - deck.cx, y - deck.cy) <= DECK_EXCLUSION_PX);
}

function connectCrossSurface(state: GraphState): number {
  let added = 0;
  for (;;) {
    const comp = components(state);
    type Candidate =
      | { kind: 'edge'; leaf: string; edge: GEdge; s: number; point: Pt; d: number }
      | { kind: 'leaf'; leaf: string; otherLeaf: string; d: number };
    let best: Candidate | null = null;
    for (const surface of ['asphalt', 'dirt'] as Surface[]) {
      const otherSurface: Surface = surface === 'asphalt' ? 'dirt' : 'asphalt';
      const degSurface = degrees(state, surface);
      const degOther = degrees(state, otherSurface);
      const degAll = degrees(state);
      for (const [key, degree] of degSurface) {
        // Pure leaves only: a node already touching both surfaces is a junction.
        if (degree !== 1 || (degAll.get(key) ?? 0) !== 1) continue;
        const node = state.nodes.get(key)!;
        if (nearDeck(node.x, node.y)) continue;
        // nearest other-surface edge
        for (const edge of state.edges) {
          if (edge.surface !== otherSurface) continue;
          if (edge.a === key || edge.b === key) continue;
          const near = nearestOnPolyline(edge.points, node);
          if (near.dist <= 1) continue; // already at that edge/node
          if (near.dist <= CROSS_EDGE_PX && (!best || near.dist < best.d)) {
            best = { kind: 'edge', leaf: key, edge, s: near.s, point: near.point, d: near.dist };
          }
        }
        // nearest other-surface leaf
        for (const [otherKey, otherDegree] of degOther) {
          if (otherDegree !== 1 || otherKey === key) continue;
          const other = state.nodes.get(otherKey)!;
          const d = dist(node, other);
          if (d <= CROSS_LEAF_PX && (!best || d < best.d)) {
            best = { kind: 'leaf', leaf: key, otherLeaf: otherKey, d };
          }
        }
      }
      void comp;
    }
    if (!best) return added;
    if (best.kind === 'edge') {
      const { pieces, keys } = splitEdge(state, best.edge, [best.s]);
      replaceEdge(state, best.edge, pieces);
      // Projection at an existing endpoint: no new node, join at that endpoint.
      const joinKey = keys[0] ?? (best.s < edgeLength(best.edge.points) / 2 ? best.edge.a : best.edge.b);
      const leafEdge = incidentEdges(state, best.leaf)[0];
      state.edges.push({
        a: best.leaf,
        b: joinKey,
        surface: leafEdge.surface,
        points: [{ x: state.nodes.get(best.leaf)!.x, y: state.nodes.get(best.leaf)!.y }, best.point],
        widthPx: leafEdge.widthPx,
        layer: 0,
        connector: true,
      });
    } else {
      const leafEdge = incidentEdges(state, best.leaf)[0];
      state.edges.push({
        a: best.leaf,
        b: best.otherLeaf,
        surface: leafEdge.surface,
        points: [
          { x: state.nodes.get(best.leaf)!.x, y: state.nodes.get(best.leaf)!.y },
          { x: state.nodes.get(best.otherLeaf)!.x, y: state.nodes.get(best.otherLeaf)!.y },
        ],
        widthPx: leafEdge.widthPx,
        layer: 0,
        connector: true,
      });
    }
    added += 1;
    if (added > 60) throw new Error(`cross-surface connect did not converge, last=${JSON.stringify(best)}`);
  }
}

function pickEdge(state: GraphState, surface: Surface, center: Pt, dir?: [number, number]): { edge: GEdge; near: NearestOnEdge } | null {
  let best: { edge: GEdge; near: NearestOnEdge; score: number } | null = null;
  for (const edge of state.edges) {
    if (edge.surface !== surface || edge.deckId) continue;
    const near = nearestOnPolyline(edge.points, center);
    let score = near.dist;
    if (dir) {
      const alignment = Math.abs(near.dir[0] * dir[0] + near.dir[1] * dir[1]);
      score += (1 - alignment) * 60;
    }
    if (!best || score < best.score) best = { edge, near, score };
  }
  if (!best || best.near.dist > 90) return null;
  return { edge: best.edge, near: best.near };
}

function ptOf(state: GraphState, key: string): Pt {
  const node = state.nodes.get(key)!;
  return { x: node.x, y: node.y };
}

interface WalkResult {
  /** Points from the start node outward, ending at the boundary point. */
  points: Pt[];
  traversed: GEdge[];
  partial: { edge: GEdge; fromKey: string; sFrom: number; taken: number } | null;
  boundaryKey: string | null;
}

function walkDirection(
  state: GraphState,
  surface: Surface,
  startKey: string,
  firstEdge: GEdge,
  maxLen: number,
): WalkResult {
  const points: Pt[] = [ptOf(state, startKey)];
  const traversed: GEdge[] = [];
  let currentKey = startKey;
  let edge = firstEdge;
  let remaining = maxLen;
  for (;;) {
    if (edge.deckId) return { points, traversed, partial: null, boundaryKey: currentKey };
    const oriented = orient(edge, currentKey);
    const len = edgeLength(oriented);
    if (len <= remaining + 1) {
      traversed.push(edge);
      points.push(...oriented.slice(1));
      remaining -= len;
      const nextKey = edge.a === currentKey ? edge.b : edge.a;
      const surfIncident = incidentEdges(state, nextKey).filter((e) => e.surface === surface);
      const stop =
        remaining <= 0.01 ||
        state.nodeLabels.has(nextKey) ||
        incidentEdges(state, nextKey).some((e) => e.deckId) ||
        surfIncident.length !== 2 ||
        incidentEdges(state, nextKey).length !== surfIncident.length;
      if (stop) return { points, traversed, partial: null, boundaryKey: nextKey };
      const inDirPt = oriented[oriented.length - 1];
      const inDirFrom = oriented[oriented.length - 2];
      const inLen = Math.max(1e-6, dist(inDirFrom, inDirPt));
      const inDir: [number, number] = [(inDirPt.x - inDirFrom.x) / inLen, (inDirPt.y - inDirFrom.y) / inLen];
      let nextEdge: GEdge | null = null;
      let bestDot = -Infinity;
      for (const candidate of surfIncident) {
        if (candidate === edge) continue;
        const co = orient(candidate, nextKey);
        const segLen = Math.max(1e-6, dist(co[0], co[1]));
        const dot = ((co[1].x - co[0].x) / segLen) * inDir[0] + ((co[1].y - co[0].y) / segLen) * inDir[1];
        if (dot > bestDot) {
          bestDot = dot;
          nextEdge = candidate;
        }
      }
      if (!nextEdge) return { points, traversed, partial: null, boundaryKey: nextKey };
      currentKey = nextKey;
      edge = nextEdge;
      continue;
    }
    const boundaryPoint = pointAtS(oriented, remaining);
    points.push(boundaryPoint);
    return {
      points,
      traversed,
      partial: { edge, fromKey: currentKey, sFrom: remaining, taken: remaining },
      boundaryKey: null,
    };
  }
}

interface DeckPieceResult {
  edge: GEdge;
  inKey: string;
  outKey: string;
}

/**
 * Build one merged deck edge: walk ±halfPx along the surface path through the
 * crossing (RAW edges are short, so the deck zone spans several of them) and
 * replace that chain with a single edge. Stops at junctions, existing labels
 * or other decks instead of swallowing them.
 */
function splitAtNearest(state: GraphState, edge: GEdge, near: NearestOnEdge): string {
  const total = edgeLength(edge.points);
  if (near.s <= 0.01 || near.s >= total - 0.01) {
    return near.s < total / 2 ? edge.a : edge.b;
  }
  const { pieces, keys } = splitEdge(state, edge, [near.s]);
  replaceEdge(state, edge, pieces);
  return keys[0];
}

/**
 * Bridge decks whose surface the mask missed entirely (D8's bright concrete):
 * connect the nearest same-surface edge points on opposite sides of the
 * center with a straight connector through the center, then let the normal
 * deck split work on it.
 */
function createDeckConnector(state: GraphState, surface: Surface, center: Pt): boolean {
  // Nearest edge point of ANY surface to the center (one bank), then the
  // nearest point of the opposite surface to the reflected target (other bank).
  let best1: { edge: GEdge; near: NearestOnEdge } | null = null;
  for (const edge of state.edges) {
    if (edge.deckId) continue;
    const near = nearestOnPolyline(edge.points, center);
    if (!best1 || near.dist < best1.near.dist) best1 = { edge, near };
  }
  if (!best1) return false;
  const reflected: Pt = { x: 2 * center.x - best1.near.point.x, y: 2 * center.y - best1.near.point.y };
  let best2: { edge: GEdge; near: NearestOnEdge } | null = null;
  for (const edge of state.edges) {
    if (edge.surface === best1.edge.surface || edge.deckId || edge === best1.edge) continue;
    const near = nearestOnPolyline(edge.points, reflected);
    if (!best2 || near.dist < best2.near.dist) best2 = { edge, near };
  }
  if (!best2 || best2.near.dist > 130) return false;
  const key1 = splitAtNearest(state, best1.edge, best1.near);
  const key2 = splitAtNearest(state, best2.edge, best2.near);
  if (key1 === key2) return false;
  state.edges.push({
    a: key1,
    b: key2,
    surface,
    points: [best1.near.point, { x: center.x, y: center.y }, best2.near.point],
    widthPx: round1((best1.edge.widthPx + best2.edge.widthPx) / 2),
    layer: 0,
    connector: true,
  });
  return true;
}

function buildDeckPiece(
  state: GraphState,
  surface: Surface,
  center: Pt,
  dirHint: [number, number] | undefined,
  halfPx: number,
  layer: number,
): DeckPieceResult | null {
  let picked = pickEdge(state, surface, center, dirHint);
  if (!picked && createDeckConnector(state, surface, center)) {
    picked = pickEdge(state, surface, center, dirHint);
  }
  if (process.env.WORLD_DEBUG) {
    console.log(`buildDeckPiece ${surface} @(${center.x},${center.y}): picked=${picked ? `${picked.edge.surface} d=${picked.near.dist.toFixed(1)} deckId=${picked.edge.deckId ?? '-'} a=${picked.edge.a} b=${picked.edge.b}` : 'null'}`);
  }
  if (!picked || picked.edge.deckId) return null;
  let centerKey: string;
  const total = edgeLength(picked.edge.points);
  if (picked.near.s <= 0.01 || picked.near.s >= total - 0.01) {
    centerKey = picked.near.s < total / 2 ? picked.edge.a : picked.edge.b;
  } else {
    const { pieces, keys } = splitEdge(state, picked.edge, [picked.near.s]);
    replaceEdge(state, picked.edge, pieces);
    centerKey = keys[0];
  }
  const startEdges = incidentEdges(state, centerKey).filter((e) => e.surface === surface);
  if (startEdges.length === 0) return null;
  // Pick the most opposite pair of starting edges when at a junction.
  const dirOf = (edge: GEdge): [number, number] => {
    const pts = orient(edge, centerKey);
    const len = Math.max(1e-6, dist(pts[0], pts[1]));
    return [(pts[1].x - pts[0].x) / len, (pts[1].y - pts[0].y) / len];
  };
  let first: GEdge = startEdges[0];
  let second: GEdge | null = null;
  if (startEdges.length > 1) {
    let bestDot = Infinity;
    for (let i = 0; i < startEdges.length; i += 1) {
      for (let j = i + 1; j < startEdges.length; j += 1) {
        const d1 = dirOf(startEdges[i]);
        const d2 = dirOf(startEdges[j]);
        const dot = d1[0] * d2[0] + d1[1] * d2[1];
        if (dot < bestDot) {
          bestDot = dot;
          first = startEdges[i];
          second = startEdges[j];
        }
      }
    }
    if (!second) second = startEdges.find((e) => e !== first) ?? null;
  }
  const chains: WalkResult[] = [walkDirection(state, surface, centerKey, first, halfPx)];
  if (second) chains.push(walkDirection(state, surface, centerKey, second, halfPx));
  // Bail before mutating anything if the walk would close on itself.
  if (
    (chains.length === 2 &&
      !chains[0].partial &&
      !chains[1].partial &&
      chains[0].boundaryKey &&
      chains[0].boundaryKey === chains[1].boundaryKey) ||
    (chains.length === 1 && !chains[0].partial && chains[0].boundaryKey === centerKey)
  ) {
    return null;
  }

  const boundaryKeys: string[] = [];
  let widthSum = 0;
  let widthLen = 0;
  for (const chain of chains) {
    for (const edge of chain.traversed) {
      widthSum += edge.widthPx * edgeLength(edge.points);
      widthLen += edgeLength(edge.points);
    }
    if (chain.partial) {
      const { edge, fromKey, sFrom, taken } = chain.partial;
      widthSum += edge.widthPx * taken;
      widthLen += taken;
      const totalEdge = edgeLength(edge.points);
      const sAlong = edge.a === fromKey ? sFrom : totalEdge - sFrom;
      const { pieces, keys } = splitEdge(state, edge, [sAlong]);
      replaceEdge(state, edge, pieces);
      const boundaryKey = keys[0] ?? (sAlong < totalEdge / 2 ? edge.a : edge.b);
      boundaryKeys.push(boundaryKey);
      const insidePiece = pieces.find((p) => p.a === fromKey || p.b === fromKey);
      if (insidePiece && pieces.length > 1) {
        state.edges = state.edges.filter((e) => e !== insidePiece);
      }
    } else {
      boundaryKeys.push(chain.boundaryKey ?? centerKey);
    }
  }
  // Remove consumed chain edges, then add the merged deck edge.
  for (const chain of chains) {
    for (const edge of chain.traversed) {
      state.edges = state.edges.filter((e) => e !== edge);
    }
  }
  const chainPoints = chains.map((c) => c.points);
  const points =
    chainPoints.length === 2
      ? [...chainPoints[0]].reverse().concat(chainPoints[1].slice(1))
      : chainPoints[0];
  const inKey = chainPoints.length === 2 ? boundaryKeys[0] : centerKey;
  const outKey = boundaryKeys[boundaryKeys.length - 1];
  const deckEdge: GEdge = {
    a: inKey,
    b: outKey,
    surface,
    points,
    widthPx: widthLen > 0 ? round1(widthSum / widthLen) : 40,
    layer,
  };
  state.edges.push(deckEdge);
  pruneOrphanNodes(state);
  return { edge: deckEdge, inKey, outKey };
}

function applyDecks(state: GraphState): { decks: DeckSegment[]; unresolved: string[] } {
  const decks: DeckSegment[] = [];
  const unresolved: string[] = [];
  for (const spec of DECKS) {
    const center = { x: spec.cx, y: spec.cy };
    const upperLayer = spec.lowerSurface === 'river' ? 0 : 1;
    const upper = buildDeckPiece(state, spec.upperSurface, center, spec.upperDir, spec.halfPx, upperLayer);
    if (!upper) {
      unresolved.push(`${spec.id}: no ${spec.upperSurface} edge near (${spec.cx},${spec.cy})`);
      continue;
    }
    upper.edge.deckId = spec.id;
    if (!state.nodeLabels.has(upper.inKey)) {
      state.nodeLabels.set(upper.inKey, { id: `${spec.id.toLowerCase()}-in`, layer: upperLayer });
    }
    if (!state.nodeLabels.has(upper.outKey)) {
      state.nodeLabels.set(upper.outKey, { id: `${spec.id.toLowerCase()}-out`, layer: upperLayer });
    }

    if (spec.lowerSurface !== 'river') {
      const crossPoint = pointAtS(upper.edge.points, edgeLength(upper.edge.points) / 2);
      const lower = buildDeckPiece(state, spec.lowerSurface, crossPoint, spec.lowerDir, spec.halfPx, -1);
      if (lower) {
        if (!state.nodeLabels.has(lower.inKey)) {
          state.nodeLabels.set(lower.inKey, { id: `${spec.id.toLowerCase()}-under-in`, layer: -1 });
        }
        if (!state.nodeLabels.has(lower.outKey)) {
          state.nodeLabels.set(lower.outKey, { id: `${spec.id.toLowerCase()}-under-out`, layer: -1 });
        }
      } else {
        unresolved.push(`${spec.id}: lower ${spec.lowerSurface} piece not found`);
      }
    }

    // Ramp length: walk the same-surface path from the deck endpoint
    // (straightest continuation) up to 120 px — adjacent edges are now
    // <=8 px micro-pieces, so a single-edge look-up understates the ramp.
    const rampAt = (key: string): number => {
      const orientedDeck = orient(upper.edge, key);
      let dirX = orientedDeck[0].x - orientedDeck[1].x;
      let dirY = orientedDeck[0].y - orientedDeck[1].y;
      const dirLen = Math.hypot(dirX, dirY) || 1;
      dirX /= dirLen;
      dirY /= dirLen;
      let current = key;
      let prevEdge: GEdge | null = upper.edge;
      let total = 0;
      for (let guard = 0; guard < 64 && total < 120; guard += 1) {
        const candidates = incidentEdges(state, current).filter(
          (e) => e !== prevEdge && e.surface === spec.upperSurface,
        );
        if (candidates.length === 0) break;
        let best: GEdge | null = null;
        let bestDot = -Infinity;
        let bestPts: Pt[] = [];
        for (const candidate of candidates) {
          const pts = orient(candidate, current);
          const segLen = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
          const dot = ((pts[1].x - pts[0].x) / segLen) * dirX + ((pts[1].y - pts[0].y) / segLen) * dirY;
          if (dot > bestDot) {
            bestDot = dot;
            best = candidate;
            bestPts = pts;
          }
        }
        if (!best) break;
        total += edgeLength(bestPts);
        const last = bestPts[bestPts.length - 1];
        const prevPt = bestPts[bestPts.length - 2] ?? last;
        const lLen = Math.hypot(last.x - prevPt.x, last.y - prevPt.y) || 1;
        dirX = (last.x - prevPt.x) / lLen;
        dirY = (last.y - prevPt.y) / lLen;
        current = best.a === current ? best.b : best.a;
        prevEdge = best;
      }
      // At least the length a <=8% grade needs, assuming the ramp foot can
      // sit on carved riverbed up to ~4 wu below road level (builder
      // extends straight past graph dead-ends to reach the authored length).
      const neededForGrade = (spec.zDeckWu + 4) / (0.08 * 2);
      return round1(Math.min(120, Math.max(total, neededForGrade)));
    };
    decks.push({
      id: spec.id,
      edgeId: '', // filled at finalize
      fromS: 0,
      toS: round1(edgeLength(upper.edge.points)),
      zDeckWu: spec.zDeckWu,
      rampInPx: rampAt(upper.inKey),
      rampOutPx: rampAt(upper.outKey),
      pillars: spec.pillars,
      rails: spec.rails,
    });
    (decks[decks.length - 1] as DeckSegment & { _edge: GEdge })._edge = upper.edge;
  }
  return { decks, unresolved };
}

function snapHubs(state: GraphState): string[] {
  const missed: string[] = [];
  for (const hub of HUBS) {
    let bestKey: string | null = null;
    let bestDist = Infinity;
    for (const [key, node] of state.nodes) {
      const d = dist(node, hub);
      if (d < bestDist) {
        bestDist = d;
        bestKey = key;
      }
    }
    if (bestKey && bestDist <= 40) {
      state.nodeLabels.set(bestKey, { id: hub.id, layer: state.nodeLabels.get(bestKey)?.layer ?? 0 });
      continue;
    }
    const target = { x: hub.x, y: hub.y };
    let bestEdge: GEdge | null = null;
    let bestNear: NearestOnEdge | null = null;
    for (const edge of state.edges) {
      const near = nearestOnPolyline(edge.points, target);
      if (!bestNear || near.dist < bestNear.dist) {
        bestNear = near;
        bestEdge = edge;
      }
    }
    if (bestEdge && bestNear && bestNear.dist <= 70) {
      const { pieces, keys } = splitEdge(state, bestEdge, [bestNear.s]);
      replaceEdge(state, bestEdge, pieces);
      state.nodeLabels.set(keys[0], { id: hub.id, layer: 0 });
    } else {
      missed.push(`${hub.id}: no node/edge within reach of (${hub.x},${hub.y})`);
    }
  }
  return missed;
}

function featureName(edge: GEdge): string | null {
  const samples = samplePoints(edge.points, 12);
  let best: { name: string; fraction: number } | null = null;
  for (const feature of FEATURES) {
    let inside = 0;
    for (const p of samples) {
      if (nearestOnPolyline(feature.points, p).dist <= 28) inside += 1;
    }
    const fraction = samples.length === 0 ? 0 : inside / samples.length;
    if (fraction >= 0.55 && (!best || fraction > best.fraction)) best = { name: feature.name, fraction };
  }
  return best?.name ?? null;
}

function finalize(state: GraphState, decks: DeckSegment[]): { graph: RoadGraph; decks: DeckSegment[] } {
  const selfLoops = state.edges.filter((e) => e.a === e.b);
  if (selfLoops.length) {
    console.log(`finalize: dropping ${selfLoops.length} self-loop edges`);
    state.edges = state.edges.filter((e) => e.a !== e.b);
  }
  const deg = degrees(state);
  for (const [key, degree] of deg) {
    if (degree === 0) state.nodes.delete(key);
  }
  // Deterministic node ids: hubs/deck nodes keep labels, rest numbered by position.
  const sortedKeys = [...state.nodes.keys()].sort((a, b) => {
    const na = state.nodes.get(a)!;
    const nb = state.nodes.get(b)!;
    return na.y - nb.y || na.x - nb.x;
  });
  const nodeId = new Map<string, string>();
  const usedIds = new Set<string>();
  let counter = 0;
  for (const key of sortedKeys) {
    const labeled = state.nodeLabels.get(key)?.id;
    if (labeled && !usedIds.has(labeled)) {
      nodeId.set(key, labeled);
      usedIds.add(labeled);
    }
  }
  for (const key of sortedKeys) {
    if (nodeId.has(key)) continue;
    let id = '';
    do {
      counter += 1;
      id = `n${String(counter).padStart(3, '0')}`;
    } while (usedIds.has(id));
    nodeId.set(key, id);
    usedIds.add(id);
  }
  const nodes = sortedKeys.map((key) => {
    const node = state.nodes.get(key)!;
    return { id: nodeId.get(key)!, x: round1(node.x), y: round1(node.y), layer: state.nodeLabels.get(key)?.layer ?? 0 };
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const featureCounts = new Map<string, number>();
  const surfaceCounts: Record<Surface, number> = { asphalt: 0, dirt: 0 };
  const edges = state.edges.map((edge) => {
    const aNode = nodeById.get(nodeId.get(edge.a)!);
    const bNode = nodeById.get(nodeId.get(edge.b)!);
    const points = edge.points.map((p) => ({ x: round1(p.x), y: round1(p.y) }));
    points[0] = { x: aNode!.x, y: aNode!.y };
    points[points.length - 1] = { x: bNode!.x, y: bNode!.y };
    surfaceCounts[edge.surface] += 1;
    let id: string;
    if (edge.deckId) {
      id = `${edge.deckId.toLowerCase()}-deck`;
    } else {
      const feature = featureName(edge);
      if (feature) {
        const count = (featureCounts.get(feature) ?? 0) + 1;
        featureCounts.set(feature, count);
        id = count === 1 ? feature : `${feature}-${count}`;
      } else {
        id = `${edge.surface}-${surfaceCounts[edge.surface]}`;
      }
    }
    return {
      id,
      a: aNode!.id,
      b: bNode!.id,
      surface: edge.surface,
      widthPx: round1(Math.min(130, Math.max(10, edge.widthPx))),
      layer: edge.layer,
      points,
      ...(edge.connector ? { connector: true } : {}),
      _edgeRef: edge,
    };
  });
  const edgeIdByRef = new Map(state.edges.map((edge, i) => [edge, edges[i].id]));
  const finalDecks = decks.map((deck) => {
    const ref = (deck as DeckSegment & { _edge: GEdge })._edge;
    const { _edge, ...rest } = deck as DeckSegment & { _edge: GEdge };
    void _edge;
    return { ...rest, edgeId: edgeIdByRef.get(ref)! };
  });
  return {
    graph: {
      nodes,
      edges: edges.map(({ _edgeRef, ...rest }) => {
        void _edgeRef;
        return rest;
      }),
    },
    decks: finalDecks,
  };
}

function componentStats(state: GraphState): string {
  const comp = components(state);
  const sizes = new Map<number, number>();
  for (const id of comp.values()) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  return [...sizes.values()].sort((a, b) => b - a).join(', ');
}

function checkInvariant(state: GraphState, label: string): void {
  let bad = 0;
  for (const edge of state.edges) {
    const na = state.nodes.get(edge.a);
    const nb = state.nodes.get(edge.b);
    if (!na || !nb) {
      bad += 1;
      console.log(`INVARIANT ${label}: edge references missing node a=${edge.a} b=${edge.b}`);
      continue;
    }
    const d0 = dist(edge.points[0], na);
    const d1 = dist(edge.points[edge.points.length - 1], nb);
    if (d0 > 10 || d1 > 10) {
      bad += 1;
      if (bad <= 5) console.log(`INVARIANT ${label}: edge ${edge.surface} ${edge.a}->${edge.b} d0=${d0.toFixed(0)} d1=${d1.toFixed(0)} pts=${edge.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')}`);
    }
  }
  console.log(`invariant ${label}: ${bad} bad edges`);
}

async function main(): Promise<void> {
  const started = Date.now();
  const state: GraphState = { nodes: new Map(), edges: [], tmpCounter: 0, nodeLabels: new Map() };
  const [asphaltMask, dirtMask] = await Promise.all([
    loadMaskPng(join(PKG, 'masks/asphalt.png')),
    loadMaskPng(join(PKG, 'masks/dirt.png')),
  ]);
  const { width: w, height: h } = asphaltMask;
  const dists: Record<Surface, Float32Array> = {
    asphalt: distanceToBackground(asphaltMask.data, w, h),
    dirt: distanceToBackground(dirtMask.data, w, h),
  };
  const source = process.env.WORLD_GRAPH_SOURCE ?? 'final';
  const skeletons: Record<Surface, Uint8Array> = { asphalt: new Uint8Array(w * h), dirt: new Uint8Array(w * h) };
  if (source === 'raw') {
    loadRaw(state, join(PKG, 'graph/raw/dirt_skeleton_RAW.json'), 'dirt');
    loadRaw(state, join(PKG, 'graph/raw/asphalt_skeleton_RAW.json'), 'asphalt');
    console.log(`RAW: ${state.nodes.size} nodes, ${state.edges.length} edges`);
    // Still thin the final masks: grooming + verify use this skeleton.
    const outDir = join(PKG, 'graph/raw-final');
    mkdirSync(outDir, { recursive: true });
    skeletons.asphalt = zhangSuenThinning(asphaltMask.data, w, h);
    skeletons.dirt = zhangSuenThinning(dirtMask.data, w, h);
    await saveMaskPng(join(outDir, 'skeleton-asphalt.png'), skeletons.asphalt, w, h);
    await saveMaskPng(join(outDir, 'skeleton-dirt.png'), skeletons.dirt, w, h);
  } else {
    skeletons.asphalt = await loadTraced(state, 'asphalt', asphaltMask.data, dists.asphalt, w, h);
    skeletons.dirt = await loadTraced(state, 'dirt', dirtMask.data, dists.dirt, w, h);
    console.log(`traced: ${state.nodes.size} nodes, ${state.edges.length} edges`);
  }

  mergeCloseNodes(state, MERGE_RADIUS_PX);
  contractShortEdges(state, CONTRACT_EDGE_PX);
  const spurs = pruneSpurs(state, SPUR_PX);
  const dissolved = dissolveDegree2(state);
  console.log(`after merge/contract/spurs(${spurs})/dissolve(${dissolved}): ${state.nodes.size} nodes, ${state.edges.length} edges`);
  if (process.env.WORLD_DEBUG) checkInvariant(state, 'after-dissolve');

  const longSplits = splitLongEdges(state, 8);
  const offMask = pruneOffMask(state, { asphalt: asphaltMask.data, dirt: dirtMask.data }, w, h);
  measureWidths(state, dists, w, h);
  const spurs2 = pruneSpurs(state, 12);
  const orphans = pruneOrphanNodes(state);
  console.log(`long-edge splits ${longSplits}, off-mask pruned ${offMask}, spurs2 ${spurs2}, orphans ${orphans}: ${state.nodes.size} nodes, ${state.edges.length} edges`);
  console.log(`components (all surfaces): ${componentStats(state)}`);

  const sameAdded = connectSameSurface(state);
  console.log(`same-surface gap connectors: ${sameAdded}; components now: ${componentStats(state)}`);
  const crossAdded = connectCrossSurface(state);
  console.log(`cross-surface connectors: ${crossAdded}; components now: ${componentStats(state)}`);
  if (process.env.WORLD_DEBUG) checkInvariant(state, 'after-connects');
  const tinyPruned = pruneTinyComponents(state);
  const smallAdded = connectSmallComponents(state);
  console.log(`tiny components pruned edges=${tinyPruned}, small-component connectors=${smallAdded}; components now: ${componentStats(state)}`);
  const groomedPoints = groomConnectors(
    state,
    skeletons,
    { asphalt: asphaltMask.data, dirt: dirtMask.data },
    dists,
    w,
    h,
  );
  console.log(`connector grooming snapped ${groomedPoints} interior points to skeleton`);

  const { decks, unresolved } = applyDecks(state);
  for (const line of unresolved) console.log(`DECK UNRESOLVED: ${line}`);
  const missedHubs = snapHubs(state);
  for (const line of missedHubs) console.log(`HUB UNRESOLVED: ${line}`);
  // Second grooming pass: deck/hub splits create new connector pieces
  // (e.g. the D8 west approach) whose interiors still cut corners.
  const groomedAfterDecks = groomConnectors(
    state,
    skeletons,
    { asphalt: asphaltMask.data, dirt: dirtMask.data },
    dists,
    w,
    h,
  );
  console.log(`post-deck connector grooming snapped ${groomedAfterDecks} points`);

  const { graph, decks: finalDecks } = finalize(state, decks);
  const validation = validateWorldPackage({ manifest: manifestJson, graph, decks: finalDecks });
  if (!validation.valid) {
    console.error('validation failed:\n' + validation.errors.join('\n'));
    process.exit(1);
  }
  writeFileSync(join(PKG, 'graph.json'), JSON.stringify(graph, null, 1) + '\n');
  writeFileSync(join(PKG, 'decks.json'), JSON.stringify(finalDecks, null, 1) + '\n');
  const count = (s: Surface): number => graph.edges.filter((e) => e.surface === s).length;
  console.log(
    `graph.json: ${graph.nodes.length} nodes, ${graph.edges.length} edges (asphalt ${count('asphalt')}, dirt ${count('dirt')}), decks ${finalDecks.length} in ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
