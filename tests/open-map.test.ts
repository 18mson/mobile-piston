import { describe, expect, it } from 'vitest';
import {
  DIRT_LOOP_POINTS,
  RIVER_POINTS,
  findPolylineCrossings,
  resamplePolyline,
} from '../src/game/course/openMapFeatures';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../src/game/course/voxelAscent';
import { courseRouteToVoxelWorld } from '../src/game/course/courseTrackAdapter';
import { MAT_DIRT, MAT_GRASS, MAT_POND, MAT_RIVERBED } from '../src/game/voxel/materials';

describe('open-map diorama features', () => {
  it('resamples a long dirt loop and a full river crossing the world', () => {
    const loop = resamplePolyline(DIRT_LOOP_POINTS, 8, true);
    const river = resamplePolyline(RIVER_POINTS, 8, false);
    expect(loop[loop.length - 1].dist).toBeGreaterThan(4000);
    expect(river[river.length - 1].dist).toBeGreaterThan(3000);
    const crossings = findPolylineCrossings(loop, river);
    expect(crossings.length).toBeGreaterThanOrEqual(2);
    for (const c of crossings) {
      expect(c.x).toBeGreaterThan(0);
      expect(c.x).toBeLessThan(VOXEL_ASCENT.worldWidth);
      expect(c.y).toBeGreaterThan(0);
      expect(c.y).toBeLessThan(VOXEL_ASCENT.worldHeight);
    }
  });

  it('stamps river water, a dirt loop, bridges, fences, and scattered props into Crownline', () => {
    const loop = resamplePolyline(DIRT_LOOP_POINTS, 8, true);
    const river = resamplePolyline(RIVER_POINTS, 8, false);
    const crossings = findPolylineCrossings(loop, river);

    for (const route of VOXEL_ASCENT.routes) {
      const world = courseRouteToVoxelWorld(VOXEL_ASCENT, route);
      const mats = world.grid.materials;
      let water = 0;
      let riverbed = 0;
      let dirt = 0;
      let grass = 0;
      for (let i = 0; i < mats.length; i += 1) {
        if (mats[i] === MAT_POND) water += 1;
        else if (mats[i] === MAT_RIVERBED) riverbed += 1;
        else if (mats[i] === MAT_DIRT) dirt += 1;
        else if (mats[i] === MAT_GRASS) grass += 1;
      }
      expect(water).toBeGreaterThan(8000);
      expect(riverbed).toBeGreaterThan(3000);
      expect(dirt).toBeGreaterThan(15000);
      expect(grass).toBeGreaterThan(500000);

      const bridges = world.grid.props.filter((p) => p.kind === 'wooden-bridge');
      expect(bridges).toHaveLength(crossings.length);
      const fences = world.grid.props.filter((p) => p.kind === 'fence');
      expect(fences.length).toBeGreaterThan(30);
      const scatter = world.grid.props.filter(
        (p) => p.kind === 'tree' || p.kind === 'conifer' || p.kind === 'rock',
      );
      expect(scatter.length).toBeGreaterThan(120);
      expect(scatter.some((p) => p.kind === 'rock')).toBe(true);
      expect(scatter.some((p) => p.kind === 'tree')).toBe(true);
    }
  });

  it('keeps water out of the route ribbon at the river crossing', () => {
    const world = courseRouteToVoxelWorld(VOXEL_ASCENT, getVoxelAscentRoute());
    // Sample the road centreline densely: the stamp must never have carved
    // the protected route columns into the river bed.
    for (let s = world.startS; s <= (world.finishS ?? world.length); s += 40) {
      const pt = world.pointAtDistance(s, 0);
      const mat = world.grid.getMaterialAtWorld(pt.x, pt.y);
      expect(mat).not.toBe(MAT_POND);
      expect(mat).not.toBe(MAT_RIVERBED);
    }
  });
});
