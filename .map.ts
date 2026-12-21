import sharp from 'sharp';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { buildEventTrack } from './src/game/world/eventAdapter';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';
const base = loadAlpineWorldPackage();
const pkg = base;
const g = pkg.graph as any;
const W = 2576, H = 1449;
const evId = process.argv[2] ?? 'all';
const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');
const drawEdges = process.argv[3] !== 'noedges';
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
if (drawEdges) {
  for (const e of g.edges) {
    const d = e.points.map((p: any, i: number) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const col = e.layer >= 1 ? '#0088ff' : e.surface === 'asphalt' ? '#444' : '#8b5a2b';
    svg += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${e.layer >= 1 ? 2.5 : 1.5}" opacity="0.85"/>`;
  }
  for (const n of g.nodes) {
    if ((g.edges.filter((e: any) => e.a === n.id || e.b === n.id).length) >= 3) {
      svg += `<circle cx="${n.x}" cy="${n.y}" r="2.5" fill="#00cc44"/>`;
    }
  }
}
const events = evId === 'all' ? pkg.events : pkg.events.filter((e: any) => e.id === evId);
const cols = ['#ff0000', '#ff8800', '#cc00cc', '#00aaaa', '#aa8800', '#ff0088', '#0066ff', '#008800'];
let ci = 0;
for (const ev of events) {
  const prof = cloneWorldPackageWithScaleProfile(base, PROFILES.L);
  const ev2 = prof.events.find((e: any) => e.id === ev.id)!;
  const built = buildEventTrack(prof, ev2, PROFILES.L);
  const k = PROFILES.L.pxToWu;
  const d = built.track.samples.filter((_, i) => i % 3 === 0).map((s: any, i: number) => `${i ? 'L' : 'M'}${(s.x / k).toFixed(1)} ${(s.y / k).toFixed(1)}`).join(' ');
  svg += `<path d="${d}" fill="none" stroke="${cols[ci % cols.length]}" stroke-width="1.6" opacity="0.9"/>`;
  for (const cp of ev.checkpoints) {
    svg += `<circle cx="${cp.x}" cy="${cp.y}" r="6" fill="none" stroke="#ffff00" stroke-width="2"/>`;
    svg += `<text x="${cp.x + 7}" y="${cp.y - 7}" font-size="12" fill="#ffff00" stroke="#000" stroke-width="0.4">${esc(ev.id.slice(0,4))}:${esc(cp.id)}</text>`;
  }
  ci++;
}
if (process.argv[4] === 'labels') {
  for (const n of g.nodes) svg += `<text x="${n.x + 3}" y="${n.y - 3}" font-size="7" fill="#ffffff">${n.id}</text>`;
}
svg += '</svg>';
const baseImg = await sharp('docs/world/reference_topdown.jpg').resize(W, H).toBuffer();
await sharp(baseImg).composite([{ input: Buffer.from(svg) }]).png().toFile(`/private/var/folders/45/4bqncm0j3xb9zpl922h8d07w0000gn/T/opencode/map_${evId}.png`);
console.log('ok');
