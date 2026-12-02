import * as THREE from 'three';
import { POWERUP_ORDER, POWERUPS, SPRITE_FX_DEFS, type SpriteFxDef } from '../data/powerups';
import type {
  ArcadeFxEvent,
  ArcadeFxKind,
  ArcadeMine,
  ArcadePickup,
  ArcadeProjectile,
  PowerUpId,
  RacerState,
} from '../types';
import { ROAD_Y, WORLD_SCALE, toSceneX, toSceneZ } from './constants';

const FOLLOW_RACER_KINDS = new Set<ArcadeFxKind>([
  'barge',
  'nitro',
  'shield',
  'shield_block',
  'repair',
  'wreck',
]);

interface ActiveBillboard {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  ring?: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  kind: ArcadeFxKind;
  racerId?: string;
  followRacer: boolean;
  age: number;
  duration: number;
  def: SpriteFxDef;
}

function createProceduralSpriteSheet(kind: ArcadeFxKind, def: SpriteFxDef): THREE.CanvasTexture {
  const frameSize = 24;
  const canvas = document.createElement('canvas');
  canvas.width = frameSize * def.cols;
  canvas.height = frameSize * def.rows;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    const half = frameSize / 2;
    for (let f = 0; f < def.frames; f += 1) {
      const col = f % def.cols;
      const row = Math.floor(f / def.cols);
      const ox = col * frameSize;
      const oy = row * frameSize;
      const t = def.frames > 1 ? f / (def.frames - 1) : 0;
      const cx = ox + half;
      const cy = oy + half;

      if (kind === 'explosion' || kind === 'wreck' || kind === 'barge') {
        const radius = Math.max(2, Math.round((0.25 + t * 0.72) * (half - 2)));
        const inner = Math.max(1, Math.round(radius * (1 - t * 0.65)));
        ctx.fillStyle = def.color;
        for (let py = -radius; py <= radius; py += 2) {
          for (let px = -radius; px <= radius; px += 2) {
            const d = Math.hypot(px, py);
            if (kind === 'barge') {
              if (d <= radius && d >= Math.max(0, radius - 4)) {
                ctx.fillRect(cx + px, cy + py, 2, 2);
              }
            } else if (d <= radius && (t < 0.65 || d >= inner * 0.6)) {
              ctx.fillRect(cx + px, cy + py, 2, 2);
            }
          }
        }
        if (t < 0.7) {
          ctx.fillStyle = def.accent;
          ctx.fillRect(cx - inner, cy - inner, inner * 2, inner * 2);
        }
      } else if (kind === 'shield' || kind === 'shield_block') {
        const r = Math.round((0.45 + 0.45 * Math.sin(t * Math.PI)) * (half - 2));
        ctx.fillStyle = def.color;
        for (let a = 0; a < 12; a += 1) {
          const ang = (a / 12) * Math.PI * 2 + t * 1.4;
          const px = Math.round(cx + Math.cos(ang) * r);
          const py = Math.round(cy + Math.sin(ang) * r);
          ctx.fillRect(px - 1, py - 1, 3, 3);
        }
        ctx.fillStyle = def.accent;
        ctx.fillRect(cx - 2, cy - 2, 4, 4);
      } else {
        // Sparkle / nitro / pickup / repair / mine_drop burst
        const spread = Math.round((0.2 + t * 0.75) * (half - 3));
        ctx.fillStyle = def.color;
        ctx.fillRect(cx - spread, cy - 1, spread * 2, 2);
        ctx.fillRect(cx - 1, cy - spread, 2, spread * 2);
        ctx.fillStyle = def.accent;
        ctx.fillRect(cx - 2, cy - 2, 4, 4);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pool of 3D billboard sprites that play PixelFX.io PNG sprite sheets (or crisp pixel-art
 * CanvasTexture fallbacks) with NearestFilter at world XYZ coordinates.
 */
export class SpriteSheetFxPool {
  readonly root = new THREE.Group();
  private readonly textures = new Map<ArcadeFxKind, THREE.Texture>();
  private readonly active: ActiveBillboard[] = [];
  private readonly maxActive = 24;

  constructor() {
    if (typeof document === 'undefined') return;
    const loader = new THREE.TextureLoader();
    for (const kind of Object.keys(SPRITE_FX_DEFS) as ArcadeFxKind[]) {
      const def = SPRITE_FX_DEFS[kind];
      const fallback = createProceduralSpriteSheet(kind, def);
      this.textures.set(kind, fallback);

      // Load exported PixelFX.io PNG asynchronously if placed in public/fx/<kind>.png
      loader.load(
        def.file,
        (loaded) => {
          loaded.colorSpace = THREE.SRGBColorSpace;
          loaded.magFilter = THREE.NearestFilter;
          loaded.minFilter = THREE.NearestFilter;
          loaded.generateMipmaps = false;
          loaded.needsUpdate = true;
          const prev = this.textures.get(kind);
          this.textures.set(kind, loaded);
          for (const item of this.active) {
            if (item.kind === kind) {
              item.material.map = loaded;
              item.material.needsUpdate = true;
            }
          }
          prev?.dispose();
        },
        undefined,
        () => {
          // Keep procedural pixel-art fallback when no external PNG is present
        },
      );
    }
  }

  spawn(event: ArcadeFxEvent): void {
    const def = SPRITE_FX_DEFS[event.kind];
    const baseTex = this.textures.get(event.kind);
    if (!def || !baseTex) return;

    if (this.active.length >= this.maxActive) {
      const oldest = this.active.shift();
      if (oldest) {
        this.disposeBillboard(oldest);
      }
    }

    const frameTex = baseTex.clone();
    frameTex.needsUpdate = true;
    frameTex.repeat.set(1 / def.cols, 1 / def.rows);
    frameTex.offset.set(0, 1 - 1 / def.rows);

    const material = new THREE.SpriteMaterial({
      map: frameTex,
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    const baseY = ROAD_Y + (event.kind === 'barge' ? 1.4 : def.scale * 0.35);
    sprite.position.set(toSceneX(event.x), baseY, toSceneZ(event.y));
    sprite.scale.set(def.scale, def.scale, 1);
    sprite.renderOrder = 8;
    this.root.add(sprite);

    let ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | undefined;
    if (event.kind === 'barge') {
      const ringGeo = new THREE.RingGeometry(0.84, 1.0, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(toSceneX(event.x), ROAD_Y + 0.35, toSceneZ(event.y));
      ring.renderOrder = 7;
      this.root.add(ring);
    }

    this.active.push({
      sprite,
      material,
      ring,
      kind: event.kind,
      racerId: event.racerId,
      followRacer: Boolean(event.racerId && FOLLOW_RACER_KINDS.has(event.kind)),
      age: 0,
      duration: def.frames / def.fps,
      def,
    });
  }

  private disposeBillboard(item: ActiveBillboard): void {
    this.root.remove(item.sprite);
    item.material.map?.dispose();
    item.material.dispose();
    if (item.ring) {
      this.root.remove(item.ring);
      item.ring.geometry.dispose();
      item.ring.material.dispose();
    }
  }

  update(dt: number, racers?: RacerState[]): void {
    for (let i = this.active.length - 1; i >= 0; i -= 1) {
      const item = this.active[i];
      item.age += dt;
      if (item.age >= item.duration) {
        this.disposeBillboard(item);
        this.active.splice(i, 1);
        continue;
      }
      if (item.followRacer && item.racerId && racers) {
        const racer = racers.find((r) => r.id === item.racerId);
        if (racer) {
          const sx = toSceneX(racer.x);
          const sz = toSceneZ(racer.y);
          item.sprite.position.x = sx;
          item.sprite.position.z = sz;
          if (item.ring) {
            item.ring.position.x = sx;
            item.ring.position.z = sz;
          }
        }
      }
      if (item.ring) {
        const p = Math.min(1, item.age / item.duration);
        const radiusScene = (1 - Math.pow(1 - p, 2)) * (125 * WORLD_SCALE);
        item.ring.scale.set(Math.max(1, radiusScene), Math.max(1, radiusScene), 1);
        item.ring.material.opacity = 0.85 * (1 - p);
      }
      const frame = Math.min(item.def.frames - 1, Math.floor(item.age * item.def.fps));
      const col = frame % item.def.cols;
      const row = Math.floor(frame / item.def.cols);
      const map = item.material.map;
      if (map) {
        map.offset.set(col / item.def.cols, 1 - (row + 1) / item.def.rows);
      }
    }
  }

  clear(): void {
    for (const item of this.active) {
      this.disposeBillboard(item);
    }
    this.active.length = 0;
  }

  dispose(): void {
    this.clear();
    for (const tex of this.textures.values()) tex.dispose();
    this.textures.clear();
  }
}

function createPickupCardTexture(powerUp: PowerUpId): THREE.CanvasTexture {
  const w = 32;
  const h = 40;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const def = POWERUPS[powerUp];

  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    // Translucent glass body
    ctx.fillStyle = 'rgba(10, 22, 32, 0.72)';
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = def.color;
    ctx.globalAlpha = 0.24;
    ctx.fillRect(3, 3, w - 6, h - 6);
    ctx.globalAlpha = 1;

    // Diagonal glass sheen
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    for (let i = 0; i < 14; i += 1) {
      ctx.fillRect(4 + i, 4 + i, 4, 2);
    }

    // Glowing rectangular frame
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.fillRect(3, 3, w - 6, 1);

    // Centered pixel logo
    const cx = w / 2;
    const cy = h / 2;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    if (powerUp === 'nitro') {
      ctx.beginPath();
      ctx.moveTo(cx + 2, cy - 10);
      ctx.lineTo(cx - 6, cy + 1);
      ctx.lineTo(cx, cy + 1);
      ctx.lineTo(cx - 2, cy + 10);
      ctx.lineTo(cx + 6, cy - 1);
      ctx.lineTo(cx, cy - 1);
      ctx.closePath();
      ctx.fill();
    } else if (powerUp === 'shunt') {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 10);
      ctx.lineTo(cx + 7, cy + 2);
      ctx.lineTo(cx + 2, cy + 2);
      ctx.lineTo(cx + 2, cy + 9);
      ctx.lineTo(cx - 2, cy + 9);
      ctx.lineTo(cx - 2, cy + 2);
      ctx.lineTo(cx - 7, cy + 2);
      ctx.closePath();
      ctx.fill();
    } else if (powerUp === 'shield') {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 9);
      ctx.lineTo(cx + 8, cy - 5);
      ctx.lineTo(cx + 6, cy + 4);
      ctx.lineTo(cx, cy + 10);
      ctx.lineTo(cx - 6, cy + 4);
      ctx.lineTo(cx - 8, cy - 5);
      ctx.closePath();
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (powerUp === 'barge') {
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - 8, cy - 8, 16, 16);
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    } else if (powerUp === 'mine') {
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
      ctx.fillRect(cx - 8, cy - 1, 16, 2);
      ctx.fillRect(cx - 1, cy - 8, 2, 16);
    } else {
      ctx.fillRect(cx - 2, cy - 8, 4, 16);
      ctx.fillRect(cx - 8, cy - 2, 16, 4);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Renders 3D arcade pickups (Blur-style glass rectangle cards), homing Shunt missiles, dropped Mines, and Shield domes.
 */
export class ArcadeWorldVisuals {
  readonly root = new THREE.Group();
  private readonly projGeo = new THREE.SphereGeometry(0.65, 8, 6);
  private readonly mineGeo = new THREE.CylinderGeometry(0.9, 1.05, 0.45, 8);
  private readonly shieldGeo = new THREE.SphereGeometry(2.65, 14, 10);

  private readonly pickupTextures = new Map<PowerUpId, THREE.CanvasTexture>();
  private readonly pickupSprites = new Map<number, { sprite: THREE.Sprite; powerUp: PowerUpId }>();
  private readonly projMeshes = new Map<number, THREE.Mesh>();
  private readonly mineMeshes = new Map<number, THREE.Mesh>();
  private readonly shieldMeshes = new Map<string, THREE.Mesh>();

  private readonly projMat = new THREE.MeshBasicMaterial({ color: '#ff4242' });
  private readonly mineMat = new THREE.MeshBasicMaterial({ color: '#b44cff' });
  private readonly shieldMat = new THREE.MeshBasicMaterial({
    color: '#58b4ff',
    transparent: true,
    opacity: 0.34,
    wireframe: true,
    depthWrite: false,
  });

  constructor() {
    if (typeof document !== 'undefined') {
      for (const id of POWERUP_ORDER) {
        this.pickupTextures.set(id, createPickupCardTexture(id));
      }
    }
  }

  sync(
    pickups: ArcadePickup[],
    projectiles: ArcadeProjectile[],
    mines: ArcadeMine[],
    racers: RacerState[],
    time: number,
  ): void {
    const activePickupIds = new Set<number>();
    for (const p of pickups) {
      activePickupIds.add(p.id);
      let entry = this.pickupSprites.get(p.id);
      if (!entry) {
        const mat = new THREE.SpriteMaterial({
          map: this.pickupTextures.get(p.powerUp) ?? null,
          transparent: true,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(mat);
        sprite.scale.set(2.2, 2.75, 1);
        sprite.renderOrder = 6;
        entry = { sprite, powerUp: p.powerUp };
        this.pickupSprites.set(p.id, entry);
        this.root.add(sprite);
      }
      entry.sprite.visible = p.cooldown <= 0;
      if (entry.sprite.visible) {
        if (entry.powerUp !== p.powerUp) {
          entry.powerUp = p.powerUp;
          entry.sprite.material.map = this.pickupTextures.get(p.powerUp) ?? null;
          entry.sprite.material.needsUpdate = true;
        }
        entry.sprite.position.set(
          toSceneX(p.x),
          ROAD_Y + 1.65 + Math.sin(time * 3.4 + p.id) * 0.22,
          toSceneZ(p.y),
        );
      }
    }
    for (const [id, entry] of this.pickupSprites) {
      if (!activePickupIds.has(id)) {
        this.root.remove(entry.sprite);
        entry.sprite.material.dispose();
        this.pickupSprites.delete(id);
      }
    }

    const activeProjIds = new Set<number>();
    for (const pr of projectiles) {
      activeProjIds.add(pr.id);
      let mesh = this.projMeshes.get(pr.id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.projGeo, this.projMat);
        this.projMeshes.set(pr.id, mesh);
        this.root.add(mesh);
      }
      mesh.position.set(toSceneX(pr.x), ROAD_Y + 1.1, toSceneZ(pr.y));
    }
    for (const [id, mesh] of this.projMeshes) {
      if (!activeProjIds.has(id)) {
        this.root.remove(mesh);
        this.projMeshes.delete(id);
      }
    }

    const activeMineIds = new Set<number>();
    for (const m of mines) {
      activeMineIds.add(m.id);
      let mesh = this.mineMeshes.get(m.id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.mineGeo, this.mineMat);
        this.mineMeshes.set(m.id, mesh);
        this.root.add(mesh);
      }
      mesh.position.set(toSceneX(m.x), ROAD_Y + 0.25, toSceneZ(m.y));
      mesh.rotation.y = time * 2.0 + m.id;
    }
    for (const [id, mesh] of this.mineMeshes) {
      if (!activeMineIds.has(id)) {
        this.root.remove(mesh);
        this.mineMeshes.delete(id);
      }
    }

    const activeShieldIds = new Set<string>();
    for (const r of racers) {
      if ((r.shieldTimer ?? 0) > 0 && (r.wreckTimer ?? 0) <= 0) {
        activeShieldIds.add(r.id);
        let mesh = this.shieldMeshes.get(r.id);
        if (!mesh) {
          mesh = new THREE.Mesh(this.shieldGeo, this.shieldMat);
          this.shieldMeshes.set(r.id, mesh);
          this.root.add(mesh);
        }
        mesh.position.set(toSceneX(r.x), ROAD_Y + 1.0, toSceneZ(r.y));
        mesh.rotation.y = time * 1.8;
      }
    }
    for (const [id, mesh] of this.shieldMeshes) {
      if (!activeShieldIds.has(id)) {
        this.root.remove(mesh);
        this.shieldMeshes.delete(id);
      }
    }
  }

  clear(): void {
    for (const entry of this.pickupSprites.values()) {
      this.root.remove(entry.sprite);
      entry.sprite.material.dispose();
    }
    this.pickupSprites.clear();
    for (const mesh of this.projMeshes.values()) this.root.remove(mesh);
    this.projMeshes.clear();
    for (const mesh of this.mineMeshes.values()) this.root.remove(mesh);
    this.mineMeshes.clear();
    for (const mesh of this.shieldMeshes.values()) this.root.remove(mesh);
    this.shieldMeshes.clear();
  }

  dispose(): void {
    this.clear();
    for (const tex of this.pickupTextures.values()) tex.dispose();
    this.pickupTextures.clear();
    this.projGeo.dispose();
    this.projGeo.dispose();
    this.mineGeo.dispose();
    this.shieldGeo.dispose();
    this.projMat.dispose();
    this.mineMat.dispose();
    this.shieldMat.dispose();
  }
}
