import { buildEventTrack } from './src/game/world/eventAdapter';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';

const basePkg = loadAlpineWorldPackage();
const profile = PROFILES.L;
const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
const ev = pkg.events.find((e) => e.id === 'grand-tour')!;
const built = buildEventTrack(pkg, ev, profile);
const samples = built.track.samples;
const k = profile.pxToWu;

for (const s of samples) {
  if (s.dist < 3980 || s.dist > 4440 || Math.round(s.dist / 4) % 10 !== 0) continue;
  // Curvature from heading change over +-60 wu.
  const a = samples.find((q) => q.dist >= s.dist - 60) ?? s;
  const b = samples.find((q) => q.dist >= s.dist + 60) ?? s;
  const dh = Math.atan2(Math.sin(b.heading - a.heading), Math.cos(b.heading - a.heading));
  const radius = Math.abs(dh) > 1e-6 ? 120 / Math.abs(dh) : Infinity;
  // Self-approach: nearest sample far away in s.
  let self = { d: Infinity, s: 0 };
  for (const q of samples) {
    if (Math.abs(q.dist - s.dist) < 400) continue;
    const d = Math.hypot(q.x - s.x, q.y - s.y);
    if (d < self.d) self = { d, s: q.dist };
  }
  console.log(
    `s=${Math.round(s.dist)} px=[${Math.round(s.x / k)},${Math.round(s.y / k)}] head=${((s.heading * 180) / Math.PI).toFixed(0)} R=${radius === Infinity ? 'inf' : radius.toFixed(0)} selfD=${self.d.toFixed(0)}@s${Math.round(self.s)}`,
  );
}
