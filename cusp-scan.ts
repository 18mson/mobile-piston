import { buildEventTrack } from './src/game/world/eventAdapter';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';

const base = loadAlpineWorldPackage();

for (const profile of [PROFILES.L]) {
  const pkg = cloneWorldPackageWithScaleProfile(base, profile);
  for (const ev of pkg.events) {
    const built = buildEventTrack(pkg, ev, profile);
    const sm = built.track.samples;
    const cusps: { s: number; x: number; y: number; dAng: number }[] = [];
    let lastCuspS = -1e9;
    for (let i = 2; i + 2 < sm.length; i += 2) {
      // Heading before vs after over a ~16 wu span.
      const a = sm[Math.max(0, i - 2)];
      const b = sm[Math.min(sm.length - 1, i + 2)];
      const ha = Math.atan2(a.ty, a.tx);
      const hb = Math.atan2(b.ty, b.tx);
      let d = Math.abs(hb - ha);
      if (d > Math.PI) d = 2 * Math.PI - d;
      // Measure displacement direction flip: compare positions a->b to expected forward motion.
      const span = b.dist - a.dist;
      const chord = Math.hypot(b.x - a.x, b.y - a.y);
      if (d > (100 * Math.PI) / 180 && span < 40 && sm[i].dist - lastCuspS > 200) {
        cusps.push({ s: sm[i].dist, x: sm[i].x / profile.pxToWu, y: sm[i].y / profile.pxToWu, dAng: (d * 180) / Math.PI });
        lastCuspS = sm[i].dist;
      }
      void chord;
    }
    console.log(
      `${profile.id} ${ev.id.padEnd(16)} len=${String(Math.round(built.track.length)).padStart(6)} cusps=${cusps.length} ${cusps
        .map((c) => `s${Math.round(c.s)}[${Math.round(c.x)},${Math.round(c.y)}]${c.dAng.toFixed(0)}°`)
        .join(' ')}`,
    );
  }
}
