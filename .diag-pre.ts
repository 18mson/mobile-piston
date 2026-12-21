import { readFileSync } from 'node:fs';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
const pkg = loadAlpineWorldPackage();
const g: any = JSON.parse(readFileSync('docs/world/verify/pre-v4/graph.json', 'utf8'));
const plen = (p: any[]) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - p[i].x, q.y - p[i].y), 0);
const edgeLen = new Map<any, number>();
for (const e of g.edges) edgeLen.set(e, plen(e.points));
const nodeIndex = new Map<string, number>(g.nodes.map((n: any, i: number) => [n.id, i]));
const arcs: any[] = [];
const outArcs: number[][] = g.nodes.map(() => []);
for (const edge of g.edges) {
  const a = nodeIndex.get(edge.a), b = nodeIndex.get(edge.b);
  outArcs[a!].push(arcs.length); arcs.push({ edge, from: a, to: b, len: edgeLen.get(edge) });
  if (!edge.oneWay) { outArcs[b!].push(arcs.length); arcs.push({ edge, from: b, to: a, len: edgeLen.get(edge) }); }
}
const PEN = 1e6;
function sp(fromId: string, toId: string, avoid: any) {
  const start = nodeIndex.get(fromId), goal = nodeIndex.get(toId);
  if (start === undefined || goal === undefined) return null;
  if (start === goal) return { chain: [] as any[], last: null as any };
  const N = arcs.length;
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const banned = (arc: any) => avoid && arc.from === start && arc.edge === avoid;
  for (const ai of outArcs[start]) { if (banned(arcs[ai])) continue; dist[ai] = arcs[ai].len; }
  let goalState = -1;
  for (let iter = 0; iter < N; iter++) {
    let u = -1, best = Infinity;
    for (let i = 0; i < N; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
    if (u === -1) break; done[u] = 1; const arc = arcs[u];
    if (arc.to === goal) { goalState = u; break; }
    for (const ni of outArcs[arc.to]) {
      if (done[ni]) continue; const next = arcs[ni]; if (banned(next)) continue;
      const cand = best + next.len + (next.edge === arc.edge ? PEN : 0);
      if (cand < dist[ni] - 1e-9) { dist[ni] = cand; prev[ni] = u; }
    }
  }
  if (goalState === -1) { if (avoid) return sp(fromId, toId, null); return null; }
  const chain: any[] = [];
  for (let cur = goalState; cur !== -1; cur = prev[cur]) chain.push(arcs[cur]);
  chain.reverse(); return { chain, last: chain[chain.length - 1]?.edge ?? null };
}
for (const ev of pkg.events) {
  const closed = ev.closed === true || ev.kind === 'circuit';
  const via = ev.route.via;
  const segs: [string, string][] = [];
  for (let i = 0; i + 1 < via.length; i++) segs.push([via[i], via[i + 1]]);
  if (closed) segs.push([via[via.length - 1], via[0]]);
  let carry: any = null; let total = 0; const parts: any[] = [];
  let ok = true;
  for (const [a, b] of segs) { const r = sp(a, b, carry); if (!r) { ok = false; break; } parts.push({ a, b, chain: r.chain }); total += r.chain.reduce((s: number, c: any) => s + c.len, 0); carry = r.last; }
  console.log(`${ev.id.padEnd(15)} ${ok ? Math.round(total) + 'px' : 'NO PATH'} legs=${parts.map((p) => Math.round(p.chain.reduce((s: number, c: any) => s + c.len, 0))).join(',')}`);
  if (process.argv[2] === ev.id) for (const p of parts) console.log(`  ${p.a}->${p.b}: ${p.chain.map((c: any) => c.edge.id).join(',')}`);
}
