import * as THREE from 'three';
import {
  buildMicroVoxelGeometryGreedy,
  createMicroGrid,
  setMicroVoxel,
  type MicroVoxelGrid,
} from '../../../voxel/voxObject';
import { CAR_VOXEL_SIZE } from './voxelizeStations';

/** Visual radius of a voxel wheel built for the given spec radius. */
export function voxelWheelVisualRadius(radius: number): number {
  return (Math.ceil((radius * 2) / CAR_VOXEL_SIZE) * CAR_VOXEL_SIZE) / 2;
}

/**
 * Voxel wheel grid (reference style): charcoal tread, thin lighter sidewall,
 * dark rim lip, solid colored rim and a grey hub. Axle along Z; the grid is
 * centered on the wheel axis. Exported separately from the mesh so previews
 * and tests can read the cells without WebGL.
 */
export function buildVoxelWheelGrid(radius: number, width: number, hubColor: string): MicroVoxelGrid {
  const vs = CAR_VOXEL_SIZE;
  const n = Math.ceil((radius * 2) / vs);
  const nz = Math.max(2, Math.round(width / vs));
  // 1 tread, 2 sidewall, 3 spoke (rim color), 4 rim well, 5 hub
  const grid = createMicroGrid(n, n, nz, ['#232529', '#4b4f56', hubColor, '#33363b', '#b9bdc3']);
  const c = (n - 1) / 2;
  const R = n / 2;
  const k = 0.08 / vs; // keep tire/rim proportions in world units
  for (let iy = 0; iy < n; iy += 1) {
    for (let ix = 0; ix < n; ix += 1) {
      const dx = ix - c;
      const dy = iy - c;
      const d = Math.hypot(dx, dy);
      if (d > R - 0.35) continue;
      let role: number;
      if (d > R - 1.8 * k) role = 1;
      else if (d > R - 2.6 * k) role = 2;
      else if (d < 1.5 * k) role = 5;
      else role = d > R - 3.3 * k ? 4 : 3;
      for (let iz = 0; iz < nz; iz += 1) setMicroVoxel(grid, ix, iy, iz, role);
    }
  }
  return grid;
}

/**
 * Axle along Z, origin at the wheel center so `WheelRef.mesh.rotation.z`
 * spins it correctly.
 */
export function buildVoxelWheelMesh(radius: number, width: number, hubColor: string): THREE.Mesh {
  const vs = CAR_VOXEL_SIZE;
  const grid = buildVoxelWheelGrid(radius, width, hubColor);
  const geo = buildMicroVoxelGeometryGreedy(grid, vs);
  geo.translate(0, -(grid.sy * vs) / 2, 0);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.castShadow = true;
  return mesh;
}
