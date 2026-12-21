import { computeAiInput } from './src/game/ai';
import { RaceSim } from './src/game/race';
import { VoxelWorldQuery } from './src/game/voxel/voxelWorldQuery';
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
const query = new VoxelWorldQuery(built.track, grid, built.gates, { boundary: ev.boundary });
const race = new RaceSim(query, 'mcqueen', {
  explore: true,
  initialPose: { x: 58 * profile.pxToWu, y: 1190 * profile.pxToWu, angle: 0, vx: 0, vy: 0, s: 1500 },
});
race.player.z = query.groundHeightFor(race.player.x, race.player.y, query.groundHeight(race.player.x, race.player.y));
let worst = { lat: 0, s: 0, x: 0, y: 0 };
for (let frame = 0; frame < 60 * 25 && race.player.s < 5000; frame += 1) {
  const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
  race.update(1 / 120, input);
  race.update(1 / 120, input);
  if (frame % 15 !== 0) continue;
  const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
  if (Math.abs(hit.side) > worst.lat) {
    worst = { lat: Math.abs(hit.side), s: race.player.s, x: race.player.x / profile.pxToWu, y: race.player.y / profile.pxToWu };
  }
  if (race.player.s > 3800 && race.player.s < 4700) {
    console.log(`s=${Math.round(race.player.s)} lat=${hit.side.toFixed(1)} ref=[${Math.round(race.player.x / profile.pxToWu)},${Math.round(race.player.y / profile.pxToWu)}] spd=${Math.round(Math.hypot(race.player.vx, race.player.vy))} steer=${input.steer.toFixed(2)}`);
  }
}
console.log('worst', worst, 'endS', Math.round(race.player.s));
