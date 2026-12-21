import { computeAiInput } from './src/game/ai';
import { RaceSim } from './src/game/race';
import { createWorldForEvent } from './src/game/world/eventRegistry';
import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { voxelizeWorldPackage } from './src/game/world/voxelizeWorld';
import treesSeedJson from './src/game/world/packages/alpine/graph/raw/trees_seed.json';

const profileId = (process.argv[2] ?? 'L') as 'S' | 'M' | 'L';
const eventId = process.argv[3] ?? 'touge-utara';
const profile = PROFILES[profileId];
const masks = await loadAlpineMasksNode();
const basePkg = loadAlpineWorldPackage();
const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
const grid = voxelizeWorldPackage(pkg, masks, {
  profile,
  treeSeed: treesSeedJson as [number, number, number][],
  propDensity: 1,
});
const ev = pkg.events.find((e) => e.id === eventId)!;
const { query, track } = createWorldForEvent(pkg, ev, grid);
const race = new RaceSim(query, 'mcqueen', {
  participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
  fillWithAi: false,
});
const maxSteps = Math.ceil((track.length / 15) * 120 * 2) + 120 * 300;
const bins = new Map<number, number>();
let steps = 0;
let maxLat = 0;
let worst = { x: 0, y: 0, s: 0 };
while (!race.playerFinished && steps < maxSteps) {
  const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
  race.update(1 / 120, input);
  steps += 1;
  if (steps % 12 === 0) {
    const s = Math.round(race.player.s / 250) * 250;
    bins.set(s, (bins.get(s) ?? 0) + 1);
    const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
    if (Math.abs(hit.side) > maxLat) {
      maxLat = Math.abs(hit.side);
      worst = { x: race.player.x / profile.pxToWu, y: race.player.y / profile.pxToWu, s: hit.s };
    }
  }
}
const top = [...bins.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
console.log(
  JSON.stringify({
    profile: profileId,
    event: eventId,
    finished: race.playerFinished,
    timeSec: race.elapsed,
    steps,
    maxS: Math.round(race.player.s),
    length: Math.round(track.length),
    maxLat: Math.round(maxLat * 10) / 10,
    worst: { px: [Math.round(worst.x), Math.round(worst.y)], s: Math.round(worst.s) },
    topBinsSec: top.map(([s, n]) => [s, Math.round(n / 10) / 10]),
  }),
);
