import type {
  ArcadeFxEvent,
  CarId,
  CarPalette,
  NetRacerState,
  PlayerInput,
  RaceResult,
  RaceResults,
  RaceRulesMode,
  RaceSnapshot,
  RacerConfig,
  RacerState,
  TireId,
  Track,
  WeatherMode,
} from './types';
import { AI_LIVERIES, getCar, getCarPalette } from './data/cars';
import { computeAiInput, computeAiPowerUpAction } from './ai';
import { createArcadeState, initArcadeRacers, stepArcade, type ArcadeSimState } from './arcade';
import { resolveRacerCollisions, stepRacer, type PhysicsEnv } from './physics';
import { getTire } from './data/tires';
import { WeatherTimeline, type WeatherConfig, type WeatherState } from './weather';
import { clamp, mod } from './utils';
import { asWorldQuery } from './world/splineWorldQuery';
import type { WorldLike, WorldQuery } from './world/worldQuery';
import { MAT_DIRT, MAT_GRASS, MAT_SAND } from './voxel/materials';

const TOTAL_LAPS = 3;
const NEUTRAL_INPUT: PlayerInput = { steer: 0, brake: false, nitro: false, pause: false };

function createRacer(config: RacerConfig, world: WorldQuery, slotIndex: number): RacerState {
  const slot = world.gridSlots[slotIndex];
  const sprint = world.sprint;
  // sprint: the grid sits on the runway behind the start line (no wrapping round to the end of an open road)
  const gridDistance = sprint ? Math.max(0, world.startS + slot.distance) : mod(slot.distance, world.length);
  const point = world.pointAtDistance(gridDistance, slot.lateral);
  const sample = world.sampleAtDistance(gridDistance);
  return {
    id: config.id,
    label: config.label,
    carId: config.carId,
    number: config.number,
    isPlayer: config.isPlayer,
    isHuman: config.isHuman ?? config.isPlayer,
    palette: config.palette,
    skill: config.skill,
    x: point.x,
    y: point.y,
    z: world.groundHeightFor(point.x, point.y, 100),
    vz: 0,
    airborne: false,
    angle: Math.atan2(sample.ty, sample.tx),
    vx: 0,
    vy: 0,
    steer: 0,
    nitro: 55,
    nitroActive: false,
    drifting: false,
    lap: 0,
    s: gridDistance,
    progress: sprint ? gridDistance : gridDistance - world.length,
    startedLap: sprint,
    passedHalf: false,
    finished: false,
    finishTime: null,
    lapStartTime: 0,
    bestLapMs: null,
    lastLapMs: null,
    lapTimes: [],
    stuckTime: 0,
    impact: 0,
    padCooldown: 0,
    prevX: point.x,
    prevY: point.y,
    prevZ: world.groundHeightFor(point.x, point.y, 100),
    prevAngle: Math.atan2(sample.ty, sample.tx),
    wrongWay: false,
    wrongWayTime: 0,
    yawRate: 0,
    longAccel: 0,
    recovery: 0,
    tire: config.tire ?? 'standard',
  };
}

export interface RaceParticipant {
  id: string;
  label: string;
  carId: CarId;
  colorIndex?: number;
  palette?: CarPalette;
  number?: number;
}

export interface RaceOptions {
  playerPalette?: CarPalette;
  explore?: boolean;
  totalLaps?: number;
  initialPose?: { x: number; y: number; angle: number; vx: number; vy: number; s: number };
  participants?: RaceParticipant[];
  localPlayerId?: string;
  fillWithAi?: boolean;
  /** Offline races only: weather for this race (default clear) */
  weather?: WeatherConfig;
  /** Offline races only: tyre the player runs on (default standard) */
  playerTire?: TireId;
  /** Offline races only: classic pure racing or arcade Blur-style power-ups (default classic) */
  rulesMode?: RaceRulesMode;
  courseSectorCount?: number;
}

/** AI tyre choices per weather mode. Mixed on purpose so the field is not all on the same gamble. */
const AI_TIRES: Record<WeatherMode, TireId[]> = {
  clear: ['standard', 'standard', 'grip', 'standard', 'standard', 'grip', 'standard'],
  rain: ['rain', 'standard', 'rain', 'rain', 'standard', 'rain', 'standard'],
  dynamic: ['standard', 'rain', 'standard', 'grip', 'standard', 'rain', 'grip'],
};

export class RaceSim {
  readonly world: WorldQuery;
  readonly track: Track;
  readonly racers: RacerState[];
  readonly player: RacerState;
  readonly totalLaps: number;
  readonly explore: boolean;
  readonly rulesMode: RaceRulesMode;
  readonly courseSectorCount: number;
  private readonly sectorTimesMs: number[] = [];
  private nextSectorIndex = 1;
  private sectorStartTime = 0;
  readonly arcadeState: ArcadeSimState | null = null;
  elapsed = 0;
  /** Debug-only (set from the opt-in world-debug bridge): prevent player auto-respawn/damage. */
  debugGodModePlayer = false;
  /** Debug-only top-speed override for the player; null keeps the stock car spec. */
  debugTopSpeedOverride: number | null = null;
  /** Explore-only surface speed caps as shares of stock top speed (V2.3). */
  exploreGrassCapShare = 0.55;
  exploreDirtCapShare = 0.85;
  exploreSandCapShare = 0.65;
  /**
   * Optional explore-only grade drag (V3, default OFF): uphill slowdown
   * coefficient. Deceleration = grade * factor * 100 wu/s² along the
   * velocity direction (factor 1 at a 6% grade ≈ 6 wu/s²). Never active
   * in circuit events and never touches AI input computation.
   */
  debugGradeDragFactor = 0;
  readonly weatherConfig: WeatherConfig;
  private readonly weather: WeatherTimeline;
  currentWeather: WeatherState = { rain: 0, wetness: 0 };
  tick = 0;

  constructor(trackOrWorld: WorldLike, playerCarId: CarId, paletteOrOptions?: CarPalette | RaceOptions) {
    this.world = asWorldQuery(trackOrWorld);
    const track = this.world.track;
    this.track = track;
    const opts: RaceOptions =
      paletteOrOptions && 'body' in paletteOrOptions
        ? { playerPalette: paletteOrOptions }
        : (paletteOrOptions ?? {});
    this.explore = Boolean(opts.explore);
    this.rulesMode = this.explore ? 'arcade' : (opts.rulesMode ?? 'classic');
    this.courseSectorCount = Math.max(0, Math.floor(opts.courseSectorCount ?? 0));
    // sprint tracks have no laps: one run from the start line to the finish line
    this.totalLaps = this.world.sprint ? 1 : opts.totalLaps && opts.totalLaps >= 1 ? Math.floor(opts.totalLaps) : TOTAL_LAPS;
    this.weatherConfig = opts.weather ?? { mode: 'clear', seed: 1 };
    this.weather = new WeatherTimeline(this.weatherConfig);
    this.currentWeather = this.weather.at(0);

    if (opts.participants && opts.participants.length > 0) {
      const localId = opts.localPlayerId ?? opts.participants[0].id;
      const humanConfigs: RacerConfig[] = opts.participants.slice(0, 8).map((p, idx) => ({
        id: p.id,
        label: p.label,
        carId: p.carId,
        number: p.number ?? idx + 1,
        isPlayer: p.id === localId,
        isHuman: true,
        palette: p.palette ?? getCarPalette(p.carId, p.colorIndex ?? 0),
        skill: 1,
      }));

      const fillWithAi = opts.fillWithAi ?? true;
      const aiNeeded = fillWithAi ? Math.max(0, 8 - humanConfigs.length) : 0;
      const aiConfigs: RacerConfig[] = AI_LIVERIES.slice(0, aiNeeded).map((livery) => ({
        ...livery,
        isPlayer: false,
        isHuman: false,
      }));

      // AI starts in front slots, human racers start together behind
      const configurations: RacerConfig[] = [...aiConfigs, ...humanConfigs];
      this.racers = configurations.map((config, index) => createRacer(config, this.world, index));
      this.player = this.racers.find((r) => r.isPlayer) ?? this.racers[0];
      return;
    }

    const spec = getCar(playerCarId);
    const playerConfig: RacerConfig = {
      id: 'player',
      label: `${spec.name} #1`,
      carId: playerCarId,
      number: 1,
      isPlayer: true,
      isHuman: true,
      palette: opts.playerPalette ?? spec.palette,
      skill: 1,
    };

    if (this.explore) {
      const solo = createRacer(playerConfig, this.world, 0);
      if (opts.initialPose) {
        solo.x = opts.initialPose.x;
        solo.y = opts.initialPose.y;
        solo.angle = opts.initialPose.angle;
        solo.vx = opts.initialPose.vx;
        solo.vy = opts.initialPose.vy;
        solo.s = opts.initialPose.s;
        solo.prevX = opts.initialPose.x;
        solo.prevY = opts.initialPose.y;
        solo.prevAngle = opts.initialPose.angle;
        solo.z = this.world.groundHeightFor(solo.x, solo.y, this.world.groundHeight(solo.x, solo.y));
        solo.prevZ = solo.z;
        solo.vz = 0;
        solo.airborne = false;
      }
      solo.nitro = 100;
      this.racers = [solo];
      this.player = solo;
      this.arcadeState = createArcadeState(this.world);
      initArcadeRacers(this.racers);
      return;
    }

    const aiPool = AI_LIVERIES.filter((livery) => livery.carId !== playerConfig.carId);
    let trackHash = 0;
    for (const ch of track.id) trackHash = (trackHash * 31 + ch.charCodeAt(0)) >>> 0;
    const aiConfigs = Array.from({ length: 7 }, (_, i) => {
      const livery = aiPool[(trackHash + i) % aiPool.length];
      return { ...livery, isPlayer: false, isHuman: false, tire: AI_TIRES[this.weatherConfig.mode][i] };
    });
    playerConfig.tire = opts.playerTire ?? 'standard';
    const configurations: RacerConfig[] = [
      ...aiConfigs,
      playerConfig,
    ];
    const slots = [0, 1, 2, 3, 4, 5, 6, 7];
    this.racers = configurations.map((config, index) => createRacer(config, this.world, slots[index]));
    this.player = this.racers[7];
    if (this.rulesMode === 'arcade') {
      this.arcadeState = createArcadeState(this.world);
      initArcadeRacers(this.racers);
    }
  }

  get playerFinished(): boolean {
    return this.player.finished;
  }

  get allFinished(): boolean {
    return this.racers.every((racer) => racer.finished);
  }

  private specForRacer(racer: RacerState) {
    const base = getCar(racer.carId);
    if (racer.isPlayer && this.debugTopSpeedOverride !== null) {
      return { ...base, stats: { ...base.stats, topSpeed: this.debugTopSpeedOverride } };
    }
    return base;
  }

  private clampExploreSurfaceSpeed(racer: RacerState): void {
    if (!this.explore) return;
    const material = this.world.surfaceMaterialIdAt?.(racer.x, racer.y) ?? null;
    const share =
      material === MAT_GRASS
        ? this.exploreGrassCapShare
        : material === MAT_DIRT
          ? this.exploreDirtCapShare
          : material === MAT_SAND
            ? this.exploreSandCapShare
            : null;
    if (share === null) return;
    const cap = getCar(racer.carId).stats.topSpeed * Math.max(0.05, Math.min(1.5, share));
    const speed = Math.hypot(racer.vx, racer.vy);
    if (speed > cap && speed > 0) {
      const scale = cap / speed;
      racer.vx *= scale;
      racer.vy *= scale;
    }
  }

  private applyGradeDrag(racer: RacerState, dt: number): void {
    if (!this.explore || this.debugGradeDragFactor <= 0 || dt <= 0) return;
    const speed = Math.hypot(racer.vx, racer.vy);
    if (speed < 5) return;
    const dirX = racer.vx / speed;
    const dirY = racer.vy / speed;
    const probe = 10;
    const hint = racer.z ?? 0;
    const ahead = this.world.groundHeightFor(racer.x + dirX * probe, racer.y + dirY * probe, hint);
    const behind = this.world.groundHeightFor(racer.x - dirX * probe, racer.y - dirY * probe, hint);
    const grade = (ahead - behind) / (2 * probe);
    if (grade <= 0) return;
    const decel = grade * this.debugGradeDragFactor * 100 * dt;
    const nextSpeed = Math.max(0, speed - decel);
    const scale = nextSpeed / speed;
    racer.vx *= scale;
    racer.vy *= scale;
  }

  private applyGodMode(racer: RacerState): void {
    if (!this.debugGodModePlayer || !racer.isPlayer) return;
    if (racer.maxHp !== undefined) racer.hp = racer.maxHp;
    racer.wreckTimer = 0;
    racer.stunTimer = 0;
    racer.stuckTime = 0;
    racer.corridorTime = 0;
  }

  update(dt: number, inputOrMap: PlayerInput | Map<string, PlayerInput>): void {
    this.elapsed += dt;
    this.tick += 1;
    this.currentWeather = this.weather.at(this.elapsed);
    const wetness = this.currentWeather.wetness;

    if (this.explore) {
      const racer = this.player;
      racer.prevX = racer.x;
      racer.prevY = racer.y;
      racer.prevZ = racer.z ?? 0;
      racer.prevAngle = racer.angle;
      const spec = this.specForRacer(racer);
      const exploreInput = inputOrMap instanceof Map ? (inputOrMap.get(racer.id) ?? NEUTRAL_INPUT) : inputOrMap;
      const stepExploreInput = this.arcadeState ? { ...exploreInput, nitro: false } : exploreInput;
      stepRacer(racer, spec, this.world, stepExploreInput, dt, { wetness: 0, tire: getTire(racer.tire) });
      if (this.arcadeState) {
        racer.nitro = 0;
        stepArcade(this.arcadeState, this.racers, new Map([[racer.id, stepExploreInput]]), this.world, dt, this.tick);
        this.applyGodMode(racer);
      }
      this.clampExploreSurfaceSpeed(racer);
      this.applyGradeDrag(racer, dt);
      racer.wrongWay = false;
      racer.wrongWayTime = 0;
      // Explore stuck respawn (W9): recover to the nearest road point when
      // wedged (off-road exploration has no race reset otherwise).
      if (Math.hypot(racer.vx, racer.vy) < 5) {
        racer.stuckTime += dt;
      } else {
        racer.stuckTime = Math.max(0, racer.stuckTime - dt * 2);
      }
      if (!this.debugGodModePlayer && racer.stuckTime > 2.6) {
        const hit = this.world.nearestRoadPoint(racer.x, racer.y, racer.z);
        const point = this.world.pointAtDistance(hit.s, clamp(hit.side, -6, 6));
        const sample = this.world.sampleAtDistance(hit.s);
        racer.x = point.x;
        racer.y = point.y;
        racer.z = this.world.groundHeightFor(point.x, point.y, racer.z ?? 0);
        racer.vz = 0;
        racer.airborne = false;
        racer.angle = Math.atan2(sample.ty, sample.tx);
        racer.vx = sample.tx * 44;
        racer.vy = sample.ty * 44;
        racer.s = hit.s;
        racer.stuckTime = 0;
        racer.yawRate = 0;
        racer.longAccel = 0;
        racer.recovery = 0;
      }
      if (!this.arcadeState && !racer.nitroActive) {
        racer.nitro = Math.min(100, racer.nitro + dt * 10);
      }
      if ((this.world.checkpointGateCount ?? 0) > 0) {
        const hit = this.world.nearestRoadPoint(racer.x, racer.y, racer.z);
        this.world.advanceProgress(racer, racer.s, hit, this.elapsed, this.totalLaps);
      }
      return;
    }

    const previous = new Map<string, number>();
    const arcadeInputs = new Map<string, PlayerInput>();
    for (const racer of this.racers) {
      racer.prevX = racer.x;
      racer.prevY = racer.y;
      racer.prevZ = racer.z ?? 0;
      racer.prevAngle = racer.angle;
      previous.set(racer.id, racer.s);
      // circuits: a finished car stops where it is. Sprints: it rolls out and brakes (so it does not block the cars behind)
      if (racer.finished && !this.world.sprint) continue;

      const isHuman = racer.isHuman ?? racer.isPlayer;
      let input = racer.finished
        ? computeAiInput(racer, this.racers, this.world, this.elapsed)
        : isHuman
          ? (inputOrMap instanceof Map ? (inputOrMap.get(racer.id) ?? NEUTRAL_INPUT) : inputOrMap)
          : computeAiInput(racer, this.racers, this.world, this.elapsed);
      if (this.arcadeState) {
        input = { ...input, nitro: false };
        if (!isHuman && !racer.finished && computeAiPowerUpAction(racer, this.racers)) {
          input = { ...input, firePowerUp: true };
        }
      }
      arcadeInputs.set(racer.id, input);
      const godPlayer = this.debugGodModePlayer && racer.isPlayer;
      const spec = this.specForRacer(racer);
      const env: PhysicsEnv = { wetness, tire: getTire(racer.tire) };
      stepRacer(racer, spec, this.world, input, dt, env);

      if (racer.finished) {
        racer.stuckTime = 0;
      } else if (Math.hypot(racer.vx, racer.vy) < 5) {
        racer.stuckTime += dt;
      } else {
        racer.stuckTime = Math.max(0, racer.stuckTime - dt * 2);
      }

      const inWater = !godPlayer && !racer.finished && Boolean(this.world.isInWaterHazard?.(racer.x, racer.y, racer.z ?? 0));
      if (!godPlayer && (racer.stuckTime > 2.6 || inWater)) {
        const respawn = this.world.getRespawnPose?.(racer);
        if (respawn) {
          racer.x = respawn.x;
          racer.y = respawn.y;
          racer.z = respawn.z;
          racer.vz = 0;
          racer.airborne = false;
          racer.angle = respawn.angle;
          racer.vx = Math.cos(respawn.angle) * 44;
          racer.vy = Math.sin(respawn.angle) * 44;
          racer.s = respawn.s;
        } else {
          const respawnS = inWater ? racer.s : this.world.nearestRoadPoint(racer.x, racer.y, racer.z).s;
          const point = this.world.pointAtDistance(respawnS, 0);
          racer.x = point.x;
          racer.y = point.y;
          const sample = this.world.sampleAtDistance(respawnS);
          racer.z = this.world.groundHeightFor(point.x, point.y, (racer.z ?? 0) + 30);
          racer.vz = 0;
          racer.airborne = false;
          racer.angle = Math.atan2(sample.ty, sample.tx);
          racer.vx = sample.tx * 44;
          racer.vy = sample.ty * 44;
        }
        racer.yawRate = 0;
        racer.longAccel = 0;
        racer.recovery = 0;
        racer.stuckTime = 0;
        racer.impact = 0.5;
      }

      // Corridor-warn (W5 world events): warn by staying outside, then
      // respawn onto the nearest route point after a grace period.
      if (this.world.boundaryMode === 'corridor-warn' && !racer.finished && !godPlayer) {
        const hit = this.world.nearestRoadPoint(racer.x, racer.y, racer.z);
        const halfW = this.world.corridorHalfWidthWu ?? 150;
        if (Math.abs(hit.side) > halfW) {
          racer.corridorTime = (racer.corridorTime ?? 0) + dt;
          if (racer.corridorTime > 3) {
            const sample = this.world.sampleAtDistance(hit.s);
            racer.x = hit.x;
            racer.y = hit.y;
            racer.z = this.world.groundHeightFor(hit.x, hit.y, racer.z ?? 0);
            racer.vz = 0;
            racer.airborne = false;
            racer.angle = Math.atan2(sample.ty, sample.tx);
            racer.vx = sample.tx * 44;
            racer.vy = sample.ty * 44;
            racer.s = hit.s;
            racer.corridorTime = 0;
            racer.stuckTime = 0;
          }
        } else {
          racer.corridorTime = 0;
        }
      }
    }

    resolveRacerCollisions(this.racers);
    if (this.arcadeState) {
      stepArcade(this.arcadeState, this.racers, arcadeInputs, this.world, dt, this.tick);
    }
    this.applyGodMode(this.player);

    for (const racer of this.racers) {
      const hit = this.world.nearestRoadPoint(racer.x, racer.y, racer.z);
      this.world.advanceProgress(racer, previous.get(racer.id) ?? racer.s, hit, this.elapsed, this.totalLaps);
    }
    this.captureCourseSectorSplits();
  }

  private captureCourseSectorSplits(): void {
    if (this.courseSectorCount < 2 || this.player.finished && this.nextSectorIndex > this.courseSectorCount) return;
    const finishDistance = this.track.finishS ?? this.track.length;
    if (finishDistance <= 0) return;
    const progress = Math.max(0, Math.min(finishDistance, this.player.progress));
    while (this.nextSectorIndex <= this.courseSectorCount && progress >= (finishDistance * this.nextSectorIndex) / this.courseSectorCount) {
      this.sectorTimesMs.push(Math.max(1, Math.round((this.elapsed - this.sectorStartTime) * 1000)));
      this.sectorStartTime = this.elapsed;
      this.nextSectorIndex += 1;
    }
  }

  /** Advances all cars under bot control for post-finish victory laps without altering race results. */
  stepPostFinish(dt: number): void {
    this.elapsed += dt;
    const weather = this.weather.at(this.elapsed);
    const wetness = weather.wetness;
    const finishedFlags = this.racers.map((r) => r.finished);

    for (const racer of this.racers) {
      racer.prevX = racer.x;
      racer.prevY = racer.y;
      racer.prevZ = racer.z ?? 0;
      racer.prevAngle = racer.angle;
      racer.finished = false;
      const input = computeAiInput(racer, this.racers, this.world, this.elapsed);
      const spec = this.specForRacer(racer);
      const env: PhysicsEnv = { wetness, tire: getTire(racer.tire) };
      stepRacer(racer, spec, this.world, input, dt, env);
      racer.s = this.world.nearestRoadPoint(racer.x, racer.y, racer.z).s;
    }

    resolveRacerCollisions(this.racers);

    for (let i = 0; i < this.racers.length; i += 1) {
      this.racers[i].finished = finishedFlags[i];
    }
  }

  completeRace(): void {
    let simulated = 0;
    const maxSimulation = 90;
    while (!this.allFinished && simulated < maxSimulation) {
      this.update(1 / 120, NEUTRAL_INPUT);
      simulated += 1 / 120;
    }
    for (const racer of this.racers) {
      if (!racer.finished) {
        racer.finished = true;
        if (this.track.sprint) {
          const remaining = Math.max(0, (this.track.finishS ?? this.track.length) - racer.s);
          racer.finishTime = this.elapsed + remaining / 150;
          racer.lapTimes.push(Math.round(racer.finishTime * 1000));
          racer.bestLapMs = Math.round((racer.finishTime - racer.lapStartTime) * 1000);
          continue;
        }
        const estLap = racer.bestLapMs ? racer.bestLapMs / 1000 : 25;
        racer.finishTime = this.elapsed + (this.totalLaps - racer.lap) * estLap;
      }
    }
  }

  private ranked(): RacerState[] {
    return [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime ?? 0) - (b.finishTime ?? 0);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
  }

  resetPlayerCar(): void {
    const racer = this.player;
    const hit = this.world.nearestRoadPoint(racer.x, racer.y, racer.z);
    racer.x = hit.x;
    racer.y = hit.y;
    racer.z = this.world.groundHeightFor(hit.x, hit.y, this.world.groundHeight(hit.x, hit.y));
    racer.vz = 0;
    racer.airborne = false;
    racer.angle = Math.atan2(hit.ty, hit.tx);
    racer.vx = 0;
    racer.vy = 0;
    racer.yawRate = 0;
    racer.longAccel = 0;
    racer.recovery = 0;
    racer.prevX = hit.x;
    racer.prevY = hit.y;
    racer.prevZ = racer.z;
    racer.prevAngle = racer.angle;
    racer.wrongWay = false;
    racer.wrongWayTime = 0;
    racer.impact = 0;
  }

  drainArcadeFx(): ArcadeFxEvent[] {
    if (!this.arcadeState || this.arcadeState.fxQueue.length === 0) return [];
    const events = this.arcadeState.fxQueue;
    this.arcadeState.fxQueue = [];
    return events;
  }

  snapshot(mode: RaceSnapshot['mode'], countdown: number | null, totalRacers = this.racers.length): RaceSnapshot {
    const ranked = this.ranked();
    const playerPosition = ranked.findIndex((racer) => racer.isPlayer) + 1;
    const isArcade = this.rulesMode === 'arcade';
    const gateInfo = this.world.getNextGateInfo?.(this.player) ?? null;
    const gateDx = gateInfo ? gateInfo.x - this.player.x : 0;
    const gateDy = gateInfo ? gateInfo.y - this.player.y : 0;
    const gateBearing = gateInfo
      ? Math.atan2(Math.sin(Math.atan2(gateDy, gateDx) - this.player.angle), Math.cos(Math.atan2(gateDy, gateDx) - this.player.angle))
      : undefined;
    return {
      mode,
      countdown,
      time: Math.max(0, this.elapsed * 1000),
      laps: this.totalLaps,
      lap: this.player.startedLap ? Math.min(this.totalLaps, this.player.lap + 1) : 1,
      position: playerPosition,
      totalRacers,
      nitro: this.player.nitro,
      speed: Math.hypot(this.player.vx, this.player.vy),
      bestLapMs: this.player.bestLapMs,
      lastLapMs: this.player.lastLapMs,
      playerFinished: this.player.finished,
      wrongWay: Boolean(this.player.wrongWay),
      gateCount: this.world.checkpointGateCount,
      nextGateIndex: this.world.checkpointGateCount ? (this.player.nextGate ?? 0) : undefined,
      offCorridor:
        this.world.boundaryMode === 'corridor-warn'
          ? Math.abs(this.world.nearestRoadPoint(this.player.x, this.player.y).side) >
            (this.world.corridorHalfWidthWu ?? 150)
          : undefined,
      nextGateX: gateInfo?.x,
      nextGateY: gateInfo?.y,
      nextGateS: gateInfo?.s,
      nextGateBearingRad: gateBearing,
      nextGateDistanceWu: gateInfo ? Math.hypot(gateDx, gateDy) : undefined,
      weather: { rain: this.currentWeather.rain, wetness: this.currentWeather.wetness },
      rulesMode: this.rulesMode,
      ...(isArcade
        ? {
            hp: this.player.hp ?? 100,
            maxHp: this.player.maxHp ?? 100,
            wrecked: (this.player.wreckTimer ?? 0) > 0,
            powerUps: [...(this.player.powerUps ?? [])],
            activeSlot: this.player.activeSlot ?? 0,
            shieldActive: (this.player.shieldTimer ?? 0) > 0,
            arcadeBoost: (this.player.arcadeBoostTimer ?? 0) > 0,
          }
        : {}),
      playerAngle: this.player.angle,
      playerX: this.player.x,
      playerY: this.player.y,
      playerZ: this.player.z,
      playerVz: this.player.vz,
      airborne: Boolean(this.player.airborne),
      landingQuality: this.player.landingQuality,
      racers: ranked.map((racer, index) => ({
        id: racer.id,
        number: racer.number,
        isPlayer: racer.isPlayer,
        lap: Math.min(this.totalLaps, racer.lap + 1),
        position: index + 1,
        finished: racer.finished,
        finishTime: racer.finishTime,
        x: racer.x,
        y: racer.y,
        s: racer.s,
        angle: racer.angle,
        nextGate: racer.nextGate,
      })),
    };
  }

  results(previousBestLapMs: number | null): RaceResults {
    const ranked = this.ranked();
    const results: RaceResult[] = ranked.map((racer, index) => ({
      id: racer.id,
      label: racer.label,
      carId: racer.carId,
      number: racer.number,
      isPlayer: racer.isPlayer,
      position: index + 1,
      timeMs: racer.finishTime == null ? null : Math.round(racer.finishTime * 1000),
      bestLapMs: racer.bestLapMs,
    }));
    const playerResult = results.find((result) => result.isPlayer);
    const playerBest = this.player.bestLapMs;
    const isNewRecord =
      playerBest != null && (previousBestLapMs == null || playerBest < previousBestLapMs);
    return {
      results,
      playerPosition: playerResult?.position ?? 1,
      playerBestLapMs: playerBest,
      previousBestLapMs,
      isNewRecord,
      totalTimeMs: this.player.finishTime == null ? 0 : Math.round(this.player.finishTime * 1000),
      totalLaps: this.totalLaps,
      weather: this.weatherConfig.mode,
      tire: this.player.tire ?? 'standard',
      sectorTimesMs: this.sectorTimesMs.length > 0 ? [...this.sectorTimesMs] : undefined,
    };
  }

  exportNetState(): NetRacerState[] {
    return this.racers.map((racer) => ({
      id: racer.id,
      x: racer.x,
      y: racer.y,
      angle: racer.angle,
      vx: racer.vx,
      vy: racer.vy,
      steer: racer.steer,
      nitro: racer.nitro,
      nitroActive: racer.nitroActive,
      drifting: racer.drifting,
      impact: racer.impact,
      impactKind: racer.impactKind,
      padCooldown: racer.padCooldown,
      wrongWayTime: racer.wrongWayTime,
      stuckTime: racer.stuckTime,
      lap: racer.lap,
      s: racer.s,
      progress: racer.progress,
      startedLap: racer.startedLap,
      passedHalf: racer.passedHalf,
      finished: racer.finished,
      finishTime: racer.finishTime,
      wrongWay: racer.wrongWay,
      yawRate: racer.yawRate,
      longAccel: racer.longAccel,
      recovery: racer.recovery ?? 0,
    }));
  }

  applyNetState(states: NetRacerState[]): void {
    const byId = new Map(states.map((state) => [state.id, state]));
    for (const racer of this.racers) {
      const next = byId.get(racer.id);
      if (!next) continue;
      racer.prevX = racer.x;
      racer.prevY = racer.y;
      racer.prevAngle = racer.angle;
      racer.x = next.x;
      racer.y = next.y;
      racer.angle = next.angle;
      racer.vx = next.vx;
      racer.vy = next.vy;
      racer.steer = next.steer;
      racer.nitro = next.nitro;
      racer.nitroActive = next.nitroActive;
      racer.drifting = next.drifting;
      racer.impact = next.impact;
      if (next.impactKind !== undefined) racer.impactKind = next.impactKind;
      if (next.padCooldown !== undefined) racer.padCooldown = next.padCooldown;
      if (next.wrongWayTime !== undefined) racer.wrongWayTime = next.wrongWayTime;
      if (next.stuckTime !== undefined) racer.stuckTime = next.stuckTime;
      racer.lap = next.lap;
      racer.s = next.s;
      racer.progress = next.progress;
      racer.startedLap = next.startedLap;
      racer.passedHalf = next.passedHalf;
      racer.finished = next.finished;
      racer.finishTime = next.finishTime;
      racer.wrongWay = next.wrongWay;
      racer.yawRate = next.yawRate;
      racer.longAccel = next.longAccel;
      if (next.recovery !== undefined) racer.recovery = next.recovery;
    }
  }
}
