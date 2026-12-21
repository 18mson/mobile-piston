import { buildEventTrack } from './src/game/world/eventAdapter';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';

const base = loadAlpineWorldPackage();
const profile = PROFILES[(process.argv[2] ?? 'L') as 'S' | 'M' | 'L'];
const eventId = process.argv[3] ?? 'touge-utara';
const centerS = Number(process.argv[4] ?? '0');
const halfSpan = Number(process.argv[5] ?? '400');
const pkg = cloneWorldPackageWithScaleProfile(base, profile);
const ev = pkg.events.find((e) => e.id === eventId)!;
const built = buildEventTrack(pkg, ev, profile);
const k = profile.pxToWu;

const buckets = new Map<string, any[]>();
const cell = 32;
for (const e of base.graph.edges) {
  for (let i = 0; i + 1 < e.points.length; i += 1) {
    const a = e.points[i];
    const b = e.points[i + 1];
    const minx = Math.min(a.x, b.x) - 14;
    const maxx = Math.max(a.x, b.x) + 14;
    const miny = Math.min(a.y, b.y) - 14;
    const maxy = Math.max(a.y, b.y) + 14;
    for (let gx = Math.floor(minx / cell); gx <= Math.floor(maxx / cell); gx += 1) {
      for (let gy = Math.floor(miny / cell); gy <= Math.floor(maxy / cell); gy += 1) {
        const key = `${gx},${gy}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push({ e, a, b });
      }
    }
  }
}
function nearestEdge(x: number, y: number) {
  const list = buckets.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) ?? [];
  let best = { d: Infinity, id: '', name: '' };
  for (const { e, a, b } of list) {
    const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / len2));
    const d = Math.hypot(x - (a.x + (b.x - a.x) * t), y - (a.y + (b.y - a.y) * t));
    if (d < best.d) best = { d, id: e.id, name: e.name ?? '' };
  }
  return best;
}

function showRange(from: number, until: number) {
  let last = '';
  let start = from;
  const runs: string[] = [];
  for (let i = 0; i < built.track.samples.length; i += 1) {
    const s = built.track.samples[i];
    if (s.dist < from || s.dist > until) continue;
    const ne = nearestEdge(s.x / k, s.y / k);
    if (ne.id !== last) {
      if (last) runs.push(`${Math.round(start)}→${Math.round(s.dist)} ${last}(${ne.name})`);
      last = ne.id;
      start = s.dist;
    }
  }
  runs.push(`${Math.round(start)}→${Math.round(until)} ${last}`);
  console.log(runs.join('\n'));
}

console.log(`# ${profile.id} ${eventId} length=${Math.round(built.track.length)} (s=${centerS}±${halfSpan})`);
if (centerS > 0) {
  showRange(Math.max(0, centerS - halfSpan), Math.min(built.track.length, centerS + halfSpan));
  for (const s of built.track.samples) {
    if (s.dist < centerS - halfSpan || s.dist > centerS + halfSpan) continue;
    if (Math.round(s.dist / 4) % 4 !== 0) continue;
    console.log(
      `  s=${Math.round(s.dist)} px=[${(s.x / k).toFixed(1)},${(s.y / k).toFixed(1)}] h=${((Math.atan2(s.ty, s.tx) * 180) / Math.PI).toFixed(0)}`,
    );
  }
} else {
  // Print full route edge sequence.
  const runs: { id: string; from: number; to: number }[] = [];
  let last = '';
  let start = 0;
  for (let i = 0; i < built.track.samples.length; i += 4) {
    const s = built.track.samples[i];
    const ne = nearestEdge(s.x / k, s.y / k);
    if (ne.id !== last) {
      if (last) {
        const prev = runs[runs.length - 1];
        if (prev && prev.id === last) prev.to = Math.round(s.dist);
        else runs.push({ id: last, from: Math.round(start), to: Math.round(s.dist) });
      }
      last = ne.id;
      start = s.dist;
    }
  }
  runs.push({ id: last, from: Math.round(start), to: Math.round(built.track.length) });
  for (const r of runs) console.log(String(r.from).padStart(6), '→', String(r.to).padStart(6), r.id);
}
