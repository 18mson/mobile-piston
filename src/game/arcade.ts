import { POWERUP_ORDER } from './data/powerups';
import { asWorldQuery } from './world/splineWorldQuery';
import type { WorldLike } from './world/worldQuery';
import type {
  ArcadeFxEvent,
  ArcadeMine,
  ArcadePickup,
  ArcadeProjectile,
  PlayerInput,
  PowerUpId,
  RacerState,
} from './types';
import { clamp } from './utils';

export const ARCADE_MAX_HP = 100;
export const ARCADE_MAX_SLOTS = 3;
const PICKUP_RESPAWN_SEC = 0.25;
const PICKUP_RADIUS = 20;
const PROJECTILE_SPEED = 460;
const PROJECTILE_HIT_RADIUS = 17;
const MINE_HIT_RADIUS = 18;
const BARGE_RADIUS = 125;

export interface ArcadeSimState {
  pickups: ArcadePickup[];
  projectiles: ArcadeProjectile[];
  mines: ArcadeMine[];
  fxQueue: ArcadeFxEvent[];
  nextId: number;
}

export function createArcadeState(trackOrWorld: WorldLike): ArcadeSimState {
  return {
    pickups: generateTrackPickups(trackOrWorld),
    projectiles: [],
    mines: [],
    fxQueue: [],
    nextId: 1,
  };
}

export function initArcadeRacers(racers: RacerState[]): void {
  for (const r of racers) {
    r.hp = ARCADE_MAX_HP;
    r.maxHp = ARCADE_MAX_HP;
    r.nitro = 0;
    r.wreckTimer = 0;
    r.powerUps = [];
    r.activeSlot = 0;
    r.shieldTimer = 0;
    r.stunTimer = 0;
    r.arcadeBoostTimer = 0;
  }
}

export function generateTrackPickups(trackOrWorld: WorldLike): ArcadePickup[] {
  const world = asWorldQuery(trackOrWorld);
  const pickups: ArcadePickup[] = [];
  const totalDist = world.sprint ? (world.finishS ?? world.length) : world.length;
  const rows = world.sprint ? 7 : 5;
  const laneOffsets = [-world.width * 0.28, 0, world.width * 0.28];
  let id = 1;

  for (let row = 0; row < rows; row += 1) {
    const frac = 0.09 + (row / Math.max(1, rows - 1)) * 0.81;
    const s = totalDist * frac;
    for (let lane = 0; lane < laneOffsets.length; lane += 1) {
      const pt = world.pointAtDistance(s, laneOffsets[lane]);
      const powerUp = POWERUP_ORDER[(row * 3 + lane) % POWERUP_ORDER.length];
      pickups.push({
        id: id++,
        x: pt.x,
        y: pt.y,
        s,
        powerUp,
        cooldown: 0,
      });
    }
  }
  return pickups;
}

function nextPowerUpForPickup(pickup: ArcadePickup, racer: RacerState, tickSeed: number): PowerUpId {
  const hp = racer.hp ?? ARCADE_MAX_HP;
  if (hp <= 45 && (tickSeed + pickup.id) % 3 === 0) return 'repair';
  return POWERUP_ORDER[(pickup.id + tickSeed) % POWERUP_ORDER.length];
}

function applyArcadeDamage(
  state: ArcadeSimState,
  target: RacerState,
  damage: number,
  impulseX: number,
  impulseY: number,
  stunSec: number,
): void {
  if (target.finished || (target.wreckTimer ?? 0) > 0) return;
  if ((target.shieldTimer ?? 0) > 0) {
    target.shieldTimer = 0;
    state.fxQueue.push({ kind: 'shield_block', x: target.x, y: target.y, racerId: target.id });
    return;
  }
  target.hp = Math.max(0, (target.hp ?? ARCADE_MAX_HP) - damage);
  target.vx += impulseX;
  target.vy += impulseY;
  target.stunTimer = Math.max(target.stunTimer ?? 0, stunSec);
  target.impact = 1;
  if (target.hp <= 0) {
    target.wreckTimer = 1.8;
    target.shieldTimer = 0;
    state.fxQueue.push({ kind: 'wreck', x: target.x, y: target.y, racerId: target.id });
  }
}

function findShuntTarget(owner: RacerState, racers: RacerState[]): RacerState | null {
  const cosA = Math.cos(owner.angle);
  const sinA = Math.sin(owner.angle);
  let best: RacerState | null = null;
  let bestScore = Infinity;

  for (const other of racers) {
    if (other.id === owner.id || other.finished || (other.wreckTimer ?? 0) > 0) continue;
    const dx = other.x - owner.x;
    const dy = other.y - owner.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1 || dist > 380) continue;
    const forwardDot = (dx * cosA + dy * sinA) / dist;
    if (forwardDot < 0.25) continue;
    const score = dist * (1.4 - forwardDot);
    if (score < bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best;
}

function fireSelectedPowerUp(
  state: ArcadeSimState,
  racer: RacerState,
  racers: RacerState[],
  world: ReturnType<typeof asWorldQuery>,
): void {
  const slots = racer.powerUps;
  if (!slots || slots.length === 0) return;
  const idx = clamp(racer.activeSlot ?? 0, 0, slots.length - 1);
  const powerUp = slots.splice(idx, 1)[0];
  racer.activeSlot = slots.length === 0 ? 0 : Math.min(idx, slots.length - 1);

  switch (powerUp) {
    case 'nitro': {
      racer.arcadeBoostTimer = 2.1;
      state.fxQueue.push({ kind: 'nitro', x: racer.x, y: racer.y, racerId: racer.id });
      break;
    }
    case 'shield': {
      racer.shieldTimer = 5.5;
      state.fxQueue.push({ kind: 'shield', x: racer.x, y: racer.y, racerId: racer.id });
      break;
    }
    case 'repair': {
      const maxHp = racer.maxHp ?? ARCADE_MAX_HP;
      racer.hp = Math.min(maxHp, (racer.hp ?? maxHp) + 55);
      racer.stunTimer = 0;
      racer.recovery = 0;
      state.fxQueue.push({ kind: 'repair', x: racer.x, y: racer.y, racerId: racer.id });
      break;
    }
    case 'barge': {
      state.fxQueue.push({ kind: 'barge', x: racer.x, y: racer.y, racerId: racer.id });
      world.onExplosion?.(racer.x, racer.y, racer.z ?? 0, 18, 1.5);
      for (const other of racers) {
        if (other.id === racer.id || other.finished || (other.wreckTimer ?? 0) > 0) continue;
        const dx = other.x - racer.x;
        const dy = other.y - racer.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.01 && dist <= BARGE_RADIUS) {
          const force = 135 * (1 - dist / (BARGE_RADIUS * 1.4));
          applyArcadeDamage(state, other, 30, (dx / dist) * force, (dy / dist) * force, 1.1);
        }
      }
      break;
    }
    case 'mine': {
      const mx = racer.x - Math.cos(racer.angle) * 16;
      const my = racer.y - Math.sin(racer.angle) * 16;
      state.mines.push({
        id: state.nextId++,
        ownerId: racer.id,
        x: mx,
        y: my,
        life: 14,
      });
      state.fxQueue.push({ kind: 'mine_drop', x: mx, y: my, racerId: racer.id });
      break;
    }
    case 'shunt': {
      const target = findShuntTarget(racer, racers);
      const sx = racer.x + Math.cos(racer.angle) * 14;
      const sy = racer.y + Math.sin(racer.angle) * 14;
      state.projectiles.push({
        id: state.nextId++,
        ownerId: racer.id,
        targetId: target?.id ?? null,
        x: sx,
        y: sy,
        vx: Math.cos(racer.angle) * PROJECTILE_SPEED,
        vy: Math.sin(racer.angle) * PROJECTILE_SPEED,
        angle: racer.angle,
        life: 3.2,
      });
      state.fxQueue.push({ kind: 'shunt_fire', x: sx, y: sy, racerId: racer.id });
      break;
    }
  }
}

export function stepArcade(
  state: ArcadeSimState,
  racers: RacerState[],
  inputs: Map<string, PlayerInput>,
  trackOrWorld: WorldLike,
  dt: number,
  tick: number,
): void {
  const world = asWorldQuery(trackOrWorld);
  // 1. Update racer timers & handle wreck respawn
  for (const r of racers) {
    if ((r.shieldTimer ?? 0) > 0) r.shieldTimer = Math.max(0, (r.shieldTimer ?? 0) - dt);
    if ((r.stunTimer ?? 0) > 0) r.stunTimer = Math.max(0, (r.stunTimer ?? 0) - dt);
    if ((r.arcadeBoostTimer ?? 0) > 0) r.arcadeBoostTimer = Math.max(0, (r.arcadeBoostTimer ?? 0) - dt);

    if ((r.wreckTimer ?? 0) > 0) {
      r.wreckTimer = Math.max(0, (r.wreckTimer ?? 0) - dt);
      if (r.wreckTimer === 0) {
        const hit = world.nearestRoadPoint(r.x, r.y);
        r.x = hit.x;
        r.y = hit.y;
        r.angle = Math.atan2(hit.ty, hit.tx);
        r.vx = Math.cos(r.angle) * 45;
        r.vy = Math.sin(r.angle) * 45;
        r.hp = r.maxHp ?? ARCADE_MAX_HP;
        r.stunTimer = 0;
        r.recovery = 0;
        r.shieldTimer = 2.0;
        state.fxQueue.push({ kind: 'repair', x: r.x, y: r.y, racerId: r.id });
      }
      continue;
    }

    const input = inputs.get(r.id);
    if (!input || r.finished) continue;
    const slots = r.powerUps ?? (r.powerUps = []);
    if (input.cyclePowerUp && slots.length > 1) {
      r.activeSlot = ((r.activeSlot ?? 0) + 1) % slots.length;
    }
    if (input.firePowerUp && slots.length > 0) {
      fireSelectedPowerUp(state, r, racers, world);
    }
  }

  // 2. Pickup cooldowns & collection
  for (const p of state.pickups) {
    if (p.cooldown > 0) {
      p.cooldown = Math.max(0, p.cooldown - dt);
      continue;
    }
    for (const r of racers) {
      if (r.finished || (r.wreckTimer ?? 0) > 0) continue;
      const slots = r.powerUps ?? (r.powerUps = []);
      if (slots.length >= ARCADE_MAX_SLOTS) continue;
      if (Math.hypot(r.x - p.x, r.y - p.y) <= PICKUP_RADIUS) {
        slots.push(p.powerUp);
        p.cooldown = PICKUP_RESPAWN_SEC;
        p.powerUp = nextPowerUpForPickup(p, r, tick);
        state.fxQueue.push({ kind: 'pickup', x: p.x, y: p.y, racerId: r.id });
        break;
      }
    }
  }

  // 3. Step homing Shunt projectiles
  const remainingProjectiles: ArcadeProjectile[] = [];
  for (const proj of state.projectiles) {
    proj.life -= dt;
    if (proj.life <= 0) {
      state.fxQueue.push({ kind: 'explosion', x: proj.x, y: proj.y });
      continue;
    }
    if (proj.targetId) {
      const target = racers.find((r) => r.id === proj.targetId);
      if (target && !target.finished && (target.wreckTimer ?? 0) <= 0) {
        const desired = Math.atan2(target.y - proj.y, target.x - proj.x);
        let diff = desired - proj.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        proj.angle += clamp(diff, -4.5 * dt, 4.5 * dt);
        proj.vx = Math.cos(proj.angle) * PROJECTILE_SPEED;
        proj.vy = Math.sin(proj.angle) * PROJECTILE_SPEED;
      }
    }
    proj.x += proj.vx * dt;
    proj.y += proj.vy * dt;

    let hitRacer: RacerState | null = null;
    for (const r of racers) {
      if (r.id === proj.ownerId || r.finished || (r.wreckTimer ?? 0) > 0) continue;
      if (Math.hypot(r.x - proj.x, r.y - proj.y) <= PROJECTILE_HIT_RADIUS) {
        hitRacer = r;
        break;
      }
    }
    if (hitRacer) {
      state.fxQueue.push({ kind: 'explosion', x: proj.x, y: proj.y, racerId: hitRacer.id });
      world.onExplosion?.(proj.x, proj.y, hitRacer.z ?? 0, 14, 1.5);
      applyArcadeDamage(
        state,
        hitRacer,
        40,
        Math.cos(proj.angle) * 95,
        Math.sin(proj.angle) * 95,
        1.2,
      );
      continue;
    }

    if (world.isProjectileBlocked(proj.x, proj.y, 0)) {
      state.fxQueue.push({ kind: 'explosion', x: proj.x, y: proj.y });
      world.onExplosion?.(proj.x, proj.y, 0, 12, 1.5);
      continue;
    }
    remainingProjectiles.push(proj);
  }
  state.projectiles = remainingProjectiles;

  // 4. Step Mines
  const remainingMines: ArcadeMine[] = [];
  for (const mine of state.mines) {
    mine.life -= dt;
    if (mine.life <= 0) continue;
    const ownerSafe = mine.life > 13.3;
    let triggeredBy: RacerState | null = null;
    for (const r of racers) {
      if (r.finished || (r.wreckTimer ?? 0) > 0) continue;
      if (ownerSafe && r.id === mine.ownerId) continue;
      if (Math.hypot(r.x - mine.x, r.y - mine.y) <= MINE_HIT_RADIUS) {
        triggeredBy = r;
        break;
      }
    }
    if (triggeredBy) {
      state.fxQueue.push({ kind: 'explosion', x: mine.x, y: mine.y, racerId: triggeredBy.id });
      world.onExplosion?.(mine.x, mine.y, triggeredBy.z ?? 0, 16, 2.0);
      applyArcadeDamage(
        state,
        triggeredBy,
        45,
        -triggeredBy.vx * 0.35,
        -triggeredBy.vy * 0.35,
        1.3,
      );
      continue;
    }
    remainingMines.push(mine);
  }
  state.mines = remainingMines;
}
