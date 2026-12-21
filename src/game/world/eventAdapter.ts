import { formatWorldEventTrackId, type Track } from '../types';
import { clamp } from '../utils';
import { buildTrack } from '../track/geometry';
import type { CheckpointGate } from '../voxel/nav';
import type { EventDefinition, RoadEdge, RoadGraph, WorldPackage } from './worldPackage';
import { PX_TO_WU, pxSizeToWu, roadWidthWuForSurface, type WorldScaleProfile } from './worldScale';

/**
 * Event adapter (W5, plan §7.1): turns one EventDefinition over a
 * WorldPackage into a race-ready Track + checkpoint gates, reusing the
 * existing spline pipeline (buildTrack). The world voxel grid is shared;
 * only track+gates change per event.
 */
export interface BuiltEvent {
  track: Track;
  gates: CheckpointGate[];
  routeLengthWu: number;
}

interface Pt {
  x: number;
  y: number;
}

function polylineLength(points: Pt[]): number {
  let len = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    len += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  return len;
}

function pointAtArc(points: Pt[], arc: number, closed = false): Pt {
  const total = polylineLength(points) + (closed && points.length > 1 ? Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y) : 0);
  let remaining = closed && total > 0 ? ((arc % total) + total) % total : clamp(arc, 0, total);
  for (let i = 0; i + 1 < points.length; i += 1) {
    const segLen = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    if (remaining <= segLen) {
      const t = segLen === 0 ? 0 : remaining / segLen;
      return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
    }
    remaining -= segLen;
  }
  if (closed && points.length > 1) {
    const a = points[points.length - 1];
    const b = points[0];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const t = segLen === 0 ? 0 : remaining / segLen;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
  return points[points.length - 1];
}

interface RouteResult {
  pointsRef: Pt[];
  edgeSpans: {
    surface: RoadEdge['surface'];
    startRef: number;
    endRef: number;
    widthPx: number;
    edgeId: string;
    layer: number;
  }[];
  edges: RoadEdge[];
}

interface PathEdge {
  edge: RoadEdge;
  fromId: string;
  toId: string;
}

interface LegPath {
  edges: RoadEdge[];
  length: number;
}

function edgeRouteResult(graph: RoadGraph, edgeLen: Map<RoadEdge, number>, chain: PathEdge[]): RouteResult {
  const pointsRef: Pt[] = [];
  const edgeSpans: RouteResult['edgeSpans'] = [];
  let arc = 0;
  for (const { edge, fromId: from } of chain) {
    const oriented = edge.a === from ? edge.points : [...edge.points].reverse();
    const len = edgeLen.get(edge) ?? polylineLength(oriented);
    edgeSpans.push({ surface: edge.surface, startRef: arc, endRef: arc + len, widthPx: edge.widthPx, edgeId: edge.id, layer: edge.layer });
    arc += len;
    for (const p of oriented) {
      const last = pointsRef[pointsRef.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.01) pointsRef.push({ x: p.x, y: p.y });
    }
  }
  return { pointsRef, edgeSpans, edges: chain.map((c) => c.edge) };
}

/**
 * Deterministic shortest path over the undirected road graph with a set of
 * banned edge indices. Plain node Dijkstra (no U-turn penalty): the event
 * route solver below enforces edge-simple legs globally instead.
 */
function dijkstraPath(
  graph: RoadGraph,
  nodeIndex: Map<string, number>,
  adjacency: { edgeIndex: number; edge: RoadEdge; to: number; len: number }[][],
  from: number,
  to: number,
  bannedEdges: Uint8Array,
  bannedNodes: Set<number> | null,
): LegPath | null {
  const n = graph.nodes.length;
  if (from === to) return { edges: [], length: 0 };
  const dist = new Float64Array(n).fill(Infinity);
  const prevNode = new Int32Array(n).fill(-1);
  const prevEdge = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[from] = 0;
  for (let iter = 0; iter < n; iter += 1) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i += 1) {
      if (done[i] || dist[i] >= best - 1e-9) continue;
      if (dist[i] < best - 1e-9 || (Math.abs(dist[i] - best) <= 1e-9 && (u === -1 || i < u))) {
        best = dist[i];
        u = i;
      }
    }
    if (u === -1) break;
    done[u] = 1;
    if (u === to) break;
    if (bannedNodes && bannedNodes.has(u)) continue;
    for (const arc of adjacency[u]) {
      if (bannedEdges[arc.edgeIndex]) continue;
      const v = arc.to;
      if (done[v]) continue;
      if (bannedNodes && bannedNodes.has(v) && v !== to) continue;
      const candidate = best + arc.len;
      if (candidate < dist[v] - 1e-9) {
        dist[v] = candidate;
        prevNode[v] = u;
        prevEdge[v] = arc.edgeIndex;
      }
    }
  }
  if (!isFinite(dist[to])) return null;
  const seq: number[] = [];
  let cur = to;
  while (cur !== from) {
    if (prevEdge[cur] < 0) return null;
    seq.push(prevEdge[cur]);
    cur = prevNode[cur];
  }
  seq.reverse();
  const edges = seq.map((ei) => graph.edges[ei]);
  let length = 0;
  for (const arc of adjacency[from]) {
    if (arc.edgeIndex === seq[0]) {
      length = 0;
      break;
    }
  }
  // Recompute exact length from the sequence so it matches the solver costs.
  return { edges, length: pathLength(edges, nodeIndex, from) };
}

function orientedEdgeLength(edge: RoadEdge, fromIndex: number, nodeIndex: Map<string, number>): number {
  const a = nodeIndex.get(edge.a);
  return edge.points.length > 1 ? polylineLength(edge.a === edge.a && a === fromIndex ? edge.points : [...edge.points].reverse()) : 0;
}

function pathLength(edges: RoadEdge[], nodeIndex: Map<string, number>, start: number): number {
  let cur = start;
  let total = 0;
  for (const edge of edges) {
    const a = nodeIndex.get(edge.a)!;
    const b = nodeIndex.get(edge.b)!;
    const fromId = graphNodeId(edge, cur, a);
    total += orientedEdgeLength(edge, cur, nodeIndex) || polylineLength(edge.points);
    void fromId;
    cur = cur === a ? b : a;
  }
  return total;
}

function graphNodeId(edge: RoadEdge, from: number, a: number): string {
  return a === from ? edge.a : edge.b;
}

function shortestPath(
  graph: RoadGraph,
  fromId: string,
  toId: string,
  edgeLen: Map<RoadEdge, number>,
): RouteResult {
  const nodeIndex = new Map<string, number>();
  graph.nodes.forEach((node, i) => nodeIndex.set(node.id, i));
  const start = nodeIndex.get(fromId);
  const goal = nodeIndex.get(toId);
  if (start === undefined || goal === undefined) {
    throw new Error(`route references unknown node "${start === undefined ? fromId : toId}"`);
  }
  const adjacency: { edgeIndex: number; edge: RoadEdge; to: number; len: number }[][] = graph.nodes.map(() => []);
  graph.edges.forEach((edge, edgeIndex) => {
    const a = nodeIndex.get(edge.a);
    const b = nodeIndex.get(edge.b);
    if (a === undefined || b === undefined) return;
    const len = edgeLen.get(edge) ?? polylineLength(edge.points);
    adjacency[a].push({ edgeIndex, edge, to: b, len });
    if (!edge.oneWay) adjacency[b].push({ edgeIndex, edge, to: a, len });
  });
  const banned = new Uint8Array(graph.edges.length);
  // Use edge lengths in the leg-specific orientation (polylines may be
  // asymmetric only by reversal, which keeps the same length).
  const path = dijkstraPath(graph, nodeIndex, adjacency, start, goal, banned, null);
  if (!path) throw new Error(`no road path from "${fromId}" to "${toId}"`);
  const chain: PathEdge[] = [];
  let cur = start;
  for (const edge of path.edges) {
    const a = nodeIndex.get(edge.a)!;
    const b = nodeIndex.get(edge.b)!;
    chain.push({ edge, fromId: cur === a ? edge.a : edge.b, toId: cur === a ? edge.b : edge.a });
    cur = cur === a ? b : a;
  }
  return edgeRouteResult(graph, edgeLen, chain);
}

/**
 * Edge-simple event route solver (V3.1). Takes the authored via-node order
 * and finds one road path per leg so that no undirected edge is used twice
 * across the whole route (closed circuits include the closing leg). This
 * removes the U-turn cusps and repeated switchback/backbone loops a plain
 * per-leg shortest path creates when a via node sits on a dead end or when
 * two legs share a bridge/ramp. Deterministic: ties break by node index and
 * the DFS explores leg candidates in cost order.
 */
function solveEventRoute(
  graph: RoadGraph,
  edgeLen: Map<RoadEdge, number>,
  via: string[],
  closed: boolean,
  eventId: string,
): RouteResult {
  const nodeIndex = new Map<string, number>();
  graph.nodes.forEach((node, i) => nodeIndex.set(node.id, i));
  const ids = [...via];
  const indices = ids.map((id) => {
    const idx = nodeIndex.get(id);
    if (idx === undefined) throw new Error(`event "${eventId}" route references unknown node "${id}"`);
    return idx;
  });
  const startEdgeIds = (closed ? [...indices, indices[0]] : indices).reduce<[number, number][]>((acc, cur, i, arr) => {
    if (i + 1 < arr.length) acc.push([cur, arr[i + 1]]);
    return acc;
  }, []);
  const adjacency: { edgeIndex: number; edge: RoadEdge; to: number; len: number }[][] = graph.nodes.map(() => []);
  graph.edges.forEach((edge, edgeIndex) => {
    const a = nodeIndex.get(edge.a);
    const b = nodeIndex.get(edge.b);
    if (a === undefined || b === undefined) return;
    const len = edgeLen.get(edge) ?? polylineLength(edge.points);
    adjacency[a].push({ edgeIndex, edge, to: b, len });
    if (!edge.oneWay) adjacency[b].push({ edgeIndex, edge, to: a, len });
    void edge;
  });
  for (const list of adjacency) {
    list.sort((p, q) => (p.edge.id < q.edge.id ? -1 : p.edge.id > q.edge.id ? 1 : p.edgeIndex - q.edgeIndex));
  }

  const pathToEdges = (from: number, edges: RoadEdge[]): PathEdge[] => {
    const chain: PathEdge[] = [];
    let cur = from;
    for (const edge of edges) {
      const a = nodeIndex.get(edge.a)!;
      const b = nodeIndex.get(edge.b)!;
      chain.push({ edge, fromId: cur === a ? edge.a : edge.b, toId: cur === a ? edge.b : edge.a });
      cur = cur === a ? b : a;
    }
    return chain;
  };

  // Yen's k-shortest loopless paths for one leg under a banned-edge mask.
  const kShortestLegs = (from: number, to: number, banned: Uint8Array, limit: number): LegPath[] => {
    const first = dijkstraPath(graph, nodeIndex, adjacency, from, to, banned, null);
    if (!first) return [];
    const accepted: { edges: RoadEdge[]; nodes: number[]; length: number }[] = [];
    const toNodes = (fromIdx: number, edges: RoadEdge[]): number[] => {
      const nodes = [fromIdx];
      let cur = fromIdx;
      for (const edge of edges) {
        const a = nodeIndex.get(edge.a)!;
        const b = nodeIndex.get(edge.b)!;
        cur = cur === a ? b : a;
        nodes.push(cur);
      }
      return nodes;
    };
    accepted.push({ edges: first.edges, nodes: toNodes(from, first.edges), length: first.length });
    const heap: { edges: RoadEdge[]; nodes: number[]; length: number }[] = [];
    const seen = new Set<string>([first.edges.map((e) => e.id).join('>')]);
    for (let k = 1; k < limit; k += 1) {
      const prev = accepted[k - 1];
      let prevCost = 0;
      for (let i = 0; i < prev.edges.length; i += 1) {
        const spurNode = prev.nodes[i];
        const rootEdges = prev.edges.slice(0, i);
        const rootNodes = prev.nodes.slice(0, i + 1);
        const rootBanned = banned.slice();
        for (const re of rootEdges) {
          const idx = graph.edges.indexOf(re);
          if (idx >= 0) rootBanned[idx] = 1;
        }
        for (const cand of accepted) {
          if (cand.edges.length <= i) continue;
          let same = true;
          for (let j = 0; j <= i; j += 1) {
            if (cand.nodes[j] !== rootNodes[j]) {
              same = false;
              break;
            }
          }
          if (same) {
            const idx = graph.edges.indexOf(cand.edges[i]);
            if (idx >= 0) rootBanned[idx] = 1;
          }
        }
        const bannedNodes = new Set(rootNodes.slice(0, -1));
        const spur = dijkstraPath(graph, nodeIndex, adjacency, spurNode, to, rootBanned, bannedNodes);
        if (spur) {
          const totalEdges = [...rootEdges, ...spur.edges];
          const key = totalEdges.map((e) => e.id).join('>');
          if (!seen.has(key)) {
            seen.add(key);
            const nodes = [...rootNodes.slice(0, -1), ...toNodes(spurNode, spur.edges)];
            let len = 0;
            let cur = from;
            for (const edge of totalEdges) {
              const a = nodeIndex.get(edge.a)!;
              const b = nodeIndex.get(edge.b)!;
              len += edgeLen.get(edge) ?? polylineLength(edge.points);
              cur = cur === a ? b : a;
            }
            void cur;
            heap.push({ edges: totalEdges, nodes, length: len });
          }
        }
        if (i < prev.edges.length) {
          const e = prev.edges[i];
          let cur = prev.nodes[i];
          const a = nodeIndex.get(e.a)!;
          const b = nodeIndex.get(e.b)!;
          prevCost += edgeLen.get(e) ?? polylineLength(e.points);
          cur = cur === a ? b : a;
        }
      }
      if (heap.length === 0) break;
      heap.sort((a, b) => Math.abs(a.length - b.length) > 1e-9 ? a.length - b.length : (a.edges.map((e) => e.id).join('>') < b.edges.map((e) => e.id).join('>') ? -1 : 1));
      const next = heap.shift()!;
      accepted.push(next);
    }
    return accepted.map((a) => ({ edges: a.edges, length: a.length }));
  };

  const edgeIndexOf = new Map<RoadEdge, number>();
  graph.edges.forEach((e, i) => edgeIndexOf.set(e, i));
  const usedGlobal = new Uint8Array(graph.edges.length);
  type Best = { total: number; paths: LegPath[] };
  const bestBox: { best: Best | null } = { best: null };
  const K = 10;
  const deadline = Date.now() + 5000;
  let timedOut = false;
  const chosen: LegPath[] = [];
  const firstLegIndex = 0;

  const chainFromLegs = (paths: LegPath[]): PathEdge[] => {
    const chain: PathEdge[] = [];
    for (let leg = 0; leg < paths.length; leg += 1) {
      chain.push(...pathToEdges(indices[leg], paths[leg].edges));
    }
    return chain;
  };

  const dfs = (level: number, total: number): void => {
    const curBest = bestBox.best;
    if (curBest && total >= curBest.total - 1e-9) return;
    if (Date.now() > deadline) {
      timedOut = true;
      return;
    }
    if (level === startEdgeIds.length) {
      if (!bestBox.best || total < bestBox.best.total - 1e-9) {
        bestBox.best = { total, paths: chosen.map((p) => ({ edges: [...p.edges], length: p.length })) };
      }
      return;
    }
    const [from, to] = startEdgeIds[level];
    const banned = usedGlobal;
    const candidates = kShortestLegs(from, to, banned, K);
    for (const cand of candidates) {
      const bound = bestBox.best;
      if (bound && total + cand.length >= bound.total - 1e-9) break;
      const edgeIdxs: number[] = [];
      let overlap = false;
      for (const e of cand.edges) {
        const idx = edgeIndexOf.get(e)!;
        if (usedGlobal[idx]) {
          overlap = true;
          break;
        }
        edgeIdxs.push(idx);
      }
      if (overlap) continue;
      // Reject a near-180 degree reversal at a via node: the same edge is
      // already banned, but a parallel duplicate piece could still mimic it.
      if (level > 0 && cand.edges.length > 0) {
        const prevEdges = chosen[level - 1].edges;
        const prevLast = prevEdges[prevEdges.length - 1];
        const prevFrom = nodeIndex.get(prevLast.a)!;
        const prevTo = nodeIndex.get(prevLast.b)!;
        const via = from;
        const prevArrival = nodeIndex.get(prevLast.b) === via ? prevFrom : prevTo;
        const first = cand.edges[0];
        const next = nodeIndex.get(first.a) === via ? nodeIndex.get(first.b)! : nodeIndex.get(first.a)!;
        if (prevArrival !== next) {
          const pA = graph.nodes[prevArrival];
          const pV = graph.nodes[via];
          const pN = graph.nodes[next];
          const ux = pV.x - pA.x;
          const uy = pV.y - pA.y;
          const vx = pN.x - pV.x;
          const vy = pN.y - pV.y;
          const lu = Math.hypot(ux, uy);
          const lv = Math.hypot(vx, vy);
          if (lu > 0.01 && lv > 0.01) {
            const cos = (ux * vx + uy * vy) / (lu * lv);
            if (cos < -0.95) continue;
          }
        }
      }
      for (const idx of edgeIdxs) usedGlobal[idx] = 1;
      chosen.push(cand);
      dfs(level + 1, total + cand.length);
      chosen.pop();
      for (const idx of edgeIdxs) usedGlobal[idx] = 0;
    }
  };
  void firstLegIndex;
  dfs(0, 0);
  if (!bestBox.best) {
    throw new Error(
      `${timedOut ? 'edge-simple route search timed out' : 'no edge-simple road route'} for event "${eventId}" via ${via.join(' -> ')}`,
    );
  }
  const chain = chainFromLegs(bestBox.best.paths);
  return edgeRouteResult(graph, edgeLen, chain);
}

function resampleControl(points: Pt[], stepWu: number, closed: boolean): Pt[] {
  const total = polylineLength(points) + (closed ? Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y) : 0);
  const out: Pt[] = [];
  const count = Math.max(2, Math.round(total / stepWu));
  for (let i = 0; i < count; i += 1) {
    out.push(pointAtArc(points, (total / count) * i, closed));
  }
  if (!closed) out.push(points[points.length - 1]);
  return out;
}

export function buildEventTrack(pkg: WorldPackage, ev: EventDefinition, profile?: WorldScaleProfile): BuiltEvent {
  const graph = pkg.graph;
  const factor = pkg.manifest.pxToWu;
  const edgeLen = new Map<RoadEdge, number>();
  for (const edge of graph.edges) edgeLen.set(edge, polylineLength(edge.points));

  const closed = ev.closed === true || ev.kind === 'circuit';
  const via = ev.route.via;
  if (via.length < 2) throw new Error(`event "${ev.id}" needs at least two via nodes`);

  const route = solveEventRoute(graph, edgeLen, via, closed, ev.id);
  const pointsRef = route.pointsRef;
  const edgeSpans = route.edgeSpans;
  if (process.env.WORLD_ROUTE_DEBUG === '1') {
    console.error(`  route len=${Math.round(polylineLength(pointsRef))}px spans=${edgeSpans.map((s) => s.edgeId).join(',')}`);
  }
  if (closed && pointsRef.length > 1) {
    const first = pointsRef[0];
    const last = pointsRef[pointsRef.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 0.01) pointsRef.pop();
  }

  const toWu = (p: Pt): Pt => ({ x: pxSizeToWu(p.x, factor), y: pxSizeToWu(p.y, factor) });
  const routeWu = pointsRef.map(toWu);
  const routeLengthWu = polylineLength(routeWu) + (closed ? Math.hypot(routeWu[0].x - routeWu[routeWu.length - 1].x, routeWu[0].y - routeWu[routeWu.length - 1].y) : 0);
  // Fixed physical step: spline corner cut must stay small in world units,
  // because road widths and car physics are fixed in wu across profiles
  // (scaling this step with pxToWu made the L spline cut corners by ~40 wu).
  const controlStepWu = 48;
  const control = resampleControl(routeWu, controlStepWu, false);

  const widthsWu = edgeSpans.map((s) =>
    profile && profile.id !== 'S' ? roadWidthWuForSurface(profile, s.surface) : s.widthPx * factor,
  );
  const avgWidth = widthsWu.reduce((sum, w) => sum + w, 0) / Math.max(1, widthsWu.length);
  const trackWidth = clamp(ev.surfaceClass === 'mixed' ? Math.min(...widthsWu) : avgWidth, 44, 240);
  const shoulder = 14;

  // Dirt surface zones from route edge runs (arc in wu along the merged route).
  const surfaceZones: { kind: 'dirt'; from: Pt; to: Pt }[] = [];
  let runStart: number | null = null;
  let runEnd = 0;
  const flushRun = (): void => {
    if (runStart === null) return;
    surfaceZones.push({
      kind: 'dirt',
      from: pointAtArc(routeWu, runStart * factor, closed),
      to: pointAtArc(routeWu, runEnd * factor, closed),
    });
    runStart = null;
  };
  for (const span of edgeSpans) {
    if (span.surface === 'dirt') {
      if (runStart === null) runStart = span.startRef;
      runEnd = span.endRef;
    } else {
      flushRun();
    }
  }
  flushRun();

  const slotCount = Math.max(2, ev.grid?.slots ?? 8);
  const gridSlots: { distance: number; lateral: number }[] = [];
  for (let i = 0; i < slotCount / 2; i += 1) {
    gridSlots.push({ distance: -48 - 36 * i, lateral: -trackWidth / 4 });
    gridSlots.push({ distance: -48 - 36 * i, lateral: trackWidth / 4 });
  }

  const baseOptions = {
    id: formatWorldEventTrackId(pkg.manifest.id, ev.id),
    theme: 'highland' as const,
    name: ev.name,
    subtitle: `${ev.kind} · ${ev.surfaceClass} · ${pkg.manifest.name}`,
    worldWidth: pxSizeToWu(pkg.manifest.refWidthPx, factor),
    worldHeight: pxSizeToWu(pkg.manifest.refHeightPx, factor),
    width: trackWidth,
    shoulder,
    // V3.1 data parameter: shorter lookahead for the two events whose
    // V3.1 item 3: per-event lookahead scale is a data field; measured
    // overrides (0.45–0.7 on touge/pit) made both events loop worse, so
    // the authored default 1 stands until a value proves itself.
    aiLookaheadScale: undefined,
    gridSlots,
    boostPadFractions: [] as { fraction: number; lateral: number; length: number }[],
    surfaces: surfaceZones,
    attract: { fraction: 0.02, offsetX: 0, offsetY: 0 },
    light: null,
  };

  let track: Track;
  if (closed) {
    const loopControl = resampleControl(routeWu, controlStepWu, true);
    track = buildTrack({
      ...baseOptions,
      points: loopControl,
      startPoint: loopControl[0],
      startHeading: Math.atan2(loopControl[1].y - loopControl[0].y, loopControl[1].x - loopControl[0].x),
    });
  } else {
    const dirStart = {
      x: control[1].x - control[0].x,
      y: control[1].y - control[0].y,
    };
    const lenStart = Math.hypot(dirStart.x, dirStart.y) || 1;
    const dirEnd = {
      x: control[control.length - 1].x - control[control.length - 2].x,
      y: control[control.length - 1].y - control[control.length - 2].y,
    };
    const lenEnd = Math.hypot(dirEnd.x, dirEnd.y) || 1;
    const extStart = {
      x: control[0].x - (dirStart.x / lenStart) * 200,
      y: control[0].y - (dirStart.y / lenStart) * 200,
    };
    const extEnd = {
      x: control[control.length - 1].x + (dirEnd.x / lenEnd) * 100,
      y: control[control.length - 1].y + (dirEnd.y / lenEnd) * 100,
    };
    track = buildTrack({
      ...baseOptions,
      points: [extStart, ...control, extEnd],
      sprint: { runway: 200, runout: 100 },
    });
  }

  // Gates: monotonic nearest-sample projection in authored checkpoint order.
  // Layer/z (W6 deck-aware passing) come from the route arc position of the
  // checkpoint: inside a deck piece's span the gate rides the slab height.
  const deckByEdgeId = new Map(pkg.decks.map((d) => [d.edgeId, d]));
  const gates: CheckpointGate[] = [];
  let fromIndex = 0;
  const sampleCount = track.samples.length;
  ev.checkpoints.forEach((cp, index) => {
    const target = { x: cp.x * factor, y: cp.y * factor };
    let bestIndex = fromIndex;
    let bestDist = Infinity;
    const searchCount = closed ? sampleCount : sampleCount - fromIndex;
    for (let k = 0; k < searchCount; k += 1) {
      const i = closed ? (fromIndex + k) % sampleCount : fromIndex + k;
      const sample = track.samples[i];
      const d = (sample.x - target.x) ** 2 + (sample.y - target.y) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestIndex = i;
      }
    }
    const sample = track.samples[bestIndex];
    // Arc position (ref px) of the checkpoint on the merged route polyline.
    let arcRef = 0;
    let arcBest = Infinity;
    let acc = 0;
    for (let i = 0; i + 1 < pointsRef.length; i += 1) {
      const a = pointsRef[i];
      const b = pointsRef[i + 1];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const lenSq = abx * abx + aby * aby || 1;
      const t = clamp(((cp.x - a.x) * abx + (cp.y - a.y) * aby) / lenSq, 0, 1);
      const px = a.x + abx * t;
      const py = a.y + aby * t;
      const segLen = Math.sqrt(lenSq);
      const d = Math.hypot(cp.x - px, cp.y - py);
      if (d < arcBest) {
        arcBest = d;
        arcRef = acc + segLen * t;
      }
      acc += segLen;
    }
    let span =
      edgeSpans.find((s) => arcRef >= s.startRef && arcRef <= s.endRef) ??
      edgeSpans.reduce((bestSpan, s) => {
        const d = Math.min(Math.abs(arcRef - s.startRef), Math.abs(arcRef - s.endRef));
        const bd = Math.min(Math.abs(arcRef - bestSpan.startRef), Math.abs(arcRef - bestSpan.endRef));
        return d < bd ? s : bestSpan;
      }, edgeSpans[0]);
    // At a span boundary (checkpoint authored on a deck endpoint node, or
    // a micro approach piece away from it), prefer a deck span within a
    // few px of arc so the gate rides the slab height.
    if (span && !deckByEdgeId.has(span.edgeId)) {
      const deckSpan = edgeSpans.find(
        (s) => deckByEdgeId.has(s.edgeId) && arcRef >= s.startRef - 4 && arcRef <= s.endRef + 4,
      );
      if (deckSpan) span = deckSpan;
    }
    // Deck pieces carry a gate z at slab height (file zDeckWu scaled to
    // profile wu); deckLayer stamps layer-0 pieces (D6-style gorge
    // bridges) at exactly that height, so car and gate agree.
    const deckSeg = span ? deckByEdgeId.get(span.edgeId) : undefined;
    let layer = span?.layer ?? 0;
    let z: number | undefined;
    // decks.json stores zDeckWu at base scale (pxToWu = PX_TO_WU); gate.z
    // is compared against the car z in this package's profile wu.
    const deckZScale = factor / PX_TO_WU;
    if (deckSeg) {
      z = deckSeg.zDeckWu * deckZScale;
      layer = 1;
    } else {
      // Checkpoint authored on a node inside a deck piece's span (the
      // graph edge passes over the node without splitting): detect by
      // proximity to the deck edge polyline itself.
      let nearestDeck: (typeof pkg.decks)[number] | undefined;
      let nearestDeckDist = 3;
      for (const deck of pkg.decks) {
        const deckEdge = graph.edges.find((e) => e.id === deck.edgeId);
        if (!deckEdge) continue;
        for (let i = 0; i + 1 < deckEdge.points.length; i += 1) {
          const a = deckEdge.points[i];
          const b = deckEdge.points[i + 1];
          const abx = b.x - a.x;
          const aby = b.y - a.y;
          const lenSq = abx * abx + aby * aby || 1;
          const t = clamp(((cp.x - a.x) * abx + (cp.y - a.y) * aby) / lenSq, 0, 1);
          const d = Math.hypot(cp.x - (a.x + abx * t), cp.y - (a.y + aby * t));
          if (d < nearestDeckDist) {
            nearestDeckDist = d;
            nearestDeck = deck;
          }
        }
      }
      if (nearestDeck) {
        z = nearestDeck.zDeckWu * deckZScale;
        layer = 1;
      }
    }
    let tx = sample.tx;
    let ty = sample.ty;
    if (cp.kind === 'gate' && cp.headingDeg !== undefined) {
      const rad = (cp.headingDeg * Math.PI) / 180;
      tx = Math.cos(rad);
      ty = Math.sin(rad);
    }
    gates.push({
      index,
      x: target.x,
      y: target.y,
      tx,
      ty,
      nx: -ty,
      ny: tx,
      halfWidth: Math.max(24, cp.radiusPx * factor),
      s: sample.dist,
      layer,
      ...(z !== undefined ? { z, zToleranceWu: Math.max(2, 3.5 * deckZScale) } : {}),
      ...(cp.timeBonusSec !== undefined ? { timeBonusSec: cp.timeBonusSec } : {}),
      ...(cp.optional ? { optional: true } : {}),
    });
    fromIndex = closed ? (bestIndex + 1) % sampleCount : Math.min(sampleCount - 1, bestIndex + 1);
  });

  return { track, gates, routeLengthWu };
}

/**
 * Navigation polyline over the road graph (W6): shortest graph path from
 * the node nearest `fromWu` to the node nearest `targetWu`, in world
 * units, endpoints snapped to the exact query points. Used for the
 * HUD/minimap guidance and (from W9) free-roam routing to markers;
 * inside a race the backbone spline already follows the same route.
 */
export function navigationPathPoints(pkg: WorldPackage, fromWu: Pt, targetWu: Pt): Pt[] {
  const factor = pkg.manifest.pxToWu;
  const toRef = (p: Pt): Pt => ({ x: p.x / factor, y: p.y / factor });
  const nearestNode = (pRef: Pt): string => {
    let best = '';
    let bestDist = Infinity;
    for (const node of pkg.graph.nodes) {
      const d = Math.hypot(node.x - pRef.x, node.y - pRef.y);
      if (d < bestDist) {
        bestDist = d;
        best = node.id;
      }
    }
    return best;
  };
  const fromRef = toRef(fromWu);
  const targetRef = toRef(targetWu);
  const edgeLen = new Map<RoadEdge, number>();
  for (const edge of pkg.graph.edges) edgeLen.set(edge, polylineLength(edge.points));
  const route = shortestPath(pkg.graph, nearestNode(fromRef), nearestNode(targetRef), edgeLen);
  const points: Pt[] = [{ x: fromWu.x, y: fromWu.y }];
  for (const p of route.pointsRef) {
    points.push({ x: pxSizeToWu(p.x, factor), y: pxSizeToWu(p.y, factor) });
  }
  points.push({ x: targetWu.x, y: targetWu.y });
  return points.filter((p, i, arr) => i === 0 || Math.hypot(p.x - arr[i - 1].x, p.y - arr[i - 1].y) > 0.01);
}
