import * as THREE from 'three';
import type { CarId, CarPalette } from '../types';

export interface MicroVoxelGrid {
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  /** Hex palette index 0 = empty, 1..N = hex color strings */
  readonly palette: string[];
  readonly cells: Uint8Array;
}

export function createMicroGrid(sx: number, sy: number, sz: number, palette: string[]): MicroVoxelGrid {
  return {
    sx,
    sy,
    sz,
    palette,
    cells: new Uint8Array(sx * sy * sz),
  };
}

export function setMicroVoxel(grid: MicroVoxelGrid, x: number, y: number, z: number, palIdx: number): void {
  if (x < 0 || y < 0 || z < 0 || x >= grid.sx || y >= grid.sy || z >= grid.sz) return;
  grid.cells[(y * grid.sz + z) * grid.sx + x] = palIdx;
}

export function getMicroVoxel(grid: MicroVoxelGrid, x: number, y: number, z: number): number {
  if (x < 0 || y < 0 || z < 0 || x >= grid.sx || y >= grid.sy || z >= grid.sz) return 0;
  return grid.cells[(y * grid.sz + z) * grid.sx + x];
}

export function fillMicroBox(
  grid: MicroVoxelGrid,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  palIdx: number,
): void {
  for (let y = y0; y <= y1; y += 1) {
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) {
        setMicroVoxel(grid, x, y, z, palIdx);
      }
    }
  }
}

const FACE_DIRS: Array<{
  dx: number;
  dy: number;
  dz: number;
  nx: number;
  ny: number;
  nz: number;
  corners: Array<[number, number, number]>;
}> = [
  {
    dx: 0, dy: 1, dz: 0, nx: 0, ny: 1, nz: 0,
    corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  },
  {
    dx: 0, dy: -1, dz: 0, nx: 0, ny: -1, nz: 0,
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  },
  {
    dx: 1, dy: 0, dz: 0, nx: 1, ny: 0, nz: 0,
    corners: [[1, 1, 0], [1, 1, 1], [1, 0, 1], [1, 0, 0]],
  },
  {
    dx: -1, dy: 0, dz: 0, nx: -1, ny: 0, nz: 0,
    corners: [[0, 1, 1], [0, 1, 0], [0, 0, 0], [0, 0, 1]],
  },
  {
    dx: 0, dy: 0, dz: 1, nx: 0, ny: 0, nz: 1,
    corners: [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]],
  },
  {
    dx: 0, dy: 0, dz: -1, nx: 0, ny: 0, nz: -1,
    corners: [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]],
  },
];

/**
 * Meshes a `MicroVoxelGrid` with internal face culling and baked directional+corner shading
 * into a single Three.js `BufferGeometry` with vertex colors (`color` attribute).
 * Centers X/Z on 0 and sits Y=0 at the base.
 */
export function buildMicroVoxelGeometry(grid: MicroVoxelGrid, voxelSize: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rgbPalette = grid.palette.map((hex) => {
    const c = new THREE.Color(hex);
    return [c.r, c.g, c.b] as const;
  });

  const ox = -grid.sx * 0.5 * voxelSize;
  const oz = -grid.sz * 0.5 * voxelSize;

  for (let y = 0; y < grid.sy; y += 1) {
    for (let z = 0; z < grid.sz; z += 1) {
      for (let x = 0; x < grid.sx; x += 1) {
        const val = getMicroVoxel(grid, x, y, z);
        if (val === 0) continue;
        const rgb = rgbPalette[val - 1] ?? [1, 1, 1];

        for (const f of FACE_DIRS) {
          if (getMicroVoxel(grid, x + f.dx, y + f.dy, z + f.dz) !== 0) continue;

          // Subtle Teardown ambient crease shading on lower/side faces
          const dirShade = f.ny > 0 ? 1.0 : f.ny < 0 ? 0.58 : Math.abs(f.nx) > 0 ? 0.86 : 0.78;
          const heightAo = 0.84 + 0.16 * (y / Math.max(1, grid.sy - 1));
          const shade = dirShade * heightAo;
          const baseVert = positions.length / 3;

          for (const [cx, cy, cz] of f.corners) {
            positions.push(ox + (x + cx) * voxelSize, (y + cy) * voxelSize, oz + (z + cz) * voxelSize);
            normals.push(f.nx, f.ny, f.nz);
            colors.push(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade);
          }

          indices.push(baseVert, baseVert + 1, baseVert + 2, baseVert, baseVert + 2, baseVert + 3);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

interface GreedyFaceDir {
  /** Normal axis: 0=x, 1=y, 2=z */
  axis: number;
  sign: 1 | -1;
  corners: Array<[number, number, number]>;
}

const GREEDY_FACE_DIRS: GreedyFaceDir[] = [
  { axis: 1, sign: 1, corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { axis: 1, sign: -1, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { axis: 0, sign: 1, corners: [[1, 1, 0], [1, 1, 1], [1, 0, 1], [1, 0, 0]] },
  { axis: 0, sign: -1, corners: [[0, 1, 1], [0, 1, 0], [0, 0, 0], [0, 0, 1]] },
  { axis: 2, sign: 1, corners: [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]] },
  { axis: 2, sign: -1, corners: [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]] },
];

/**
 * Greedy-meshing variant of {@link buildMicroVoxelGeometry}: coplanar exposed
 * faces with the same palette role merge into single quads. Same baked
 * directional shading, but a car body drops from ~3.8k to well under 1.5k
 * triangles. Used for voxel cars; props keep the simple per-face mesher.
 */
export function buildMicroVoxelGeometryGreedy(grid: MicroVoxelGrid, voxelSize: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rgbPalette = grid.palette.map((hex) => {
    const c = new THREE.Color(hex);
    return [c.r, c.g, c.b] as const;
  });

  const dims = [grid.sx, grid.sy, grid.sz];
  // Cell index = (y*sz + z)*sx + x, so strides per axis are:
  const strides = [1, grid.sx * grid.sz, grid.sx];
  const origins = [-grid.sx * 0.5 * voxelSize, 0, -grid.sz * 0.5 * voxelSize];

  for (const face of GREEDY_FACE_DIRS) {
    const n = face.axis;
    const uAxis = (n + 1) % 3;
    const vAxis = (n + 2) % 3;
    const dimN = dims[n];
    const dimU = dims[uAxis];
    const dimV = dims[vAxis];
    const normalArr: [number, number, number] = [0, 0, 0];
    normalArr[n] = face.sign;
    const dirShade = n === 1 ? (face.sign > 0 ? 1.0 : 0.58) : n === 0 ? 0.86 : 0.78;

    for (let slice = 0; slice < dimN; slice += 1) {
      // Mask of exposed faces on this slice, keyed by palette role (0 = none).
      // Direct cell-array indexing (stride per axis) keeps this fast on the
      // fine 0.05 car grids (~280k cells).
      const mask = new Uint8Array(dimU * dimV);
      const ns = slice + face.sign;
      const neighborInRange = ns >= 0 && ns < dimN;
      for (let v = 0; v < dimV; v += 1) {
        for (let u = 0; u < dimU; u += 1) {
          const idx = slice * strides[n] + u * strides[uAxis] + v * strides[vAxis];
          const role = grid.cells[idx];
          if (role === 0) continue;
          if (neighborInRange && grid.cells[idx + face.sign * strides[n]] !== 0) continue;
          mask[v * dimU + u] = role;
        }
      }

      const visited = new Uint8Array(dimU * dimV);
      for (let v0 = 0; v0 < dimV; v0 += 1) {
        for (let u0 = 0; u0 < dimU; u0 += 1) {
          const role = mask[v0 * dimU + u0];
          if (role === 0 || visited[v0 * dimU + u0]) continue;

          let u1 = u0 + 1;
          while (u1 < dimU && mask[v0 * dimU + u1] === role && !visited[v0 * dimU + u1]) u1 += 1;
          let v1 = v0 + 1;
          grow: while (v1 < dimV) {
            for (let u = u0; u < u1; u += 1) {
              if (mask[v1 * dimU + u] !== role || visited[v1 * dimU + u]) break grow;
            }
            v1 += 1;
          }

          for (let v = v0; v < v1; v += 1) {
            for (let u = u0; u < u1; u += 1) visited[v * dimU + u] = 1;
          }

          const rectMin: [number, number, number] = [0, 0, 0];
          const rectMax: [number, number, number] = [0, 0, 0];
          rectMin[n] = slice;
          rectMax[n] = slice;
          rectMin[uAxis] = u0;
          rectMax[uAxis] = u1;
          rectMin[vAxis] = v0;
          rectMax[vAxis] = v1;

          const rgb = rgbPalette[role - 1] ?? [1, 1, 1];
          const minYCell = n === 1 ? slice : rectMin[1];
          const shade = dirShade * (0.84 + 0.16 * (minYCell / Math.max(1, grid.sy - 1)));
          const baseVert = positions.length / 3;

          for (const corner of face.corners) {
            const p: [number, number, number] = [0, 0, 0];
            for (let a = 0; a < 3; a += 1) {
              const cellCoord = a === n ? slice + corner[a] : corner[a] === 1 ? rectMax[a] : rectMin[a];
              p[a] = origins[a] + cellCoord * voxelSize;
            }
            positions.push(p[0], p[1], p[2]);
            normals.push(normalArr[0], normalArr[1], normalArr[2]);
            colors.push(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade);
          }
          indices.push(baseVert, baseVert + 1, baseVert + 2, baseVert, baseVert + 2, baseVert + 3);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Builds a hollow stacked-tire micro-voxel geometry (10x8x10). */
export function createTireStackGeometry(voxelSize = 0.16): THREE.BufferGeometry {
  const grid = createMicroGrid(10, 8, 10, ['#202429', '#31373e', '#e54d38', '#f0ead8']);
  for (let y = 0; y < 8; y += 1) {
    const pal = y === 3 ? 3 : y === 4 ? 4 : (y % 2 === 0 ? 1 : 2);
    for (let z = 0; z < 10; z += 1) {
      for (let x = 0; x < 10; x += 1) {
        const dx = x - 4.5;
        const dz = z - 4.5;
        const r = Math.hypot(dx, dz);
        if (r >= 2.0 && r <= 4.7) {
          setMicroVoxel(grid, x, y, z, pal);
        }
      }
    }
  }
  return buildMicroVoxelGeometry(grid, voxelSize);
}

/**
 * Builds a blocky grass tuft: a small cross of tapered blades in three
 * greens (5x6x5 micro-voxels). Replaces the smooth cone tufts.
 */
export function createGrassTuftGeometry(voxelSize = 0.22): THREE.BufferGeometry {
  const grid = createMicroGrid(5, 6, 5, ['#57b93a', '#79cc52', '#3f9e2f', '#a8c256']);
  const blades: Array<[number, number, number]> = [
    [1, 1, 4], [3, 1, 5], [2, 3, 6], [1, 3, 3], [3, 3, 4], [2, 1, 3],
  ];
  for (const [bx, bz, bh] of blades) {
    for (let y = 0; y < bh; y += 1) {
      setMicroVoxel(grid, bx, y, bz, y >= bh - 1 ? 4 : (y % 2 === 0 ? 1 : 2));
    }
  }
  return buildMicroVoxelGeometry(grid, voxelSize);
}

/**
 * Builds a chunky voxel boulder (6x4x6 micro-voxels, tapered stack with
 * cut corners) in three grey shades.
 */
export function createRockGeometry(voxelSize = 0.34): THREE.BufferGeometry {
  const grid = createMicroGrid(6, 4, 6, ['#767e86', '#8a9299', '#9aa2a9']);
  fillMicroBox(grid, 1, 0, 1, 4, 0, 4, 1);
  fillMicroBox(grid, 1, 1, 1, 4, 1, 4, 2);
  fillMicroBox(grid, 2, 2, 2, 3, 2, 3, 3);
  fillMicroBox(grid, 2, 3, 2, 3, 3, 3, 3);
  return buildMicroVoxelGeometry(grid, voxelSize);
}

/**
 * Builds one run of ranch fence (posts + two rails) as a micro-voxel strip.
 * Local +X is the run direction; length is 30 voxels, height 5 voxels.
 */
export function createFenceGeometry(voxelSize = 0.25): THREE.BufferGeometry {
  const grid = createMicroGrid(30, 5, 2, ['#7a5230', '#96703f', '#5d3d22']);
  for (let x = 0; x < 30; x += 1) {
    if (x % 5 === 0 || x === 29) {
      fillMicroBox(grid, x, 0, 0, x, 4, 1, 1);
    }
  }
  fillMicroBox(grid, 0, 3, 0, 29, 3, 0, 2);
  fillMicroBox(grid, 0, 1, 1, 29, 1, 1, 2);
  return buildMicroVoxelGeometry(grid, voxelSize);
}

/** Builds a wooden crate with corner frame trim (8x7x8). */
export function createCrateGeometry(voxelSize = 0.2): THREE.BufferGeometry {
  const grid = createMicroGrid(8, 7, 8, ['#9a6d43', '#6e4928', '#b88b5b']);
  fillMicroBox(grid, 0, 0, 0, 7, 6, 7, 1);
  // Corner struts and rim
  for (let y = 0; y <= 6; y += 1) {
    setMicroVoxel(grid, 0, y, 0, 2);
    setMicroVoxel(grid, 7, y, 0, 2);
    setMicroVoxel(grid, 0, y, 7, 2);
    setMicroVoxel(grid, 7, y, 7, 2);
  }
  fillMicroBox(grid, 1, 6, 1, 6, 6, 6, 3);
  return buildMicroVoxelGeometry(grid, voxelSize);
}

/** Builds a multi-voxel tree trunk and leafy canopy (11x16x11). */
export function createVoxelTreeGeometry(conifer: boolean, voxelSize = 0.24): THREE.BufferGeometry {
  const grid = createMicroGrid(11, 16, 11, ['#5b3d26', '#3f9e2f', '#57b93a', '#79cc52']);
  // Trunk
  fillMicroBox(grid, 4, 0, 4, 6, 6, 6, 1);

  if (conifer) {
    for (let y = 5; y <= 15; y += 1) {
      const r = Math.max(0, Math.floor((16 - y) * 0.45));
      const pal = y > 12 ? 4 : y > 8 ? 3 : 2;
      for (let z = 5 - r; z <= 5 + r; z += 1) {
        for (let x = 5 - r; x <= 5 + r; x += 1) {
          if (Math.abs(x - 5) + Math.abs(z - 5) <= r + 1) {
            setMicroVoxel(grid, x, y, z, pal);
          }
        }
      }
    }
  } else {
    for (let y = 6; y <= 14; y += 1) {
      const dy = (y - 10) * 0.9;
      for (let z = 0; z < 11; z += 1) {
        for (let x = 0; x < 11; x += 1) {
          const d = Math.hypot(x - 5, dy, z - 5);
          if (d <= 4.4) {
            const pal = y >= 12 ? 4 : (x + z) % 2 === 0 ? 3 : 2;
            setMicroVoxel(grid, x, y, z, pal);
          }
        }
      }
    }
  }
  return buildMicroVoxelGeometry(grid, voxelSize);
}

/**
 * Coarse stacked-block tree for cube-voxel worlds: one trunk block column and
 * two to three canopy slabs. Block size is in scene units (1 = one 4 wu voxel
 * on M/L grids), so the silhouette reads as big toy blocks like the terrain.
 */
export function createBlockyTreeGeometry(conifer: boolean, blockSize = 1): THREE.BufferGeometry {
  const grid = createMicroGrid(3, 5, 3, ['#6b4429', '#3f9e2f', '#57b93a', '#79cc52']);
  fillMicroBox(grid, 1, 0, 1, 1, 1, 1, 1);
  if (conifer) {
    fillMicroBox(grid, 0, 2, 0, 2, 2, 2, 2);
    fillMicroBox(grid, 1, 3, 0, 1, 3, 2, 3);
    fillMicroBox(grid, 0, 3, 1, 2, 3, 1, 3);
    setMicroVoxel(grid, 1, 4, 1, 4);
  } else {
    fillMicroBox(grid, 0, 2, 0, 2, 2, 2, 2);
    fillMicroBox(grid, 0, 3, 0, 2, 3, 2, 3);
    setMicroVoxel(grid, 1, 4, 1, 4);
    setMicroVoxel(grid, 0, 4, 1, 3);
    setMicroVoxel(grid, 2, 4, 1, 3);
    setMicroVoxel(grid, 1, 4, 0, 3);
    setMicroVoxel(grid, 1, 4, 2, 3);
  }
  return buildMicroVoxelGeometry(grid, blockSize);
}

/**
 * Generates a fine-grain micro-voxel grid (22 x 9 x 12) representing a car model
 * for Teardown-style inspection, previews, or voxelized rendering.
 */
export function buildCarMicroVoxelGrid(carId: CarId, palette: CarPalette): MicroVoxelGrid {
  const grid = createMicroGrid(22, 9, 12, [
    palette.body,
    palette.shade,
    palette.stripe,
    palette.glass,
    '#1c2026', // wheels/trim
    '#fff5b8', // headlights
    '#ff3a2b', // taillights
  ]);

  const isFormula = carId === 'francesco';
  const isTruck = carId === 'mater' || carId === 'fillmore';
  const isKing = carId === 'king';

  if (isFormula) {
    fillMicroBox(grid, 3, 1, 4, 19, 3, 7, 1);
    fillMicroBox(grid, 18, 1, 1, 20, 2, 10, 3); // front wing
    fillMicroBox(grid, 1, 3, 2, 3, 4, 9, 2); // rear wing
    fillMicroBox(grid, 9, 3, 5, 13, 5, 6, 4); // cockpit halo
  } else if (isTruck) {
    fillMicroBox(grid, 2, 1, 2, 19, 3, 9, 1); // chassis
    fillMicroBox(grid, 10, 4, 2, 16, 7, 9, 2); // tall boxy cab
    fillMicroBox(grid, 15, 4, 3, 16, 6, 8, 4); // windshield
    fillMicroBox(grid, 3, 2, 3, 9, 3, 8, 2); // truck bed
  } else {
    // Coupe / Superbird silhouette
    fillMicroBox(grid, 2, 1, 2, 19, 3, 9, 1);
    fillMicroBox(grid, 5, 4, 3, 14, 6, 8, 1);
    fillMicroBox(grid, 12, 4, 3, 15, 5, 8, 4); // sloped windshield
    fillMicroBox(grid, 4, 4, 3, 6, 5, 8, 4); // rear glass
    fillMicroBox(grid, 3, 3, 5, 19, 3, 6, 3); // center stripe
    if (isKing) {
      // Tall swept rear wing
      fillMicroBox(grid, 1, 4, 2, 2, 7, 2, 2);
      fillMicroBox(grid, 1, 4, 9, 2, 7, 9, 2);
      fillMicroBox(grid, 1, 7, 2, 3, 8, 9, 1);
    }
  }

  // Four oversized wheels
  for (const wx of [4, 15]) {
    for (const wz of [1, 9]) {
      fillMicroBox(grid, wx, 0, wz, wx + 2, 2, wz + 1, 5);
    }
  }

  // Headlights & taillights
  setMicroVoxel(grid, 19, 2, 3, 6);
  setMicroVoxel(grid, 19, 2, 8, 6);
  setMicroVoxel(grid, 2, 2, 3, 7);
  setMicroVoxel(grid, 2, 2, 8, 7);

  return grid;
}
