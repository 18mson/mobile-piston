import * as THREE from 'three';
import type { CarPalette } from '../../../types';
import { buildMicroVoxelGeometryGreedy, type MicroVoxelGrid } from '../../../voxel/voxObject';
import type { CarBuildContext } from '../types';
import { addFlames } from '../trimAndDecals';
import {
  MCQUEEN_BODY_B64,
  MCQUEEN_GLASS_B64,
  MCQUEEN_GRID_DIMS,
  MCQUEEN_MAPPING,
  MCQUEEN_SPOILER_B64,
  MCQUEEN_WHEELS,
} from './mcqueenModelData';
import { createCarGrid, type CarGridMapping } from './voxelizeStations';

/**
 * McQueen built from the drububu voxel OBJ model (45x32x96), converted by
 * scripts/obj-to-mcqueen-voxel.mjs into role-indexed grids with procedural
 * livery texture. Wheels are separate grids so they spin/steer; the rear
 * spoiler is its own mesh for accessory replacement. The sculpted patch
 * builder (mcqueenVoxel.ts) remains as the fallback/reference.
 */
function rolePalette(palette: CarPalette): string[] {
  return [
    palette.body,
    palette.shade,
    palette.highlight,
    palette.stripe,
    palette.glass,
    '#e8ecf0',
    '#2e3742',
    '#fff5b8',
    '#ff3a2b',
    '#ffd94a', // NUMBER (yellow 95 on the red roof/doors, first Cars)
    '#f4f4f0', // WHITE
    '#a9adb3', // GREY
    '#f59e0b', // AMBER
    '#8fc3e8', // GLINT (windshield eye blue, first Cars)
    '#14161a', // BLACK
    '#303841', // DGLASS
  ];
}

function decodeB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export interface McqueenModelWheel {
  grid: MicroVoxelGrid;
  center: [number, number, number];
  front: boolean;
}

export interface McqueenModelGrids {
  body: MicroVoxelGrid;
  spoiler: MicroVoxelGrid;
  /** Transparent glasshouse shell (surface GLASS cells only) */
  glass: MicroVoxelGrid;
  wheels: McqueenModelWheel[];
  mapping: CarGridMapping;
}

export function buildMcqueenModelGrids(palette: CarPalette): McqueenModelGrids {
  const hexes = rolePalette(palette);
  const mapping: CarGridMapping = { ...MCQUEEN_MAPPING };
  const [sx, sy, sz] = MCQUEEN_GRID_DIMS;

  const body = createCarGrid(mapping, sx, sy, sz, hexes);
  body.cells.set(decodeB64(MCQUEEN_BODY_B64));
  const spoiler = createCarGrid(mapping, sx, sy, sz, hexes);
  spoiler.cells.set(decodeB64(MCQUEEN_SPOILER_B64));
  const glass = createCarGrid(mapping, sx, sy, sz, hexes);
  glass.cells.set(decodeB64(MCQUEEN_GLASS_B64));

  const wheels: McqueenModelWheel[] = MCQUEEN_WHEELS.map((w) => {
    const grid = createCarGrid(mapping, w.dims[0], w.dims[1], w.dims[2], hexes);
    grid.cells.set(decodeB64(w.cellsB64));
    return { grid, center: w.center, front: w.center[0] > 0 };
  });

  return { body, spoiler, glass, wheels, mapping };
}

function gridMeshFrom(geo: THREE.BufferGeometry, sx: number, sz: number, mapping: CarGridMapping): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.position.set(
    mapping.minX + (sx * mapping.voxel) / 2,
    mapping.minY,
    mapping.minZ + (sz * mapping.voxel) / 2,
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

interface CachedGeometries {
  bodyGeo: THREE.BufferGeometry;
  spoilerGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  wheelGeos: THREE.BufferGeometry[];
  wheelMeta: Array<{ center: [number, number, number]; front: boolean }>;
  mapping: CarGridMapping;
  sx: number;
  sz: number;
}

const geometryCache = new Map<string, CachedGeometries>();

function getMcqueenModelGeometries(palette: CarPalette): CachedGeometries {
  const key = rolePalette(palette).join(',');
  let hit = geometryCache.get(key);
  if (!hit) {
    const { body, spoiler, glass, wheels, mapping } = buildMcqueenModelGrids(palette);
    const wheelGeos = wheels.map((w) => {
      const geo = buildMicroVoxelGeometryGreedy(w.grid, mapping.voxel);
      geo.translate(0, -(w.grid.sy * mapping.voxel) / 2, 0);
      return geo;
    });
    hit = {
      bodyGeo: buildMicroVoxelGeometryGreedy(body, mapping.voxel),
      spoilerGeo: buildMicroVoxelGeometryGreedy(spoiler, mapping.voxel),
      glassGeo: buildMicroVoxelGeometryGreedy(glass, mapping.voxel),
      wheelGeos,
      wheelMeta: wheels.map((w) => ({ center: w.center, front: w.front })),
      mapping,
      sx: body.sx,
      sz: body.sz,
    };
    geometryCache.set(key, hit);
  }
  return hit;
}

export function buildMcqueenFromModel(ctx: CarBuildContext): void {
  const cached = getMcqueenModelGeometries(ctx.palette);
  const { mapping, sx, sz } = cached;

  const bodyMesh = gridMeshFrom(cached.bodyGeo.clone(), sx, sz, mapping);
  ctx.body.add(bodyMesh);

  const spoilerMesh = gridMeshFrom(cached.spoilerGeo.clone(), sx, sz, mapping);
  ctx.body.add(spoilerMesh);
  ctx.stockParts['rear-wing'] = [spoilerMesh];

  // Transparent glasshouse (no eye texture): tinted shell over the opaque
  // dark interior core left in the body grid
  const glassMesh = gridMeshFrom(cached.glassGeo.clone(), sx, sz, mapping);
  glassMesh.material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  glassMesh.castShadow = false;
  glassMesh.receiveShadow = false;
  glassMesh.renderOrder = 10;
  ctx.body.add(glassMesh);

  // Wheels from the model's own tire cells (positions/sizes from conversion)
  cached.wheelMeta.forEach((w, i) => {
    const pivot = new THREE.Group();
    pivot.position.set(w.center[0], w.center[1], w.center[2]);
    const mesh = new THREE.Mesh(cached.wheelGeos[i].clone(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.castShadow = true;
    pivot.add(mesh);
    ctx.group.add(pivot);
    ctx.wheels.push({ pivot, mesh, front: w.front });
  });

  addFlames(ctx, -3.05, 0);
}
