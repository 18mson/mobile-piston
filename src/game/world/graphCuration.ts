import type { RoadEdge, RoadGraph } from './worldPackage';

interface AdjacentEdge {
  edge: RoadEdge;
  other: string;
}

/**
 * Temporary V1 graph cleanup: collapse maximal chains through degree-2 nodes
 * into single polylines. The curated routing graph remains a V4 task; this
 * merged view is only a cleaner set of polylines for rasterizing road
 * corridors and for reporting chain counts. Chains break at terminals
 * (degree != 2), at surface/layer changes, and at one-way changes.
 */
export interface MergeDegreeTwoOptions {
  /** Nodes that must remain edge endpoints even when their degree is 2. */
  preserveNodes?: ReadonlySet<string>;
  /** Edge ids that chains must not merge across (their endpoints stay split points). */
  barrierEdgeIds?: ReadonlySet<string>;
}

export function mergeDegreeTwoChains(graph: RoadGraph, options: MergeDegreeTwoOptions = {}): RoadGraph {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const adjacency = new Map<string, AdjacentEdge[]>();
  for (const node of graph.nodes) adjacency.set(node.id, []);
  for (const edge of graph.edges) {
    if (!nodeById.has(edge.a) || !nodeById.has(edge.b)) continue;
    adjacency.get(edge.a)!.push({ edge, other: edge.b });
    if (edge.b !== edge.a) adjacency.get(edge.b)!.push({ edge, other: edge.a });
  }

  const degree = (id: string): number => adjacency.get(id)?.length ?? 0;
  const isTerminal = (id: string): boolean => degree(id) !== 2 || (options.preserveNodes?.has(id) ?? false);
  const visited = new Set<string>();
  const mergedEdges: RoadEdge[] = [];

  const compatible = (a: RoadEdge, b: RoadEdge): boolean =>
    a.surface === b.surface &&
    a.layer === b.layer &&
    Boolean(a.oneWay) === Boolean(b.oneWay) &&
    !(options.barrierEdgeIds?.has(b.id) ?? false);

  const orientedPoints = (edge: RoadEdge, from: string): { other: string; points: RoadEdge['points'] } => {
    if (edge.a === from) return { other: edge.b, points: edge.points };
    return { other: edge.a, points: [...edge.points].reverse() };
  };

  const walk = (startNodeId: string, first: AdjacentEdge): void => {
    const firstEdge = first.edge;
    visited.add(firstEdge.id);
    const start = orientedPoints(firstEdge, startNodeId);
    const points = [...start.points];
    let anyConnector = firstEdge.connector === true;
    let current = start.other;
    let prevEdge = firstEdge;

    for (let guard = 0; guard < 100000 && !isTerminal(current); guard += 1) {
      const nexts = (adjacency.get(current) ?? []).filter((entry) => entry.edge.id !== prevEdge.id);
      if (nexts.length !== 1) break;
      const next = nexts[0];
      if (!compatible(firstEdge, next.edge) || visited.has(next.edge.id)) break;
      visited.add(next.edge.id);
      if (next.edge.connector === true) anyConnector = true;
      const oriented = orientedPoints(next.edge, current);
      points.push(...oriented.points.slice(1));
      current = oriented.other;
      prevEdge = next.edge;
      if (current === startNodeId) break;
    }

    if (points.length < 2) return;
    mergedEdges.push({
      id: firstEdge.id,
      a: startNodeId,
      b: current,
      surface: firstEdge.surface,
      widthPx: firstEdge.widthPx,
      layer: firstEdge.layer,
      points,
      ...(firstEdge.name ? { name: firstEdge.name } : {}),
      ...(firstEdge.oneWay ? { oneWay: true } : {}),
      ...(anyConnector ? { connector: true } : {}),
    });
  };

  for (const node of graph.nodes) {
    if (!isTerminal(node.id)) continue;
    for (const entry of adjacency.get(node.id) ?? []) {
      if (!visited.has(entry.edge.id)) walk(node.id, entry);
    }
  }
  // Pure cycles (every node degree 2) have no terminal to start from.
  for (const edge of graph.edges) {
    if (visited.has(edge.id)) continue;
    walk(edge.a, { edge, other: edge.b });
  }

  return { nodes: graph.nodes, edges: mergedEdges };
}

export function graphChainStats(graph: RoadGraph): { nodes: number; edges: number; mergedEdges: number } {
  return {
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    mergedEdges: mergeDegreeTwoChains(graph).edges.length,
  };
}
