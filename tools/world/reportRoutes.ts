import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { buildEventTrack } from '../../src/game/world/eventAdapter';
import { lateralGripAt } from '../../src/game/physics';
import { getCar } from '../../src/game/data/cars';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  type WorldScaleProfile,
} from '../../src/game/world/worldScale';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';

const basePkg = loadAlpineWorldPackage();

function distToGraph(profile: WorldScaleProfile, x: number, y: number): number {
  let best = Infinity;
  for (const edge of basePkg.graph.edges) {
    for (let i = 0; i + 1 < edge.points.length; i += 1) {
      const ax = edge.points[i].x * profile.pxToWu;
      const ay = edge.points[i].y * profile.pxToWu;
      const bx = edge.points[i + 1].x * profile.pxToWu;
      const by = edge.points[i + 1].y * profile.pxToWu;
      const abx = bx - ax;
      const aby = by - ay;
      const lenSq = abx * abx + aby * aby || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * abx + (y - ay) * aby) / lenSq));
      best = Math.min(best, Math.hypot(x - (ax + abx * t), y - (ay + aby * t)));
    }
  }
  return best;
}

function shortestAngle(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function reportEvent(profile: WorldScaleProfile, eventId: string) {
  const pkg = profile.id === 'S' ? basePkg : cloneWorldPackageWithScaleProfile(basePkg, profile);
  const ev = pkg.events.find((e) => e.id === eventId)!;
  const built = buildEventTrack(pkg, ev, profile.id === 'S' ? undefined : profile);
  const samples = built.track.samples;
  const grip = lateralGripAt(getCar('mcqueen'), getCar('mcqueen').stats.topSpeed * 0.8) * 0.5 * (0.78 + 0.16 * 0.85);
  const topSpeed = getCar('mcqueen').stats.topSpeed;

  let maxCurvature = 0;
  let worstAt: { x: number; y: number; s: number } | null = null;
  let slowSamples = 0;
  const deviations: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const ahead = samples[Math.min(samples.length - 1, i + 14)];
    const behind = samples[Math.max(0, i - 14)];
    const span = Math.max(1, ahead.dist - behind.dist);
    const dTheta = Math.abs(shortestAngle(Math.atan2(ahead.ty, ahead.tx), Math.atan2(behind.ty, behind.tx)));
    const kappa = dTheta / span;
    if (kappa > maxCurvature) {
      maxCurvature = kappa;
      worstAt = {
        x: Math.round(samples[i].x / profile.pxToWu),
        y: Math.round(samples[i].y / profile.pxToWu),
        s: Math.round(samples[i].dist),
      };
    }
    const cornerSpeed = kappa > 1e-4 ? Math.sqrt(grip / kappa) : Infinity;
    if (cornerSpeed < 0.4 * topSpeed) slowSamples += 1;
    if (i % 7 === 0) deviations.push(distToGraph(profile, samples[i].x, samples[i].y));
  }
  deviations.sort((a, b) => a - b);
  const p95 = deviations[Math.floor(deviations.length * 0.95)] ?? 0;
  const maxDev = deviations[deviations.length - 1] ?? 0;
  return {
    profile: profile.id,
    event: eventId,
    trackLengthWu: Math.round(built.track.length),
    trackWidthWu: Math.round(built.track.width),
    minRadiusWu: maxCurvature > 1e-6 ? Math.round(1 / maxCurvature) : null,
    maxCurvature: Number(maxCurvature.toFixed(5)),
    worstAtRefPx: worstAt ? [worstAt.x, worstAt.y] : null,
    worstAtS: worstAt?.s ?? null,
    deviationVsGraphP95Wu: Number(p95.toFixed(1)),
    deviationVsGraphMaxWu: Number(maxDev.toFixed(1)),
    slowSampleShare: Number((slowSamples / samples.length).toFixed(4)),
    gripEstimate: Math.round(grip),
  };
}

const profiles = process.argv.filter((a) => ['S', 'M', 'L'].includes(a)).map((id) => PROFILES[id as 'S' | 'M' | 'L']);
const useProfiles = profiles.length > 0 ? profiles : [PROFILES.L, PROFILES.M];
for (const profile of useProfiles) {
  for (const ev of basePkg.events) {
    console.log(JSON.stringify(reportEvent(profile, ev.id)));
  }
}
