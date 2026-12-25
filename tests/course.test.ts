import { describe, expect, it } from 'vitest';
import { getCourseLandmark, getCourseSector, routeElevationRange } from '../src/game/course/courseTypes';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../src/game/course/voxelAscent';
import { courseRouteToTrack, courseRouteToVoxelWorld } from '../src/game/course/courseTrackAdapter';
import { FLAG_WALL } from '../src/game/voxel/grid';
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

describe('Voxel Ascent course definition', () => {
  it('orders connected sectors from base camp to summit', () => {
    expect(VOXEL_ASCENT.sectors.map((sector) => sector.id)).toEqual([
      'base-camp',
      'quarry-switchbacks',
      'ravine-crossing',
      'cloudline-ridge',
      'summit-crown',
    ]);
    expect(VOXEL_ASCENT.sectors.every((sector, index, all) => index === 0 || sector.minElevation >= all[index - 1].minElevation)).toBe(true);
  });

  it('gives every sector a real navigation landmark', () => {
    for (const sector of VOXEL_ASCENT.sectors) {
      const landmark = getCourseLandmark(VOXEL_ASCENT, sector.landmarkId);
      expect(landmark.sectorId).toBe(sector.id);
      expect(landmark.navigationPurpose.length).toBeGreaterThan(20);
    }
  });

  it('contains a safe route and a shorter vertical route', () => {
    const main = getVoxelAscentRoute('main-ascent');
    const shortcut = getVoxelAscentRoute('quarry-cut');
    expect(main.risk).toBe('safe');
    expect(shortcut.risk).toBe('vertical');
    expect(shortcut.controlPoints.length).toBeLessThan(main.controlPoints.length);
    expect(routeElevationRange(main).max).toBe(getCourseSector(VOXEL_ASCENT, 'summit-crown').maxElevation - 2);
    expect(routeElevationRange(shortcut).max).toBe(110);
  });

  it('keeps route points ascending overall and includes a steep section', () => {
    const route = getVoxelAscentRoute();
    const elevations = route.controlPoints.map((point) => point.z ?? 0);
    expect(elevations[0]).toBeLessThan(elevations[elevations.length - 1]);
    expect(Math.max(...elevations.slice(1).map((height, index) => height - elevations[index]))).toBeGreaterThan(10);
  });

  it('adapts the main route to an open elevated sprint track', () => {
    const track = courseRouteToTrack(VOXEL_ASCENT, getVoxelAscentRoute());
    expect(track.id).toBe('voxel-ascent');
    expect(track.sprint).toBe(true);
    expect(track.finishS).toBeGreaterThan(track.startS ?? 0);
    expect(track.samples[0].z).toBeDefined();
    expect(Math.max(...track.samples.map((sample) => sample.z ?? 0))).toBeGreaterThan(100);
    expect(track.samples.at(-1)?.z).toBe(110);
  });

  it('keeps Crownline generated props out of the start corridor', () => {
    for (const route of VOXEL_ASCENT.routes) {
      const world = courseRouteToVoxelWorld(VOXEL_ASCENT, route);
      const start = world.track.samples[0];
      const nearby = world.grid.props.filter(
        (prop) => Math.hypot(prop.x - start.x, prop.y - start.y) < world.width / 2 + 8,
      );
      expect(nearby).toEqual([]);
    }
  });

  it('creates a voxel-backed world with a climbable surface', () => {
    const world = courseRouteToVoxelWorld(VOXEL_ASCENT, getVoxelAscentRoute());
    const start = world.sampleAtDistance(world.startS);
    const finish = world.sampleAtDistance(world.finishS ?? world.length);
    expect(world.id).toBe('voxel-ascent');
    expect(world.boundaryMode).toBe('open');
    expect(world.groundHeight(start.x, start.y)).toBeGreaterThanOrEqual(0);
    expect(world.groundHeight(finish.x, finish.y)).toBeGreaterThan(world.groundHeight(start.x, start.y) + 70);
    expect(world.checkpointGateCount).toBeGreaterThanOrEqual(8);
  });

  it('builds Crownline as an open map with no wall columns or road-edge moat', () => {
    for (const route of VOXEL_ASCENT.routes) {
      const world = courseRouteToVoxelWorld(VOXEL_ASCENT, route);
      expect(world.boundaryMode).toBe('open');
      let wallCols = 0;
      for (let i = 0; i < world.grid.flags.length; i += 1) {
        if (world.grid.flags[i] & FLAG_WALL) wallCols += 1;
      }
      expect(wallCols).toBe(0);
      // No tire-stack props reading as a corridor edge in open-world mode.
      expect(world.grid.props.some((prop) => prop.kind === 'tire-stack')).toBe(false);
      // Offroad beside the high summit road stays high (hillside), so the
      // player can leave the road and climb back on instead of falling into a
      // lowland moat.
      const nearSummit = world.pointAtDistance(world.length * 0.95, 150);
      expect(world.groundHeight(nearSummit.x, nearSummit.y)).toBeGreaterThan(70);
      // A lateral transect away from the road descends gently, column by
      // column, so the hillside is drivable in any direction.
      const sample = world.sampleAtDistance(world.length * 0.6);
      let prevH = world.groundHeight(sample.x, sample.y);
      for (let d = 4; d <= 320; d += 4) {
        const h = world.groundHeight(sample.x + sample.nx * d, sample.y + sample.ny * d);
        expect(Math.abs(h - prevH)).toBeLessThanOrEqual(3);
        prevH = h;
      }
    }
  });

  it('preserves transition geometry and vertical landing ranges in the adapter', () => {
    const route = getVoxelAscentRoute('quarry-cut');
    const track = courseRouteToTrack(VOXEL_ASCENT, route);
    expect(track.transitions).toHaveLength(2);
    expect(track.transitions?.map((transition) => transition.kind)).toEqual(['ramp', 'drop']);
    for (const transition of track.transitions ?? []) {
      expect(transition.endS).toBeGreaterThan(transition.startS);
      const start = track.samples.find((sample) => sample.dist >= transition.startS);
      const end = track.samples.find((sample) => sample.dist >= transition.endS);
      expect(start?.z).toBeDefined();
      expect(end?.z).toBeDefined();
      expect(Math.abs((end?.z ?? 0) - (start?.z ?? 0))).toBeGreaterThan(5);
    }
  });

  it('finishes the summit sprint and records one split per sector', () => {
    const route = getVoxelAscentRoute('main-ascent');
    const world = courseRouteToVoxelWorld(VOXEL_ASCENT, route);
    const race = new RaceSim(world, 'mcqueen', { courseSectorCount: route.sectors.length });
    let steps = 0;
    while (!race.playerFinished && steps < 120 * 180) {
      race.update(1 / 120, computeAiInput(race.player, race.racers, world, race.elapsed));
      steps += 1;
    }
    expect(race.playerFinished).toBe(true);
    const results = race.results(null);
    expect(results.sectorTimesMs).toHaveLength(route.sectors.length);
    expect(results.sectorTimesMs?.every((time) => Number.isFinite(time) && time > 0)).toBe(true);
  });

  it('drives the Quarry Cut through an airborne transition and landing state', () => {
    const route = getVoxelAscentRoute('quarry-cut');
    const world = courseRouteToVoxelWorld(VOXEL_ASCENT, route);
    const race = new RaceSim(world, 'mcqueen', { courseSectorCount: route.sectors.length });
    let airborneFrames = 0;
    let landingQuality: string | undefined;
    let steps = 0;
    while (!race.playerFinished && steps < 120 * 180) {
      race.update(1 / 120, computeAiInput(race.player, race.racers, world, race.elapsed));
      if (race.player.airborne) airborneFrames += 1;
      if (race.player.landingQuality) landingQuality = race.player.landingQuality;
      steps += 1;
    }
    expect(race.playerFinished).toBe(true);
    expect(airborneFrames).toBeGreaterThan(0);
    expect(['clean', 'rough', 'failed']).toContain(landingQuality);
  });
});

