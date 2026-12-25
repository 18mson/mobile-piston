import { beforeAll, describe, expect, it } from 'vitest';
import { getTrack } from '../src/game/track/tracks';

const CROWNLINE = getTrack('voxel-ascent');
import { surfaceAt as splineSurfaceAt, pointAtDistance } from '../src/game/track/geometry';
import { VOXEL_XY_SIZE } from '../src/game/voxel/constants';
import { voxelizeTrack } from '../src/game/voxel/gen';
import { MAT_ASPHALT, MAT_BOOST, MAT_CONCRETE, MAT_POND, MAT_ROAD_DIRT } from '../src/game/voxel/materials';
import { VoxelGrid } from '../src/game/voxel/grid';
import { deserializeVoxelGrid, serializeVoxelGrid } from '../src/game/voxel/serialize';
import { VoxelWorldQuery } from '../src/game/voxel/voxelWorldQuery';
import { RaceSim } from '../src/game/race';
import { computeAiInput } from '../src/game/ai';

function arraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

describe('Fase 1 voxel core', () => {
  const TRACKS = [CROWNLINE];
  const cachedGrids = new Map<string, VoxelGrid>();

  beforeAll(() => {
    for (const track of TRACKS) {
      cachedGrids.set(track.id, voxelizeTrack(track, { wetness: 0.5, openWorld: true }));
    }
  }, 15000);

  it('voxelizes Crownline within the < 30 MB memory budget', () => {
    for (const track of TRACKS) {
      const grid = cachedGrids.get(track.id)!;
      const mb = grid.memoryBytes() / (1024 * 1024);
      expect(mb).toBeLessThan(30);
      expect(grid.props.length).toBeGreaterThan(0);

      // Road center at startPoint is asphalt at the sprint sample elevation
      const startSample = track.samples.find((s) => s.dist >= (track.startS ?? 0)) ?? track.samples[0];
      expect(Math.abs(grid.getHeightAtWorld(track.startPoint.x, track.startPoint.y) - (startSample.z ?? 0))).toBeLessThan(1);
      expect(grid.getMaterialAtWorld(track.startPoint.x, track.startPoint.y)).toBe(MAT_ROAD_DIRT);
    }

    // The carved river runs through the open-world grid as pond water
    const crown = cachedGrids.get('voxel-ascent')!;
    expect(crown.getMaterialAtWorld(1330, 1080)).toBe(MAT_POND);
  });

  it('matches spline surfaceAt within 1 voxel tolerance on Crownline', () => {
    const wetness = 0.5;
    for (const track of TRACKS) {
      const grid = cachedGrids.get(track.id)!;
      const voxelWorld = new VoxelWorldQuery(track, grid);
      expect(grid.colsX).toBe(voxelWorld.grid.colsX);
      const samples = 120;
      let mismatches = 0;

      for (let i = 0; i < samples; i += 1) {
        const s = (i / samples) * track.length;
        for (const side of [-track.width * 0.25, 0, track.width * 0.25]) {
          const pt = pointAtDistance(track, s, side);
          const sp = splineSurfaceAt(track, s, side, wetness);
          const vx = voxelWorld.surfaceAt(pt.x, pt.y, wetness);

          // Compare where spline classification is unambiguous (away from 0.30 boundary within 1 voxel)
          const spIsDirt = sp.dirt > 0.55;
          const spNoDirt = sp.dirt < 0.1;
          if (spIsDirt && vx.dirt < 0.5) mismatches += 1;
          if (spNoDirt && vx.dirt > 0.5) mismatches += 1;

          const spIsPuddle = sp.puddle > 0.55;
          const spNoPuddle = sp.puddle < 0.1;
          if (spIsPuddle && vx.puddle < 0.5) mismatches += 1;
          if (spNoPuddle && vx.puddle > 0.5) mismatches += 1;
        }
      }

      // Allow at most 1% boundary discretization tolerance
      expect(mismatches).toBeLessThanOrEqual(Math.ceil(samples * 3 * 0.01));

      // Verify boost pads are stamped onto the voxel grid
      for (const pad of track.boostPads) {
        const padPt = pointAtDistance(track, pad.distance, pad.lateral);
        expect(voxelWorld.grid.getMaterialAtWorld(padPt.x, padPt.y)).toBe(MAT_BOOST);
      }
    }
  });

  it('round-trips VoxelGrid through binary RLE serialization with strong compression', () => {
    const base = cachedGrids.get('voxel-ascent')!;
    const encoded = serializeVoxelGrid(base);
    expect(encoded.byteLength).toBeLessThan(base.memoryBytes() * 0.35);

    const decoded = deserializeVoxelGrid(encoded);
    expect(decoded.worldWidth).toBe(base.worldWidth);
    expect(decoded.worldHeight).toBe(base.worldHeight);
    expect(arraysEqual(decoded.heights, base.heights)).toBe(true);
    expect(arraysEqual(decoded.materials, base.materials)).toBe(true);
    expect(arraysEqual(decoded.flags, base.flags)).toBe(true);
    expect(decoded.props.length).toBe(base.props.length);

    const small = new VoxelGrid(128, 128, 0, MAT_ASPHALT);
    small.addOverlayBlock(32, 32, 4, 2, MAT_CONCRETE);
    const decodedSmall = deserializeVoxelGrid(serializeVoxelGrid(small));
    expect(decodedSmall.overlays.size).toBe(1);
  });

  it('detects voxel boundary walls, raycasts, and runs RaceSim on VoxelWorldQuery', () => {
    const world = new VoxelWorldQuery(CROWNLINE, cachedGrids.get('voxel-ascent')!);
    const closedWorld = new VoxelWorldQuery(CROWNLINE, voxelizeTrack(CROWNLINE, { wetness: 0.5 }));

    // Raycast downward onto the road hits its elevated sprint surface
    const startH = closedWorld.grid.getHeightAtWorld(CROWNLINE.startPoint.x, CROWNLINE.startPoint.y);
    const hitRoad = closedWorld.raycast(CROWNLINE.startPoint.x, CROWNLINE.startPoint.y, startH + 10, 0, 0, -1, 20);
    expect(hitRoad).not.toBeNull();
    expect(hitRoad!.z).toBeCloseTo(startH, 0);
    expect(hitRoad!.nz).toBe(1);

    // Car pushed outside the shoulder hits the perimeter voxel wall (closed grids only)
    const roadPt = pointAtDistance(CROWNLINE, CROWNLINE.length * 0.1, CROWNLINE.width / 2 + CROWNLINE.shoulder + 2);
    const boundary = closedWorld.queryBoundary(roadPt.x, roadPt.y, startH, 7.6);
    expect(boundary.contacts.length).toBeGreaterThan(0);

    // Full AI sprint simulation on the open VoxelWorldQuery stays stable and finishes
    const race = new RaceSim(world, 'mcqueen');
    let steps = 0;
    while (!race.playerFinished && steps < 120 * 150) {
      const input = computeAiInput(race.player, race.racers, world, race.elapsed);
      race.update(1 / 120, input);
      steps += 1;
    }
    expect(race.playerFinished).toBe(true);
    expect(race.player.lapTimes).toHaveLength(1);
    expect(VOXEL_XY_SIZE).toBe(2);
  });
});
