import { beforeAll, describe, expect, it } from 'vitest';
import { courseRouteToTrack } from '../src/game/course/courseTrackAdapter';
import { DIRT_LOOP_POINTS, resamplePolyline } from '../src/game/course/openMapFeatures';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../src/game/course/voxelAscent';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { FLAG_ROAD, type VoxelGrid } from '../src/game/voxel/grid';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';
import { getCar } from '../src/game/data/cars';
import { getTire } from '../src/game/data/tires';
import { stepRacer } from '../src/game/physics';
import type { RacerState } from '../src/game/types';
import { MAT_DIRT, MAT_POND, MAT_RIVERBED } from '../src/game/voxel/materials';
import { pointAtDistance, sampleAtDistance } from '../src/game/track/geometry';
import type { Track } from '../src/game/types';

interface Built {
  track: Track;
  grid: VoxelGrid;
}

function build(routeId: 'main-ascent' | 'quarry-cut', terraces: boolean): Built {
  const track = courseRouteToTrack(VOXEL_ASCENT, getVoxelAscentRoute(routeId));
  const grid = voxelizeTrack(track, { openWorld: true, baseCampTerraces: terraces });
  return { track, grid };
}

const ROUTES = ['main-ascent', 'quarry-cut'] as const;
const built = new Map<string, Built>();

beforeAll(() => {
  for (const routeId of ROUTES) {
    built.set(`${routeId}:on`, build(routeId, true));
    built.set(`${routeId}:off`, build(routeId, false));
  }
}, 300000);

function bcBbox(track: Track, grid: VoxelGrid, expandWu = 450) {
  const startS = track.startS ?? 180;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of track.samples) {
    if (s.dist < startS - 300 || s.dist > startS + 900) continue;
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
  }
  return {
    cx0: Math.max(1, Math.floor((minX - expandWu) / grid.voxelXYSizeWu)),
    cx1: Math.min(grid.colsX - 2, Math.ceil((maxX + expandWu) / grid.voxelXYSizeWu)),
    cy0: Math.max(1, Math.floor((minY - expandWu) / grid.voxelXYSizeWu)),
    cy1: Math.min(grid.colsY - 2, Math.ceil((maxY + expandWu) / grid.voxelXYSizeWu)),
  };
}

/** Columns within `radiusWu` of any route sample in the BC stamp window (point distance). */
function corridorMask(track: Track, grid: VoxelGrid, bbox: ReturnType<typeof bcBbox>, radiusWu: number): Uint8Array {
  const bw = bbox.cx1 - bbox.cx0 + 1;
  const bh = bbox.cy1 - bbox.cy0 + 1;
  const mask = new Uint8Array(bw * bh);
  const startS = track.startS ?? 180;
  const rCols = Math.ceil(radiusWu / grid.voxelXYSizeWu);
  for (const s of track.samples) {
    if (s.dist < startS - 350 || s.dist > startS + 950) continue;
    const scx = Math.floor(s.x / grid.voxelXYSizeWu);
    const scy = Math.floor(s.y / grid.voxelXYSizeWu);
    const x0 = Math.max(bbox.cx0, scx - rCols), x1 = Math.min(bbox.cx1, scx + rCols);
    const y0 = Math.max(bbox.cy0, scy - rCols), y1 = Math.min(bbox.cy1, scy + rCols);
    for (let cy = y0; cy <= y1; cy++) {
      const wy = (cy + 0.5) * grid.voxelXYSizeWu;
      const dy = wy - s.y;
      const row = (cy - bbox.cy0) * bw;
      for (let cx = x0; cx <= x1; cx++) {
        const wx = (cx + 0.5) * grid.voxelXYSizeWu;
        const dx = wx - s.x;
        if (dx * dx + dy * dy <= radiusWu * radiusWu) mask[row + (cx - bbox.cx0)] = 1;
      }
    }
  }
  return mask;
}

function makeDriveCar(x: number, y: number, z: number, angle: number, speed: number): RacerState {
  return {
    id: 'test', label: 'Test', carId: 'mcqueen', number: 1, isPlayer: true,
    palette: getCar('mcqueen').palette, skill: 1,
    x, y, z, vz: 0, airborne: false, angle,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    steer: 0, nitro: 20, nitroActive: false, drifting: false,
    lap: 0, s: 0, progress: 0, startedLap: true, passedHalf: false, finished: false,
    finishTime: null, lapStartTime: 0, bestLapMs: null, lastLapMs: null,
    lapTimes: [], stuckTime: 0, impact: 0, padCooldown: 0,
    prevX: x, prevY: y, prevZ: z, prevAngle: angle, wrongWay: false, wrongWayTime: 0,
    yawRate: 0, longAccel: 0, recovery: 0, tire: 'standard',
  } as RacerState;
}

/** Full-gas run across the terrace band; stops on band exit or after 6s. */
function runTerraceBand(world: VoxelWorldQuery, car: RacerState, down: boolean) {
  const spec = getCar('mcqueen');
  const dt = 1 / 120;
  const startZ = car.z ?? 0;
  let airborneSec = 0;
  let respawns = 0;
  let maxZ = car.z ?? 0;
  let exited = false;
  const drive = { steer: 0, brake: false, nitro: false, pause: false, gas: true };
  for (let i = 0; i < 6 * 120; i++) {
    stepRacer(car, spec, world, drive, dt, { wetness: 0.5, tire: getTire('standard') });
    if (car.airborne) airborneSec += dt;
    maxZ = Math.max(maxZ, car.z ?? 0);
    const speed = Math.hypot(car.vx, car.vy);
    if (speed < 5) car.stuckTime += dt;
    else car.stuckTime = Math.max(0, car.stuckTime - dt * 2);
    if (car.stuckTime > 2.6) {
      const pose = world.getRespawnPose(car);
      if (pose) {
        car.x = pose.x; car.y = pose.y; car.z = pose.z; car.vz = 0; car.airborne = false;
        car.angle = pose.angle;
        car.vx = Math.cos(pose.angle) * 44; car.vy = Math.sin(pose.angle) * 44;
        car.s = pose.s;
        respawns++;
      }
      car.stuckTime = 0;
    }
    const lateral = Math.abs(world.nearestRoadPoint(car.x, car.y, car.z ?? 0).side);
    if (down ? lateral <= 70 : lateral > 330) { exited = true; break; }
  }
  return { airborneSec, respawns, maxRise: maxZ - startZ, exited };
}

describe('Base Camp terraces (Fase 1)', () => {
  it('leaves corridor, shoulder and apron (dist <= 92wu of route) byte-identical', () => {
    for (const routeId of ROUTES) {
      const on = built.get(`${routeId}:on`)!;
      const off = built.get(`${routeId}:off`)!;
      const bbox = bcBbox(on.track, on.grid);
      const mask = corridorMask(on.track, on.grid, bbox, 92);
      const bw = bbox.cx1 - bbox.cx0 + 1;
      // Columns stamped by the dirt loop / river blend their heights with the
      // surrounding field by design, so their apron heights legitimately
      // follow the terraces. Exclude stamp materials dilated by 28wu (the
      // loop/river blend rings) from the byte-identical comparison.
      const stampExcl = new Uint8Array(mask.length);
      const stampMats = new Set([MAT_DIRT, MAT_POND, MAT_RIVERBED]);
      const dil = 14;
      for (let cy = bbox.cy0; cy <= bbox.cy1; cy++) {
        for (let cx = bbox.cx0; cx <= bbox.cx1; cx++) {
          if (!stampMats.has(off.grid.materials[cy * off.grid.colsX + cx])) continue;
          for (let oy = -dil; oy <= dil; oy++) {
            for (let ox = -dil; ox <= dil; ox++) {
              const nx = cx + ox, ny = cy + oy;
              if (nx < bbox.cx0 || nx > bbox.cx1 || ny < bbox.cy0 || ny > bbox.cy1) continue;
              stampExcl[(ny - bbox.cy0) * bw + (nx - bbox.cx0)] = 1;
            }
          }
        }
      }
      let compared = 0;
      for (let cy = bbox.cy0; cy <= bbox.cy1; cy++) {
        for (let cx = bbox.cx0; cx <= bbox.cx1; cx++) {
          const mi = (cy - bbox.cy0) * bw + (cx - bbox.cx0);
          if (!mask[mi] || stampExcl[mi]) continue;
          const a = cy * on.grid.colsX + cx;
          expect(on.grid.heights[a], `${routeId} height (${cx},${cy})`).toBe(off.grid.heights[a]);
          expect(on.grid.materials[a], `${routeId} material (${cx},${cy})`).toBe(off.grid.materials[a]);
          expect(on.grid.flags[a], `${routeId} flags (${cx},${cy})`).toBe(off.grid.flags[a]);
          expect(on.grid.deckLevels[a], `${routeId} deck (${cx},${cy})`).toBe(off.grid.deckLevels[a]);
          compared++;
        }
      }
      expect(compared).toBeGreaterThan(10000);
    }
  }, 120000);

  it('introduces no new adjacent-column height step > 3wu anywhere in the grid', () => {
    for (const routeId of ROUTES) {
      const on = built.get(`${routeId}:on`)!;
      const off = built.get(`${routeId}:off`)!;
      const diff = (grid: VoxelGrid, cx: number, cy: number, dx: number, dy: number) =>
        Math.abs(grid.getHeightWu(cx + dx, cy + dy) - grid.getHeightWu(cx, cy));
      let violationsBefore = 0;
      let violationsAfter = 0;
      const fresh: string[] = [];
      for (let cy = 0; cy < on.grid.colsY - 1; cy++) {
        for (let cx = 0; cx < on.grid.colsX - 1; cx++) {
          for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
            const before = diff(off.grid, cx, cy, dx, dy);
            const after = diff(on.grid, cx, cy, dx, dy);
            if (before > 3) violationsBefore++;
            if (after > 3) {
              violationsAfter++;
              if (before <= 3 && fresh.length < 5) {
                fresh.push(`${routeId} (${cx * 2},${cy * 2}) dir(${dx},${dy}) before=${before} after=${after}`);
              }
            }
          }
        }
      }
      // Pre-existing >3wu steps (hairpin leg cliffs, river bank stamps, map
      // edge) exist in both builds; terraces must not add any new ones.
      expect(fresh, fresh.join('; ')).toHaveLength(0);
      expect(violationsAfter).toBeLessThanOrEqual(violationsBefore);
    }
  }, 120000);

  it('forms ascending 2wu risers with ~24-36wu treads on both sides of both routes', () => {
    let profilesWith3Risers = 0;
    let profilesTotal = 0;
    const widthSamples: number[] = [];
    for (const routeId of ROUTES) {
      const { track, grid } = built.get(`${routeId}:on`)!;
      const startS = track.startS ?? 180;
      for (const sOff of [60, 300, 560]) {
        const sm = sampleAtDistance(track, startS + sOff);
        for (const side of [1, -1] as const) {
          profilesTotal++;
          const heights: number[] = [];
          const dists: number[] = [];
          for (let d = 104; d <= 240; d += 2) {
            const wx = sm.x + sm.nx * side * d;
            const wy = sm.y + sm.ny * side * d;
            heights.push(grid.getHeightWu(grid.worldToColX(wx), grid.worldToColY(wy)));
            dists.push(d);
          }
          const jumps: number[] = [];
          let maxDrop = 0;
          for (let i = 1; i < heights.length; i++) {
            const dh = heights[i] - heights[i - 1];
            if (dh >= 1.5) jumps.push(dists[i]);
            if (-dh > maxDrop) maxDrop = -dh;
          }
          const first = heights.slice(0, 8).reduce((a, b) => a + b, 0) / 8;
          const last = heights.slice(-8).reduce((a, b) => a + b, 0) / 8;
          expect(last - first, `${routeId} s+${sOff} side${side} total rise`).toBeGreaterThanOrEqual(3);
          expect(maxDrop, `${routeId} s+${sOff} side${side} max drop`).toBeLessThanOrEqual(1.5);
          if (jumps.length >= 3) {
            profilesWith3Risers++;
            for (let i = 1; i < jumps.length; i++) widthSamples.push(jumps[i] - jumps[i - 1]);
          }
        }
      }
    }
    expect(profilesTotal).toBe(12);
    expect(profilesWith3Risers).toBeGreaterThanOrEqual(10);
    for (const w of widthSamples) {
      expect(w, `tread width ${w}`).toBeGreaterThanOrEqual(20);
      expect(w, `tread width ${w}`).toBeLessThanOrEqual(42);
    }
    expect(widthSamples.length).toBeGreaterThanOrEqual(20);
  }, 120000);

  it('keeps spawn slots and respawn gates on the unchanged road surface', () => {
    for (const routeId of ROUTES) {
      const on = built.get(`${routeId}:on`)!;
      const off = built.get(`${routeId}:off`)!;
      const startS = on.track.startS ?? 180;
      for (const slot of on.track.gridSlots) {
        const p = pointAtDistance(on.track, startS + slot.distance, slot.lateral);
        const cx = on.grid.worldToColX(p.x);
        const cy = on.grid.worldToColY(p.y);
        const idx = cy * on.grid.colsX + cx;
        expect(on.grid.flags[idx] & FLAG_ROAD, `${routeId} slot road flag`).not.toBe(0);
        expect(on.grid.heights[idx], `${routeId} slot height`).toBe(off.grid.heights[idx]);
      }
      const worldOn = new VoxelWorldQuery(on.track, on.grid, undefined, { boundary: 'open' });
      const worldOff = new VoxelWorldQuery(off.track, off.grid, undefined, { boundary: 'open' });
      expect(worldOn.gates.length).toBeGreaterThan(0);
      worldOn.gates.forEach((gate, i) => {
        const cx = on.grid.worldToColX(gate.x);
        const cy = on.grid.worldToColY(gate.y);
        const idx = cy * on.grid.colsX + cx;
        expect(on.grid.flags[idx] & FLAG_ROAD, `${routeId} gate ${i} road flag`).not.toBe(0);
        expect(on.grid.heights[idx], `${routeId} gate ${i} height`).toBe(off.grid.heights[idx]);
        const racer = { nextGate: i + 1, z: gate.z ?? 0 } as never;
        const poseOn = worldOn.getRespawnPose(racer);
        const poseOff = worldOff.getRespawnPose(racer);
        expect(poseOn).toEqual(poseOff);
      });
    }
  }, 120000);

  it('places no colliding props on any road or loop surface', () => {
    const segDist = (x: number, y: number, pts: Array<{ x: number; y: number }>, closed: boolean) => {
      let best = Infinity;
      const n = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const len2 = abx * abx + aby * aby || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / len2));
        best = Math.min(best, Math.hypot(x - (a.x + abx * t), y - (a.y + aby * t)));
      }
      return best;
    };
    const mainSamples = courseRouteToTrack(VOXEL_ASCENT, getVoxelAscentRoute('main-ascent')).samples;
    const quarrySamples = courseRouteToTrack(VOXEL_ASCENT, getVoxelAscentRoute('quarry-cut')).samples;
    const loopPts = resamplePolyline(DIRT_LOOP_POINTS, 8, true);
    // Road surface 112wu wide (half 56) + one car width (14) margin = 70.
    // Loop dirt surface halfwidth 20 + margin = 34.
    for (const routeId of ROUTES) {
      const { grid } = built.get(`${routeId}:on`)!;
      for (const p of grid.props) {
        if (p.radius <= 0) continue;
        expect(segDist(p.x, p.y, mainSamples, false), `${routeId} ${p.kind}@${Math.round(p.x)},${Math.round(p.y)} on main`).toBeGreaterThan(70);
        expect(segDist(p.x, p.y, quarrySamples, false), `${routeId} ${p.kind}@${Math.round(p.x)},${Math.round(p.y)} on quarry`).toBeGreaterThan(70);
        expect(segDist(p.x, p.y, loopPts, true), `${routeId} ${p.kind}@${Math.round(p.x)},${Math.round(p.y)} on loop`).toBeGreaterThan(34);
      }
    }
  }, 120000);

  it('reports prop placement shifts outside the terrace zone (sequential RNG)', () => {
    // Prop placement uses sequential RNG again: a rejection inside the
    // terrace zone may desync later draws, so props outside the zone are
    // not required to be identical between builds. This test pins the
    // measured shift counts (greedy kind+position matching within 6wu)
    // so any future placement change shows up here explicitly.
    const expected: Record<string, { onOnlyOut: number; offOnlyOut: number; zShiftOut: number; onOnlyIn: number; offOnlyIn: number; zShiftIn: number }> = {
      'main-ascent': { onOnlyOut: 7, offOnlyOut: 1, zShiftOut: 2, onOnlyIn: 26, offOnlyIn: 54, zShiftIn: 132 },
      'quarry-cut': { onOnlyOut: 0, offOnlyOut: 0, zShiftOut: 0, onOnlyIn: 0, offOnlyIn: 0, zShiftIn: 173 },
    };
    for (const routeId of ROUTES) {
      const on = built.get(`${routeId}:on`)!;
      const off = built.get(`${routeId}:off`)!;
      const startS = on.track.startS ?? 180;
      const inZone = (x: number, y: number) => {
        let bd = Infinity;
        let bs = -1;
        for (const sm of on.track.samples) {
          const d = Math.hypot(x - sm.x, y - sm.y);
          if (d < bd) { bd = d; bs = sm.dist; }
        }
        return bd > 104 && bd <= 430 && bs >= startS - 340 && bs <= startS + 900;
      };
      const used = new Uint8Array(off.grid.props.length);
      const matchedOn = new Uint8Array(on.grid.props.length);
      let zShiftIn = 0;
      let zShiftOut = 0;
      const onProps = on.grid.props;
      const offProps = off.grid.props;
      for (let i = 0; i < onProps.length; i++) {
        const p = onProps[i];
        let bestJ = -1;
        let bestD = 7;
        for (let j = 0; j < offProps.length; j++) {
          if (used[j]) continue;
          const q = offProps[j];
          if (q.kind !== p.kind) continue;
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d < bestD) { bestD = d; bestJ = j; }
        }
        if (bestJ >= 0) {
          used[bestJ] = 1;
          matchedOn[i] = 1;
          if (Math.abs(p.z - offProps[bestJ].z) > 0.5) {
            if (inZone(p.x, p.y)) zShiftIn++; else zShiftOut++;
          }
        }
      }
      const split = (list: typeof onProps) => {
        let zin = 0;
        for (const p of list) if (inZone(p.x, p.y)) zin++;
        return { in: zin, out: list.length - zin };
      };
      const onSplit = split(onProps.filter((_, i) => !matchedOn[i]));
      const offSplit = split(offProps.filter((_, j) => !used[j]));
      expect(
        {
          onOnlyOut: onSplit.out,
          offOnlyOut: offSplit.out,
          zShiftOut,
          onOnlyIn: onSplit.in,
          offOnlyIn: offSplit.in,
          zShiftIn,
        },
        `${routeId} prop shifts`,
      ).toEqual(expected[routeId]);
    }
  }, 120000);

  it('drives up and down the terraces at full speed without launching or getting stuck', () => {
    const on = built.get('main-ascent:on')!;
    const off = built.get('main-ascent:off')!;
    const worldOn = new VoxelWorldQuery(on.track, on.grid, undefined, { boundary: 'open' });
    const worldOff = new VoxelWorldQuery(off.track, off.grid, undefined, { boundary: 'open' });
    const startS = on.track.startS ?? 180;
    const SPEED = 160;
    const scenarios = [
      { name: 'up-perp s+560 side+', sOff: 560, side: 1, from: 84, down: false, diag: false, expectTop: true, expectExit: true },
      { name: 'up-perp s+300 side+', sOff: 300, side: 1, from: 84, down: false, diag: false, expectTop: true, expectExit: false },
      { name: 'up-diag s+300 side+', sOff: 300, side: 1, from: 84, down: false, diag: true, expectTop: true, expectExit: true },
      { name: 'down-perp s+300 side+', sOff: 300, side: 1, from: 230, down: true, diag: false, expectTop: false, expectExit: true },
      { name: 'down-perp s+420 side+', sOff: 420, side: 1, from: 230, down: true, diag: false, expectTop: false, expectExit: true },
    ] as const;
    for (const sc of scenarios) {
      const sm = sampleAtDistance(on.track, startS + sc.sOff);
      const nx = sm.nx * sc.side;
      const ny = sm.ny * sc.side;
      const angle = sc.diag
        ? Math.atan2(ny * 0.7071 + sm.ty * 0.7071, nx * 0.7071 + sm.tx * 0.7071)
        : sc.down
          ? Math.atan2(-ny, -nx)
          : Math.atan2(ny, nx);
      const sx = sm.x + nx * sc.from;
      const sy = sm.y + ny * sc.from;
      for (const [label, world] of [['on', worldOn], ['off', worldOff]] as const) {
        const z = world.groundHeightFor(sx, sy, 100);
        const car = makeDriveCar(sx, sy, z, angle, SPEED);
        const r = runTerraceBand(world, car, sc.down);
        expect(r.airborneSec, `${sc.name} ${label} airborne`).toBeLessThan(0.05);
        expect(r.respawns, `${sc.name} ${label} respawns`).toBe(0);
        if (label === 'on' && sc.expectTop) {
          expect(r.maxRise, `${sc.name} reached top tread`).toBeGreaterThanOrEqual(4);
        }
        if (label === 'on' && sc.expectExit) {
          expect(r.exited, `${sc.name} exited band`).toBe(true);
        }
      }
    }
  }, 120000);
});
