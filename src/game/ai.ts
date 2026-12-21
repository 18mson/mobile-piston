import type { PlayerInput, RacerState } from './types';
import { getCar } from './data/cars';
import { clamp, shortestAngle } from './utils';
import { lateralGripAt, maxSteerAngle } from './physics';
import { asWorldQuery } from './world/splineWorldQuery';
import type { WorldLike, WorldQuery } from './world/worldQuery';

const AI_WHEELBASE = 14.5;
const AI_BRAKE_DECEL = 300;

/** Fastest speed the AI will carry through the next stretch of road, given the car's real grip limit. */
function gripLimitedSpeed(world: WorldQuery, s: number, spec: ReturnType<typeof getCar>, skill: number, speed: number, gripMul: number): number {
  const axleFactor = 0.5 + 0.5 * (spec.stats.rearGrip ?? 1);
  const grip = lateralGripAt(spec, spec.stats.topSpeed * 0.8) * axleFactor * gripMul * (0.78 + 0.16 * skill);
  const brakeDecel = AI_BRAKE_DECEL * (0.7 + 0.3 * gripMul);
  let limit = Infinity;
  for (let d = 0; d <= 240; d += 20) {
    const curve = Math.abs(world.curvatureAt(s + d, 56));
    if (curve < 1e-4) continue;
    const corner = Math.sqrt(grip / curve);
    // speed we may still have right now if we brake at AI_BRAKE_DECEL for d units
    limit = Math.min(limit, Math.sqrt(corner * corner + 2 * brakeDecel * d));
  }
  return Math.max(70, limit);
}

function playerProgress(racers: RacerState[], world: WorldQuery): number {
  let maxProgress = -Infinity;
  for (const racer of racers) {
    if (racer.isHuman ?? racer.isPlayer) {
      const p = racer.lap * world.length + racer.s;
      if (p > maxProgress) maxProgress = p;
    }
  }
  return maxProgress === -Infinity ? 0 : maxProgress;
}

export function computeAiInput(
  racer: RacerState,
  racers: RacerState[],
  trackOrWorld: WorldLike,
  time: number,
): PlayerInput {
  const world = asWorldQuery(trackOrWorld);
  const spec = getCar(racer.carId);
  const speed = Math.hypot(racer.vx, racer.vy);

  // Sprint tracks: once past the finish line the car follows the road centre and brakes to a stop in the run-out
  if (world.sprint && (racer.finished || racer.s > (world.finishS ?? Number.POSITIVE_INFINITY))) {
    const rollTarget = world.pointAtDistance(racer.s + 70, 0);
    const rollAngle = shortestAngle(racer.angle, Math.atan2(rollTarget.y - racer.y, rollTarget.x - racer.x));
    const rollSteer = clamp(rollAngle / Math.max(0.05, maxSteerAngle(spec, speed)), -1, 1);
    return { steer: rollSteer, brake: speed > 14, nitro: false, pause: false, gas: false };
  }
  if (racer.finished) return { steer: 0, brake: false, nitro: false, pause: false };

  const curvature = world.curvatureAt(racer.s + 26, 96);
  const curvatureFar = world.curvatureAt(racer.s + 84, 110);
  const maxCurve = Math.max(Math.abs(curvature), Math.abs(curvatureFar) * 0.85);
  const skill = racer.skill;

  const leaderProgress = playerProgress(racers, world);
  const ownProgress = racer.lap * world.length + racer.s;
  const catchUp = clamp((leaderProgress - ownProgress) / 2200, -0.032, 0.032);
  const speedFactor = skill * (1 + catchUp);

  let targetSpeed = Math.min(spec.stats.topSpeed * speedFactor, gripLimitedSpeed(world, racer.s, spec, skill, speed, racer.gripMul ?? 1));
  if (world.hasSurfaces) {
    // ease off before dirt and puddles (the grip loss itself is already in racer.gripMul once we are on them)
    let worst = 0;
    for (let d = 0; d <= 150; d += 30) {
      const ahead = world.surfaceAtDistance(racer.s + d, 0);
      worst = Math.max(worst, ahead.dirt * 0.12, ahead.puddle * 0.2);
    }
    targetSpeed *= 1 - worst * (0.7 + 0.3 * (1 - skill));
  }
  targetSpeed = Math.max(68, targetSpeed);

  // Data parameter (V3.1): world-event tracks on M/L may carry a
  // lookahead scale derived from road width/profile; absent = legacy 1.
  const lookAhead = clamp(clamp(42 + speed * 0.55, 54, 142) * (world.track.aiLookaheadScale ?? 1), 30, 160);
  const maxLateralLane = (world.width / 2) * 0.62;
  let lateral = clamp(curvature * 2800, -maxLateralLane, maxLateralLane);
  let shouldTriggerOvertakeNitro = false;

  for (const other of racers) {
    if (other.id === racer.id || other.finished) continue;
    const dx = other.x - racer.x;
    const dy = other.y - racer.y;
    const forward = dx * Math.cos(racer.angle) + dy * Math.sin(racer.angle);
    const side = -dx * Math.sin(racer.angle) + dy * Math.cos(racer.angle);

    // Active overtaking: detect car or player ahead within 110 units
    if (forward > 0 && forward < 110 && Math.abs(side) < 38) {
      // Pick the open passing lane
      let passOffset = side >= 0 ? -36 : 36;
      // If passing on that side pushes outside the road, switch to the other side
      if (Math.abs(lateral + passOffset) > maxLateralLane) {
        passOffset = -passOffset;
      }
      lateral += passOffset;

      if (forward < 20 && Math.abs(side) < 13) {
        // Only brake lightly if directly behind their bumper
        targetSpeed = Math.min(targetSpeed, speed * 0.85);
      } else {
        // Keep throttle down to complete the pass
        targetSpeed = Math.max(targetSpeed, spec.stats.topSpeed * speedFactor);
        if (forward < 85 && maxCurve < 0.0035) {
          shouldTriggerOvertakeNitro = true;
        }
      }
    }
  }

  let steerLateral = clamp(lateral, -maxLateralLane, maxLateralLane);
  if (world.avoidObstacles) {
    steerLateral = world.avoidObstacles(racer, racer.s, steerLateral, maxLateralLane);
  }
  const target = world.pointAtDistance(racer.s + lookAhead, steerLateral);
  const desiredAngle = Math.atan2(target.y - racer.y, target.x - racer.x);
  const angleError = shortestAngle(racer.angle, desiredAngle);
  // pure pursuit: wheel angle needed to arc onto the target point, converted to a steering fraction
  const wheelAngle = Math.atan2(2 * AI_WHEELBASE * Math.sin(angleError), Math.max(30, Math.hypot(target.x - racer.x, target.y - racer.y)));
  let steer = clamp(wheelAngle / Math.max(0.05, maxSteerAngle(spec, speed)), -1, 1);

  if (Math.abs(angleError) > 1.2 && speed < 28) {
    steer = angleError > 0 ? 1 : -1;
  }

  const brake = speed > targetSpeed + 7;
  const regularNitro =
    racer.nitro > 26 &&
    maxCurve < 0.0032 &&
    speed > spec.stats.topSpeed * 0.72 &&
    Math.sin(time * 0.85 + racer.skill * 17) > -0.1;
  const nitro = (regularNitro || (shouldTriggerOvertakeNitro && racer.nitro > 20)) && !brake;

  const gas = !brake && speed < targetSpeed + 4;
  return { steer, brake, nitro, pause: false, gas };
}

export function computeAiPowerUpAction(racer: RacerState, racers: RacerState[]): boolean {
  const slots = racer.powerUps;
  if (!slots || slots.length === 0 || racer.finished || (racer.wreckTimer ?? 0) > 0) return false;
  const active = slots[Math.min(racer.activeSlot ?? 0, slots.length - 1)];
  const hp = racer.hp ?? 100;
  const cosA = Math.cos(racer.angle);
  const sinA = Math.sin(racer.angle);

  switch (active) {
    case 'repair':
      return hp <= 65;
    case 'shield':
      return hp <= 80 || (racer.shieldTimer ?? 0) <= 0;
    case 'nitro':
      return !racer.nitroActive && Math.hypot(racer.vx, racer.vy) > 45;
    case 'barge':
      return racers.some((o) => o.id !== racer.id && !o.finished && Math.hypot(o.x - racer.x, o.y - racer.y) <= 58);
    case 'shunt':
      return racers.some((o) => {
        if (o.id === racer.id || o.finished || (o.wreckTimer ?? 0) > 0) return false;
        const dx = o.x - racer.x;
        const dy = o.y - racer.y;
        const dist = Math.hypot(dx, dy);
        return dist > 10 && dist <= 320 && (dx * cosA + dy * sinA) / dist > 0.45;
      });
    case 'mine':
      return racers.some((o) => {
        if (o.id === racer.id || o.finished) return false;
        const dx = o.x - racer.x;
        const dy = o.y - racer.y;
        const dist = Math.hypot(dx, dy);
        return dist > 10 && dist <= 130 && (dx * cosA + dy * sinA) / dist < -0.35;
      });
  }
}
