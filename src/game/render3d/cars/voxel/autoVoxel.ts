import * as THREE from 'three';
import type { CarPalette } from '../../../types';
import {
  buildMicroVoxelGeometryGreedy,
  createMicroGrid,
  type MicroVoxelGrid,
} from '../../../voxel/voxObject';
import { createCarMaterials } from '../../cars';
import { GREENHOUSE } from '../../greenhouse';
import type { CarBuildContext } from '../types';
import { CAR_VOXEL_SIZE, ROLE, createCarGrid, type CarGridMapping } from './voxelizeStations';
import { buildVoxelWheelMesh, voxelWheelVisualRadius } from './wheels';

/**
 * Fase C rollout: voxelize any existing loft car. The loft builder runs into
 * a temporary context; its meshes are surface-stamped into a voxel grid
 * (role taken from each mesh's material), flood-filled solid, and greedy
 * meshed. Wheels are rebuilt as voxel wheels at the loft pivots; decals,
 * brake-light meshes and flames are carried over from the temp build.
 * Geometries are cached per livery so repeat builds are clones.
 */
export type LoftCarBuilder = (ctx: CarBuildContext) => void;

const EXTRA_HEX_ROLES: Record<string, number> = {
  '#f59e0b': ROLE.AMBER,
  '#fff5b8': ROLE.LIGHT,
  '#ff3a2b': ROLE.TAIL,
  '#e8ecf0': ROLE.CHROME,
  '#2e3742': ROLE.DARK_TRIM,
};

function rolePaletteOf(palette: CarPalette): string[] {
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
    '#f4f4f0',
    '#f4f4f0',
    '#a9adb3',
    '#f59e0b',
    '#5d6f82',
    '#14161a',
    '#303841',
  ];
}

interface TempBuild {
  ctx: CarBuildContext;
  body: THREE.Group;
}

function buildTemp(ctx: CarBuildContext, loft: LoftCarBuilder): TempBuild {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const tempCtx: CarBuildContext = {
    carId: ctx.carId,
    palette: ctx.palette,
    number: ctx.number,
    openWheel: ctx.openWheel,
    group,
    body,
    hulls: [],
    wheels: [],
    brakeLights: [],
    flames: [],
    flameGroups: [],
    stockParts: {},
    ghSpec: GREENHOUSE[ctx.carId] ?? null,
    mats: createCarMaterials(ctx.carId, ctx.palette),
  };
  loft(tempCtx);
  group.updateMatrixWorld(true);
  return { ctx: tempCtx, body };
}

function roleForMaterial(mat: THREE.Material, tempMats: CarBuildContext['mats'], palette: CarPalette): number {
  const m = mat as THREE.MeshBasicMaterial;
  if (m === (tempMats.glass as unknown)) return ROLE.GLASS;
  if (m === (tempMats.body as unknown)) return ROLE.BODY;
  if (m === (tempMats.shade as unknown)) return ROLE.SHADE;
  if (m === (tempMats.highlight as unknown)) return ROLE.HIGHLIGHT;
  if (m === (tempMats.stripe as unknown)) return ROLE.STRIPE;
  if (m === (tempMats.chrome as unknown)) return ROLE.CHROME;
  if (m === (tempMats.darkTrim as unknown)) return ROLE.DARK_TRIM;
  if (m === (tempMats.pillar as unknown)) return ROLE.BODY;
  if (m === (tempMats.well as unknown)) return ROLE.DARK_TRIM;
  if (m === (tempMats.lip as unknown)) return ROLE.BODY;
  if (m === (tempMats.rearLip as unknown)) return ROLE.SHADE;
  if (m === (tempMats.light as unknown)) return ROLE.LIGHT;
  if (m === (tempMats.tail as unknown)) return ROLE.TAIL;
  if (m.color) {
    const hex = `#${m.color.getHexString()}`;
    if (hex === palette.body) return ROLE.BODY;
    if (hex === palette.shade) return ROLE.SHADE;
    if (hex === palette.highlight) return ROLE.HIGHLIGHT;
    if (hex === palette.stripe) return ROLE.STRIPE;
    if (hex === palette.glass) return ROLE.GLASS;
    if (hex === palette.wheel) return ROLE.DARK_TRIM;
    const extra = EXTRA_HEX_ROLES[hex];
    if (extra) return extra;
  }
  return ROLE.BODY;
}

interface VoxelizedTemp {
  bodyGrid: MicroVoxelGrid;
  spoilerGrids: Map<string, MicroVoxelGrid>;
  mapping: CarGridMapping;
  keptDecals: THREE.Mesh[];
  keptBrakeLights: THREE.Mesh[];
}

function voxelizeTemp(temp: TempBuild, palette: CarPalette): VoxelizedTemp {
  const vs = CAR_VOXEL_SIZE;
  const tempCtx = temp.ctx;

  const wheelMeshes = new Set<THREE.Object3D>();
  for (const w of tempCtx.wheels) w.mesh.traverse((o) => wheelMeshes.add(o));
  const flameMeshes = new Set<THREE.Object3D>(tempCtx.flames);
  for (const g of tempCtx.flameGroups) g.traverse((o) => flameMeshes.add(o));
  const brakeSet = new Set<THREE.Object3D>(tempCtx.brakeLights);

  const stockOwner = new Map<THREE.Object3D, string>();
  for (const [key, parts] of Object.entries(tempCtx.stockParts)) {
    for (const part of parts ?? []) part.traverse((o) => stockOwner.set(o, key));
  }

  interface StampMesh {
    mesh: THREE.Mesh;
    role: number;
    spoilerKey: string | null;
  }
  const stamps: StampMesh[] = [];
  const keptDecals: THREE.Mesh[] = [];
  const keptBrakeLights: THREE.Mesh[] = [];
  const bbox = new THREE.Box3();
  let hasBounds = false;

  temp.body.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (wheelMeshes.has(obj) || flameMeshes.has(obj)) return;
    const rawMat = obj.material;
    const mat = (Array.isArray(rawMat) ? rawMat[0] : rawMat) as THREE.MeshBasicMaterial;
    if (!mat) return;
    if (mat === (tempCtx.mats.outline as unknown) || mat.side === THREE.BackSide) return;
    if (brakeSet.has(obj)) {
      keptBrakeLights.push(obj);
      return;
    }
    if (mat.map && mat.transparent) {
      keptDecals.push(obj);
      return;
    }
    stamps.push({ mesh: obj, role: roleForMaterial(mat, tempCtx.mats, palette), spoilerKey: stockOwner.get(obj) ?? null });
  });

  // World (car-local) bounds over stampable vertices
  const v = new THREE.Vector3();
  const tmpBox = new THREE.Box3();
  for (const { mesh } of stamps) {
    mesh.geometry.computeBoundingBox();
    tmpBox.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
    if (!hasBounds) {
      bbox.copy(tmpBox);
      hasBounds = true;
    } else {
      bbox.union(tmpBox);
    }
  }
  if (!hasBounds) bbox.set(new THREE.Vector3(-3, 0, -2), new THREE.Vector3(3, 2, 2));

  const min = bbox.min.clone().addScalar(-vs);
  const sx = Math.max(2, Math.ceil((bbox.max.x - bbox.min.x) / vs) + 2);
  const sy = Math.max(2, Math.ceil((bbox.max.y - bbox.min.y) / vs) + 2);
  const sz = Math.max(2, Math.ceil((bbox.max.z - bbox.min.z) / vs) + 2);
  const mapping: CarGridMapping = { minX: min.x, minY: min.y, minZ: min.z, voxel: vs };
  const hexes = rolePaletteOf(palette);

  const makeGrid = () => createCarGrid(mapping, sx, sy, sz, hexes);
  const bodyGrid = makeGrid();
  const spoilerGrids = new Map<string, MicroVoxelGrid>();
  const gridFor = (key: string | null): MicroVoxelGrid => {
    if (!key) return bodyGrid;
    let g = spoilerGrids.get(key);
    if (!g) {
      g = makeGrid();
      spoilerGrids.set(key, g);
    }
    return g as MicroVoxelGrid;
  };

  // Surface stamp: sample each triangle at ~0.55 voxel spacing
  const surface = new Map<MicroVoxelGrid, Uint8Array>();
  const stampInto = (grid: MicroVoxelGrid, mesh: THREE.Mesh, role: number) => {
    let surf = surface.get(grid);
    if (!surf) {
      surf = new Uint8Array(sx * sy * sz);
      surface.set(grid, surf);
    }
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.getIndex();
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    const pc = new THREE.Vector3();
    const triVerts = (a: number, b: number, c: number) => {
      pa.fromBufferAttribute(pos, a).applyMatrix4(mesh.matrixWorld);
      pb.fromBufferAttribute(pos, b).applyMatrix4(mesh.matrixWorld);
      pc.fromBufferAttribute(pos, c).applyMatrix4(mesh.matrixWorld);
      const abx = pb.x - pa.x;
      const aby = pb.y - pa.y;
      const abz = pb.z - pa.z;
      const acx = pc.x - pa.x;
      const acy = pc.y - pa.y;
      const acz = pc.z - pa.z;
      const bcx = pc.x - pb.x;
      const bcy = pc.y - pb.y;
      const bcz = pc.z - pb.z;
      const maxEdge = Math.max(
        Math.hypot(abx, aby, abz),
        Math.hypot(bcx, bcy, bcz),
        Math.hypot(acx, acy, acz),
      );
      const n = Math.max(1, Math.ceil(maxEdge / (vs * 0.62)));
      const invN = 1 / n;
      for (let i = 0; i <= n; i += 1) {
        const fi = i * invN;
        for (let j = 0; j <= n - i; j += 1) {
          const fj = j * invN;
          const px = pa.x + abx * fi + acx * fj;
          const py = pa.y + aby * fi + acy * fj;
          const pz = pa.z + abz * fi + acz * fj;
          const ix = Math.floor((px - min.x) / vs);
          const iy = Math.floor((py - min.y) / vs);
          const iz = Math.floor((pz - min.z) / vs);
          if (ix < 0 || iy < 0 || iz < 0 || ix >= sx || iy >= sy || iz >= sz) continue;
          const at = (iy * sz + iz) * sx + ix;
          surf![at] = 1;
          grid.cells[at] = role;
        }
      }
    };
    if (index) {
      for (let t = 0; t < index.count; t += 3) triVerts(index.getX(t), index.getX(t + 1), index.getX(t + 2));
    } else {
      for (let t = 0; t + 2 < pos.count; t += 3) triVerts(t, t + 1, t + 2);
    }
  };

  // Non-glass first so glass panes win overlapping cells
  const ordered = [...stamps].sort((a, b) => Number(a.role === ROLE.GLASS) - Number(b.role === ROLE.GLASS));
  for (const s of ordered) stampInto(gridFor(s.spoilerKey), s.mesh, s.role);

  // Flood-fill the exterior; everything unreached becomes solid interior
  for (const [grid, surf] of surface) {
    const seen = new Uint8Array(sx * sy * sz);
    const stack: number[] = [];
    const cellIndex = (ix: number, iy: number, iz: number) => (iy * sz + iz) * sx + ix;
    const pushIfOutside = (ix: number, iy: number, iz: number) => {
      if (ix < 0 || iy < 0 || iz < 0 || ix >= sx || iy >= sy || iz >= sz) return;
      const at = cellIndex(ix, iy, iz);
      if (seen[at] || surf[at]) return;
      seen[at] = 1;
      stack.push(at);
    };
    for (let iz = 0; iz < sz; iz += 1) {
      for (let ix = 0; ix < sx; ix += 1) {
        pushIfOutside(ix, 0, iz);
        pushIfOutside(ix, sy - 1, iz);
      }
    }
    for (let iy = 0; iy < sy; iy += 1) {
      for (let ix = 0; ix < sx; ix += 1) {
        pushIfOutside(ix, iy, 0);
        pushIfOutside(ix, iy, sz - 1);
      }
    }
    while (stack.length) {
      const at = stack.pop()!;
      const ix = at % sx;
      const iy = Math.floor(at / (sx * sz));
      const iz = Math.floor((at % (sx * sz)) / sx);
      pushIfOutside(ix + 1, iy, iz);
      pushIfOutside(ix - 1, iy, iz);
      pushIfOutside(ix, iy + 1, iz);
      pushIfOutside(ix, iy - 1, iz);
      pushIfOutside(ix, iy, iz + 1);
      pushIfOutside(ix, iy, iz - 1);
    }
    for (let at = 0; at < surf.length; at += 1) {
      if (!surf[at] && !seen[at] && grid.cells[at] === 0) grid.cells[at] = ROLE.BODY;
    }
    void v;
  }

  return { bodyGrid, spoilerGrids, mapping, keptDecals, keptBrakeLights };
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

interface MeshTemplate {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  position: THREE.Vector3;
  rotation: THREE.Euler;
  scale: THREE.Vector3;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
}

interface WheelSpecData {
  x: number;
  z: number;
  radius: number;
  width: number;
  front: boolean;
}

interface CachedGeometries {
  bodyGeo: THREE.BufferGeometry;
  spoilerGeos: Map<string, THREE.BufferGeometry>;
  mapping: CarGridMapping;
  sx: number;
  sz: number;
  decals: MeshTemplate[];
  brakes: MeshTemplate[];
  flameTemplates: THREE.Group[];
  flameMeshRefs: Array<{ groupIndex: number; meshIndex: number }>;
  wheelSpecs: WheelSpecData[];
  hulls: CarBuildContext['hulls'];
}

const geometryCache = new Map<string, CachedGeometries>();

function captureTemplate(mesh: THREE.Mesh): MeshTemplate {
  return {
    geometry: mesh.geometry,
    material: mesh.material,
    position: mesh.position.clone(),
    rotation: mesh.rotation.clone(),
    scale: mesh.scale.clone(),
    castShadow: mesh.castShadow,
    receiveShadow: mesh.receiveShadow,
    renderOrder: mesh.renderOrder,
  };
}

function cloneMaterial(mat: THREE.Material | THREE.Material[]): THREE.Material | THREE.Material[] {
  return Array.isArray(mat) ? mat.map((m) => m.clone()) : mat.clone();
}

function instantiateTemplate(t: MeshTemplate): THREE.Mesh {
  const mesh = new THREE.Mesh(t.geometry.clone(), cloneMaterial(t.material));
  mesh.position.copy(t.position);
  mesh.rotation.copy(t.rotation);
  mesh.scale.copy(t.scale);
  mesh.castShadow = t.castShadow;
  mesh.receiveShadow = t.receiveShadow;
  mesh.renderOrder = t.renderOrder;
  return mesh;
}

export function buildVoxelCarFromLoft(ctx: CarBuildContext, loft: LoftCarBuilder): void {
  const paletteKey = rolePaletteOf(ctx.palette).join(',');
  const cacheKey = `${ctx.carId}|${ctx.number}|${paletteKey}`;
  let cached = geometryCache.get(cacheKey);

  if (!cached) {
    const temp = buildTemp(ctx, loft);
    const vox = voxelizeTemp(temp, ctx.palette);
    const spoilerGeos = new Map<string, THREE.BufferGeometry>();
    for (const [key, grid] of vox.spoilerGrids) {
      spoilerGeos.set(key, buildMicroVoxelGeometryGreedy(grid, vox.mapping.voxel));
    }
    const wheelSpecs: WheelSpecData[] = [];
    for (const w of temp.ctx.wheels) {
      w.mesh.geometry.computeBoundingBox();
      const bb = w.mesh.geometry.boundingBox!;
      const radius = (bb.max.x - bb.min.x) / 2;
      const width = bb.max.z - bb.min.z;
      if (!(radius > 0.05)) continue;
      wheelSpecs.push({ x: w.pivot.position.x, z: w.pivot.position.z, radius, width, front: w.front });
    }
    // Record which cloned flame meshes correspond to temp flames (traversal order)
    const flameMeshRefs: Array<{ groupIndex: number; meshIndex: number }> = [];
    temp.ctx.flameGroups.forEach((group, groupIndex) => {
      const meshes: THREE.Mesh[] = [];
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) meshes.push(o);
      });
      temp.ctx.flames.forEach((fm) => {
        const meshIndex = meshes.indexOf(fm);
        if (meshIndex >= 0) flameMeshRefs.push({ groupIndex, meshIndex });
      });
    });
    cached = {
      bodyGeo: buildMicroVoxelGeometryGreedy(vox.bodyGrid, vox.mapping.voxel),
      spoilerGeos,
      mapping: vox.mapping,
      sx: vox.bodyGrid.sx,
      sz: vox.bodyGrid.sz,
      decals: vox.keptDecals.map(captureTemplate),
      brakes: vox.keptBrakeLights.map(captureTemplate),
      flameTemplates: temp.ctx.flameGroups,
      flameMeshRefs,
      wheelSpecs,
      hulls: temp.ctx.hulls,
    };
    geometryCache.set(cacheKey, cached);
  }

  const { mapping, sx, sz } = cached;
  const bodyMesh = gridMeshFrom(cached.bodyGeo.clone(), sx, sz, mapping);
  ctx.body.add(bodyMesh);

  for (const [key, geo] of cached.spoilerGeos) {
    const mesh = gridMeshFrom(geo.clone(), sx, sz, mapping);
    ctx.body.add(mesh);
    (ctx.stockParts[key] ??= []).push(mesh);
  }

  for (const t of cached.decals) ctx.body.add(instantiateTemplate(t));
  for (const t of cached.brakes) {
    const mesh = instantiateTemplate(t);
    ctx.body.add(mesh);
    ctx.brakeLights.push(mesh);
  }
  cached.flameTemplates.forEach((template, groupIndex) => {
    const clone = template.clone(true);
    const clonedMeshes: THREE.Mesh[] = [];
    clone.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry = o.geometry.clone();
      o.material = cloneMaterial(o.material);
      clonedMeshes.push(o);
    });
    ctx.body.add(clone);
    ctx.flameGroups.push(clone);
    for (const ref of cached.flameMeshRefs) {
      if (ref.groupIndex === groupIndex && clonedMeshes[ref.meshIndex]) ctx.flames.push(clonedMeshes[ref.meshIndex]);
    }
  });
  ctx.hulls.push(...cached.hulls);

  const rimColor = ctx.palette.rim?.color ?? ctx.palette.body;
  for (const w of cached.wheelSpecs) {
    const pivot = new THREE.Group();
    pivot.position.set(w.x, voxelWheelVisualRadius(w.radius) * 0.95, w.z);
    const mesh = buildVoxelWheelMesh(w.radius, w.width, rimColor);
    pivot.add(mesh);
    ctx.group.add(pivot);
    ctx.wheels.push({ pivot, mesh, front: w.front });
  }
}
