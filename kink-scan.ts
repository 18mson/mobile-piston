import { buildEventTrack } from './src/game/world/eventAdapter';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';

const basePkg = loadAlpineWorldPackage();

function scan(profile: typeof PROFILES.L, eventId: string) {
  const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
  const ev = pkg.events.find((e) => e.id === eventId)!;
  const built = buildEventTrack(pkg, ev, profile);
  const samples = built.track.samples;
  // Build index by dist steps of 4 wu assumption: find sample at dist ± 40.
  const at = (dist: number) => {
    const idx = Math.min(samples.length - 1, Math.max(0, Math.round(dist / 4)));
    return samples[idx];
  };
  const kinks: { s: number; x: number; y: number; radius: number; dAngle: number }[] = [];
  const window = 30;
  for (let i = 0; i < samples.length; i += 1) {
    const a = at(samples[i].dist - window);
    const b = at(samples[i].dist + window);
    const ha = Math.atan2(a.ty, a.tx);
    const hb = Math.atan2(b.ty, b.tx);
    let d = hb - ha;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) > 0.08) {
      const radius = (2 * window) / Math.abs(d);
      kinks.push({
        s: samples[i].dist,
        x: samples[i].x / profile.pxToWu,
        y: samples[i].y / profile.pxToWu,
        radius,
        dAngle: (d * 180) / Math.PI,
      });
      i += Math.round(window / 2);
    }
  }
  console.log(
    `\n${profile.id} ${eventId} len=${Math.round(built.track.length)}: ${kinks.length} bends R<~750`,
  );
  for (const k of kinks) {
    console.log(
      `  s=${Math.round(k.s)} px=[${Math.round(k.x)},${Math.round(k.y)}] dAng=${k.dAngle.toFixed(0)}° R≈${k.radius.toFixed(0)} wu`,
    );
  }
}

for (const profile of [PROFILES.L, PROFILES.M]) {
  for (const ev of basePkg.events) {
    scan(profile, ev.id);
  }
}
