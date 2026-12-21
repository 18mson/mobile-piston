import { computeAiInput } from './src/game/ai';
import { RaceSim } from './src/game/race';
import { createWorldForEvent } from './src/game/world/eventRegistry';
import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { voxelizeWorldPackage } from './src/game/world/voxelizeWorld';
import treesSeedJson from './src/game/world/packages/alpine/graph/raw/trees_seed.json';

const profileId = (process.argv[2] ?? 'L') as 'S' | 'M' | 'L';
const events = (process.argv[3] ?? 'rimba-lumpur').split(',');
const maxSec = Number(process.argv[4] ?? '1000');
const profile = PROFILES[profileId];
const masks = await loadAlpineMasksNode();
const basePkg = loadAlpineWorldPackage();
const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
const grid = voxelizeWorldPackage(pkg, masks, {
  profile,
  treeSeed: treesSeedJson as [number, number, number][],
  propDensity: 1,
});
for (const eventId of events) {
  const freshPropHp = new Float32Array(grid.props.map((prop) => prop.hp));
  grid.props.forEach((prop, i) => { prop.hp = freshPropHp[i] ?? prop.hp; });
  grid.propEvents.length = 0;
  grid.debrisQueue.length = 0;
  const ev = pkg.events.find((e) => e.id === eventId)!;
  const { query, track, gates } = createWorldForEvent(pkg, ev, grid);
  const race = new RaceSim(query, 'mcqueen', {
    participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
    fillWithAi: false,
  });
  const k = profile.pxToWu;
  let steps = 0;
  let maxLat = 0;
  let maxS = 0;
  let worst = { px: [0, 0], s: 0 };
  const gateLog: string[] = [];
  let lastGate = race.player.nextGate;
  const t0 = performance.now();
  while (!race.playerFinished && steps < maxSec * 120) {
    const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
    race.update(1 / 120, input);
    steps += 1;
    if (steps % 30 === 0) {
      const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
      if (Math.abs(hit.side) > maxLat) {
        maxLat = Math.abs(hit.side);
        worst = { px: [Math.round(race.player.x / k), Math.round(race.player.y / k)], s: Math.round(race.player.s) };
      }
      maxS = Math.max(maxS, race.player.s);
    }
    if (race.player.nextGate !== lastGate) {
      lastGate = race.player.nextGate;
      gateLog.push(`${race.elapsed.toFixed(1)}s:${lastGate}`);
    }
  }
  console.log(JSON.stringify({
    profile: profileId,
    event: eventId,
    finished: race.playerFinished,
    timeSec: Number(race.elapsed.toFixed(2)),
    wallSec: Number(((performance.now() - t0) / 1000).toFixed(1)),
    trackLength: Math.round(track.length),
    s: Math.round(race.player.s),
    maxS: Math.round(maxS),
    nextGate: race.player.nextGate,
    gateCount: gates.length,
    gateLog: gateLog.join(' '),
    maxLat: Math.round(maxLat * 10) / 10,
    halfWidth: Math.round((track.width / 2) * 10) / 10,
    worst,
    climb: query.climbBlockCount,
  }));
}
