import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { createWorldForEvent } from '../../src/game/world/eventRegistry';
import { buildEventTrack } from '../../src/game/world/eventAdapter';
import { computeAiInput } from '../../src/game/ai';
import { RaceSim } from '../../src/game/race';
import { VoxelWorldQuery } from '../../src/game/voxel/voxelWorldQuery';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  type WorldScaleProfile,
} from '../../src/game/world/worldScale';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import treesSeedJson from '../../src/game/world/packages/alpine/graph/raw/trees_seed.json';

const masks = await loadAlpineMasksNode();
const basePkg = loadAlpineWorldPackage();

function argNumber(name: string, fallback: number): number {
  const prefixed = process.argv.find((arg) => arg.startsWith(`${name}=`));
  if (prefixed) return Number(prefixed.slice(name.length + 1)) || fallback;
  const index = process.argv.indexOf(name);
  if (index >= 0) return Number(process.argv[index + 1]) || fallback;
  return fallback;
}

const runsPerEvent = Math.max(1, Math.floor(argNumber('--runs', 10)));
const onlyProfiles = process.argv.filter((arg) => ['S', 'M', 'L'].includes(arg));
const onlyEvents = process.argv.filter((arg) => arg.startsWith('--events=')).map((arg) => arg.slice('--events='.length).split(','));
const eventFilter = onlyEvents.length > 0 ? new Set(onlyEvents[0]) : null;
const profiles = (
  onlyProfiles.length > 0 ? onlyProfiles : ['L', 'M']
).map((id) => PROFILES[id as 'S' | 'M' | 'L']);

interface RunResult {
  finished: boolean;
  timeSec: number;
  steps: number;
  maxLateralWu: number;
  climbBlocks: number;
  endX: number;
  endY: number;
  endS: number;
}

function runOnce(
  pkg: ReturnType<typeof cloneWorldPackageWithScaleProfile>,
  grid: ReturnType<typeof voxelizeWorldPackage>,
  eventId: string,
  freshPropHp: Float32Array,
): RunResult {
  // Destructible props lose hp in the shared grid when hit; restore the
  // post-voxelize state so every run starts from identical physics.
  grid.props.forEach((prop, i) => {
    prop.hp = freshPropHp[i] ?? prop.hp;
  });
  grid.propEvents.length = 0;
  grid.debrisQueue.length = 0;
  const ev = pkg.events.find((e) => e.id === eventId)!;
  const { query, track } = createWorldForEvent(pkg, ev, grid);
  const race = new RaceSim(query, 'mcqueen', {
    participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
    fillWithAi: false,
  });
  const maxSteps = Math.ceil((track.length / 15) * 120 * 2) + 120 * 300;
  let maxLateral = 0;
  let steps = 0;
  while (!race.playerFinished && steps < maxSteps) {
    const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
    race.update(1 / 120, input);
    steps += 1;
    if (steps % 30 === 0) {
      const hit = race.world.nearestRoadPoint(race.player.x, race.player.y);
      maxLateral = Math.max(maxLateral, Math.abs(hit.side));
    }
  }
  const climbBlocks = query instanceof VoxelWorldQuery ? query.climbBlockCount : 0;
  return {
    finished: race.playerFinished,
    timeSec: Number(race.elapsed.toFixed(2)),
    steps,
    maxLateralWu: Math.round(maxLateral * 10) / 10,
    climbBlocks,
    endX: Math.round(race.player.x * 100) / 100,
    endY: Math.round(race.player.y * 100) / 100,
    endS: Math.round(race.player.s * 100) / 100,
  };
}

for (const profile of profiles) {
  const pkg = profile.id === 'S' ? basePkg : cloneWorldPackageWithScaleProfile(basePkg, profile);
  const started = performance.now();
  const grid = voxelizeWorldPackage(pkg, masks, {
    treeSeed: treesSeedJson as [number, number, number][],
    propDensity: 1,
    ...(profile.id === 'S' ? {} : { profile }),
  });
  const freshPropHp = new Float32Array(grid.props.map((prop) => prop.hp));
  console.log(`profile ${profile.id}: voxelized in ${Math.round(performance.now() - started)}ms`);
  for (const ev of pkg.events) {
    if (eventFilter && !eventFilter.has(ev.id)) continue;
    const built = buildEventTrack(pkg, ev, profile.id === 'S' ? undefined : profile);
    const runs: RunResult[] = [];
    const runStarted = performance.now();
    for (let run = 0; run < runsPerEvent; run += 1) {
      runs.push(runOnce(pkg, grid, ev.id, freshPropHp));
    }
    const first = runs[0];
    const deterministic = runs.every(
      (r) => r.finished === first.finished && r.endX === first.endX && r.endY === first.endY && r.endS === first.endS && r.timeSec === first.timeSec,
    );
    console.log(
      JSON.stringify({
        profile: profile.id,
        event: ev.id,
        trackLengthWu: Math.round(built.track.length),
        trackWidthWu: Math.round(built.track.width),
        runs: runsPerEvent,
        wallSec: Math.round((performance.now() - runStarted) / 100) / 10,
        allFinished: runs.every((r) => r.finished),
        deterministic,
        timeSec: first.timeSec,
        maxSteps: Math.max(...runs.map((r) => r.steps)),
        maxLateralWu: Math.max(...runs.map((r) => r.maxLateralWu)),
        halfWidthWu: Math.round((built.track.width / 2) * 10) / 10,
        totalClimbBlocks: runs.reduce((sum, r) => sum + r.climbBlocks, 0),
        runsDetail: runs.map((r) => ({ finished: r.finished, timeSec: r.timeSec, maxLateralWu: r.maxLateralWu, climbBlocks: r.climbBlocks })),
      }),
    );
  }
}
