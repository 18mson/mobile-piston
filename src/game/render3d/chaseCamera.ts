import * as THREE from 'three';

/**
 * Dynamic third-person chase camera (Forza Horizon style).
 * Pure math: no scene access. CameraRig feeds it the car state each frame and
 * reads back position / look target / fov / roll / shake offset.
 * All tuning lives in ChaseCameraConfig; override per call via `new ChaseCamera({ ... })`
 * or at runtime with `setConfig`.
 */
export interface ChaseCameraConfig {
  // --- Spring-damper follow (offset relative to the car, scene units) ---
  /** Spring stiffness of the camera offset. Higher = snappier. */
  stiffness: number;
  /** Damping coefficient. Critical damping = 2*sqrt(stiffness); lower = bouncier. */
  damping: number;
  /** Base distance behind the car. */
  distance: number;
  /** Base height above the car. */
  height: number;
  /** Extra distance at full acceleration (car pulls away). */
  accelPullBack: number;
  /** Distance removed at hard braking (camera moves closer). */
  brakePushIn: number;
  /** Acceleration (world units/s²) treated as "full" for the effect above. */
  accelReference: number;
  /** Extra distance at top speed. */
  speedPullBack: number;

  // --- Rotational lag ---
  /** Yaw spring stiffness (lower = more lag, more visible car flank in drifts). */
  yawStiffness: number;
  yawDamping: number;
  /** 0 = follow car nose only, 1 = follow velocity vector when sliding. */
  velocityYawBlend: number;
  /** Below this speed the camera follows the nose only. */
  velocityYawMinSpeed: number;

  // --- Look-ahead ---
  /** Forward look distance at standstill. */
  lookAheadBase: number;
  /** Extra forward look distance at top speed. */
  lookAheadSpeed: number;
  /** Sideways shift of the aim point at full steering lock. */
  lookAheadSteer: number;
  /** Aim point height above car. */
  lookHeight: number;
  /** Smoothing rate (1/s) of the aim point. */
  lookSmoothing: number;

  // --- Dynamic FOV ---
  baseFov: number;
  maxFov: number;
  /** Speed (world units/s) at which maxFov is reached. */
  maxSpeed: number;
  fovSmoothing: number;

  // --- Horizon stabilisation ---
  /** Smoothing rate of the vertical anchor, so bumps/suspension do not bob the horizon. */
  verticalFollow: number;
  /** Max camera bank (radians) from steering. 0 keeps the horizon perfectly level. */
  rollFromSteer: number;

  // --- Procedural micro shake ---
  /** Master multiplier; 0 disables. */
  shakeIntensity: number;
  /** Shake amplitude (scene units) at top speed. */
  speedShake: number;
  /** Extra amplitude while off-road. */
  offroadShake: number;
  /** Shake frequency in Hz. */
  shakeFrequency: number;
}

export const DEFAULT_CHASE_CONFIG: ChaseCameraConfig = {
  stiffness: 55,
  damping: 13,
  distance: 19,
  height: 9.5,
  accelPullBack: 3.5,
  brakePushIn: 3.0,
  accelReference: 140,
  speedPullBack: 2.5,

  yawStiffness: 14,
  yawDamping: 7.5,
  velocityYawBlend: 0.85,
  velocityYawMinSpeed: 28,

  lookAheadBase: 14,
  lookAheadSpeed: 12,
  lookAheadSteer: 5,
  lookHeight: 1.5,
  lookSmoothing: 7,

  baseFov: 60,
  maxFov: 78,
  maxSpeed: 240,
  fovSmoothing: 4,

  verticalFollow: 6,
  rollFromSteer: 0.015,

  shakeIntensity: 1,
  speedShake: 0.05,
  offroadShake: 0.12,
  shakeFrequency: 17,
};

export interface ChaseCameraInput {
  /** Car position in scene units. */
  carPos: THREE.Vector3;
  /** Car nose angle (radians, scene XZ plane: dir = (cos, sin)). */
  angle: number;
  /** Car velocity in world units/s. */
  vx: number;
  vy: number;
  steer: number; // -1..1
  offroad: boolean;
  reducedMotion: boolean;
}

export interface ChaseCameraOutput {
  pos: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  roll: number;
  /** Shake offset already in world axes; add to final camera position. */
  shake: THREE.Vector3;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class ChaseCamera {
  readonly out: ChaseCameraOutput = {
    pos: new THREE.Vector3(),
    look: new THREE.Vector3(),
    fov: DEFAULT_CHASE_CONFIG.baseFov,
    roll: 0,
    shake: new THREE.Vector3(),
  };
  private cfg: ChaseCameraConfig;
  private initialized = false;
  private yaw = 0;
  private yawVel = 0;
  private offset = new THREE.Vector3(); // camera - anchor
  private offsetVel = new THREE.Vector3();
  private anchorY = 0;
  private look = new THREE.Vector3();
  private prevSpeed = 0;
  private accel = 0;
  private fov = DEFAULT_CHASE_CONFIG.baseFov;
  private roll = 0;
  private time = 0;

  constructor(config: Partial<ChaseCameraConfig> = {}) {
    this.cfg = { ...DEFAULT_CHASE_CONFIG, ...config };
  }

  setConfig(patch: Partial<ChaseCameraConfig>): void {
    Object.assign(this.cfg, patch);
  }

  get config(): Readonly<ChaseCameraConfig> {
    return this.cfg;
  }

  reset(): void {
    this.initialized = false;
  }

  update(inp: ChaseCameraInput, dt: number): ChaseCameraOutput {
    const c = this.cfg;
    const speed = Math.hypot(inp.vx, inp.vy);
    const speedNorm = Math.min(1, speed / c.maxSpeed);
    const step = Math.min(Math.max(dt, 0), 0.05);

    // Target yaw: nose, leaning toward the velocity vector while sliding.
    let targetYaw = inp.angle;
    if (speed > c.velocityYawMinSpeed) {
      const slip = wrap(Math.atan2(inp.vy, inp.vx) - inp.angle);
      const t = THREE.MathUtils.clamp((Math.abs(slip) - 0.1) / 0.7, 0, 1);
      targetYaw = inp.angle + slip * t * t * (3 - 2 * t) * c.velocityYawBlend;
    }

    // Longitudinal acceleration (smoothed) from speed delta.
    if (this.initialized && step > 0) {
      const raw = (speed - this.prevSpeed) / step;
      this.accel += (raw - this.accel) * (1 - Math.exp(-step * 6));
    } else {
      this.accel = 0;
    }
    this.prevSpeed = speed;
    const accelNorm = THREE.MathUtils.clamp(this.accel / c.accelReference, -1, 1);

    const snap = !this.initialized || step <= 0;
    if (snap) {
      this.yaw = targetYaw;
      this.yawVel = 0;
      this.anchorY = inp.carPos.y;
      this.fov = c.baseFov;
    }

    // Yaw spring-damper (sub-stepped for stability).
    // Vertical anchor: low-pass the car height so suspension bumps don't move the horizon.
    this.anchorY += (inp.carPos.y - this.anchorY) * (1 - Math.exp(-step * c.verticalFollow));

    const dist =
      c.distance +
      speedNorm * c.speedPullBack +
      (accelNorm >= 0 ? accelNorm * c.accelPullBack : accelNorm * c.brakePushIn);

    const sub = 2;
    const h = step / sub;
    // Desired offset is rebuilt from the lagging yaw each sub-step.
    const desired = new THREE.Vector3();
    const buildDesired = () =>
      desired.set(-Math.cos(this.yaw) * dist, this.anchorY - inp.carPos.y + c.height, -Math.sin(this.yaw) * dist);

    if (snap) {
      buildDesired();
      this.offset.copy(desired);
      this.offsetVel.set(0, 0, 0);
    } else {
      for (let i = 0; i < sub; i++) {
        this.yawVel += (c.yawStiffness * wrap(targetYaw - this.yaw) - c.yawDamping * this.yawVel) * h;
        this.yaw += this.yawVel * h;
        buildDesired();
        this.offsetVel.x += (c.stiffness * (desired.x - this.offset.x) - c.damping * this.offsetVel.x) * h;
        this.offsetVel.y += (c.stiffness * (desired.y - this.offset.y) - c.damping * this.offsetVel.y) * h;
        this.offsetVel.z += (c.stiffness * (desired.z - this.offset.z) - c.damping * this.offsetVel.z) * h;
        this.offset.addScaledVector(this.offsetVel, h);
      }
    }

    const out = this.out;
    out.pos.copy(inp.carPos).add(this.offset);

    // Look-ahead: along the lagging yaw, shifted by steer and travel direction.
    const fx = Math.cos(this.yaw);
    const fz = Math.sin(this.yaw);
    const ahead = c.lookAheadBase + c.lookAheadSpeed * speedNorm;
    const side = inp.steer * c.lookAheadSteer * (0.4 + 0.6 * speedNorm);
    const desiredLook = new THREE.Vector3(
      inp.carPos.x + fx * ahead - fz * side,
      this.anchorY + c.lookHeight,
      inp.carPos.z + fz * ahead + fx * side,
    );
    if (snap) this.look.copy(desiredLook);
    else this.look.lerp(desiredLook, 1 - Math.exp(-step * c.lookSmoothing));
    out.look.copy(this.look);

    // Dynamic FOV.
    const fovT = speedNorm * speedNorm * (3 - 2 * speedNorm);
    const targetFov = THREE.MathUtils.lerp(c.baseFov, c.maxFov, fovT);
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-step * c.fovSmoothing));
    out.fov = this.fov;

    // Horizon: camera up stays world-up (lookAt); only a small steer bank is allowed.
    const targetRoll = inp.reducedMotion ? 0 : -inp.steer * c.rollFromSteer * speedNorm;
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-step * 5));
    out.roll = this.roll;

    // Procedural micro shake (layered sines ≈ cheap noise).
    this.time += step;
    out.shake.set(0, 0, 0);
    if (!inp.reducedMotion && c.shakeIntensity > 0) {
      const amp =
        c.shakeIntensity * (c.speedShake * speedNorm * speedNorm + (inp.offroad ? c.offroadShake * Math.min(1, speed / 60) : 0));
      const t = this.time * c.shakeFrequency;
      out.shake.set(
        (Math.sin(t * 1.0) + Math.sin(t * 2.3 + 1.7) * 0.5) * amp * 0.5,
        (Math.sin(t * 1.4 + 0.6) + Math.sin(t * 3.1 + 2.9) * 0.5) * amp,
        (Math.sin(t * 0.9 + 4.1) + Math.sin(t * 2.7 + 0.3) * 0.5) * amp * 0.5,
      );
    }

    this.initialized = true;
    return out;
  }
}
