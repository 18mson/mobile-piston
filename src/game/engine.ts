import type { CarId, CarPalette, PlayerInput, RaceResults, RaceRulesMode, RaceSnapshot, RacerState, SequencedInput, TireId, Track, WorldSnapshot } from './types';
import { WeatherTimeline, type WeatherConfig } from './weather';
import type { DrivingLineMode } from './racingLine';
import { getCar } from './data/cars';
import { RaceSim, type RaceParticipant } from './race';
import { Renderer3D, type CameraMode } from './render3d/renderer3d';
import type { GarageFocus } from './render3d/garageRoom';
import { InputManager } from './input';
import { GameAudio } from './audio';
import { clamp } from './utils';
import { RaceStatsTracker } from './raceStats';
import { computeAiInput } from './ai';
import { ambientMix, nearestWaterDistanceWu } from './audio';
import { NetRaceSync, type NetDebugStats } from './net/sync';
import { FLAG_ROAD, type VoxelGrid } from './voxel/grid';
import { MAT_ASPHALT, MAT_DIRT } from './voxel/materials';
import type { CheckpointGate } from './voxel/nav';
import { VoxelWorldQuery } from './voxel/voxelWorldQuery';
import { isWorldEventTrackId } from './types';
import {
  createWorldForEvent,
  getAlpinePackage,
  getEventBoundaryOptions,
  getEventMarkers,
  getTourHubs,
  getWorldEventRuntimeSync,
  nearestEventMarker,
  nearestTourHub,
  primeWorldEventRuntime,
  type EventMarkerPoint,
  type TourHubPoint,
} from './world/eventRegistry';
import { PROFILES, REF_W } from './world/worldScale';

export interface NetTransport {
  sendInput(seq: number, input: PlayerInput, inputs?: SequencedInput[]): void;
  pingMs?: number | null;
}

type EngineMode = 'attract' | 'garage' | 'editor' | 'countdown' | 'racing' | 'explore' | 'online' | 'paused' | 'finished' | 'error';

export interface EngineCallbacks {
  onReady: () => void;
  onSnapshot: (snapshot: RaceSnapshot) => void;
  onFinished: (results: RaceResults) => void;
  onPause: () => void;
  onExitExplore?: () => void;
  onError: (message: string) => void;
  onCameraChange?: (mode: CameraMode) => void;
  /** Free-roam tour (W9): player pressed the start prompt at an event marker. */
  onStartEventFromTour?: (trackId: string) => void;
  /** Free-roam tour (W10): player entered a hub radius for the first time nearby. */
  onHubDiscovered?: (hubId: string) => void;
}

const FIXED_STEP = 1 / 120;

export class GameEngine {
  private callbacks: EngineCallbacks;
  private canvas: HTMLCanvasElement;
  private track: Track;
  private renderer: Renderer3D;
  private input = new InputManager();
  private audio = new GameAudio();
  private race: RaceSim | null = null;
  private mode: EngineMode = 'attract';
  private pausedFrom: 'countdown' | 'racing' = 'racing';
  private countdownRemaining = 0;
  private countdownLastShown = 0;
  private goTimer = 0;
  private accumulator = 0;
  private lastFrame = 0;
  private visualTime = 0;
  private snapshotTimer = 0;
  private raf = 0;
  private destroyed = false;
  private reducedMotion = false;
  private selectedCar: CarId = 'mcqueen';
  private previousBestLapMs: number | null = null;
  private impactSoundCooldown = 0;
  private raceStats = new RaceStatsTracker();
  private motionQuery: MediaQueryList | null = null;
  private onlineSync: NetRaceSync | null = null;
  private netClient: NetTransport | null = null;
  private netInputTimer = 0;
  private lastSentInput: PlayerInput | null = null;
  private onlineWeather = new WeatherTimeline({ mode: 'clear', seed: 1 });
  private drivingLineMode: DrivingLineMode = 'full';
  private customGates: CheckpointGate[] | null = null;
  private pendingEventTrackId: string | null = null;
  private prevGateIndex = -1;
  private eventMarkers: EventMarkerPoint[] | null = null;
  private nearEventTrackId: string | null = null;
  private tourHubs: TourHubPoint[] | null = null;
  private lastNearHubId: string | null = null;
  private ambientCallCount = 0;
  private editorFocusX = 1200;
  private editorFocusY = 800;
  private editorZoomY = 120;
  private debugTimeScale = 1;
  private debugPaused = false;
  private debugGodMode = false;
  private debugTopSpeedOverride: number | null = null;
  private debugFreeFly = false;
  private debugAutopilot = false;
  private debugContactProbe = false;
  private debugRouteOverlay = false;
  private debugExploreCaps = { grass: 0.55, dirt: 0.85, sand: 0.65 };
  private debugGradeDragFactor = 0;
  private debugLastAiInput: PlayerInput | null = null;
  private debugLastAiCurvature = 0;

  private applyDebugRaceFlags(): void {
    if (!this.race) return;
    this.race.debugGodModePlayer = this.debugGodMode;
    this.race.debugTopSpeedOverride = this.debugTopSpeedOverride;
    this.race.exploreGrassCapShare = this.debugExploreCaps.grass;
    this.race.exploreDirtCapShare = this.debugExploreCaps.dirt;
    this.race.exploreSandCapShare = this.debugExploreCaps.sand;
    this.race.debugGradeDragFactor = this.debugGradeDragFactor;
  }

  /** Engine, tyre squeal, dirt crunch and boost-pad sounds for the car the player drives. */
  private updateRaceAudio(racer: RacerState, racing: boolean, weather = { rain: 0, wetness: 0 }): void {
    const speed = Math.hypot(racer.vx, racer.vy);
    const topSpeed =
      racer.isPlayer && this.debugTopSpeedOverride !== null
        ? this.debugTopSpeedOverride
        : getCar(racer.carId).stats.topSpeed;
    this.audio.updateEngine(speed, topSpeed, racer.drifting, racer.nitroActive, racing);
    const lateral = -racer.vx * Math.sin(racer.angle) + racer.vy * Math.cos(racer.angle);
    const slip = speed > 30 ? clamp(Math.abs(lateral) / speed / 0.45, 0, 1) : 0;
    this.audio.updateDriving({
      speed,
      maxSpeed: topSpeed,
      slip,
      drifting: racer.drifting,
      offroad: Boolean(racer.offroad),
      padHit: racer.padCooldown > 0.6,
      racing,
    });
    this.audio.updateWeather(weather.rain, weather.wetness, speed / Math.max(1, topSpeed), racing);
    // Ambient wind/river (W11), throttled: water scan every ~12th call.
    this.ambientCallCount = (this.ambientCallCount + 1) % 12;
    if (this.ambientCallCount === 0) {
      if (racing) {
        const grid = this.renderer.voxelWorld.grid;
        const mix = ambientMix(speed, racer.z ?? 0, nearestWaterDistanceWu(grid, racer.x, racer.y), weather.rain);
        this.audio.updateAmbient(mix.wind, mix.river, true);
      } else {
        this.audio.updateAmbient(0, 0, false);
      }
    }
  }

  /** Pushes the current weather to the renderer, and rolls the occasional thunder in heavy rain. */
  private applyWeather(weather: { rain: number; wetness: number }, dt: number, racing: boolean): void {
    this.renderer.setWeather(weather.rain, weather.wetness);
    if (racing && weather.rain > 0.7 && dt > 0 && Math.random() < dt / 16) this.audio.thunder();
  }

  constructor(canvas: HTMLCanvasElement, callbacks: EngineCallbacks, track: Track) {
    this.callbacks = callbacks;
    this.canvas = canvas;
    this.track = track;
    try {
      this.renderer = new Renderer3D(canvas, track);
    } catch (error) {
      console.error('[engine] Renderer3D construction failed:', error);
      this.mode = 'error';
      throw error;
    }
    this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = this.motionQuery.matches;
    this.renderer.setReducedMotion(this.reducedMotion);
    this.motionQuery.addEventListener('change', this.handleMotionChange);
    this.attachWindowListeners();
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.callbacks.onReady();
  }

  get audioController(): GameAudio {
    return this.audio;
  }

  get currentMode(): EngineMode {
    return this.mode;
  }

  get currentTrackId(): string {
    return this.track.id;
  }

  /** Offline world dressing density from the active quality profile (W14). */
  private offlineWorldDensity(): number {
    return this.renderer.currentQualityProfile.propDensity;
  }

  setTrack(track: Track, voxelGrid?: VoxelGrid, gates?: CheckpointGate[]): void {
    if (this.destroyed) return;
    // World-event tracks (W5) ride the shared cached world grid. Prime it
    // asynchronously on first use; subsequent switches are cache hits.
    // Offline primes follow the quality profile's prop density (W14);
    // explicit grid/gates callers (tour/editor) bypass this entirely.
    if (!voxelGrid && !gates && isWorldEventTrackId(track.id)) {
      const density = this.offlineWorldDensity();
      const runtime = getWorldEventRuntimeSync(track.id, density);
      if (runtime) {
        track = runtime.track;
        voxelGrid = runtime.grid;
        gates = runtime.gates;
      } else {
        this.pendingEventTrackId = track.id;
        void primeWorldEventRuntime(track.id, density)
          .then((primed) => {
            if (this.destroyed || this.pendingEventTrackId !== track.id) return;
            this.pendingEventTrackId = null;
            this.setTrack(primed.track, primed.grid, primed.gates);
          })
          .catch((error) => {
            console.error(error);
            this.pendingEventTrackId = null;
            this.callbacks.onError('Lintasan event gagal dimuat. Coba pilih lintasan lain.');
          });
        return;
      }
    }
    if (!voxelGrid && !gates && track.id === this.track.id && this.customGates === null) return;
    try {
      this.track = track;
      this.customGates = gates ?? null;
      this.race = null;
      this.mode = 'attract';
      this.accumulator = 0;
      this.input.clearTouch();
      this.input.clearKeys();
      // Free-roam tour markers only on the grand-tour backbone (W9).
      this.eventMarkers =
        track.id === 'event:alpine:grand-tour' ? getEventMarkers(track.worldWidth / REF_W) : null;
      this.tourHubs = track.id === 'event:alpine:grand-tour' ? getTourHubs(track.worldWidth / REF_W) : null;
      this.nearEventTrackId = null;
      this.lastNearHubId = null;
      this.renderer.dispose();
      this.renderer = new Renderer3D(
        this.canvas,
        track,
        voxelGrid,
        gates,
        this.eventMarkers ?? undefined,
        isWorldEventTrackId(track.id) ? getAlpinePackage().graph : undefined,
      );
      this.renderer.setReducedMotion(this.reducedMotion);
      this.renderer.setDrivingLineMode(this.drivingLineMode);
      this.renderer.setDebugFreeFly(this.debugFreeFly);
      this.renderer.setDebugRouteOverlay(this.debugRouteOverlay);
      this.audio.updateEngine(0, 1, false, false, false);
    } catch (error) {
      console.error(error);
      this.mode = 'error';
      this.callbacks.onError('Lintasan gagal dimuat. Coba pilih lintasan lain.');
    }
  }

  enterEditor(track: Track, voxelGrid: VoxelGrid, gates: CheckpointGate[]): void {
    if (this.destroyed) return;
    this.setTrack(track, voxelGrid, gates);
    this.mode = 'editor';
    this.editorFocusX = track.startPoint.x;
    this.editorFocusY = track.startPoint.y;
    this.editorZoomY = 120;
    this.renderer.setWeather(0, 0);
  }

  exitEditor(): void {
    if (this.destroyed) return;
    this.mode = 'attract';
  }

  panEditor(dxWu: number, dyWu: number): void {
    this.editorFocusX = clamp(this.editorFocusX + dxWu, 0, this.track.worldWidth);
    this.editorFocusY = clamp(this.editorFocusY + dyWu, 0, this.track.worldHeight);
  }

  zoomEditor(deltaY: number): void {
    this.editorZoomY = clamp(this.editorZoomY + deltaY, 45, 280);
  }

  screenToWorld(clientX: number, clientY: number): { x: number; y: number } | null {
    return this.renderer.screenToWorld(clientX, clientY);
  }

  refreshEditorProps(): void {
    this.renderer.voxelWorld.rebuildProps();
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  setDrivingLineMode(mode: DrivingLineMode): void {
    this.drivingLineMode = mode;
    this.renderer.setDrivingLineMode(mode);
  }

  /** Free-roam fast travel (W10): place the explore car on the road at (x, y). */
  teleportExploreTo(x: number, y: number): void {
    if (this.destroyed || !this.race || this.mode !== 'explore') return;
    const racer = this.race.player;
    const world = this.race.world;
    const hit = world.nearestRoadPoint(x, y);
    const sample = world.sampleAtDistance(hit.s);
    racer.x = hit.x;
    racer.y = hit.y;
    racer.z = world.groundHeightFor(hit.x, hit.y, 0);
    racer.angle = Math.atan2(sample.ty, sample.tx);
    racer.vx = 0;
    racer.vy = 0;
    racer.vz = 0;
    racer.yawRate = 0;
    racer.longAccel = 0;
    racer.recovery = 0;
    racer.prevX = racer.x;
    racer.prevY = racer.y;
    racer.prevZ = racer.z;
    racer.prevAngle = racer.angle;
    racer.s = hit.s;
    racer.stuckTime = 0;
    racer.corridorTime = 0;
    racer.airborne = false;
  }

  resetCar(): void {
    if (this.destroyed || !this.race || (this.mode !== 'racing' && this.mode !== 'countdown' && this.mode !== 'explore')) return;
    this.race.resetPlayerCar();
    this.audio.reset();
    this.emitSnapshot();
  }

  cycleCamera(): CameraMode {
    const next = this.renderer.cycleCamera();
    this.callbacks.onCameraChange?.(next);
    return next;
  }

  setTouchControl(action: 'left' | 'right' | 'brake' | 'nitro' | 'fire' | 'cycle', pressed: boolean): void {
    this.input.setTouch(action, pressed);
    if (pressed) void this.audio.unlock();
  }

  setTouchDevice(enabled: boolean): void {
    this.input.setTouchDevice(enabled);
  }

  startRace(
    carId: CarId,
    previousBestLapMs: number | null,
    cameraMode?: CameraMode,
    playerPalette?: CarPalette,
    totalLaps?: number,
    tire: TireId = 'standard',
    weather?: WeatherConfig,
    rulesMode: RaceRulesMode = 'classic',
  ): void {
    if (this.destroyed) return;
    void this.audio.unlock();
    this.selectedCar = carId;
    this.previousBestLapMs = previousBestLapMs;
    this.raceStats.reset();
    const voxelWorld = new VoxelWorldQuery(
      this.track,
      this.renderer.voxelWorld.grid,
      this.customGates ?? undefined,
      getEventBoundaryOptions(this.track.id),
    );
    this.race = new RaceSim(voxelWorld, carId, { playerPalette, totalLaps, playerTire: tire, weather, rulesMode });
    this.applyDebugRaceFlags();
    this.renderer.setWeather(this.race.currentWeather.rain, this.race.currentWeather.wetness);
    this.renderer.setRacers(this.race.racers, cameraMode);
    this.renderer.resetMarks();
    this.renderer.clearArcade();
    this.mode = 'countdown';
    this.prevGateIndex = -1;
    this.countdownRemaining = 3;
    this.countdownLastShown = 3;
    this.goTimer = 0;
    this.accumulator = 0;
    this.snapshotTimer = 0;
    this.input.clearTouch();
    this.audio.beep(420, 0.09, 0.12);
    this.emitSnapshot();
  }

  startExplore(cameraMode?: CameraMode): void {
    if (this.destroyed) return;
    void this.audio.unlock();
    const lead = this.renderer.getAttractLeadState(this.visualTime);
    this.selectedCar = lead.carId;
    const voxelWorld = new VoxelWorldQuery(
      this.track,
      this.renderer.voxelWorld.grid,
      this.customGates ?? undefined,
      // Free roam stays open even where the event corridor is walled
      // for M/L races (V3.1 item 1).
      { ...getEventBoundaryOptions(this.track.id), boundary: 'open' },
    );
    this.race = new RaceSim(voxelWorld, lead.carId, {
      playerPalette: lead.palette,
      explore: true,
      initialPose: lead,
    });
    this.applyDebugRaceFlags();
    this.renderer.setWeather(0, 0);
    this.renderer.setRacers(this.race.racers, cameraMode, true);
    this.renderer.resetMarks();
    this.renderer.clearArcade();
    this.mode = 'explore';
    this.lastNearHubId = null;
    this.onlineSync = null;
    this.netClient = null;
    this.accumulator = 0;
    this.snapshotTimer = 0;
    this.input.clearTouch();
    this.emitSnapshot();
  }

  startOnlineRace(
    track: Track,
    participants: RaceParticipant[],
    localPlayerId: string,
    client: NetTransport,
    cameraMode?: CameraMode,
    totalLaps?: number,
    isSpectator = false,
    weather?: WeatherConfig,
  ): void {
    if (this.destroyed) return;
    void this.audio.unlock();
    // World events (W13): prime the shared runtime first so renderer and
    // sim run on the voxel world, identically to the server's build.
    // Density is pinned to 1 here: the server primes its grid at the
    // default bucket (server/room.ts calls primeWorldEventRuntime with no
    // density), and any other bucket would move tree/rock colliders and
    // desync the race. Low-end sparseness is an offline-only win (W14).
    const eventRuntime = isWorldEventTrackId(track.id)
      ? getWorldEventRuntimeSync(track.id, 1, PROFILES.S)
      : null;
    if (isWorldEventTrackId(track.id) && !eventRuntime) {
      void primeWorldEventRuntime(track.id, 1, PROFILES.S)
        .then(() => this.startOnlineRace(track, participants, localPlayerId, client, cameraMode, totalLaps, isSpectator, weather))
        .catch(() => undefined);
      return;
    }
    const effectiveTrack = eventRuntime?.track ?? track;
    const hadCustom = this.customGates !== null;
    this.customGates = eventRuntime?.gates ?? null;
    if (hadCustom || effectiveTrack.id !== this.track.id || effectiveTrack !== this.track) {
      this.track = effectiveTrack;
      this.eventMarkers =
        effectiveTrack.id === 'event:alpine:grand-tour' ? getEventMarkers(effectiveTrack.worldWidth / REF_W) : null;
      this.renderer.dispose();
      this.renderer = new Renderer3D(
        this.canvas,
        effectiveTrack,
        eventRuntime?.grid,
        eventRuntime?.gates,
        this.eventMarkers ?? undefined,
        eventRuntime?.pkg.graph,
      );
      this.renderer.setReducedMotion(this.reducedMotion);
      this.renderer.setDrivingLineMode(this.drivingLineMode);
    }
    const worldOverride = eventRuntime
      ? createWorldForEvent(eventRuntime.pkg, eventRuntime.event, eventRuntime.grid).query
      : undefined;
    this.onlineSync = new NetRaceSync(
      this.track,
      participants,
      isSpectator ? '__spectator__' : localPlayerId,
      totalLaps,
      isSpectator,
      worldOverride,
      weather,
    );
    this.netClient = client;
    this.race = this.onlineSync.sim;
    this.selectedCar = this.race.player.carId;
    this.onlineWeather = new WeatherTimeline(weather ?? { mode: 'clear', seed: 1 });
    const initialWeather = this.onlineWeather.at(0);
    this.renderer.setWeather(initialWeather.rain, initialWeather.wetness);
    this.renderer.setRacers(this.race.racers, cameraMode, false);
    this.renderer.resetMarks();
    this.raceStats.reset();
    this.mode = 'online';
    this.accumulator = 0;
    this.snapshotTimer = 0;
    this.netInputTimer = 0;
    this.input.clearTouch();
    this.audio.beep(420, 0.09, 0.12);
    this.callbacks.onSnapshot(this.onlineSync.toHudSnapshot());
  }

  applyOnlineSnapshot(snapshot: WorldSnapshot): void {
    if (!this.onlineSync || this.mode !== 'online') return;
    const prevMode = this.onlineSync.currentMode;
    this.onlineSync.applyServerSnapshot(snapshot);
    if (prevMode === 'countdown' && snapshot.mode === 'racing') {
      this.goTimer = 0.78;
      this.audio.beep(980, 0.2, 0.18);
    }
  }

  finishOnlineRace(results: RaceResults): void {
    if (this.mode !== 'online') return;
    this.mode = 'finished';
    this.audio.updateEngine(0, 1, false, false, false);
    this.callbacks.onFinished({ ...results, stats: this.raceStats.result() });
  }

  pause(): void {
    if (this.mode !== 'racing' && this.mode !== 'countdown') return;
    this.pausedFrom = this.mode;
    this.mode = 'paused';
    this.input.clearKeys();
    this.input.clearTouch();
    this.audio.updateEngine(0, 1, false, false, false);
    this.callbacks.onPause();
  }

  resume(): void {
    if (this.mode !== 'paused') return;
    this.mode = this.pausedFrom;
    this.lastFrame = performance.now();
    this.input.clearKeys();
    this.input.clearTouch();
  }

  quitToTitle(): void {
    this.renderer.exitGarage();
    this.renderer.setWeather(0, 0);
    this.mode = 'attract';
    this.race = null;
    this.accumulator = 0;
    this.input.clearTouch();
    this.input.clearKeys();
    this.audio.updateEngine(0, 1, false, false, false);
  }

  enterGarage(carId: CarId, palette: CarPalette, number: number, focus: GarageFocus = 'overview'): void {
    if (this.destroyed) return;
    this.mode = 'garage';
    this.renderer.setGarageCar(carId, palette, number);
    this.renderer.setGarageFocus(focus);
  }

  updateGarageCar(carId: CarId, palette: CarPalette, number: number): void {
    this.renderer.setGarageCar(carId, palette, number);
  }

  setGarageFocus(focus: GarageFocus): void {
    this.renderer.setGarageFocus(focus);
  }

  orbitGarage(deltaYaw: number, deltaPitch: number): void {
    this.renderer.orbitGarageCamera(deltaYaw, deltaPitch);
  }

  exitGarage(): void {
    this.renderer.exitGarage();
    if (this.mode === 'garage') {
      this.mode = 'attract';
    }
  }

  debugState(): Record<string, number | string> {
    return {
      mode: this.mode,
      track: this.track.id,
      countdown: this.countdownRemaining,
      visualTime: this.visualTime,
      elapsed: this.race?.elapsed ?? 0,
    };
  }

  /** Read-only metrics bridge used by the opt-in local world debugger. */
  /** V3 hypsometric overlay data: downsampled heightfield (wu) for the debug elevation canvas. */
  debugElevationData(): { cols: number; rows: number; minWu: number; maxWu: number; heights: number[] } | null {
    const grid = this.renderer.voxelWorld.grid;
    if (!grid) return null;
    const targetCols = 256;
    const strideX = Math.max(1, Math.ceil(grid.colsX / targetCols));
    const cols = Math.ceil(grid.colsX / strideX);
    const rows = Math.ceil(grid.colsY / strideX);
    const heights = new Array<number>(cols * rows);
    let minWu = Infinity;
    let maxWu = -Infinity;
    for (let r = 0; r < rows; r += 1) {
      const cy = Math.min(grid.colsY - 1, r * strideX);
      for (let c = 0; c < cols; c += 1) {
        const cx = Math.min(grid.colsX - 1, c * strideX);
        const h = grid.getHeightWu(cx, cy);
        heights[r * cols + c] = h;
        if (h < minWu) minWu = h;
        if (h > maxWu) maxWu = h;
      }
    }
    return { cols, rows, minWu, maxWu, heights };
  }

  debugWorldSnapshot(): Record<string, number | string | null> {
    const grid = this.renderer.voxelWorld.grid;
    const racer = this.race?.player ?? null;
    const hit = racer && this.race ? this.race.world.nearestRoadPoint(racer.x, racer.y) : null;
    const sample = racer && this.race ? this.race.world.surfaceAt(racer.x, racer.y) : null;
    const typedArrayBytes =
      grid.heights.byteLength +
      grid.materials.byteLength +
      grid.flags.byteLength +
      grid.deckLevels.byteLength;
    const colX = racer ? grid.worldToColX(racer.x) : 0;
    const colY = racer ? grid.worldToColY(racer.y) : 0;
    const centerZ = racer ? grid.getHeightWu(colX, colY) : 0;
    const slopeX = racer && grid.inBoundsCol(colX + 1, colY)
      ? (grid.getHeightWu(colX + 1, colY) - centerZ) / 2
      : 0;
    const slopeY = racer && grid.inBoundsCol(colX, colY + 1)
      ? (grid.getHeightWu(colX, colY + 1) - centerZ) / 2
      : 0;
    const deckZ = racer ? grid.getDeckHeightWu(colX, colY) : null;
    let measuredRoadWidthWu = this.track.width;
    if (racer) {
      const measureHeading = Math.atan2(hit?.ty ?? Math.sin(racer.angle), hit?.tx ?? Math.cos(racer.angle));
      const nx = -Math.sin(measureHeading);
      const ny = Math.cos(measureHeading);
      const isRoadSurface = (x: number, y: number): boolean => {
        const cx = grid.worldToColX(x);
        const cy = grid.worldToColY(y);
        if (!grid.inBoundsCol(cx, cy)) return false;
        const idx = cy * grid.colsX + cx;
        const mat = grid.materials[idx];
        return (
          (grid.flags[idx] & FLAG_ROAD) !== 0 ||
          mat === MAT_ASPHALT ||
          mat === MAT_DIRT ||
          grid.deckLevels[idx] > grid.heights[idx]
        );
      };
      const measureX = isRoadSurface(racer.x, racer.y) ? racer.x : hit?.x ?? racer.x;
      const measureY = isRoadSurface(racer.x, racer.y) ? racer.y : hit?.y ?? racer.y;
      const edgeDistance = (sign: 1 | -1): number => {
        let last = 0;
        for (let distance = grid.voxelXYSizeWu; distance <= 240; distance += grid.voxelXYSizeWu) {
          if (!isRoadSurface(measureX + nx * sign * distance, measureY + ny * sign * distance)) break;
          last = distance;
        }
        return last;
      };
      if (isRoadSurface(measureX, measureY)) {
        const measured = edgeDistance(1) + edgeDistance(-1) + grid.voxelXYSizeWu;
        if (measured > 0) measuredRoadWidthWu = measured;
      }
    }
    return {
      mode: this.mode,
      track: this.track.id,
      worldWidthWu: grid.worldWidth,
      worldHeightWu: grid.worldHeight,
      colsX: grid.colsX,
      colsY: grid.colsY,
      columns: grid.colsX * grid.colsY,
      typedArrayBytes,
      activeChunks: this.renderer.voxelWorld.chunks.activeChunkCount,
      queuedChunks: this.renderer.voxelWorld.chunks.queuedChunkCount,
      carX: racer?.x ?? null,
      carY: racer?.y ?? null,
      carZ: racer?.z ?? null,
      carSpeedWuPerSec: racer ? Math.hypot(racer.vx, racer.vy) : null,
      carHeadingRad: racer?.angle ?? null,
      nearestRoadDistanceWu: hit?.distance ?? null,
      roadWidthWu: measuredRoadWidthWu,
      roadWidthCarLengths: measuredRoadWidthWu / 25.4,
      localGradePercent: Math.hypot(slopeX, slopeY) * 100,
      currentMaterialId: racer ? grid.getMaterial(colX, colY) : null,
      deckHeightWu: deckZ,
      props: grid.props.length,
      dirt: sample?.dirt ?? null,
      elapsed: this.race?.elapsed ?? 0,
      nextCheckpoint: racer?.nextGate ?? null,
      routeDistanceWu: racer?.s ?? null,
      lateralSignedWu: hit?.side ?? null,
      trackWidthWu: this.track.width,
      surfaceGrip: sample?.materialGrip ?? null,
      surfaceDrag: sample?.materialDrag ?? null,
      surfaceDirt: sample?.dirt ?? null,
      climbBlockCount:
        this.race?.world instanceof VoxelWorldQuery ? this.race.world.climbBlockCount : null,
      aiSteer: this.debugLastAiInput?.steer ?? null,
      aiGas: this.debugLastAiInput ? (this.debugLastAiInput.gas ? 1 : 0) : null,
      aiBrake: this.debugLastAiInput ? (this.debugLastAiInput.brake ? 1 : 0) : null,
      aiCurvature: this.debugAutopilot ? this.debugLastAiCurvature : null,
      debugTimeScale: this.debugTimeScale,
      debugPaused: this.debugPaused ? 1 : 0,
      debugGodMode: this.debugGodMode ? 1 : 0,
      debugTopSpeedOverride: this.debugTopSpeedOverride,
      debugFreeFly: this.debugFreeFly ? 1 : 0,
      debugAutopilot: this.debugAutopilot ? 1 : 0,
      debugGradeDragFactor: this.debugGradeDragFactor,
      debugContactProbe: this.debugContactProbe ? 1 : 0,
      contactZPhysicsWu: racer?.z ?? null,
      contactZMeshWu: racer ? grid.columnTopWu(colX, colY) : null,
      contactDeltaWu: racer ? Math.abs((racer.z ?? 0) - grid.columnTopWu(colX, colY)) : null,
      contactLevel: racer ? grid.columnTopLevel(colX, colY) : null,
      contactZBaseWu: grid.voxelZBaseWu,
      contactSource: racer ? grid.surfaceSourceAtWorld(racer.x, racer.y, racer.z ?? 0) : null,
      contactZHintWu: racer?.z ?? null,
      voxelXYSizeWu: grid.voxelXYSizeWu,
      voxelZSizeWu: grid.voxelZSizeWu,
      carLengthVoxels: 25.4 / grid.voxelXYSizeWu,
      carWidthVoxels: 14 / grid.voxelXYSizeWu,
      playerHp: racer?.hp ?? null,
      playerStuckTime: racer?.stuckTime ?? null,
    };
  }

  /** Teleport the debug free-roam player without applying collision/damage. */
  debugTeleportWu(x: number, y: number, headingRad = 0): boolean {
    const racer = this.race?.player;
    const world = this.race?.world;
    if (!racer || !world || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const grid = world instanceof VoxelWorldQuery ? world.grid : null;
    const meshTopHint = grid
      ? grid.columnTopWu(grid.worldToColX(x), grid.worldToColY(y))
      : racer.z ?? 0;
    let z = world.groundHeightFor(x, y, meshTopHint);
    if (grid && z < meshTopHint - 0.5) z = meshTopHint;
    racer.x = x;
    racer.y = y;
    racer.z = z;
    racer.vx = 0;
    racer.vy = 0;
    racer.vz = 0;
    racer.angle = headingRad;
    racer.prevX = x;
    racer.prevY = y;
    racer.prevZ = z;
    racer.prevAngle = headingRad;
    racer.airborne = false;
    racer.stuckTime = 0;
    racer.s = world.nearestRoadPoint(x, y).s;
    return true;
  }

  debugSetCameraMode(mode: CameraMode): void {
    this.renderer.setCameraMode(mode);
  }

  debugSetReferenceOverlay(enabled: boolean, opacity: number): void {
    this.renderer.setDebugReferenceOverlay(enabled, opacity);
  }

  debugSetSlopeHeatmap(enabled: boolean, opacity: number): void {
    this.renderer.setDebugSlopeHeatmap(enabled, opacity);
  }

  debugSetVoxelOutline(enabled: boolean): void {
    this.renderer.setDebugVoxelOutline(enabled);
  }

  debugSetTimeScale(scale: number): number {
    this.debugTimeScale = Number.isFinite(scale) ? clamp(scale, 0.1, 3) : 1;
    return this.debugTimeScale;
  }

  debugSetPaused(paused: boolean): void {
    this.debugPaused = paused;
    if (paused) this.accumulator = 0;
  }

  debugStepFrame(): boolean {
    if (!this.race || this.destroyed) return false;
    if (this.mode === 'racing' || this.mode === 'explore') {
      this.accumulator += FIXED_STEP;
      this.updateRace(0);
      return true;
    }
    if (this.mode === 'countdown') {
      this.updateCountdown(FIXED_STEP);
      return true;
    }
    if (this.mode === 'finished') {
      this.updateFinished(FIXED_STEP);
      return true;
    }
    return false;
  }

  debugSetGodMode(enabled: boolean): void {
    this.debugGodMode = enabled;
    this.applyDebugRaceFlags();
    const racer = this.race?.player;
    if (enabled && racer) {
      if (racer.maxHp !== undefined) racer.hp = racer.maxHp;
      racer.wreckTimer = 0;
      racer.stunTimer = 0;
      racer.stuckTime = 0;
      racer.corridorTime = 0;
    }
  }

  debugSetTopSpeedOverride(topSpeedWuPerSec: number | null): void {
    this.debugTopSpeedOverride =
      topSpeedWuPerSec !== null && Number.isFinite(topSpeedWuPerSec) && topSpeedWuPerSec > 0
        ? topSpeedWuPerSec
        : null;
    this.applyDebugRaceFlags();
  }

  debugSetFreeFly(enabled: boolean): void {
    this.debugFreeFly = enabled;
    this.renderer.setDebugFreeFly(enabled);
    if (enabled) {
      this.input.clearKeys();
      this.input.clearTouch();
    }
  }

  debugSetAutopilot(enabled: boolean): void {
    this.debugAutopilot = enabled;
  }

  debugSetExploreSurfaceCaps(caps: { grass?: number; dirt?: number; sand?: number }): void {
    const clampShare = (value: number | undefined, fallback: number): number =>
      value !== undefined && Number.isFinite(value) ? Math.min(1.5, Math.max(0.05, value)) : fallback;
    this.debugExploreCaps = {
      grass: clampShare(caps.grass, this.debugExploreCaps.grass),
      dirt: clampShare(caps.dirt, this.debugExploreCaps.dirt),
      sand: clampShare(caps.sand, this.debugExploreCaps.sand),
    };
    this.applyDebugRaceFlags();
  }

  /** V3 optional grade drag (explore only, default 0 = off). */
  debugSetGradeDragFactor(factor: number): void {
    this.debugGradeDragFactor = Number.isFinite(factor) ? Math.min(5, Math.max(0, factor)) : 0;
    this.applyDebugRaceFlags();
  }

  debugResetToRoad(): boolean {
    const racer = this.race?.player;
    const world = this.race?.world;
    if (!racer || !world) return false;
    const hit = world.nearestRoadPoint(racer.x, racer.y);
    return this.debugTeleportWu(hit.x, hit.y, Math.atan2(hit.ty, hit.tx));
  }

  debugSetContactProbe(enabled: boolean): void {
    this.debugContactProbe = enabled;
    this.renderer.setDebugContactProbe(enabled);
  }

  debugSetRouteOverlay(enabled: boolean): void {
    this.debugRouteOverlay = enabled;
    const world = this.race?.world;
    this.renderer.setDebugCorridorHalfWidth(
      world instanceof VoxelWorldQuery && world.boundaryMode !== 'open' ? world.corridorHalfWidthWu : null,
    );
    this.renderer.setDebugRouteOverlay(enabled);
  }

  debugSpawnCarAtCamera(): boolean {
    const pose = this.renderer.getDebugFreeFlyPose();
    if (!pose) return false;
    return this.debugTeleportWu(pose.x, pose.y, pose.headingRad);
  }

  debugCanvasDataUrl(): string {
    return this.renderer.debugTopdownGridDataUrl();
  }

  getNetDebugStats(): NetDebugStats | null {
    if (!this.onlineSync) return null;
    return this.onlineSync.getDebugStats(this.netClient?.pingMs ?? null);
  }

  cycleSpectator(dir: 1 | -1 = 1): { id: string; label: string } | null {
    return this.onlineSync?.cycleSpectateTarget(dir) ?? null;
  }

  getSpectateTarget(): { id: string; label: string } | null {
    return this.onlineSync?.getSpectateTarget() ?? null;
  }

  debugFinishRace(): boolean {
    if (!this.race) return false;
    this.mode = 'racing';
    this.goTimer = 0;
    let steps = 0;
    while (!this.race.playerFinished && steps < 120 * 150) {
      const input = computeAiInput(this.race.player, this.race.racers, this.race.world, this.race.elapsed);
      this.race.update(1 / 120, input);
      steps += 1;
    }
    if (!this.race.playerFinished) return false;
    this.finishRace();
    return true;
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.detachWindowListeners();
    this.motionQuery?.removeEventListener('change', this.handleMotionChange);
    this.renderer.dispose();
    this.audio.dispose();
  }

  private handleMotionChange = (): void => {
    this.reducedMotion = Boolean(this.motionQuery?.matches);
    this.renderer.setReducedMotion(this.reducedMotion);
  };

  private attachWindowListeners(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibility);
  }

  private detachWindowListeners(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibility);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    const gameKeys = [
      'ArrowLeft',
      'ArrowRight',
      'ArrowDown',
      'ArrowUp',
      'KeyA',
      'KeyD',
      'KeyS',
      'Space',
      'Escape',
      'KeyP',
      'KeyV',
      'KeyR',
    ];
    const isDriving =
      this.mode === 'racing' || this.mode === 'countdown' || this.mode === 'explore' || this.mode === 'online';
    if (gameKeys.includes(event.code) && isDriving) {
      event.preventDefault();
    }
    if (event.code === 'KeyV' && isDriving) {
      if (!event.repeat) {
        const next = this.renderer.cycleCamera();
        this.callbacks.onCameraChange?.(next);
      }
      return;
    }
    if (event.code === 'KeyR' && (this.mode === 'racing' || this.mode === 'countdown' || this.mode === 'explore')) {
      if (!event.repeat) this.resetCar();
      return;
    }
    if (event.code === 'KeyE' && this.mode === 'explore' && this.nearEventTrackId) {
      if (!event.repeat) this.callbacks.onStartEventFromTour?.(this.nearEventTrackId);
      return;
    }
    if (event.code === 'Escape' || event.code === 'KeyP') {
      if (!event.repeat) {
        if (this.mode === 'explore' && event.code === 'Escape') {
          this.quitToTitle();
          this.callbacks.onExitExplore?.();
        } else if (this.mode === 'racing' || this.mode === 'countdown') {
          this.pause();
        }
      }
      return;
    }
    this.input.setKey(event.code, true, event.repeat);
    if (isDriving) void this.audio.unlock();
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.input.setKey(event.code, false);
  };

  private handleWindowBlur = (): void => {
    this.input.clearKeys();
    this.input.clearTouch();
    if (this.mode === 'racing' || this.mode === 'countdown') this.pause();
  };

  private handleVisibility = (): void => {
    if (document.hidden && (this.mode === 'racing' || this.mode === 'countdown')) {
      this.pause();
    }
  };

  private frame = (now: number): void => {
    if (this.destroyed) return;
    const frameDt = clamp((now - this.lastFrame) / 1000, 0, 0.1);
    this.lastFrame = now;
    this.visualTime += frameDt;
    try {
      this.input.update(frameDt);
      if (this.input.consumePauseRequest()) {
        if (this.mode === 'racing' || this.mode === 'countdown') this.pause();
      }
      if (this.input.consumeCameraRequest() && (this.mode === 'racing' || this.mode === 'countdown' || this.mode === 'explore' || this.mode === 'online')) {
        const next = this.renderer.cycleCamera();
        this.callbacks.onCameraChange?.(next);
      }
      if (this.input.consumeResetRequest() && (this.mode === 'racing' || this.mode === 'countdown' || this.mode === 'explore')) {
        this.resetCar();
      }
      const simDt = this.mode === 'online' ? frameDt : frameDt * this.debugTimeScale;
      const debugPausable =
        this.mode === 'countdown' || this.mode === 'racing' || this.mode === 'explore' || this.mode === 'finished';
      if (this.debugPaused && debugPausable) {
        this.renderCurrentFrame(0);
      } else if (this.mode === 'attract') {
        this.renderer.renderAttract(this.visualTime, frameDt);
      } else if (this.mode === 'garage') {
        this.renderer.renderGarage(frameDt);
      } else if (this.mode === 'editor') {
        const panStep = 240 * frameDt;
        const steer = this.input.getInput();
        if (Math.abs(steer.steer) > 0.1) this.panEditor(steer.steer * panStep, 0);
        this.renderer.renderEditor(this.editorFocusX, this.editorFocusY, this.editorZoomY, this.visualTime, frameDt);
      } else if (this.mode === 'countdown') {
        this.updateCountdown(simDt);
      } else if (this.mode === 'racing' || this.mode === 'explore') {
        this.updateRace(simDt);
      } else if (this.mode === 'online') {
        this.updateOnline(frameDt);
      } else if (this.mode === 'paused') {
        this.renderCurrentFrame(0);
      } else if (this.mode === 'finished') {
        this.updateFinished(simDt);
      }
    } catch (error) {
      console.error(error);
      this.mode = 'error';
      this.callbacks.onError('Game gagal dimuat. Coba muat ulang.');
      return;
    }

    if (!this.destroyed && this.mode !== 'error') {
      this.raf = requestAnimationFrame(this.frame);
    }
  };

  private updateCountdown(dt: number): void {
    if (!this.race) return;
    this.countdownRemaining = Math.max(0, this.countdownRemaining - dt);
    const shown = Math.ceil(this.countdownRemaining);
    if (shown !== this.countdownLastShown && shown > 0) {
      this.countdownLastShown = shown;
      this.audio.beep(shown === 1 ? 740 : 600, 0.1, 0.14);
    }
    this.race.elapsed = 0;
    if (this.countdownRemaining <= 0) {
      this.mode = 'racing';
      this.goTimer = 0.95;
      this.audio.beep(980, 0.2, 0.18);
    }
    this.renderCurrentFrame(dt);
    this.snapshotTimer += dt;
    if (this.snapshotTimer >= 0.06) {
      this.snapshotTimer = 0;
      this.emitSnapshot();
    }
    this.audio.updateEngine(0, 1, false, false, false);
  }

  private updateFinished(dt: number): void {
    if (!this.race) {
      this.renderCurrentFrame(0);
      return;
    }
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < 16) {
      this.race.stepPostFinish(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }
    const weather = this.onlineSync
      ? this.onlineWeather.at(this.race.elapsed)
      : this.race.currentWeather;
    this.applyWeather(weather, dt, false);
    const alpha = clamp(this.accumulator / FIXED_STEP, 0, 1);
    this.renderCurrentFrame(dt, alpha);
  }

  private updateRace(dt: number): void {
    if (!this.race) return;
    this.goTimer = Math.max(0, this.goTimer - dt);
    this.accumulator += dt;
    let playerInput: PlayerInput;
    if (this.debugFreeFly) {
      playerInput = { steer: 0, brake: false, nitro: false, pause: false };
    } else if (this.debugAutopilot) {
      playerInput = computeAiInput(this.race.player, this.race.racers, this.race.world, this.race.elapsed);
      this.debugLastAiInput = playerInput;
      this.debugLastAiCurvature = this.race.world.curvatureAt(this.race.player.s + 26, 96);
    } else {
      playerInput = this.input.getInput();
    }
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < 16) {
      const stepInput =
        steps === 0
          ? playerInput
          : { ...playerInput, firePowerUp: false, cyclePowerUp: false };
      this.race.update(FIXED_STEP, stepInput);
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }

    const arcadeEvents = this.race.drainArcadeFx();
    for (const ev of arcadeEvents) {
      if (!ev.racerId || ev.racerId === this.race.player.id || ev.kind === 'explosion' || ev.kind === 'barge' || ev.kind === 'wreck') {
        this.audio.arcadeFx(ev.kind);
      }
    }
    this.renderer.syncArcade(this.race.arcadeState, this.race.racers, arcadeEvents, this.race.elapsed, dt);

    this.impactSoundCooldown = Math.max(0, this.impactSoundCooldown - dt);
    if (this.race.player.impact > 0.34 && this.impactSoundCooldown <= 0) {
      this.audio.impact(this.race.player.impact, this.race.player.impactKind);
      this.impactSoundCooldown = 0.24;
    }
    this.updateRaceAudio(this.race.player, true, this.race.currentWeather);
    this.applyWeather(this.race.currentWeather, dt, this.mode === 'racing');
    if (this.mode === 'racing') this.raceStats.update(dt, this.race.player);

    const alpha = clamp(this.accumulator / FIXED_STEP, 0, 1);
    this.renderCurrentFrame(dt, alpha);
    this.snapshotTimer += dt;
    if (this.snapshotTimer >= 0.075) {
      this.snapshotTimer = 0;
      this.emitSnapshot();
    }

    if (this.race.playerFinished) {
      this.finishRace();
    }
  }

  private updateOnline(dt: number): void {
    if (!this.onlineSync || !this.netClient) return;
    this.goTimer = Math.max(0, this.goTimer - dt);
    this.accumulator += dt;
    const playerInput = this.input.getInput();

    let lastSeq = 0;
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < 16) {
      if (!this.onlineSync.isSpectator) {
        lastSeq = this.onlineSync.predictLocal(playerInput, FIXED_STEP);
      }
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }

    this.netInputTimer += dt;
    const inputChanged =
      !this.lastSentInput ||
      this.lastSentInput.steer !== playerInput.steer ||
      this.lastSentInput.brake !== playerInput.brake ||
      this.lastSentInput.nitro !== playerInput.nitro ||
      this.lastSentInput.gas !== playerInput.gas;
    if (!this.onlineSync.isSpectator && lastSeq > 0 && (inputChanged || this.netInputTimer >= 0.016)) {
      this.netInputTimer = 0;
      this.lastSentInput = { ...playerInput };
      this.netClient.sendInput(lastSeq, playerInput, this.onlineSync.getRecentInputs(8));
    }

    this.onlineSync.updateVisuals(dt, Date.now());
    const renderPlayer = this.onlineSync.getRenderPlayer();
    const renderRacers = this.onlineSync.getRenderRacers();

    this.impactSoundCooldown = Math.max(0, this.impactSoundCooldown - dt);
    if (renderPlayer.impact > 0.34 && this.impactSoundCooldown <= 0) {
      this.audio.impact(renderPlayer.impact, renderPlayer.impactKind);
      this.impactSoundCooldown = 0.24;
    }
    const curWeather = this.onlineWeather.at(this.onlineSync.sim.elapsed);
    this.updateRaceAudio(renderPlayer, this.onlineSync.currentMode === 'racing', curWeather);
    this.applyWeather(curWeather, dt, this.onlineSync.currentMode === 'racing');
    if (this.onlineSync.currentMode === 'racing') this.raceStats.update(dt, renderPlayer);

    const alpha = clamp(this.accumulator / FIXED_STEP, 0, 1);
    const snapshotMode = this.onlineSync.currentMode === 'countdown' ? 'countdown' : 'racing';
    this.renderer.renderRace(
      renderRacers,
      renderPlayer,
      this.visualTime,
      dt,
      renderPlayer.impact,
      snapshotMode,
      alpha,
    );

    this.snapshotTimer += dt;
    if (this.snapshotTimer >= 0.075) {
      this.snapshotTimer = 0;
      this.callbacks.onSnapshot(this.onlineSync.toHudSnapshot());
    }
  }

  private finishRace(): void {
    if (!this.race) return;
    this.race.completeRace();
    const results = { ...this.race.results(this.previousBestLapMs), stats: this.raceStats.result() };
    this.mode = 'finished';
    this.audio.updateEngine(0, 1, false, false, false);
    this.emitSnapshot();
    this.callbacks.onFinished(results);
  }

  private renderCurrentFrame(dt: number, alpha = 1): void {
    if (!this.race) {
      this.renderer.renderAttract(this.visualTime, dt);
      return;
    }
    const snapshotMode =
      this.mode === 'paused'
        ? 'paused'
        : this.mode === 'finished'
          ? 'finished'
          : this.mode === 'countdown'
            ? 'countdown'
            : 'racing';
    this.renderer.renderRace(
      this.race.racers,
      this.race.player,
      this.visualTime,
      dt,
      this.race.player.impact,
      snapshotMode,
      alpha,
    );
  }

  private emitSnapshot(): void {
    if (!this.race) return;
    const countdown =
      this.mode === 'countdown'
        ? Math.max(1, Math.ceil(this.countdownRemaining))
        : this.mode === 'racing' && this.goTimer > 0
          ? 0
          : null;
    const snapshot = this.race.snapshot(
      this.mode === 'countdown' ? 'countdown' : this.mode === 'explore' ? 'explore' : 'racing',
      countdown,
    );
    // Checkpoint-pass chime (W6): nextGateIndex advance = gate cleared.
    if (snapshot.nextGateIndex !== undefined) {
      if (this.prevGateIndex >= 0 && snapshot.nextGateIndex !== this.prevGateIndex && this.mode === 'racing') {
        this.audio.beep(880, 0.12, 0.15);
      }
      this.prevGateIndex = snapshot.nextGateIndex;
    }
    // Free-roam tour prompt (W9): nearest event marker while exploring.
    if (this.mode === 'explore' && this.eventMarkers && this.race) {
      snapshot.eventMarkers = this.eventMarkers;
      const near = nearestEventMarker(this.eventMarkers, this.race.player.x, this.race.player.y, 70);
      this.nearEventTrackId = near?.trackId ?? null;
      if (near) snapshot.nearEvent = { trackId: near.trackId, name: near.name };
      // Hub discovery (W10): fire once per entry into a hub radius.
      if (this.tourHubs) {
        const hub = nearestTourHub(this.tourHubs, this.race.player.x, this.race.player.y, 70);
        if (hub) {
          snapshot.nearHub = { hubId: hub.id, name: hub.name };
          if (hub.id !== this.lastNearHubId) {
            this.lastNearHubId = hub.id;
            this.callbacks.onHubDiscovered?.(hub.id);
          }
        } else {
          this.lastNearHubId = null;
        }
      }
    } else {
      this.nearEventTrackId = null;
    }
    this.callbacks.onSnapshot(snapshot);
  }

}
