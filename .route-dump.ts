import { buildEventTrack } from './src/game/world/eventAdapter';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';
const base = loadAlpineWorldPackage();
const profile = PROFILES[process.argv[2] as 'L'|'M'] ?? PROFILES.L;
const pkg = cloneWorldPackageWithScaleProfile(base, profile);
for (const ev of pkg.events) {
  if (process.argv[3] && !process.argv[3].split(',').includes(ev.id)) continue;
  console.log(`=== ${ev.id} (${ev.kind}) ===`);
  buildEventTrack(pkg, ev, profile);
}
