import { type BoostPad, type RacerState, type Track } from '../types';
import { clamp } from '../utils';
import { SplineWorldQuery } from '../world/splineWorldQuery';
import type {
  BoundaryContact,
  SurfaceSample,
  Vec2,
  WorldBoundaryQuery,
  WorldCheckpointInfo,
  WorldHit,
  WorldPoint,
  WorldQuery,
  WorldRaycastHit,
} from '../world/worldQuery';
import { voxelizeTrack, type VoxelizeOptions } from './gen';
import { FLAG_BOOST, FLAG_ROAD, FLAG_SHOULDER, FLAG_WALL, VoxelGrid } from './grid';
import {
  MAT_ASPHALT,
  MAT_BOOST,
  MAT_DIRT,
  MAT_GRASS,
  MAT_MUD_PUDDLE,
  MAT_PUDDLE,
  MAT_SHOULDER,
  MAT_ROAD_DIRT,
  MAT_TRACK,
  getMaterialDef,
} from './materials';
import {
  VoxelNavGraph,
  buildGatesFromTrack,
  chooseClearLaneOffset,
  isPassingGate,
  type CheckpointGate,
  type ConnectivityResult,
} from './nav';
import type { PropCollisionResult } from '../world/worldQuery';
import { MAX_VOXEL_EDITS_PER_TICK, breakWallColumns, carveExplosionCrater } from './edit';

/**
 * `WorldQuery` implementation backed by a 2-tier `VoxelGrid`.
 * Ground height, surfaces, walls, projectiles, and raycasts all read voxel storage directly;
 * spline backbone methods provide distance/heading reference until Fase 4 gate navigation.
 */
export class VoxelWorldQuery implements WorldQuery {
  readonly id: string;
  readonly track: Track;
  readonly grid: VoxelGrid;
  readonly length: number;
  readonly width: number;
  readonly shoulder: number;
  readonly sprint: boolean;
  readonly startS: number;
  readonly finishS: number | undefined;
  readonly hasSurfaces: boolean;
  readonly boostPads: BoostPad[];
  readonly gridSlots: { distance: number; lateral: number }[];
  readonly gates: CheckpointGate[];
  readonly checkpointGateCount: number;
  readonly boundaryMode: 'open' | 'corridor-warn' | 'corridor-wall';
  readonly corridorHalfWidthWu: number;
  /** Diagnostic counter: boundary queries blocked by a height step (V2.2). */
  climbBlockCount = 0;

  private readonly backbone: SplineWorldQuery;
  private navGraphCache: VoxelNavGraph | null = null;
  private readonly sprintProgressByRacer = new WeakMap<RacerState, number>();

  constructor(
    track: Track,
    grid: VoxelGrid,
    customGates?: CheckpointGate[],
    options?: { boundary?: 'open' | 'corridor-warn' | 'corridor-wall'; corridorHalfWidthWu?: number },
  ) {
    this.track = track;
    this.grid = grid;
    this.backbone = new SplineWorldQuery(track);
    this.id = track.id;
    this.length = this.backbone.length;
    this.width = this.backbone.width;
    this.shoulder = this.backbone.shoulder;
    this.sprint = this.backbone.sprint;
    this.startS = this.backbone.startS;
    this.finishS = this.backbone.finishS;
    this.hasSurfaces = this.backbone.hasSurfaces;
    this.boostPads = this.backbone.boostPads;
    this.gridSlots = this.backbone.gridSlots;
    this.gates =
      customGates ??
      buildGatesFromTrack(track);
    this.checkpointGateCount = this.gates.length;
    this.boundaryMode = options?.boundary ?? 'open';
    this.corridorHalfWidthWu = options?.corridorHalfWidthWu ?? track.width / 2 + track.shoulder + 60;
    // Resolve gate elevations for deck-aware passing (W6): layer-1 gates
    // ride the deck slab at their column, other gates sit on the ground.
    for (const gate of this.gates) {
      if (gate.zToleranceWu === undefined) {
        // Ground/underpass gates: the car crosses the gate plane at a
        // lateral offset on a sloped surface, so its z legitimately
        // differs from the center-column height by grade × offset.
        // Deck (layer 1) gates keep the tight tolerance so passing
        // checks stay surface-specific.
        gate.zToleranceWu =
          this.grid.voxelZSizeWu > 0.5 ? (gate.layer === 1 ? this.grid.voxelZSizeWu + 2 : this.grid.voxelZSizeWu * 4 + 2) : 2;
      }
      if (gate.layer === 1) {
        // Layer-1 gates ride the built slab, which deckLayer may raise
        // above the authored file height (auto-clearance): read the
        // actual slab level at the gate column when present.
        const cx = this.grid.worldToColX(gate.x);
        const cy = this.grid.worldToColY(gate.y);
        const slabZ = this.grid.getDeckHeightWu(cx, cy);
        if (slabZ !== null) gate.z = slabZ;
        continue;
      }
      if (gate.layer === undefined || gate.z !== undefined) continue;
      const cx = this.grid.worldToColX(gate.x);
      const cy = this.grid.worldToColY(gate.y);
      // Layer >= 0 gates ride whatever surface the route drives on at
      // their column: the deck slab when one covers it (D6-style layer-0
      // deck pieces are driven on their slab), else the heightfield.
      // Underpass (layer -1) gates always ride the heightfield below.
      gate.z =
        gate.layer >= 0
          ? (this.grid.getDeckHeightWu(cx, cy) ?? this.grid.getHeightWu(cx, cy))
          : this.grid.getHeightWu(cx, cy);
    }
  }

  getNextGateInfo(racer: RacerState): { x: number; y: number; s: number; index: number; count: number } | null {
    if (this.gates.length === 0) return null;
    const rawIndex = racer.nextGate ?? (this.sprint ? 1 : 0);
    const index = this.sprint
      ? Math.min(Math.max(0, rawIndex), this.gates.length - 1)
      : ((rawIndex % this.gates.length) + this.gates.length) % this.gates.length;
    const gate = this.gates[index];
    return { x: gate.x, y: gate.y, s: gate.s, index, count: this.gates.length };
  }

  get navGraph(): VoxelNavGraph {
    if (!this.navGraphCache) {
      this.navGraphCache = new VoxelNavGraph(this.grid);
    }
    return this.navGraphCache;
  }

  invalidateNavRect(minWx: number, minWy: number, maxWx: number, maxWy: number): void {
    this.navGraphCache?.invalidateWorldRect(minWx, minWy, maxWx, maxWy);
  }

  validateConnectivity(): ConnectivityResult {
    return this.navGraph.validateConnectivity(this.gates, this.sprint);
  }

  groundHeight(x: number, y: number): number {
    // Topmost surface (deck slab when present) — legacy callers that do
    // not know the body elevation. Physics uses groundHeightFor instead.
    return this.grid.getTopHeightAtWorld(x, y);
  }

  groundHeightFor(x: number, y: number, zHint: number): number {
    const roadHit = this.backbone.nearestRoadPoint(x, y, zHint);
    const baseCenter = this.grid.groundHeightForWorld(x, y, zHint);
    const transition = this.track.transitions?.find(
      (item) => item.kind === 'drop' && roadHit.s > item.startS + 4 && roadHit.s < item.endS - 4,
    );
    // A drop is an intentional gap, not merely a steep spline. Keep the road
    // query below the launch deck until the landing zone so physics can leave
    // the surface and resolve a real landing impact.
    const center = transition && Math.abs(roadHit.side) <= this.width / 2 + 8 ? baseCenter - 8 : baseCenter;
    const step = this.grid.voxelXYSizeWu;
    const fx = x / step - 0.5;
    const fy = y / step - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = clamp(fx - x0, 0, 1);
    const ty = clamp(fy - y0, 0, 1);
    const wx0 = (x0 + 0.5) * step;
    const wx1 = (x0 + 1.5) * step;
    const wy0 = (y0 + 0.5) * step;
    const wy1 = (y0 + 1.5) * step;
    const h00 = this.grid.groundHeightForWorld(wx0, wy0, zHint);
    const h10 = this.grid.groundHeightForWorld(wx1, wy0, zHint);
    const h01 = this.grid.groundHeightForWorld(wx0, wy1, zHint);
    const h11 = this.grid.groundHeightForWorld(wx1, wy1, zHint);
    const maxDiff = this.grid.maxClimbStepWu;
    // Bilinearly smooth continuous slopes so cars don't jitter on voxel steps,
    // while preserving crisp cliff/bridge drop-offs.
    if (
      Math.abs(h00 - center) <= maxDiff &&
      Math.abs(h10 - center) <= maxDiff &&
      Math.abs(h01 - center) <= maxDiff &&
      Math.abs(h11 - center) <= maxDiff
    ) {
      const hx0 = h00 + (h10 - h00) * tx;
      const hx1 = h01 + (h11 - h01) * tx;
      return hx0 + (hx1 - hx0) * ty;
    }
    return center;
  }

  surfaceMaterialIdAt(x: number, y: number): number | null {
    return this.grid.getMaterialAtWorld(x, y);
  }

  nearestRoadPoint(x: number, y: number, zHint?: number): WorldHit {
    return this.backbone.nearestRoadPoint(x, y, zHint);
  }

  sampleAtDistance(distance: number): WorldPoint {
    return this.backbone.sampleAtDistance(distance);
  }

  pointAtDistance(distance: number, lateral = 0): Vec2 {
    return this.backbone.pointAtDistance(distance, lateral);
  }

  curvatureAt(distance: number, lookAhead = 48): number {
    return this.backbone.curvatureAt(distance, lookAhead);
  }

  surfaceAt(x: number, y: number, _wetness = 0, _hint?: WorldHit, zHint?: number): SurfaceSample {
    const colX = this.grid.worldToColX(x);
    const colY = this.grid.worldToColY(y);
    const flags = this.grid.getFlags(colX, colY);
    if (zHint !== undefined && this.grid.surfaceSourceAtWorld(x, y, zHint) === 'deck') {
      return {
        dirt: 0,
        puddle: 0,
        materialGrip: 1,
        materialDrag: 0,
        isBoost: (flags & FLAG_BOOST) !== 0,
        isHazard: false,
      };
    }
    const matId = this.grid.getMaterial(colX, colY);
    const mat = getMaterialDef(matId);
    // Avoid double-penalizing surfaces already handled by physics dirt/puddle/offroad curves
    const handledByLegacyCurve =
      matId === MAT_ASPHALT ||
      matId === MAT_SHOULDER ||
      matId === MAT_DIRT ||
      matId === MAT_PUDDLE ||
      matId === MAT_MUD_PUDDLE ||
      matId === MAT_GRASS ||
      matId === MAT_TRACK ||
      matId === MAT_ROAD_DIRT ||
      matId === MAT_BOOST;
    return {
      dirt: mat.dirt,
      puddle: mat.puddle,
      materialGrip: handledByLegacyCurve ? 1 : mat.grip,
      materialDrag: handledByLegacyCurve ? 0 : mat.drag,
      isBoost: (flags & FLAG_BOOST) !== 0 || matId === MAT_BOOST,
      isHazard: mat.hazard,
    };
  }

  surfaceAtDistance(s: number, side: number, wetness = 0): SurfaceSample {
    const pt = this.backbone.pointAtDistance(s, side);
    const samp = this.backbone.sampleAtDistance(s);
    const trackSamp = this.backbone.track.samples[samp.index];
    return this.surfaceAt(pt.x, pt.y, wetness, undefined, trackSamp?.z);
  }

  isInWaterHazard(x: number, y: number, z: number): boolean {
    if (this.grid.surfaceSourceAtWorld(x, y, z) === 'deck') return false;
    const colX = this.grid.worldToColX(x);
    const colY = this.grid.worldToColY(y);
    if (!this.grid.inBoundsCol(colX, colY)) return false;
    const mat = getMaterialDef(this.grid.getMaterial(colX, colY));
    if (!mat.hazard) return false;
    const ground = this.grid.getHeightAtWorld(x, y);
    return z <= ground + 2.5;
  }

  private isColumnBlocked(
    colX: number,
    colY: number,
    z: number,
    anchorColX?: number,
    anchorColY?: number,
    anchorSurface?: number,
  ): boolean {
    if (!this.grid.inBoundsCol(colX, colY)) return true;
    const wx = this.grid.colToWorldX(colX);
    const wy = this.grid.colToWorldY(colY);
    const onDeck = this.grid.surfaceSourceAtWorld(wx, wy, z) === 'deck';
    const surface = this.grid.groundHeightForWorld(wx, wy, z);
    // Cars riding an elevated deck ignore ground walls and sea hazard underneath.
    if (onDeck) {
      if (surface - z > this.grid.maxClimbStepWu) {
        if (anchorSurface !== undefined && anchorColX !== undefined && anchorColY !== undefined) {
          const steps = Math.max(1, Math.hypot(colX - anchorColX, colY - anchorColY));
          if (surface - anchorSurface <= this.grid.maxClimbStepWu * steps) return false;
        }
        return true;
      }
      return false;
    }
    if ((this.grid.getFlags(colX, colY) & FLAG_WALL) !== 0) return true;
    const mat = getMaterialDef(this.grid.getMaterial(colX, colY));
    if (surface - z > this.grid.maxClimbStepWu) {
      // Uniform steep slopes are climbable even when the cumulative rise
      // across the car radius exceeds one step: normalize by the column
      // distance from the car's anchor column. A single-column cliff
      // (rise > MAX_CLIMB at distance 1) still blocks as a wall.
      if (anchorSurface !== undefined && anchorColX !== undefined && anchorColY !== undefined) {
        const steps = Math.max(1, Math.hypot(colX - anchorColX, colY - anchorColY));
        if (surface - anchorSurface <= this.grid.maxClimbStepWu * steps) {
          return mat.hazard && z <= surface + 2.0;
        }
      }
      return true;
    }
    // Allow falling off elevated unguarded edges into water (auto-reset catches splashdown).
    if (mat.hazard && z > surface + 2.0) return false;
    return mat.hazard;
  }

  queryBoundary(x: number, y: number, z: number, carRadius: number): WorldBoundaryQuery {
    const contacts: BoundaryContact[] = [];
    let cx = x;
    let cy = y;

    // Anti-stuck: if center column itself is inside a wall or hazard, push toward nearest passable column
    const centerColX = this.grid.worldToColX(cx);
    const centerColY = this.grid.worldToColY(cy);
    if (this.isColumnBlocked(centerColX, centerColY, z)) {
      const anchorSurface = this.grid.groundHeightForWorld(
        this.grid.colToWorldX(centerColX),
        this.grid.colToWorldY(centerColY),
        z,
      );
      let bestDistSq = Infinity;
      let bestX = cx;
      let bestY = cy;
      let found = false;
      for (let r = 1; r <= 8 && !found; r += 1) {
        for (let dy = -r; dy <= r; dy += 1) {
          for (let dx = -r; dx <= r; dx += 1) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
            const ncx = centerColX + dx;
            const ncy = centerColY + dy;
            if (this.isColumnBlocked(ncx, ncy, z, centerColX, centerColY, anchorSurface)) continue;
            const wx = this.grid.colToWorldX(ncx);
            const wy = this.grid.colToWorldY(ncy);
            const dSq = (wx - cx) * (wx - cx) + (wy - cy) * (wy - cy);
            const roadBonus = (this.grid.getFlags(ncx, ncy) & FLAG_ROAD) !== 0 ? 0.5 : 1;
            if (dSq * roadBonus < bestDistSq) {
              bestDistSq = dSq * roadBonus;
              bestX = wx;
              bestY = wy;
              found = true;
            }
          }
        }
      }
      if (found) {
        const rx = bestX - cx;
        const ry = bestY - cy;
        const rLen = Math.hypot(rx, ry) || 1;
        cx = bestX;
        cy = bestY;
        contacts.push({
          normalX: -rx / rLen,
          normalY: -ry / rLen,
          clampedX: cx,
          clampedY: cy,
          restitution: 1.1,
          tangentDamping: 0.68,
        });
      }
    }

    // Check voxel columns overlapping the car circle for solid height steps or hazards.
    // The anchor is the car's current column: steep uniform banks pass the
    // per-column gradient check instead of reading as cumulative walls.
    const anchorColX = this.grid.worldToColX(cx);
    const anchorColY = this.grid.worldToColY(cy);
    const anchorSurface = this.grid.groundHeightForWorld(
      this.grid.colToWorldX(anchorColX),
      this.grid.colToWorldY(anchorColY),
      z,
    );
    const minColX = this.grid.worldToColX(cx - carRadius);
    const maxColX = this.grid.worldToColX(cx + carRadius);
    const minColY = this.grid.worldToColY(cy - carRadius);
    const maxColY = this.grid.worldToColY(cy + carRadius);

    let pushX = 0;
    let pushY = 0;
    let maxPen = 0;
    let blockedCount = 0;
    let sawStepBlock = false;

    for (let colY = minColY; colY <= maxColY; colY += 1) {
      for (let colX = minColX; colX <= maxColX; colX += 1) {
        if (!this.isColumnBlocked(colX, colY, z, anchorColX, anchorColY, anchorSurface)) continue;

        const vx = this.grid.colToWorldX(colX);
        const vy = this.grid.colToWorldY(colY);
        const half = this.grid.voxelXYSizeWu * 0.5;
        const closestX = clamp(cx, vx - half, vx + half);
        const closestY = clamp(cy, vy - half, vy + half);
        const dx = cx - closestX;
        const dy = cy - closestY;
        const distSq = dx * dx + dy * dy;

        if (distSq >= carRadius * carRadius) continue;

        blockedCount += 1;
        if (this.grid.groundHeightForWorld(vx, vy, z) - z > this.grid.maxClimbStepWu) sawStepBlock = true;
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const pen = carRadius - dist;
          pushX += (dx / dist) * pen;
          pushY += (dy / dist) * pen;
          if (pen > maxPen) maxPen = pen;
        } else {
          const road = this.backbone.nearestRoadPoint(cx, cy, z);
          const rdx = road.x - cx;
          const rdy = road.y - cy;
          const rLen = Math.hypot(rdx, rdy) || 1;
          pushX += (rdx / rLen) * carRadius;
          pushY += (rdy / rLen) * carRadius;
          maxPen = Math.max(maxPen, carRadius);
        }
      }
    }

    if (sawStepBlock) this.climbBlockCount += 1;

    if (blockedCount > 0) {
      const pLen = Math.hypot(pushX, pushY);
      if (pLen > 1e-6) {
        const inwardX = pushX / pLen;
        const inwardY = pushY / pLen;
        cx += inwardX * maxPen;
        cy += inwardY * maxPen;
        contacts.push({
          normalX: -inwardX,
          normalY: -inwardY,
          clampedX: cx,
          clampedY: cy,
          restitution: 1.2,
          tangentDamping: 0.68,
        });
      }
    }

    const centerFlags = this.grid.getFlagsAtWorld(cx, cy);
    const hit = this.backbone.nearestRoadPoint(cx, cy, z);
    const shoulderSlowdown =
      (centerFlags & FLAG_SHOULDER) !== 0
        ? clamp((hit.distance - (this.width / 2 - carRadius)) / Math.max(1, this.shoulder), 0, 1)
        : 0;

    // Corridor-wall (W5): invisible wall at the event corridor edge.
    // The heading/outward normal convention matches voxel wall contacts:
    // normal points into the barrier, clamped pos sits at the limit.
    if (this.boundaryMode === 'corridor-wall') {
      const limit = Math.max(0, this.corridorHalfWidthWu - carRadius);
      if (Math.abs(hit.side) > limit) {
        const sign = Math.sign(hit.side) || 1;
        contacts.push({
          normalX: hit.nx * sign,
          normalY: hit.ny * sign,
          clampedX: hit.x + hit.nx * sign * limit,
          clampedY: hit.y + hit.ny * sign * limit,
          restitution: 1.0,
          tangentDamping: 0.85,
        });
      }
    }

    return { contacts, shoulderSlowdown, hit };
  }

  resolveProps(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    carRadius: number,
  ): PropCollisionResult | null {
    const nearby = this.grid.queryPropsInRadius(x, y, carRadius + 4);
    if (nearby.length === 0) return null;

    let rx = x;
    let ry = y;
    let rvx = vx;
    let rvy = vy;
    let impact = 0;
    let hitAny = false;

    for (const prop of nearby) {
      if (prop.radius <= 0 || prop.hp <= 0) continue;
      if (z > prop.z + prop.height || z + 6 < prop.z) continue;

      const dx = rx - prop.x;
      const dy = ry - prop.y;
      const minDist = carRadius + prop.radius;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minDist * minDist) continue;

      const dist = Math.sqrt(distSq) || 0.001;
      const nx = dx / dist;
      const ny = dy / dist;
      const approach = -(rvx * nx + rvy * ny);
      const impactSpeed = Math.max(approach, Math.hypot(rvx, rvy) * 0.5);

      if (prop.destructible) {
        prop.hp -= Math.max(8, impactSpeed * 0.45);
        const destroyed = prop.hp <= 0;
        this.grid.propEvents.push({
          propId: prop.id,
          kind: prop.kind,
          x: prop.x,
          y: prop.y,
          z: prop.z,
          material: prop.material,
          destroyed,
        });
        if (destroyed) {
          this.grid.debrisQueue.push({
            x: prop.x,
            y: prop.y,
            z: prop.z + 2,
            material: prop.material,
            count: 14,
            speed: Math.min(90, Math.max(30, impactSpeed * 0.6)),
          });
          // Soft destructible props shatter cleanly with mild momentum drag
          rvx *= 0.88;
          rvy *= 0.88;
          impact = Math.max(impact, clamp(impactSpeed / 120, 0.15, 0.75));
          hitAny = true;
          continue;
        }
      }

      // Solid or surviving prop: push out and reflect
      const overlap = minDist - dist;
      rx += nx * overlap;
      ry += ny * overlap;
      if (approach > 0) {
        rvx += nx * approach * 1.15;
        rvy += ny * approach * 1.15;
        rvx *= 0.72;
        rvy *= 0.72;
        impact = Math.max(impact, clamp(approach / 90, 0, 1));
      }
      hitAny = true;
    }

    if (!hitAny) return null;
    return { x: rx, y: ry, vx: rvx, vy: rvy, impact, impactKind: 'wall' };
  }

  onWallImpact(x: number, y: number, z: number, impactSpeed: number): void {
    if (impactSpeed < 65) return;
    const radius = Math.min(12, 6 + (impactSpeed - 65) * 0.08);
    const { result, brokenMaterial } = breakWallColumns(
      this.grid,
      x,
      y,
      radius,
      MAX_VOXEL_EDITS_PER_TICK,
    );
    if (result.editedCols > 0) {
      this.invalidateNavRect(result.minWx, result.minWy, result.maxWx, result.maxWy);
      this.grid.debrisQueue.push({
        x,
        y,
        z: z + 2,
        material: brokenMaterial,
        count: Math.min(24, 6 + result.editedCols * 2),
        speed: Math.min(100, impactSpeed * 0.65),
      });
    }
  }

  onExplosion(x: number, y: number, z: number, radius: number, depth: number): void {
    const { result, brokenMaterial, damagedProps } = carveExplosionCrater(
      this.grid,
      x,
      y,
      radius,
      depth,
      MAX_VOXEL_EDITS_PER_TICK,
    );
    if (result.editedCols > 0) {
      this.invalidateNavRect(result.minWx, result.minWy, result.maxWx, result.maxWy);
    }
    if (result.editedCols > 0 || damagedProps.length > 0) {
      this.grid.debrisQueue.push({
        x,
        y,
        z: z + 2,
        material: brokenMaterial,
        count: Math.min(32, 10 + result.editedCols),
        speed: 95,
      });
    }
  }

  isProjectileBlocked(x: number, y: number, z: number): boolean {
    if (x < 0 || y < 0 || x >= this.grid.worldWidth || y >= this.grid.worldHeight) return true;
    const colX = this.grid.worldToColX(x);
    const colY = this.grid.worldToColY(y);
    return (
      (this.grid.getFlags(colX, colY) & FLAG_WALL) !== 0 ||
      this.groundHeightFor(x, y, z) > z + this.grid.maxClimbStepWu
    );
  }

  raycast(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
  ): WorldRaycastHit | null {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6 || maxDist <= 0) return null;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    const step = this.grid.voxelXYSizeWu * 0.5;

    let prevX = x;
    let prevY = y;
    let prevZ = z;

    for (let dist = step; dist <= maxDist; dist += step) {
      const px = x + ux * dist;
      const py = y + uy * dist;
      const pz = z + uz * dist;
      if (px < 0 || py < 0 || px >= this.grid.worldWidth || py >= this.grid.worldHeight) {
        return { x: px, y: py, z: pz, nx: -ux, ny: -uy, nz: 0, dist };
      }
      const h = this.groundHeightFor(px, py, pz);
      if (pz <= h) {
        const hitColX = this.grid.worldToColX(px);
        const hitColY = this.grid.worldToColY(py);
        const prevColX = this.grid.worldToColX(prevX);
        const prevColY = this.grid.worldToColY(prevY);
        const prevH = this.groundHeightFor(prevX, prevY, prevZ);
        if (prevZ > prevH && hitColX === prevColX && hitColY === prevColY) {
          return { x: px, y: py, z: h, nx: 0, ny: 0, nz: 1, dist };
        }
        const nx = hitColX !== prevColX ? Math.sign(prevColX - hitColX) : 0;
        const ny = hitColY !== prevColY ? Math.sign(prevColY - hitColY) : 0;
        const nLen = Math.hypot(nx, ny) || 1;
        return {
          x: px,
          y: py,
          z: pz,
          nx: nx / nLen,
          ny: ny / nLen,
          nz: nx === 0 && ny === 0 ? 1 : 0,
          dist,
        };
      }
      prevX = px;
      prevY = py;
      prevZ = pz;
    }
    return null;
  }

  avoidObstacles(
    racer: RacerState,
    baseS: number,
    desiredLateral: number,
    maxLateral: number,
  ): number {
    return chooseClearLaneOffset(
      this.grid,
      (d, lat) => this.backbone.pointAtDistance(d, lat),
      baseS,
      racer.z ?? 0,
      desiredLateral,
      maxLateral,
    );
  }

  getRespawnPose(racer: RacerState): { x: number; y: number; z: number; angle: number; s: number } | null {
    if (this.gates.length === 0) return null;
    const nextIdx = racer.nextGate ?? (this.sprint ? 1 : 0);
    const prevIdx = (nextIdx - 1 + this.gates.length) % this.gates.length;
    const gate = this.gates[prevIdx];
    // Deck-aware: respawn on the gate's own surface (gate.z when authored
    // by the event adapter) instead of inheriting a stale elevation hint.
    const z = this.groundHeightFor(gate.x, gate.y, gate.z ?? racer.z ?? 0);
    return {
      x: gate.x,
      y: gate.y,
      z,
      angle: Math.atan2(gate.ty, gate.tx),
      s: gate.s,
    };
  }

  /**
   * Windowed nearest-sample search around the racer's tracked progress.
   * Originally for sprints (global nearest flips legs at hairpins);
   * V3.1 generalizes it to circuit races on cube grids so s stays on
   * the current leg through tight hairpins instead of jumping to the
   * parallel return leg. Legacy anisotropic grids (S) never reach
   * here (callers gate on voxelZSizeWu > 0.5).
   */
  private localSprintHit(racer: RacerState, fallback: WorldHit): WorldHit {
    const track = this.track;
    if (track.samples.length < 2) return fallback;
    const prevS = this.sprintProgressByRacer.get(racer) ?? (Number.isFinite(racer.s) ? racer.s : fallback.s);
    const samples = track.samples;
    const len = samples.length;
    const step = track.length / len || 4;
    const behindWu = clamp(track.length * 0.005, 50, 250);
    const aheadWu = clamp(track.length * 0.015, 200, 700);
    const wrap = !track.sprint;
    const kStart = Math.floor((prevS - behindWu) / step);
    const kEnd = Math.ceil((prevS + aheadWu) / step);
    let best: WorldHit | null = null;
    for (let k = kStart; k <= kEnd; k += 1) {
      const idx = wrap ? ((k % len) + len) % len : Math.max(0, Math.min(len - 2, k));
      const a = samples[idx];
      const b = samples[wrap ? (idx + 1) % len : idx + 1];
      const segX = b.x - a.x;
      const segY = b.y - a.y;
      const segLengthSq = segX * segX + segY * segY || 1;
      const t = clamp(((racer.x - a.x) * segX + (racer.y - a.y) * segY) / segLengthSq, 0, 1);
      const px = a.x + segX * t;
      const py = a.y + segY * t;
      const distance = Math.hypot(racer.x - px, racer.y - py);
      if (best && distance >= best.distance) continue;
      const segLength = Math.sqrt(segLengthSq);
      const tx = segX / segLength;
      const ty = segY / segLength;
      const nx = -ty;
      const ny = tx;
      const sAbs = k * step + t * step;
      best = {
        s: wrap ? ((sAbs % track.length) + track.length) % track.length : a.dist + t * step,
        distance,
        side: (racer.x - px) * nx + (racer.y - py) * ny,
        x: px,
        y: py,
        tx,
        ty,
        nx,
        ny,
        index: idx,
      };
    }
    if (!best) return fallback;
    return best.distance <= Math.max(250, fallback.distance + 120) ? best : fallback;
  }

  advanceProgress(
    racer: RacerState,
    prevS: number,
    hit: WorldHit,
    elapsed: number,
    totalLaps: number,
  ): WorldCheckpointInfo {
    const gates = this.gates;
    if (this.sprint && gates.length > 0 && this.grid.voxelZSizeWu > 0.5) {
      hit = this.localSprintHit(racer, hit);
      this.sprintProgressByRacer.set(racer, hit.s);
    }
    racer.s = hit.s;

    if (gates.length === 0) {
      return this.backbone.advanceProgress(racer, prevS, hit, elapsed, totalLaps);
    }

    if (this.sprint) {
      if (!racer.finished) {
        if (racer.nextGate === undefined) racer.nextGate = 1;
        let gate = gates[Math.min(gates.length - 1, racer.nextGate)];
        // Optional gates (W6) may be skipped: passing the next gate
        // advances past the optional one without its time bonus.
        if (gate.optional && racer.nextGate < gates.length - 1) {
          const nextRequired = gates[racer.nextGate + 1];
          if (isPassingGate(nextRequired, racer.x, racer.y, racer.prevX, racer.prevY, racer.z ?? 0)) {
            racer.nextGate += 1;
            gate = nextRequired;
          }
        }
        if (isPassingGate(gate, racer.x, racer.y, racer.prevX, racer.prevY, racer.z ?? 0)) {
          if (gate.timeBonusSec) racer.lapStartTime -= gate.timeBonusSec;
          if (racer.nextGate < gates.length - 1) {
            racer.nextGate += 1;
          } else {
            const finishS = this.finishS ?? this.length;
            const span = racer.s - prevS;
            const frac = span > 1e-6 ? clamp((finishS - prevS) / span, 0, 1) : 1;
            const crossTime = elapsed - (1 - frac) / 120;
            const runMs = Math.max(1, Math.round((crossTime - racer.lapStartTime) * 1000));
            racer.lapTimes.push(runMs);
            racer.lastLapMs = runMs;
            racer.bestLapMs = runMs;
            racer.lap = 1;
            racer.finished = true;
            racer.finishTime = crossTime;
            racer.progress = finishS;
          }
        }
        if (!racer.finished) {
          racer.progress = racer.s;
        }
      }
    } else if (!racer.finished) {
      if (racer.nextGate === undefined) racer.nextGate = 0;
      const targetGate = gates[racer.nextGate];
      if (isPassingGate(targetGate, racer.x, racer.y, racer.prevX, racer.prevY, racer.z ?? 0)) {
        if (targetGate.timeBonusSec) racer.lapStartTime -= targetGate.timeBonusSec;
        if (racer.nextGate === 0) {
          if (!racer.startedLap) {
            racer.startedLap = true;
            racer.lapStartTime = elapsed;
            racer.passedHalf = false;
            racer.nextGate = 1 % gates.length;
          } else if (racer.passedHalf) {
            const lapSeconds = elapsed - racer.lapStartTime;
            const lapMs = Math.max(1, Math.round(lapSeconds * 1000));
            racer.lapTimes.push(lapMs);
            racer.lastLapMs = lapMs;
            racer.bestLapMs = racer.bestLapMs == null ? lapMs : Math.min(racer.bestLapMs, lapMs);
            racer.lapStartTime = elapsed;
            racer.passedHalf = false;
            racer.lap += 1;
            racer.nextGate = 1 % gates.length;

            if (racer.lap >= totalLaps) {
              racer.finished = true;
              racer.finishTime = elapsed;
              racer.progress = totalLaps * this.length;
            }
          }
        } else {
          racer.nextGate = (racer.nextGate + 1) % gates.length;
          if (racer.nextGate === 0 || racer.nextGate > Math.floor(gates.length * 0.5)) {
            racer.passedHalf = true;
          }
        }
      }

      if (!racer.finished) {
        // Avoid lap-seam jump when crossing Gate 0 slightly before s=0
        const effectiveS = racer.nextGate === 1 && racer.s > this.length * 0.75 ? 0 : racer.s;
        racer.progress = racer.startedLap ? racer.lap * this.length + effectiveS : racer.s - this.length;
      }
    }

    return {
      s: racer.s,
      progress: racer.progress,
      lap: racer.lap,
      startedLap: racer.startedLap,
      passedHalf: racer.passedHalf,
      finished: racer.finished,
      finishTime: racer.finishTime,
      lapStartTime: racer.lapStartTime,
      bestLapMs: racer.bestLapMs,
      lastLapMs: racer.lastLapMs,
      lapTimesCount: racer.lapTimes.length,
    };
  }
}

export function createVoxelWorldQuery(track: Track, options?: VoxelizeOptions): VoxelWorldQuery {
  const grid = voxelizeTrack(track, options);
  return new VoxelWorldQuery(track, grid);
}
