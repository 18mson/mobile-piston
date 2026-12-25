import * as THREE from 'three';
import { FLAG_ROAD, FLAG_SHOULDER, VoxelGrid } from '../voxel/grid';
import { MAT_AIR, MAT_DIRT, MAT_GRASS, getMaterialDef } from '../voxel/materials';
import { ROAD_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';

/** How far below the streamed chunk terrain the backdrop sits (world units). */
const SINK_WU = 2;

/**
 * Distant-terrain backdrop in the style of fighter-project stages: one static
 * coarse terrace mesh covering the whole world, always drawn beneath the
 * streamed voxel chunks. Chunk streaming unloads beyond its view radius, so
 * without this layer distant hills pop in/out at the radius edge; with it the
 * horizon is always filled and scene fog blends the seam where near chunks
 * end. Fighter's raycaster gets this for free (everything is raycast, fog
 * saturates with distance); here a single draw call of large terraced cells
 * (~15k cells on the largest map) achieves the same seamless horizon.
 *
 * Cells are `stepCols` wide with heights quantized to `terraceLevels`, the
 * same quanta as the LOD1 hill pass, so the seam at the streaming edge is a
 * pure coarsening step rather than a height jump.
 */
export function createFarTerrain(grid: VoxelGrid, stepCols: number, terraceLevels: number): THREE.Mesh {
  const step = Math.max(1, Math.round(stepCols));
  const quantize = (level: number): number =>
    Math.max(0, Math.min(255, Math.floor(level / terraceLevels) * terraceLevels));
  const levelToSceneY = (level: number): number =>
    ROAD_Y + (grid.voxelZBaseWu + level * grid.voxelZSizeWu - SINK_WU) * WORLD_SCALE;

  const cellsX = Math.ceil(grid.colsX / step);
  const cellsY = Math.ceil(grid.colsY / step);
  const tops = new Int32Array(cellsX * cellsY).fill(-1);
  const mats = new Uint8Array(cellsX * cellsY);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    nx: number, ny: number, nz: number,
    r: number, g: number, b: number,
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(r, g, b, r, g, b, r, g, b);
  };

  for (let cellY = 0; cellY < cellsY; cellY += 1) {
    for (let cellX = 0; cellX < cellsX; cellX += 1) {
      const idx = cellY * cellsX + cellX;
      const cx0 = cellX * step;
      const cy0 = cellY * step;
      const cx1 = Math.min(grid.colsX, cx0 + step);
      const cy1 = Math.min(grid.colsY, cy0 + step);
      // Use the minimum ground height across the coarse cell so hillside cells
      // never jut above an adjacent cut-in road as floating boxes.
      let minH = 255;
      let touchesRoad = false;
      let chosenMat = grid.materials[cy0 * grid.colsX + cx0];
      for (let cy = cy0; cy < cy1; cy += 1) {
        const row = cy * grid.colsX;
        for (let cx = cx0; cx < cx1; cx += 1) {
          const sIdx = row + cx;
          const h = grid.heights[sIdx];
          if (h < minH) {
            minH = h;
            chosenMat = grid.materials[sIdx];
          }
          if ((grid.flags[sIdx] & (FLAG_ROAD | FLAG_SHOULDER)) !== 0) {
            touchesRoad = true;
          }
        }
      }
      mats[idx] = chosenMat;
      // Omit farTerrain on road-touching cells (streamed chunks render roads cleanly).
      if (chosenMat !== MAT_AIR && !touchesRoad) {
        tops[idx] = quantize(minH);
      }
    }
  }

  const cellColor = (idx: number) => {
    color.set(getMaterialDef(mats[idx]).color);
    return [color.r, color.g, color.b] as const;
  };

  // Riser faces are exposed soil, not shaded grass: bright warm brown keeps
  // distant terraces from reading as dark contour lines.
  const riserColor = (idx: number) => {
    if (mats[idx] === MAT_GRASS || mats[idx] === MAT_DIRT) {
      color.set('#d2a870');
      return [color.r, color.g, color.b] as const;
    }
    return cellColor(idx);
  };

  for (let cellY = 0; cellY < cellsY; cellY += 1) {
    for (let cellX = 0; cellX < cellsX; cellX += 1) {
      const idx = cellY * cellsX + cellX;
      const top = tops[idx];
      if (top < 0) continue;

      const x0 = toSceneX(cellX * step * grid.voxelXYSizeWu);
      const x1 = toSceneX(Math.min(grid.colsX, (cellX + 1) * step) * grid.voxelXYSizeWu);
      const z0 = toSceneZ(cellY * step * grid.voxelXYSizeWu);
      const z1 = toSceneZ(Math.min(grid.colsY, (cellY + 1) * step) * grid.voxelXYSizeWu);
      const y = levelToSceneY(top);
      const [r, g, b] = cellColor(idx);

      // Flat terrace top
      pushTri(x0, y, z0, x0, y, z1, x1, y, z1, 0, 1, 0, r, g, b);
      pushTri(x0, y, z0, x1, y, z1, x1, y, z0, 0, 1, 0, r, g, b);

      // East riser (only east/south emitted; each interior edge drawn once)
      if (cellX + 1 < cellsX && tops[idx + 1] >= 0 && tops[idx + 1] !== top) {
        const yNb = levelToSceneY(tops[idx + 1]);
        const hi = Math.max(y, yNb);
        const lo = Math.min(y, yNb);
        const faceDir = y > yNb ? 1 : -1;
        const [nr, ng, nb] = y > yNb ? riserColor(idx) : riserColor(idx + 1);
        pushTri(x1, lo, z0, x1, lo, z1, x1, hi, z1, faceDir, 0, 0, nr, ng, nb);
        pushTri(x1, lo, z0, x1, hi, z1, x1, hi, z0, faceDir, 0, 0, nr, ng, nb);
      }

      // South riser
      if (cellY + 1 < cellsY && tops[idx + cellsX] >= 0 && tops[idx + cellsX] !== top) {
        const yNb = levelToSceneY(tops[idx + cellsX]);
        const hi = Math.max(y, yNb);
        const lo = Math.min(y, yNb);
        const faceDir = y > yNb ? 1 : -1;
        const [nr, ng, nb] = y > yNb ? riserColor(idx) : riserColor(idx + cellsX);
        pushTri(x0, lo, z1, x1, lo, z1, x1, hi, z1, 0, 0, faceDir, nr, ng, nb);
        pushTri(x0, lo, z1, x1, hi, z1, x0, hi, z1, 0, 0, faceDir, nr, ng, nb);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'far-terrain-backdrop';
  mesh.frustumCulled = true;
  return mesh;
}
