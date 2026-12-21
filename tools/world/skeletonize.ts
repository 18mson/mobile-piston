/**
 * Skeletonization + tracing for the final masks (W2.1).
 *
 * Port of the seed's skeleton_trace.py to TypeScript, with two changes:
 *  - thinning is Zhang-Suen with a candidate queue (only boundary pixels
 *    and neighbors of deleted pixels are re-evaluated), so a 2576x1449 mask
 *    thins in well under a second instead of full-image scans per iteration;
 *  - spur pruning happens later at graph level in curateGraph (the seed
 *    script's in-loop prune was a no-op).
 *
 * Output edges use the same shape the RAW files had: node keys `j<cluster>`
 * for junction clusters and `e<y>:<x>` for endpoints, points [x,y] after
 * RDP simplification (eps 3), widthPx = 2 * DT at the path midpoint.
 */
// (no maskOps dependency: thinning + tracing are self-contained)

export interface Pt {
  x: number;
  y: number;
}

export interface TracedEdge {
  aKey: string;
  bKey: string;
  points: Pt[];
  widthPx: number;
}

export interface TraceResult {
  nodes: Map<string, Pt>;
  edges: TracedEdge[];
  stats: { clusters: number; endpoints: number; selfLoopsSkipped: number; ringPixels: number };
}

const NEIGHBOR_OFFSETS: [number, number][] = [
  [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
];

function neighborValues(img: Uint8Array, w: number, h: number, x: number, y: number): number[] {
  const values: number[] = [];
  for (const [dx, dy] of NEIGHBOR_OFFSETS) {
    const nx = x + dx;
    const ny = y + dy;
    values.push(nx >= 0 && nx < w && ny >= 0 && ny < h ? img[ny * w + nx] : 0);
  }
  return values;
}

/** Zhang-Suen thinning with a candidate queue. Input is not modified. */
export function zhangSuenThinning(input: Uint8Array, w: number, h: number): Uint8Array {
  const img = Uint8Array.from(input);
  const inCand = new Uint8Array(w * h);
  let cand: number[] = [];
  const isBoundary = (i: number, x: number, y: number): boolean =>
    neighborValues(img, w, h, x, y).some((v) => v === 0);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (img[i] && isBoundary(i, x, y)) {
        inCand[i] = 1;
        cand.push(i);
      }
    }
  }

  const deletable = (i: number, step: 1 | 2): boolean => {
    const x = i % w;
    const y = (i / w) | 0;
    const p = neighborValues(img, w, h, x, y);
    let b = 0;
    for (const v of p) b += v;
    if (b < 2 || b > 6) return false;
    let transitions = 0;
    for (let k = 0; k < 8; k += 1) {
      if (p[k] === 0 && p[(k + 1) % 8] === 1) transitions += 1;
    }
    if (transitions !== 1) return false;
    // Clockwise from north: P2=p[0], P4=p[2], P6=p[4], P8=p[6].
    if (step === 1) return !(p[0] && p[2] && p[4]) && !(p[2] && p[4] && p[6]);
    return !(p[0] && p[2] && p[6]) && !(p[0] && p[4] && p[6]);
  };

  let step: 1 | 2 = 1;
  let cycleDeleted = 0;
  while (cand.length > 0) {
    const deleted: number[] = [];
    const remain: number[] = [];
    for (const i of cand) {
      if (!img[i]) continue;
      if (deletable(i, step)) deleted.push(i);
      else remain.push(i);
    }
    for (const i of deleted) {
      img[i] = 0;
      inCand[i] = 0;
    }
    cycleDeleted += deleted.length;
    const next = remain.slice();
    for (const i of deleted) {
      const x = i % w;
      const y = (i / w) | 0;
      for (const [dx, dy] of NEIGHBOR_OFFSETS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const j = ny * w + nx;
        if (img[j] && !inCand[j]) {
          inCand[j] = 1;
          next.push(j);
        }
      }
    }
    cand = next;
    if (step === 2) {
      if (cycleDeleted === 0) break;
      cycleDeleted = 0;
    }
    step = step === 1 ? 2 : 1;
  }
  return img;
}

export function rdp(points: Pt[], eps: number): Pt[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    const a = points[lo];
    const b = points[hi];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len = Math.hypot(abx, aby);
    let maxDist = -1;
    let maxIndex = -1;
    for (let i = lo + 1; i < hi; i += 1) {
      const p = points[i];
      const d = len === 0 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs(abx * (p.y - a.y) - aby * (p.x - a.x)) / len;
      if (d > maxDist) {
        maxDist = d;
        maxIndex = i;
      }
    }
    if (maxIndex > 0 && maxDist > eps) {
      keep[maxIndex] = 1;
      stack.push([lo, maxIndex], [maxIndex, hi]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Trace a skeleton raster into graph edges (junction clusters + endpoints). */
export function traceSkeleton(skeleton: Uint8Array, dt: Float32Array, w: number, h: number): TraceResult {
  const n = w * h;
  const degree = new Int16Array(n);
  const neighborsOf = (i: number): number[] => {
    const x = i % w;
    const y = (i / w) | 0;
    const out: number[] = [];
    for (const [dx, dy] of NEIGHBOR_OFFSETS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const j = ny * w + nx;
      if (skeleton[j]) out.push(j);
    }
    return out;
  };
  for (let i = 0; i < n; i += 1) {
    if (skeleton[i]) degree[i] = neighborsOf(i).length;
  }

  // No dilation clustering (the seed script's 3x dilation throws away up to
  // half the skeleton inside junction blobs). Every non-degree-2 pixel is
  // its own node; curateGraph merges nearby junction nodes (<= 6 px) and
  // contracts/dissolves the resulting short pieces. Every skeleton pixel
  // is then covered by exactly one walked path.
  const nodes = new Map<string, Pt>();
  let junctionPixels = 0;
  const nodeKeyAt = (i: number): string | null => {
    if (degree[i] >= 3) return `j${i}`;
    if (degree[i] === 1) {
      const x = i % w;
      const y = (i / w) | 0;
      return `e${y}:${x}`;
    }
    return null;
  };
  for (let i = 0; i < n; i += 1) {
    const key = nodeKeyAt(i);
    if (!key) continue;
    if (degree[i] >= 3) junctionPixels += 1;
    nodes.set(key, { x: i % w, y: (i / w) | 0 });
  }

  const pairCode = (a: number, b: number): number => (a < b ? a * n + b : b * n + a);
  const visited = new Set<number>();
  const edges: TracedEdge[] = [];
  let selfLoopsSkipped = 0;

  for (let s = 0; s < n; s += 1) {
    if (!skeleton[s]) continue;
    const startKey = nodeKeyAt(s);
    if (!startKey) continue;
    for (const first of neighborsOf(s)) {
      const startNodeKey = nodeKeyAt(first);
      if (startNodeKey && startNodeKey === startKey && startKey.startsWith('j')) continue; // inside cluster
      const code = pairCode(s, first);
      if (visited.has(code)) continue;
      visited.add(code);
      const path = [s, first];
      let prev = s;
      let cur = first;
      let endKey: string | null = nodeKeyAt(cur);
      while (!endKey) {
        const nexts = neighborsOf(cur).filter((j) => j !== prev);
        if (nexts.length === 0) break;
        const next = nexts[0];
        visited.add(pairCode(cur, next));
        path.push(next);
        prev = cur;
        cur = next;
        endKey = nodeKeyAt(cur);
      }
      if (!endKey || endKey === startKey) {
        selfLoopsSkipped += 1;
        continue;
      }
      const pixelPoints = path.map((i) => ({ x: i % w, y: (i / w) | 0 }));
      const points = rdp(pixelPoints, 3);
      const mid = path[Math.floor(path.length / 2)];
      edges.push({
        aKey: startKey,
        bKey: endKey,
        points,
        widthPx: Math.max(4, dt[mid] * 2),
      });
    }
  }

  // Ring pixels never reached (closed loops without junction/endpoint).
  let ringPixels = 0;
  for (let i = 0; i < n; i += 1) {
    if (!skeleton[i]) continue;
    const nbrs = neighborsOf(i);
    if (nbrs.length > 0 && nbrs.every((j) => visited.has(pairCode(i, j)))) continue;
    if (nodeKeyAt(i)) continue;
    if (nbrs.some((j) => !visited.has(pairCode(i, j)))) ringPixels += 1;
  }

  return { nodes, edges, stats: { clusters: junctionPixels, endpoints: nodes.size - junctionPixels, selfLoopsSkipped, ringPixels } };
}
