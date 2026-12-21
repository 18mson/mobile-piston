import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
import { createWorldForEvent } from './src/game/world/eventRegistry';
import { computeAiInput } from './src/game/ai';
import { RaceSim } from './src/game/race';
import { VoxelWorldQuery } from './src/game/voxel/voxelWorldQuery';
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
const ev = pkg.events.find((e) => e.id === (process.argv[2] ?? 'pit-grand-prix'))!;
const { query, track } = createWorldForEvent(pkg, ev, grid);
console.log('boundary', query.boundaryMode, 'half', query.corridorHalfWidthWu, 'trackWidth', track.width, 'gates', query.gates.length, 'laps', (track as unknown as { laps?: number }).laps);
const race = new RaceSim(query, 'mcqueen', {
  participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
  fillWithAi: false,
});
let lastPrint = -10;
for (let step = 0; step < 120 * 600 && !race.playerFinished; step += 1) {
  const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
  race.update(1 / 120, input);
  if (race.elapsed - lastPrint < 5) continue;
  lastPrint = race.elapsed;
  const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
  const p = race.player as unknown as { nextGate?: number; lap?: number };
  console.log(
    `t=${race.elapsed.toFixed(0)} s=${Math.round(race.player.s)} lap=${p.lap} nextGate=${p.nextGate}/${query.gates.length} ref=[${Math.round(race.player.x / profile.pxToWu)},${Math.round(race.player.y / profile.pxToWu)}] lat=${Math.round(hit.side)} spd=${Math.round(Math.hypot(race.player.vx, race.player.vy))} climb=${query instanceof VoxelWorldQuery ? query.climbBlockCount : -1}`,
  );
}
console.log('finished', race.playerFinished, 't', race.elapsed.toFixed(1));
