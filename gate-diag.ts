import { computeAiInput } from './src/game/ai';
import { RaceSim } from './src/game/race';
import { createWorldForEvent } from './src/game/world/eventRegistry';
import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
import { PROFILES, cloneWorldPackageWithScaleProfile } from './src/game/world/worldScale';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
import { voxelizeWorldPackage } from './src/game/world/voxelizeWorld';
import treesSeedJson from './src/game/world/packages/alpine/graph/raw/trees_seed.json';

const profileId = (process.argv[2] ?? 'L') as 'S' | 'M' | 'L';
const eventId = process.argv[3] ?? 'rimba-lumpur';
const maxSec = Number(process.argv[4] ?? '200');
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
const { query, track, gates } = createWorldForEvent(pkg, ev, grid);
const race = new RaceSim(query, 'mcqueen', {
  participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
  fillWithAi: false,
});
const k = profile.pxToWu;
let steps = 0;
let lastGate = -1;
let lastLap = -1;
let lastPrint = -1;
const maxSteps = maxSec * 120;
while (!race.playerFinished && steps < maxSteps) {
  const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
  race.update(1 / 120, input);
  steps += 1;
  const p = race.player;
  const g = p.nextGate ?? -1;
  if (g !== lastGate || p.lap !== lastLap) {
    const gate = gates[Math.max(0, Math.min(gates.length - 1, g))];
    console.log(`t=${race.elapsed.toFixed(2)} gate ${lastGate}->${g} lap ${lastLap}->${p.lap} started=${p.startedLap} half=${p.passedHalf} s=${p.s.toFixed(0)} px=[${(p.x / k).toFixed(0)},${(p.y / k).toFixed(0)}] z=${(p.z ?? 0).toFixed(1)} gateS=${gate?.s?.toFixed(0)} gateZ=${gate?.z?.toFixed(1)}`);
    lastGate = g;
    lastLap = p.lap;
  }
  if (steps % 120 === 0) {
    const sec = Math.round(race.elapsed);
    if (sec !== lastPrint && sec % 10 === 0) {
      lastPrint = sec;
      const hit = race.world.nearestRoadPoint(p.x, p.y);
      console.log(`  t=${race.elapsed.toFixed(1)} s=${p.s.toFixed(0)} px=[${(p.x / k).toFixed(0)},${(p.y / k).toFixed(0)}] v=${Math.hypot(p.vx, p.vy).toFixed(0)} lat=${hit.side.toFixed(1)} z=${(p.z ?? 0).toFixed(1)} next=${p.nextGate} corridor=${p.corridorTime?.toFixed(1)} stuck=${p.stuckTime?.toFixed(1)}`);
    }
  }
}
console.log('END finished', race.playerFinished, 't', race.elapsed.toFixed(2), 's', race.player.s.toFixed(0), 'len', track.length.toFixed(0), 'gates', gates.length, 'lap', race.player.lap, 'nextGate', race.player.nextGate);
