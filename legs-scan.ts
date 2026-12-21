import { loadAlpineWorldPackage, type WorldPackage } from './src/game/world/worldPackage';

const pkg = loadAlpineWorldPackage();
const graph = pkg.graph as any;

function dijkstra(fromId: string, toId: string) {
  const idx = new Map<string, number>();
  graph.nodes.forEach((n: any, i: number) => idx.set(n.id, i));
  const adj = new Map<string, { to: string; edge: any }[]>();
  for (const edge of graph.edges) {
    if (!adj.has(edge.a)) adj.set(edge.a, []);
    adj.get(edge.a)!.push({ to: edge.b, edge });
    if (!edge.oneWay) {
      if (!adj.has(edge.b)) adj.set(edge.b, []);
      adj.get(edge.b)!.push({ to: edge.a, edge });
    }
  }
  const len = (e: any) => {
    let sum = 0;
    for (let i = 0; i + 1 < e.points.length; i += 1) sum += Math.hypot(e.points[i + 1].x - e.points[i].x, e.points[i + 1].y - e.points[i].y);
    return sum;
  };
  const n = graph.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const prevEdge: (any | null)[] = new Array(n).fill(null);
  const done = new Uint8Array(n);
  const s = idx.get(fromId);
  const g = idx.get(toId);
  if (s === undefined || g === undefined) return { error: `unknown node ${fromId} or ${toId}` };
  dist[s] = 0;
  for (let it = 0; it < n; it += 1) {
    let u = -1, best = Infinity;
    for (let i = 0; i < n; i += 1) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
    if (u === -1 || u === g) break;
    done[u] = 1;
    for (const { to, edge } of adj.get(graph.nodes[u].id) ?? []) {
      const v = idx.get(to)!;
      const cand = dist[u] + len(edge);
      if (cand < dist[v] - 1e-9) { dist[v] = cand; prev[v] = u; prevEdge[v] = edge; }
    }
  }
  if (prev[g] === -1 && g !== s) return { error: `no path ${fromId}->${toId}`, dist: Infinity, edges: [] as string[] };
  const edges: string[] = [];
  for (let v = g; v !== s; v = prev[v]) edges.unshift(prevEdge[v]?.id ?? '?');
  return { dist: dist[g], edges };
}

const args = process.argv.slice(2);
const eventIds = args.length ? args : pkg.events.map((e) => e.id);
for (const id of eventIds) {
  const ev = pkg.events.find((e) => e.id === id)!;
  const via: string[] = ev.route.via;
  const closed = ev.closed === true || ev.kind === 'circuit';
  const segs: [string, string][] = [];
  for (let i = 0; i + 1 < via.length; i += 1) segs.push([via[i], via[i + 1]]);
  if (closed) segs.push([via[via.length - 1], via[0]]);
  console.log(`\n### ${ev.id} (${ev.kind}) via=${via.join(' → ')}${closed ? ' (closed)' : ''}`);
  for (const [a, b] of segs) {
    const r: any = dijkstra(a, b);
    if (r.error) { console.log(`  ${a} → ${b}: ERROR ${r.error}`); continue; }
    console.log(`  ${a} → ${b}: ${Math.round(r.dist)} px  [${r.edges.join(', ')}]`);
  }
}
