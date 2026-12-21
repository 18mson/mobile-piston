import { access, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { createWorldForEvent } from '../../src/game/world/eventRegistry';
import { computeAiInput } from '../../src/game/ai';
import { RaceSim } from '../../src/game/race';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  type WorldScaleProfile,
} from '../../src/game/world/worldScale';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import treesSeedJson from '../../src/game/world/packages/alpine/graph/raw/trees_seed.json';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const EVENTS_PATH = join(ROOT, 'src/game/world/packages/alpine/events.json');
const BACKUP_PATH = join(ROOT, 'docs/world/verify/pre-calibrate-v31-events.json');
const RUNS = 3;

const masks = await loadAlpineMasksNode();
const basePkg = loadAlpineWorldPackage();

function runOnce(
  pkg: ReturnType<typeof cloneWorldPackageWithScaleProfile>,
  grid: ReturnType<typeof voxelizeWorldPackage>,
  eventId: string,
  freshPropHp: Float32Array,
): number | null {
  const ev = pkg.events.find((e) => e.id === eventId)!;
  const { query, track } = createWorldForEvent(pkg, ev, grid);
  grid.props.forEach((prop, i) => {
    prop.hp = freshPropHp[i] ?? prop.hp;
  });
  grid.propEvents.length = 0;
  grid.debrisQueue.length = 0;
  const race = new RaceSim(query, 'mcqueen', {
    participants: [{ id: 'player', label: 'AI', carId: 'mcqueen' }],
    fillWithAi: false,
  });
  const maxSteps = Math.ceil((track.length / 15) * 120 * 2) + 120 * 300;
  let steps = 0;
  while (!race.playerFinished && steps < maxSteps) {
    const input = computeAiInput(race.player, race.racers, race.world, race.elapsed);
    race.update(1 / 120, input);
    steps += 1;
  }
  return race.playerFinished ? race.elapsed : null;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const updated = basePkg.events.map((ev) => ({ ...ev, parTimesByProfile: { ...(ev.parTimesByProfile ?? {}) } }));
const report: Record<string, unknown> = {};

for (const profileId of ['S', 'M', 'L'] as const) {
  const profile: WorldScaleProfile = PROFILES[profileId];
  const pkg = profile.id === 'S' ? basePkg : cloneWorldPackageWithScaleProfile(basePkg, profile);
  const grid = voxelizeWorldPackage(pkg, masks, {
    treeSeed: treesSeedJson as [number, number, number][],
    propDensity: 1,
    ...(profile.id === 'S' ? {} : { profile }),
  });
  const freshPropHp = new Float32Array(grid.props.map((prop) => prop.hp));
  console.log(`profile ${profile.id}: voxelized`);
  for (const ev of updated) {
    const times: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const t = runOnce(pkg, grid, ev.id, freshPropHp);
      if (t !== null) times.push(t);
    }
    const key = `${profile.id}:${ev.id}`;
    if (times.length === 0) {
      ev.parTimesByProfile[profile.id] = { pending: true };
      report[key] = { finished: false, pending: true };
      continue;
    }
    const best = Math.min(...times);
    const par = { gold: round1(best * 1.1), silver: round1(best * 1.3), bronze: round1(best * 1.55) };
    ev.parTimesByProfile[profile.id] = par;
    if (profile.id === 'S') ev.parTimesSec = par;
    report[key] = { finished: true, runs: times.map(round1), best: round1(best), par };
  }
}

if (process.argv.includes('--write')) {
  await mkdir(dirname(BACKUP_PATH), { recursive: true });
  try {
    await access(BACKUP_PATH);
  } catch {
    await copyFile(EVENTS_PATH, BACKUP_PATH);
  }
  await writeFile(EVENTS_PATH, `${JSON.stringify(updated, null, 1)}\n`);
  console.log(`Wrote parTimesByProfile to events.json (previous file backed up at docs/world/verify/pre-calibrate-v31-events.json).`);
}
console.log(JSON.stringify(report, null, 2));
