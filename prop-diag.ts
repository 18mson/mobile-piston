import { buildEventTrack } from './src/game/world/eventAdapter';
import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { voxelizeWorldPackage } from './src/game/world/voxelizeWorld';
import treesSeedJson from './src/game/world/packages/alpine/graph/raw/trees_seed.json';

const masks = await loadAlpineMasksNode();
const basePkg = loadAlpineWorldPackage();
const profile = PROFILES.L;
const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
const grid = voxelizeWorldPackage(pkg, masks, {
  profile,
  treeSeed: treesSeedJson as [number, number, number][],
  propDensity: 1,
});
const ev = pkg.events.find((e) => e.id === 'grand-tour')!;
const built = buildEventTrack(pkg, ev, profile);
const samples = built.track.samples;

// Excursion trace points (wu) from lat-diag.
const k = profile.pxToWu;
const trace: [number, number][] = [
  [549, 1187],
  [554, 1188],
  [559, 1189],
  [564, 1189],
].map(([x, y]) => [x * k, y * k]);
for (const [px, py] of trace) {
  const near = grid.props.filter((p) => Math.hypot(p.x - px, p.y - py) < 45);
  let bestSample = { d: Infinity, s: 0, side: 0 };
  for (const s of samples) {
    const d = Math.hypot(s.x - px, s.y - py);
    if (d < bestSample.d) bestSample = { d, s: s.s, side: 0 };
  }
  console.log(`point (${px},${py}) nearest sample s=${Math.round(bestSample.s)} d=${bestSample.d.toFixed(1)}`);
  for (const p of near) {
    let closest = { d: Infinity, side: 0, s: 0 };
    for (const s of samples) {
      const dx = p.x - s.x;
      const dy = p.y - s.y;
      const d = Math.hypot(dx, dy);
      if (d < closest.d) closest = { d, side: dx * s.nx + dy * s.ny, s: s.s };
    }
    console.log(
      `  prop ${p.kind} at (${p.x.toFixed(1)},${p.y.toFixed(1)}) r=${p.radius} hp=${p.hp} scale=${p.scale} dRoute=${closest.d.toFixed(1)} side=${closest.side.toFixed(1)} s=${Math.round(closest.s)}`,
    );
  }
}
