import * as THREE from 'three';
import { CHUNK_SIZE, VOXEL_XY_SIZE, VOXEL_Z_SIZE } from '../voxel/constants';
import { VoxelGrid } from '../voxel/grid';
import { VERTEX_STRIDE_BYTES, extractChunkInput, meshChunk, type ChunkMeshOutput } from '../voxel/mesher';
import type { MesherWorkerResponse } from '../voxel/mesherWorker';
import { ROAD_Y, WORLD_CENTER_X, WORLD_CENTER_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';
import type { QualityProfile } from './qualityProfile';

interface ChunkEntry {
  key: number;
  chunkX: number;
  chunkY: number;
  lod: 0 | 1;
  mesh: THREE.Mesh;
}

export interface VoxelChunkUniforms {
  uStepXZ: { value: number };
  uStepY: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uHemiSky: { value: THREE.Color };
  uHemiGround: { value: THREE.Color };
  uWetness: { value: number };
  uTime: { value: number };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uOutline: { value: number };
}

export function createVoxelChunkMaterial(
  voxelXYSizeWu: number = VOXEL_XY_SIZE,
  voxelZSizeWu: number = VOXEL_Z_SIZE,
): {
  material: THREE.ShaderMaterial;
  uniforms: VoxelChunkUniforms;
} {
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.lights,
    {
      uStepXZ: { value: voxelXYSizeWu * WORLD_SCALE },
      uStepY: { value: voxelZSizeWu * WORLD_SCALE },
      uSunDir: { value: new THREE.Vector3(0.55, 0.9, 0.45).normalize() },
      uSunColor: { value: new THREE.Color('#fff1cf') },
      uHemiSky: { value: new THREE.Color('#d7f1ff') },
      uHemiGround: { value: new THREE.Color('#6a7a52') },
      uWetness: { value: 0 },
      uTime: { value: 0 },
      uFogColor: { value: new THREE.Color('#a8cfd5') },
      uFogNear: { value: 210 },
      uFogFar: { value: 720 },
      uOutline: { value: 0 },
      uFlatMix: { value: typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('novc') ? 1 : 0 },
    },
  ]) as unknown as VoxelChunkUniforms;

  const material = new THREE.ShaderMaterial({
    lights: true,
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: `
#include <common>
#define HAS_NORMAL
#include <shadowmap_pars_vertex>

      attribute vec4 aPosAo;
      attribute vec4 aColorMat;

      uniform float uStepXZ;
      uniform float uStepY;

      varying vec3 vColor;
      varying vec3 vNormal;
      varying float vAo;
      varying float vMatFlags;
      varying vec3 vWorldPos;
      varying float vViewDist;

      vec3 decodeNormal(float idx) {
        if (idx < 0.5) return vec3(0.0, 1.0, 0.0);
        if (idx < 1.5) return vec3(1.0, 0.0, 0.0);
        if (idx < 2.5) return vec3(-1.0, 0.0, 0.0);
        if (idx < 3.5) return vec3(0.0, 0.0, 1.0);
        if (idx < 4.5) return vec3(0.0, 0.0, -1.0);
        return vec3(0.0, -1.0, 0.0);
      }

      void main() {
        vec3 localPos = vec3(aPosAo.x * uStepXZ, aPosAo.z * uStepY, aPosAo.y * uStepXZ);
        float packed = aPosAo.w;
        float normIdx = floor(packed * 0.25);
        float aoLevel = packed - normIdx * 4.0;

        vAo = mix(0.54, 1.0, aoLevel / 3.0);
        vNormal = decodeNormal(normIdx);
        vColor = aColorMat.rgb / 255.0;
        vMatFlags = aColorMat.w;

        vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
        vWorldPos = worldPos.xyz;
        vec4 mvPosition = viewMatrix * worldPos;
        vViewDist = -mvPosition.z;
        vec3 transformed = localPos;
        vec3 transformedNormal = vNormal;
        #include <worldpos_vertex>
        #include <shadowmap_vertex>
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      #include <common>
      uniform bool receiveShadow;
      #include <shadowmap_pars_fragment>
      #include <shadowmask_pars_fragment>

      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGround;
      uniform float uWetness;
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uStepXZ;
      uniform float uStepY;
      uniform float uOutline;
      uniform float uFlatMix;

      varying vec3 vColor;
      varying vec3 vNormal;
      varying float vAo;
      varying float vMatFlags;
      varying vec3 vWorldPos;
      varying float vViewDist;

      float hashCell(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      void main() {
        float flags = floor(vMatFlags + 0.5);
        float isWettable = mod(flags, 2.0);
        float isBoost = mod(floor(flags * 0.5), 2.0);
        float isWater = mod(floor(flags * 0.25), 2.0);

        // Micro-voxel Teardown surface grain at 0.25 scene-unit cells (1.0 world unit)
        vec2 microCell = floor(vWorldPos.xz * 4.0 + vWorldPos.y * 2.0);
        float grain = (hashCell(microCell) - 0.5) * 0.075;

        vec3 albedo = mix(vColor + vec3(grain), vec3(0.62), uFlatMix);
        if (uOutline > 0.5) {
          vec3 cell = vWorldPos / vec3(uStepXZ, uStepY, uStepXZ);
          vec3 f = abs(fract(cell) - 0.5);
          float ex = smoothstep(0.44, 0.5, f.x);
          float ey = smoothstep(0.44, 0.5, f.y);
          float ez = smoothstep(0.44, 0.5, f.z);
          float edge = abs(vNormal.y) > 0.5 ? max(ex, ez) : abs(vNormal.x) > 0.5 ? max(ez, ey) : max(ex, ey);
          albedo *= 1.0 - edge * 0.55;
        }

        if (isWettable > 0.5 && uWetness > 0.01) {
          albedo *= vec3(1.0 - 0.38 * uWetness, 1.0 - 0.33 * uWetness, 1.0 - 0.24 * uWetness);
        }

        if (isWater > 0.5) {
          float ripple = sin(vWorldPos.x * 2.2 + uTime * 2.4) * cos(vWorldPos.z * 2.2 - uTime * 1.9);
          albedo += vec3(0.04, 0.07, 0.09) * ripple;
        }

        if (isBoost > 0.5) {
          float pulse = 0.85 + 0.15 * sin(uTime * 6.0);
          albedo *= pulse;
        }

        float nDotL = max(0.0, dot(vNormal, normalize(uSunDir)));
        float hemiFactor = vNormal.y * 0.5 + 0.5;
        vec3 ambient = mix(uHemiGround, uHemiSky, hemiFactor) * 0.62;
        float shadowMask = getShadowMask();
        vec3 lit = albedo * (ambient + uSunColor * nDotL * 0.62 * shadowMask) * mix(vAo, 1.0, uFlatMix);

        float fogFactor = smoothstep(uFogNear, uFogFar, vViewDist);
        vec3 finalCol = mix(lit, uFogColor, fogFactor);
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

function buildGeometryFromOutput(output: ChunkMeshOutput, voxelXYSizeWu: number): THREE.BufferGeometry {
  const chunkSceneSize = CHUNK_SIZE * voxelXYSizeWu * WORLD_SCALE;
  const geo = new THREE.BufferGeometry();
  const ib = new THREE.InterleavedBuffer(output.vertices, VERTEX_STRIDE_BYTES);
  geo.setAttribute('aPosAo', new THREE.InterleavedBufferAttribute(ib, 4, 0, false));
  geo.setAttribute('aColorMat', new THREE.InterleavedBufferAttribute(ib, 4, 4, false));
  geo.setIndex(new THREE.BufferAttribute(output.indices, 1));
  geo.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(chunkSceneSize * 0.5, 12, chunkSceneSize * 0.5),
    Math.max(chunkSceneSize * 1.5, 28),
  );
  return geo;
}

/**
 * Manages chunked voxel terrain meshes with Web Worker greedy meshing,
 * distance streaming, LOD 0/1 switching, and frustum culling.
 */
export class ChunkMeshManager {
  readonly group = new THREE.Group();
  readonly material: THREE.ShaderMaterial;
  readonly uniforms: VoxelChunkUniforms;

  private readonly grid: VoxelGrid;
  private profile: QualityProfile;
  private readonly chunks = new Map<number, ChunkEntry>();
  private readonly pendingKeys = new Set<number>();
  private readonly pendingJobs = new Map<number, { key: number; lod: 0 | 1 }>();
  private worker: Worker | null = null;
  private nextJobId = 1;
  private readonly chunkOriginY: number;
  /** Chunk keys inside the Base Camp terrace zone (mobile gets 2wu hill steps there). */
  private readonly terraceChunkKeys: ReadonlySet<number> | null;

  constructor(grid: VoxelGrid, profile: QualityProfile, terraceChunkKeys: ReadonlySet<number> | null = null) {
    this.grid = grid;
    this.profile = profile;
    this.terraceChunkKeys = terraceChunkKeys;
    this.chunkOriginY = ROAD_Y + grid.voxelZBaseWu * WORLD_SCALE;
    const mat = createVoxelChunkMaterial(grid.voxelXYSizeWu, grid.voxelZSizeWu);
    this.material = mat.material;
    this.uniforms = mat.uniforms;
    this.group.name = 'voxel-chunks';

    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('../voxel/mesherWorker.ts', import.meta.url));
        this.worker.onmessage = (ev: MessageEvent<MesherWorkerResponse>) => {
          this.handleWorkerResponse(ev.data);
        };
        this.worker.onerror = () => {
          this.disableWorkerFallback();
        };
      } catch {
        this.worker = null;
      }
    }
  }

  private disableWorkerFallback(): void {
    for (const job of this.pendingJobs.values()) {
      this.grid.dirtyChunks.add(job.key);
    }
    this.pendingJobs.clear();
    this.pendingKeys.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  setProfile(profile: QualityProfile): void {
    this.profile = profile;
  }

  get activeChunkCount(): number {
    return this.chunks.size;
  }

  get queuedChunkCount(): number {
    return this.pendingJobs.size;
  }

  private handleWorkerResponse(resp: MesherWorkerResponse): void {
    const job = this.pendingJobs.get(resp.jobId);
    if (!job) return;
    this.pendingJobs.delete(resp.jobId);
    this.pendingKeys.delete(job.key);

    if (this.grid.dirtyChunks.has(job.key)) {
      // Chunk was modified again while in worker; keep dirty so next update remeshes it
      return;
    }

    this.applyChunkMesh({
      chunkX: resp.chunkX,
      chunkY: resp.chunkY,
      lod: resp.lod,
      vertices: resp.vertices,
      indices: resp.indices,
      vertexCount: resp.vertexCount,
      indexCount: resp.indexCount,
    });
  }

  private removeEntry(entry: ChunkEntry): void {
    this.group.remove(entry.mesh);
    entry.mesh.geometry.dispose();
    this.chunks.delete(entry.key);
  }

  private applyChunkMesh(output: ChunkMeshOutput): void {
    const key = output.chunkY * this.grid.chunksX + output.chunkX;
    const existing = this.chunks.get(key);

    if (output.indexCount === 0) {
      if (existing) this.removeEntry(existing);
      return;
    }

    const geometry = buildGeometryFromOutput(output, this.grid.voxelXYSizeWu);
    if (existing) {
      existing.mesh.geometry.dispose();
      existing.mesh.geometry = geometry;
      existing.lod = output.lod;
    } else {
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.receiveShadow = true;
      mesh.position.set(
        toSceneX(output.chunkX * CHUNK_SIZE * this.grid.voxelXYSizeWu),
        this.chunkOriginY,
        toSceneZ(output.chunkY * CHUNK_SIZE * this.grid.voxelXYSizeWu),
      );
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.group.add(mesh);
      this.chunks.set(key, {
        key,
        chunkX: output.chunkX,
        chunkY: output.chunkY,
        lod: output.lod,
        mesh,
      });
    }
  }

  private enqueueChunk(chX: number, chY: number, lod: 0 | 1, sync = false): void {
    const key = chY * this.grid.chunksX + chX;
    if (this.pendingKeys.has(key)) return;
    this.grid.dirtyChunks.delete(key);

    const overlays = this.grid.overlays.get(key);
    const debugMagenta =
      typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('magenta');
    const input = extractChunkInput(
      this.grid.heights,
      this.grid.materials,
      this.grid.flags,
      this.grid.colsX,
      this.grid.colsY,
      chX,
      chY,
      lod,
      overlays,
      this.grid.deckLevels,
      debugMagenta,
    );
    const cubeVoxel = this.grid.voxelXYSizeWu === this.grid.voxelZSizeWu;
    input.cubePalette = cubeVoxel;
    input.deckLipLevels = cubeVoxel ? 0 : 2;
    if (cubeVoxel) {
      // V2: every column is meshed at full resolution with a flat top and
      // vertical risers; no coarse hill cells or sub-voxel slopes.
      input.crispOnly = false;
      input.hillStepCols = 0;
      input.hillStepLevels = 0;
    } else {
      input.crispOnly = true;
      // Offroad hills render as coarse blocks (visual only); the road corridor
      // stays at full resolution. LOD 1 doubles both hill dimensions.
      // Mobile renders Base Camp terrace chunks at 2wu steps (4 levels) so
      // their 2wu risers stay true; neighbours keep the profile steps and
      // border skirts span to the neighbour's rendered top (no seam crack).
      const lodFactor = lod === 1 ? 2 : 1;
      const effBaseLevels = (k: number): number =>
        this.profile.tier === 'mobile-low' && this.terraceChunkKeys?.has(k)
          ? 4
          : this.profile.hillVoxelStepLevels;
      input.hillStepCols = this.profile.hillVoxelStepCols * lodFactor;
      input.hillStepLevels = effBaseLevels(key) * lodFactor;
      const eastKey = chX + 1 < this.grid.chunksX ? key + 1 : -1;
      const southKey = (chY + 1) * this.grid.chunksX + chX;
      input.borderHillLevels = {
        east: eastKey >= 0 ? effBaseLevels(eastKey) * lodFactor : undefined,
        south: southKey < this.grid.chunksX * this.grid.chunksY ? effBaseLevels(southKey) * lodFactor : undefined,
      };
    }

    if (this.worker && !sync) {
      const jobId = this.nextJobId++;
      this.pendingKeys.add(key);
      this.pendingJobs.set(jobId, { key, lod });
      this.worker.postMessage(
        { jobId, input },
        [
          input.heights.buffer,
          input.materials.buffer,
          input.flags.buffer,
          ...(input.deckLevels ? [input.deckLevels.buffer] : []),
        ],
      );
    } else {
      const output = meshChunk(input);
      this.applyChunkMesh(output);
    }
  }

  /**
   * Streams chunks around `focus` in distance rings, switches LOD 0/1,
   * and meshes within the per-frame budget (or synchronously when `sync` is true).
   */
  update(focus: THREE.Vector3, _camera?: THREE.Camera, forceBudget?: number, sync = false): void {
    const focusWorldX = focus.x / WORLD_SCALE + WORLD_CENTER_X;
    const focusWorldY = focus.z / WORLD_SCALE + WORLD_CENTER_Y;
    const focusChX = Math.floor(focusWorldX / (CHUNK_SIZE * this.grid.voxelXYSizeWu));
    const focusChY = Math.floor(focusWorldY / (CHUNK_SIZE * this.grid.voxelXYSizeWu));

    const chunkScale = 2 / this.grid.voxelXYSizeWu;
    const viewR = Math.max(4, Math.round(this.profile.chunkViewRadiusChunks * chunkScale));
    const lodR = Math.max(2, Math.round(this.profile.lodDistanceChunks * chunkScale));
    const budget = forceBudget ?? this.profile.remeshBudgetPerFrame;

    // 1. Unload chunks outside view radius + hysteresis
    const unloadR = viewR + 2;
    for (const [key, entry] of this.chunks) {
      const dx = Math.abs(entry.chunkX - focusChX);
      const dy = Math.abs(entry.chunkY - focusChY);
      if (dx > unloadR || dy > unloadR) {
        this.removeEntry(entry);
      }
    }

    // 2. Collect visible-radius chunks needing initial build, dirty remesh, or LOD switch
    const candidates: { chX: number; chY: number; lod: 0 | 1; distSq: number; priority: number }[] = [];
    const minChX = Math.max(0, focusChX - viewR);
    const maxChX = Math.min(this.grid.chunksX - 1, focusChX + viewR);
    const minChY = Math.max(0, focusChY - viewR);
    const maxChY = Math.min(this.grid.chunksY - 1, focusChY + viewR);

    for (let chY = minChY; chY <= maxChY; chY += 1) {
      for (let chX = minChX; chX <= maxChX; chX += 1) {
        const dx = chX - focusChX;
        const dy = chY - focusChY;
        const distSq = dx * dx + dy * dy;
        if (distSq > viewR * viewR) continue;

        const key = chY * this.grid.chunksX + chX;
        if (this.pendingKeys.has(key)) continue;

        const targetLod: 0 | 1 = distSq <= lodR * lodR ? 0 : 1;
        const existing = this.chunks.get(key);
        const isDirty = this.grid.dirtyChunks.has(key);

        if (!existing || isDirty || existing.lod !== targetLod) {
          const priority = isDirty ? distSq : !existing ? distSq + 4 : distSq + 200;
          candidates.push({ chX, chY, lod: targetLod, distSq, priority });
        }
      }
    }

    candidates.sort((a, b) => a.priority - b.priority);
    const count = Math.min(budget, candidates.length);
    for (let i = 0; i < count; i += 1) {
      const c = candidates[i];
      this.enqueueChunk(c.chX, c.chY, c.lod, sync);
    }
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const entry of [...this.chunks.values()]) {
      this.removeEntry(entry);
    }
    this.chunks.clear();
    this.pendingJobs.clear();
    this.pendingKeys.clear();
    this.material.dispose();
  }
}
