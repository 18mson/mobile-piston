import type { CarCollision, CarId, CarSpec, PlayerInput, RacerState } from './types';
import { getTire, tireGripMultiplier, type TireSpec } from './data/tires';
import { getCar } from './data/cars';
import { clamp } from './utils';
import { asWorldQuery } from './world/splineWorldQuery';
import type { WorldLike, WorldQuery } from './world/worldQuery';

export const CAR_RADIUS = 7.6;

export function getCarCollision(carId: CarId): CarCollision {
  return getCar(carId).collision ?? { radius: CAR_RADIUS, axleOffset: 5.2, circleRadius: 6.6 };
}

function applyTrackPenalty(racer: RacerState, world: WorldQuery, spec: CarSpec, dt: number): void {
  const carRadius = spec.collision?.radius ?? CAR_RADIUS;
  const z = racer.z ?? 0;
  const boundary = world.queryBoundary(racer.x, racer.y, z, carRadius);

  for (const contact of boundary.contacts) {
    racer.x = contact.clampedX;
    racer.y = contact.clampedY;
    const outwardSpeed = racer.vx * contact.normalX + racer.vy * contact.normalY;
    if (outwardSpeed > 0) {
      racer.vx -= contact.normalX * outwardSpeed * contact.restitution;
      racer.vy -= contact.normalY * outwardSpeed * contact.restitution;
      if (contact.tangentDamping !== 1) {
        racer.vx *= contact.tangentDamping;
        racer.vy *= contact.tangentDamping;
      }
      racer.impact = Math.max(racer.impact, Math.min(1, outwardSpeed / 90));
      racer.impactKind = 'wall';
      if (outwardSpeed >= 65) {
        world.onWallImpact?.(
          contact.clampedX + contact.normalX * carRadius,
          contact.clampedY + contact.normalY * carRadius,
          z,
          outwardSpeed,
        );
      }
    }
  }

  if (boundary.contacts.length === 0 && boundary.shoulderSlowdown > 0) {
    racer.vx *= 1 - 0.9 * dt * boundary.shoulderSlowdown;
    racer.vy *= 1 - 0.9 * dt * boundary.shoulderSlowdown;
  }

  if (world.resolveProps) {
    const propHit = world.resolveProps(racer.x, racer.y, z, racer.vx, racer.vy, carRadius);
    if (propHit) {
      racer.x = propHit.x;
      racer.y = propHit.y;
      racer.vx = propHit.vx;
      racer.vy = propHit.vy;
      if (propHit.impact > 0) {
        racer.impact = Math.max(racer.impact, propHit.impact);
        if (propHit.impactKind) racer.impactKind = propHit.impactKind;
      }
    }
  }

  racer.s = boundary.hit.s;
}

// ---------------------------------------------------------------------------
// Vehicle dynamics (semi-realistic, Circuit Superstars-style)
//
// Bicycle model with a yaw-rate state, per-axle tire slip angles and a tire
// force curve that has a PEAK and then falls off:
//   - turn too hard / too fast without braking  -> front or rear tires pass the peak
//     and the car slides (drift) or rotates (spin-out)
//   - lift off / brake  -> weight moves to the front: sharper turn-in, rear gets lighter
//   - throttle in a corner -> rear tires lose lateral grip (power oversteer)
//   - braking early keeps speed below the grip limit -> clean, fast corner
// ---------------------------------------------------------------------------
const LF = 7; // CG -> front axle (world units)
const LR = 7.5; // CG -> rear axle
const YAW_INERTIA = 58; // per unit mass
const GRIP_SCALE = 25; // lateral accel (units/s^2) per point of the car's `grip` stat
const SLIP_PEAK = 0.13; // tire slip angle (rad) at which lateral force peaks
const SLIDE_FORCE = 0.86; // fraction of peak force that remains when fully sliding
const SPIN_ANGLE = 0.95; // body slip angle (rad) beyond which the car is "spinning out"
const PHYSICS_SUBSTEPS = 2;

// Mistake penalty ("recovery"): leaving the asphalt, hitting a wall or taking a hard bump leaves a lingering
// slowdown that fades out over a few tenths of a second. Per-car strength via CarStats.recoverPenalty / recoverTime,
// so fast high-grip cars (rarely in trouble, strong exits) pay more for the few mistakes they make.
const DEFAULT_RECOVER_PENALTY = 0.15; // fraction of acceleration lost at recovery = 1
const DEFAULT_RECOVER_TIME = 0.6; // seconds for recovery to fade from 1 to 0
const RECOVER_TOPSPEED_SHARE = 0.25; // top speed loses this fraction of the acceleration loss
const GRAVITY_WU = 140; // vertical gravity in world units / sec^2

/** Max front-wheel steering angle (rad). Shrinks with speed like real steering. */
export function maxSteerAngle(spec: CarSpec, speed: number): number {
  const base = 0.62 * (spec.stats.steerRate / 2.7);
  return base / (1 + Math.pow(speed / 95, 1.6));
}

/** Lateral acceleration (units/s^2) the car can sustain at a given speed with fresh tires. */
export function lateralGripAt(spec: CarSpec, speed: number): number {
  const r = clamp(speed / spec.stats.topSpeed, 0, 1.3);
  return spec.stats.grip * GRIP_SCALE * (1 + 0.22 * r * r);
}

/** Tire force curve: rises to a peak at SLIP_PEAK, then drops to sliding friction. */
function tireCurve(slip: number): number {
  const x = Math.abs(slip) / SLIP_PEAK;
  if (x <= 1) return 2 * x - x * x;
  return Math.max(SLIDE_FORCE, 1 - ((x - 1) * (1 - SLIDE_FORCE)) / 1.4);
}

/** Conditions that change how the tyres grip: how wet the road is and which tyre the car wears. */
export interface PhysicsEnv {
  wetness: number;
  tire: TireSpec;
}

export function stepRacer(
  racer: RacerState,
  spec: CarSpec,
  trackOrWorld: WorldLike,
  input: PlayerInput,
  dt: number,
  env?: PhysicsEnv,
): RacerState {
  const world = asWorldQuery(trackOrWorld);
  const tire = env?.tire ?? getTire(racer.tire);
  const wetness = clamp(env?.wetness ?? 0, 0, 1);
  const wetFactor = 1 - tire.wetLoss * wetness;
  const gripMul = tireGripMultiplier(tire, wetness);
  const speed = Math.hypot(racer.vx, racer.vy);
  const speedRatio = clamp(speed / spec.stats.topSpeed, 0, 1.2);

  const hitBefore = world.nearestRoadPoint(racer.x, racer.y, racer.z);
  const offroadRatio = clamp((hitBefore.distance - (world.width / 2 - 2)) / (CAR_RADIUS * 2.2), 0, 1);
  racer.offroad = offroadRatio > 0.15;

  const prevZ = racer.z ?? 0;
  const prevVz = racer.vz ?? 0;
  const wasAirborne = Boolean(racer.airborne);

  // Special road surfaces (dirt sections, puddles) + voxel material overrides (ice, sand, boost)
  const surf = world.surfaceAt(racer.x, racer.y, wetness, hitBefore, prevZ);
  const dirtK = surf.dirt;
  const puddleK = surf.puddle;
  racer.surface = puddleK > 0.3 ? 'puddle' : dirtK > 0.3 ? 'dirt' : null;
  const dirtPenalty = clamp(tire.offroadPenalty, 0.45, 1.25);
  const dirtMud = 1 + wetness * 0.65;
  const dirtGrip = 1 - dirtK * 0.27 * dirtPenalty * dirtMud;
  const wetRelative = tire.wetLoss / 0.3; // standard tyre = 1
  const aquaplane = 0.8 + 0.4 * clamp(speedRatio, 0, 1); // faster = floats more
  const puddleGrip = 1 - puddleK * 0.34 * (0.35 + 0.65 * wetRelative) * aquaplane;
  const matGrip = surf.materialGrip ?? 1;
  const matDrag = surf.materialDrag ?? 0;
  const gripMulEff = gripMul * dirtGrip * puddleGrip * matGrip;
  racer.gripMul = gripMulEff;

  // Lingering mistake penalty: held while tyres are on dirt / grass (scaled by speed and the tyre's off-road grip),
  // then fades out over the car's recoverTime. Walls and car bumps raise it too (see below / resolvePairCollision).
  const recoverPenalty = spec.stats.recoverPenalty ?? DEFAULT_RECOVER_PENALTY;
  const recoverTime = Math.max(0.1, spec.stats.recoverTime ?? DEFAULT_RECOVER_TIME);
  let recovery = racer.recovery ?? 0;
  if (offroadRatio > 0.15 || dirtK > 0.3) {
    const hold = clamp((0.5 + 0.5 * clamp(speedRatio, 0, 1)) * clamp(tire.offroadPenalty, 0.45, 1.25), 0, 1);
    recovery = Math.max(recovery, hold);
  } else {
    recovery = Math.max(0, recovery - dt / recoverTime);
  }
  const recoveryLoss = recovery * recoverPenalty;
  const wrecked = (racer.wreckTimer ?? 0) > 0;
  const arcadeBoost = (racer.arcadeBoostTimer ?? 0) > 0;
  const stunned = (racer.stunTimer ?? 0) > 0;
  const wantNitro = !wrecked && input.nitro && racer.nitro > 0.5 && !racer.finished;

  racer.nitroActive = wantNitro || arcadeBoost;
  if (wantNitro) {
    racer.nitro = Math.max(0, racer.nitro - 34 * dt);
  }

  let topSpeed = (spec.stats.topSpeed + (wantNitro ? spec.stats.nitroBoost : 0) + (arcadeBoost ? 85 : 0)) * tire.topSpeed * (1 - recoveryLoss * RECOVER_TOPSPEED_SHARE);
  let acceleration = spec.stats.acceleration + (wantNitro ? spec.stats.nitroAcceleration : 0) + (arcadeBoost ? 140 : 0);
  if (stunned) {
    topSpeed *= 0.65;
    acceleration *= 0.55;
  }

  const isBraking = wrecked || Boolean(input.brake && !racer.finished);
  const isCoasting = !wrecked && input.gas === false && !isBraking && !racer.finished;
  const onThrottle = !wrecked && !isBraking && !isCoasting && !racer.finished;
  const brakeWhileThrottle = !wrecked && isBraking && input.gas !== false;

  // 1. Car-local velocity (forward / lateral) in the current heading
  const cosA0 = Math.cos(racer.angle);
  const sinA0 = Math.sin(racer.angle);
  let forward = racer.vx * cosA0 + racer.vy * sinA0;
  let lateral = -racer.vx * sinA0 + racer.vy * cosA0;
  let yaw = racer.yawRate ?? 0;
  const forwardBefore = forward;

  // 2. Longitudinal: engine / brake / coast / drag (progressive slowdown as more tires touch dirt)
  // wheelspin on a wet road costs a little traction; the right tyre also copes better off the asphalt
  const engineFactor =
    (1 - offroadRatio * 0.22 * tire.offroadPenalty) *
    (0.8 + 0.2 * wetFactor) *
    (1 - dirtK * 0.1 * dirtPenalty) *
    (1 - puddleK * 0.14) *
    (1 - recoveryLoss);
  const speedFraction = clamp(forward / topSpeed, 0, 1);
  const powerCurve = Math.max(0.18, 1.0 - Math.pow(speedFraction, 1.3));
  const effectiveAcceleration = acceleration * powerCurve * engineFactor;

  if (wasAirborne) {
    // Preserve horizontal momentum while airborne; tires have negligible bite
  } else if (isBraking) {
    if (forward > 0) {
      // Progressive braking: gentler deceleration when gas is still held (trail-braking)
      const brakeDecel = (brakeWhileThrottle ? 135 : 210) * (0.55 + 0.45 * gripMul);
      const minFloor = brakeWhileThrottle ? 18 : 0;
      forward = Math.max(minFloor, forward - brakeDecel * dt);
    } else if (!brakeWhileThrottle) {
      forward = Math.max(-56, forward - 140 * dt);
    }
  } else if (isCoasting) {
    forward *= 1 - 0.14 * dt;
  } else if (!racer.finished) {
    if (forward < topSpeed) {
      forward += effectiveAcceleration * dt;
      if (forward > topSpeed) forward = topSpeed;
    } else {
      forward *= 1 - 0.75 * dt;
    }
  }
  const drag =
    0.05 +
    (wasAirborne ? 0 : offroadRatio * 0.95 * tire.offroadPenalty + dirtK * 0.28 * dirtPenalty + puddleK * 0.65 * (0.4 + 0.6 * wetRelative) + matDrag);
  forward *= 1 - drag * dt;

  // 3. Weight transfer (smoothed longitudinal acceleration). Braking / lift-off -> front is loaded.
  const longAccel = (forward - forwardBefore) / dt;
  const smoothedAccel = (racer.longAccel ?? 0) + (longAccel - (racer.longAccel ?? 0)) * Math.min(1, dt * 7);
  racer.longAccel = smoothedAccel;
  const liftOff = isCoasting ? 0.03 : 0;
  const loadShift = clamp(-smoothedAccel / 2800, -0.06, 0.1) + liftOff; // + = more on the front

  // 4. Per-axle lateral grip budget
  const gripBudget =
    (wasAirborne ? 0.05 : 1) *
    lateralGripAt(spec, speed) *
    (1 - offroadRatio * 0.32 * tire.offroadPenalty) *
    gripMulEff;
  const throttleLoss = onThrottle ? (0.07 + 0.11 * clamp(speedRatio, 0, 1)) * (wantNitro ? 1.25 : 1) : 0;
  const brakeLoss = isBraking ? 0.04 : 0;
  const frontCap = gripBudget * (0.5 + loadShift);
  const rearCap = gripBudget * (0.5 - loadShift) * (1 - throttleLoss - brakeLoss) * (spec.stats.rearGrip ?? 1);

  // 5. Steering angle (+ automatic counter-steer so a slide is catchable on a keyboard)
  const steerInput = clamp(input.steer, -1, 1);
  const refSpeed = Math.max(Math.abs(forward), 30);
  const bodySlip = Math.atan2(lateral, refSpeed);
  const spinning = Math.abs(bodySlip) > SPIN_ANGLE && speed > 28;
  const authority = spinning ? 0.35 : 1;
  let delta = steerInput * maxSteerAngle(spec, speed) * authority;
  let assist = 0;
  if (!spinning && speed > 40 && !racer.finished) {
    const dead = 0.10;
    const excess = Math.abs(bodySlip) - dead;
    const assistGain = spec.stats.slideAssist ?? 1;
    if (excess > 0) assist = Math.sign(bodySlip) * Math.min(0.42 * assistGain, excess * 1.4 * assistGain);
  }
  delta = clamp(delta + assist, -0.7, 0.7);
  racer.steer = clamp(steerInput * 0.55 + assist / 0.4, -1, 1);

  // 6. Lateral + yaw dynamics (sub-stepped; stiff tire model)
  const h = dt / PHYSICS_SUBSTEPS;
  const tanD = Math.tan(delta);
  const sinD = Math.sin(delta);
  const cosD = Math.cos(delta);
  let angle = racer.angle;
  let frontSlip = 0;
  let rearSlip = 0;
  for (let i = 0; i < PHYSICS_SUBSTEPS; i += 1) {
    const ref = Math.max(Math.abs(forward), 30);
    const slipVelFront = lateral + yaw * LF - forward * tanD;
    const slipVelRear = lateral - yaw * LR;
    frontSlip = Math.atan2(slipVelFront, ref);
    rearSlip = Math.atan2(slipVelRear, ref);
    const forceFront = -Math.sign(slipVelFront) * frontCap * tireCurve(frontSlip);
    const forceRear = -Math.sign(slipVelRear) * rearCap * tireCurve(rearSlip);

    const latAccel = forceFront * cosD + forceRear - yaw * forward;
    const yawAccel = (LF * forceFront * cosD - LR * forceRear) / YAW_INERTIA;
    const fwdCoupling = yaw * lateral - forceFront * sinD;

    lateral += latAccel * h;
    yaw += yawAccel * h;
    forward += fwdCoupling * h;
    angle += yaw * h;
  }
  // low-speed stabiliser so the car doesn't pirouette forever once it has nearly stopped
  if (speed < 50) {
    yaw *= Math.exp(-3.2 * (1 - speed / 50) * dt);
  }
  if (offroadRatio > 0) lateral *= Math.exp(-0.9 * offroadRatio * dt);

  // 7. Sliding scrubs speed (tires pushing sideways instead of gripping)
  const frontSat = Math.max(0, Math.abs(frontSlip) / SLIP_PEAK - 1);
  const rearSat = Math.max(0, Math.abs(rearSlip) / SLIP_PEAK - 1);
  const sat = clamp(Math.max(frontSat, rearSat), 0, 2.5);
  if (sat > 0 && forward > 0) {
    forward = Math.max(0, forward - gripBudget * 0.26 * Math.min(1, sat) * dt - sat * 18 * dt);
  }

  // drift flag (skid marks / smoke / tyre audio / nitro reward only while it is still a controlled slide)
  const sliding = !wasAirborne && Math.max(Math.abs(frontSlip), Math.abs(rearSlip)) > SLIP_PEAK * 1.12;
  racer.drifting = Boolean(sliding && speed > 40 && !racer.finished);
  if (racer.drifting && !spinning && speed > 48) {
    racer.nitro = Math.min(100, racer.nitro + 9.5 * (spec.stats.driftBoost ?? 1) * dt);
  }

  const maxSpeed = topSpeed + 12;
  const total = Math.hypot(forward, lateral);
  if (total > maxSpeed) {
    const scale = maxSpeed / total;
    forward *= scale;
    lateral *= scale;
  }

  racer.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
  racer.yawRate = yaw;
  racer.vx = Math.cos(racer.angle) * forward - Math.sin(racer.angle) * lateral;
  racer.vy = Math.sin(racer.angle) * forward + Math.cos(racer.angle) * lateral;

  racer.x += racer.vx * dt;
  racer.y += racer.vy * dt;

  const impactBeforeWall = racer.impact;
  applyTrackPenalty(racer, world, spec, dt);
  if (racer.impactKind === 'wall' && racer.impact > impactBeforeWall + 1e-6) {
    recovery = Math.max(recovery, clamp(0.4 + racer.impact * 0.6, 0, 1));
  }
  racer.recovery = recovery;

  // Vertical elevation, ramp launches, and landing impacts
  const groundAfter = world.groundHeightFor(racer.x, racer.y, prevZ);
  if (!wasAirborne) {
    if (groundAfter >= prevZ - 1.8) {
      racer.z = groundAfter;
      racer.vz = clamp((groundAfter - prevZ) / Math.max(1e-4, dt), -20, 120);
      racer.airborne = false;
    } else {
      const launchVz = prevVz - GRAVITY_WU * dt;
      racer.vz = launchVz;
      racer.z = prevZ + launchVz * dt;
      racer.airborne = true;
    }
  } else {
    const nextVz = prevVz - GRAVITY_WU * dt;
    const nextZ = prevZ + nextVz * dt;
    if (nextZ <= groundAfter) {
      const landingSpeed = -nextVz;
      racer.landingQuality = landingSpeed < 28 ? 'clean' : landingSpeed < 58 ? 'rough' : 'failed';
      if (nextVz < -22) {
        racer.impact = Math.max(racer.impact, clamp((-nextVz - 22) / 110, 0, 0.7));
      }
      if (racer.landingQuality === 'failed') {
        racer.recovery = Math.max(racer.recovery ?? 0, 0.45);
        racer.vx *= 0.78;
        racer.vy *= 0.78;
      }
      racer.z = groundAfter;
      racer.vz = 0;
      racer.airborne = false;
    } else {
      racer.z = nextZ;
      racer.vz = nextVz;
      racer.airborne = true;
    }
  }

  const pad = world.boostPads.find(
    (candidate) => Math.abs(candidate.distance - racer.s) < candidate.length && Math.abs(hitBefore.side - candidate.lateral) < 28,
  );
  if ((pad || surf.isBoost) && racer.padCooldown <= 0) {
    racer.nitro = Math.min(100, racer.nitro + 38);
    racer.padCooldown = 0.7;
  }
  racer.padCooldown = Math.max(0, racer.padCooldown - dt);
  racer.impact = Math.max(0, racer.impact - dt * 2.4);

  // Wrong way detection (based on where the nose points, but ignore spin-outs)
  const trackHeadingSample = world.sampleAtDistance(racer.s);
  const forwardX = trackHeadingSample.tx;
  const forwardY = trackHeadingSample.ty;
  const headingX = Math.cos(racer.angle);
  const headingY = Math.sin(racer.angle);
  const alignment = headingX * forwardX + headingY * forwardY;
  const travelAlignment = speed > 1 ? (racer.vx * forwardX + racer.vy * forwardY) / speed : 1;

  if (speed > 16 && alignment < -0.28 && travelAlignment < 0.2) {
    racer.wrongWayTime = (racer.wrongWayTime || 0) + dt;
    if (racer.wrongWayTime > 0.35) {
      racer.wrongWay = true;
    }
  } else {
    racer.wrongWayTime = Math.max(0, (racer.wrongWayTime || 0) - dt * 2.2);
    if (racer.wrongWayTime <= 0.08) {
      racer.wrongWay = false;
    }
  }

  return racer;
}

function findCarOverlap(
  ax: number,
  ay: number,
  aAngle: number,
  aCarId: CarId,
  bx: number,
  by: number,
  bAngle: number,
  bCarId: CarId,
): { maxOverlap: number; nx: number; ny: number } | null {
  const colA = getCarCollision(aCarId);
  const colB = getCarCollision(bCarId);
  const minCircleDist = colA.circleRadius + colB.circleRadius;
  const minCenterDist = colA.radius + colB.radius;

  const cdx = bx - ax;
  const cdy = by - ay;
  const cDist = Math.hypot(cdx, cdy);
  // Fast broadphase cull: if cars are farther than combined extents, they cannot collide
  if (cDist > colA.axleOffset + colB.axleOffset + minCircleDist + 2) return null;

  // Dual-circle capsule representation: front and rear collision centers sized per car
  const cosA = Math.cos(aAngle);
  const sinA = Math.sin(aAngle);
  const cosB = Math.cos(bAngle);
  const sinB = Math.sin(bAngle);

  const afx = ax + cosA * colA.axleOffset;
  const afy = ay + sinA * colA.axleOffset;
  const arx = ax - cosA * colA.axleOffset;
  const ary = ay - sinA * colA.axleOffset;

  const bfx = bx + cosB * colB.axleOffset;
  const bfy = by + sinB * colB.axleOffset;
  const brx = bx - cosB * colB.axleOffset;
  const bry = by - sinB * colB.axleOffset;

  let maxOverlap = 0;
  let nx = 0;
  let ny = 0;

  // Check all 4 front/rear circle pairings to prevent bumper/corner clipping
  const pairs: [number, number, number, number][] = [
    [afx, afy, bfx, bfy],
    [afx, afy, brx, bry],
    [arx, ary, bfx, bfy],
    [arx, ary, brx, bry],
  ];

  for (const [pax, pay, pbx, pby] of pairs) {
    const pdx = pbx - pax;
    const pdy = pby - pay;
    const pDist = Math.hypot(pdx, pdy);
    if (pDist < minCircleDist && pDist > 0.0001) {
      const overlap = minCircleDist - pDist;
      if (overlap > maxOverlap) {
        maxOverlap = overlap;
        nx = pdx / pDist;
        ny = pdy / pDist;
      }
    }
  }

  // Also ensure center-to-center distance maintains at least minCenterDist
  if (cDist < minCenterDist && cDist > 0.0001) {
    const centerOverlap = minCenterDist - cDist;
    if (centerOverlap > maxOverlap) {
      maxOverlap = centerOverlap;
      nx = cdx / cDist;
      ny = cdy / cDist;
    }
  }

  return maxOverlap > 0.0001 ? { maxOverlap, nx, ny } : null;
}

function resolvePairCollision(a: RacerState, b: RacerState, pushAOnly = false): void {
  if (a.finished || b.finished) return;
  const hit = findCarOverlap(a.x, a.y, a.angle, a.carId, b.x, b.y, b.angle, b.carId);
  if (!hit) return;

  const { maxOverlap, nx, ny } = hit;
  const massA = getCar(a.carId).stats.mass;
  const massB = getCar(b.carId).stats.mass;
  const totalMass = massA + massB;

  if (pushAOnly) {
    a.x -= nx * maxOverlap;
    a.y -= ny * maxOverlap;
  } else {
    a.x -= nx * maxOverlap * (massB / totalMass);
    a.y -= ny * maxOverlap * (massB / totalMass);
    b.x += nx * maxOverlap * (massA / totalMass);
    b.y += ny * maxOverlap * (massA / totalMass);
  }

  const relativeX = b.vx - a.vx;
  const relativeY = b.vy - a.vy;
  const approach = relativeX * nx + relativeY * ny;
  if (approach < 0) {
    const impulse = (-approach * 1.25) / totalMass;
    a.vx -= nx * impulse * massB;
    a.vy -= ny * impulse * massB;
    if (!pushAOnly) {
      b.vx += nx * impulse * massA;
      b.vy += ny * impulse * massA;
    }
    const strength = Math.min(1, Math.abs(approach) / 100);
    // Circuit Superstars collision slowdown: kinetic energy dissipation
    const slowdown = 1.0 - Math.min(0.42, strength * 0.36);
    a.vx *= slowdown;
    a.vy *= slowdown;
    a.impact = Math.max(a.impact, strength);
    a.impactKind = 'car';
    // hard bumps (not light brushes) leave a short lingering slowdown, see stepRacer
    const bump = clamp(((strength - 0.15) / 0.85) * 0.7, 0, 0.7);
    a.recovery = Math.max(a.recovery ?? 0, bump);
    if (!pushAOnly) {
      b.recovery = Math.max(b.recovery ?? 0, bump);
      b.vx *= slowdown;
      b.vy *= slowdown;
      b.impact = Math.max(b.impact, strength);
      b.impactKind = 'car';
    }
  }
}

export function resolveRacerCollisions(racers: RacerState[]): void {
  for (let i = 0; i < racers.length; i += 1) {
    for (let j = i + 1; j < racers.length; j += 1) {
      resolvePairCollision(racers[i], racers[j], false);
    }
  }
}

/** Resolves predicted local player collisions against remote racers without mutating remote state. */
export function resolveLocalAgainstRemotes(player: RacerState, racers: RacerState[]): void {
  for (const other of racers) {
    if (other.id === player.id) continue;
    resolvePairCollision(player, other, true);
  }
}

/** Pushes a rendered position out of overlap with other racers so visual smoothing never ghosts through cars. */
export function clampVisualCarOverlap(
  x: number,
  y: number,
  angle: number,
  carId: CarId,
  localId: string,
  racers: RacerState[],
): { x: number; y: number } {
  let rx = x;
  let ry = y;
  for (const other of racers) {
    if (other.id === localId || other.finished) continue;
    const hit = findCarOverlap(rx, ry, angle, carId, other.x, other.y, other.angle, other.carId);
    if (hit) {
      rx -= hit.nx * hit.maxOverlap;
      ry -= hit.ny * hit.maxOverlap;
    }
  }
  return { x: rx, y: ry };
}

