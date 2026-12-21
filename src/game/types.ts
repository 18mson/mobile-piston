export type CarId =
  | 'mcqueen'
  | 'luigi'
  | 'guido'
  | 'sally'
  | 'chick'
  | 'mater'
  | 'doc'
  | 'cruz'
  | 'francesco'
  | 'storm'
  | 'ramone'
  | 'fillmore'
  | 'finn'
  | 'shu'
  | 'king';
export type BuiltinTrackId = 'lereng-kopi' | 'pelabuhan' | 'rimba-lumpur' | 'touge-haruna' | 'alpine-crossroads';
/** The open-world blockout builtin track (single source for id comparisons). */
export const ALPINE_CROSSROADS_ID = 'alpine-crossroads' as const satisfies BuiltinTrackId;
/** Dynamic world-event track id: `event:<worldId>:<eventId>` (plan §7.4). */
export type WorldEventTrackId = `event:${string}:${string}`;
export type TrackId = BuiltinTrackId | WorldEventTrackId;

export function formatWorldEventTrackId(worldId: string, eventId: string): WorldEventTrackId {
  return `event:${worldId}:${eventId}`;
}

export function parseWorldEventTrackId(id: string): { worldId: string; eventId: string } | null {
  const match = /^event:([^:]+):(.+)$/.exec(id);
  return match ? { worldId: match[1], eventId: match[2] } : null;
}

export function isWorldEventTrackId(id: string): id is WorldEventTrackId {
  return parseWorldEventTrackId(id) !== null;
}
export type TrackTheme = 'coast' | 'highland' | 'wetland' | 'mountain';
/** Road surfaces other than asphalt. Puddles can sit on top of dirt (mud puddles). */
export type SurfaceKind = 'dirt' | 'puddle';
export type TireId = 'standard' | 'grip' | 'rain' | 'terrain';
export type WeatherMode = 'clear' | 'rain' | 'dynamic';
export type RaceRulesMode = 'classic' | 'arcade';
export type PowerUpId = 'shunt' | 'nitro' | 'shield' | 'barge' | 'mine' | 'repair';

export interface ArcadePickup {
  id: number;
  x: number;
  y: number;
  s: number;
  powerUp: PowerUpId;
  cooldown: number;
}

export interface ArcadeProjectile {
  id: number;
  ownerId: string;
  targetId: string | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  life: number;
}

export interface ArcadeMine {
  id: number;
  ownerId: string;
  x: number;
  y: number;
  life: number;
}

export type ArcadeFxKind =
  | 'pickup'
  | 'shunt_fire'
  | 'explosion'
  | 'shield'
  | 'shield_block'
  | 'barge'
  | 'nitro'
  | 'mine_drop'
  | 'repair'
  | 'wreck';

export interface ArcadeFxEvent {
  kind: ArcadeFxKind;
  x: number;
  y: number;
  racerId?: string;
}

export type ScreenName = 'loading' | 'title' | 'garage' | 'racing' | 'paused' | 'results' | 'error';

export interface CarStats {
  topSpeed: number;
  acceleration: number;
  grip: number;
  steerRate: number;
  nitroBoost: number;
  nitroAcceleration: number;
  mass: number;
  rearGrip?: number;
  driftBoost?: number;
  slideAssist?: number;
  /** Fraction of acceleration lost right after a mistake (dirt, wall, bump) at full recovery. Default 0.15. */
  recoverPenalty?: number;
  /** Seconds the mistake penalty takes to fade out. Default 0.6. */
  recoverTime?: number;
}

export type RimStyle = 'disc' | 'spoke' | 'dish';
export type AccessorySlot = 'roof' | 'front' | 'rear' | 'side';

export interface CarCosmetics {
  rim?: string;
  glass?: string;
}

export interface CarUsage {
  races: number;
  laps: number;
  podiums: number;
  driftSeconds: number;
  cleanLaps: number;
  wins: number;
  wetRaces: number;
}

export interface CarPalette {
  body: string;
  shade: string;
  highlight: string;
  stripe: string;
  glass: string;
  wheel: string;
  rim?: {
    color: string;
    style: RimStyle;
  };
  glassGlint?: number;
  accessories?: string[];
}

export interface CarCollision {
  radius: number;
  axleOffset: number;
  circleRadius: number;
}

export interface CarSpec {
  id: CarId;
  name: string;
  kind: string;
  blurb: string;
  number?: number;
  stats: CarStats;
  collision?: CarCollision;
  palette: CarPalette;
}

export interface RacerConfig {
  id: string;
  label: string;
  carId: CarId;
  number: number;
  isPlayer: boolean;
  isHuman?: boolean;
  palette: CarPalette;
  skill: number;
  tire?: TireId;
}

export interface TrackSample {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  dist: number;
}

/**
 * A stretch of non-asphalt road. `start`/`length` are distances along the track (wraps around the lap).
 * dirt: covers the whole road width. puddle: an ellipse centred `lateral` units off the centre line,
 * `length` long and `halfWidth` wide on each side.
 */
export interface SurfaceZone {
  kind: SurfaceKind;
  start: number;
  length: number;
  lateral: number;
  halfWidth: number;
}

export interface BoostPad {
  distance: number;
  lateral: number;
  length: number;
}

export interface Track {
  id: TrackId;
  theme?: TrackTheme;
  name: string;
  subtitle: string;
  width: number;
  shoulder: number;
  /**
   * Optional AI steering lookahead scale (V3.1 data parameter for world
   * events on M/L profiles; absent = 1, legacy behavior).
   */
  aiLookaheadScale?: number;
  worldWidth: number;
  worldHeight: number;
  samples: TrackSample[];
  length: number;
  /**
   * Point-to-point (sprint) track: the road is an open line from `samples[0]` to the last sample, there is no lap
   * counter, and the race ends when a car passes `finishS`. Absent / false = normal closed circuit.
   */
  sprint?: boolean;
  /** Sprint tracks: distance along the road of the start line (the grid sits behind it). Circuits: 0. */
  startS?: number;
  /** Sprint tracks: distance along the road of the finish line. */
  finishS?: number;
  startPoint: { x: number; y: number };
  startHeading: number;
  boostPads: BoostPad[];
  /** Dirt sections and puddles on the road (absent on tracks that are pure asphalt) */
  surfaces?: SurfaceZone[];
  gridSlots: { distance: number; lateral: number }[];
  attract: { fraction: number; offsetX: number; offsetY: number };
  light: { color: string; alpha: number } | null;
}

export interface PlayerInput {
  steer: number;
  brake: boolean;
  nitro: boolean;
  pause: boolean;
  gas?: boolean;
  firePowerUp?: boolean;
  cyclePowerUp?: boolean;
}

export interface RacerState {
  id: string;
  label: string;
  carId: CarId;
  number: number;
  isPlayer: boolean;
  isHuman?: boolean;
  palette: CarPalette;
  skill: number;
  x: number;
  y: number;
  /** Vertical elevation in world units (0 = standard road level). Optional for 2D callers. */
  z?: number;
  /** Vertical velocity in world units/sec. */
  vz?: number;
  /** True while the car is airborne off a ramp or drop. */
  airborne?: boolean;
  angle: number;
  vx: number;
  vy: number;
  steer: number;
  nitro: number;
  nitroActive: boolean;
  drifting: boolean;
  lap: number;
  s: number;
  /** Index of next sequential checkpoint gate to clear (used by voxel gate progression). */
  nextGate?: number;
  progress: number;
  startedLap: boolean;
  passedHalf: boolean;
  finished: boolean;
  finishTime: number | null;
  lapStartTime: number;
  bestLapMs: number | null;
  lastLapMs: number | null;
  lapTimes: number[];
  stuckTime: number;
  impact: number;
  /** What caused the latest impact (for sound/particles). Optional, local-only. */
  impactKind?: 'wall' | 'car';
  /** Tyre compound this car races on (default: standard). */
  tire?: TireId;
  /** Grip multiplier from tyre + weather applied this step (1 = dry road, standard tyre). Local-only. */
  gripMul?: number;
  /** True while the tyres are off the asphalt (dirt/grass). Optional, local-only. */
  offroad?: boolean;
  /** Special road surface under the car this step (dirt section / puddle). Optional, local-only. */
  surface?: SurfaceKind | null;
  padCooldown: number;
  prevX: number;
  prevY: number;
  prevZ?: number;
  prevAngle: number;
  wrongWay: boolean;
  wrongWayTime: number;
  yawRate: number;
  longAccel: number;
  /** Lingering slowdown after dirt / wall / bump, 1 = just made a mistake, fades to 0 (see physics.ts). Optional, synced in online races. */
  recovery?: number;
  /** Seconds spent outside a corridor-warn boundary (W5). Local-only, not synced. */
  corridorTime?: number;
  /** Arcade mode fields (absent in classic mode). */
  hp?: number;
  maxHp?: number;
  wreckTimer?: number;
  powerUps?: PowerUpId[];
  activeSlot?: number;
  shieldTimer?: number;
  stunTimer?: number;
  arcadeBoostTimer?: number;
}

export interface RaceSnapshot {
  mode: 'attract' | 'countdown' | 'racing' | 'finished' | 'explore';
  countdown: number | null;
  time: number;
  laps: number;
  lap: number;
  position: number;
  totalRacers: number;
  nitro: number;
  speed: number;
  bestLapMs: number | null;
  lastLapMs: number | null;
  playerFinished: boolean;
  wrongWay: boolean;
  /** World-event checkpoint progress (W5); absent on spline/builtin tracks. */
  gateCount?: number;
  nextGateIndex?: number;
  /** Player is outside a corridor-warn boundary (HUD warning). */
  offCorridor?: boolean;
  /** Next checkpoint guidance for HUD arrow/minimap (W6). */
  nextGateX?: number;
  nextGateY?: number;
  nextGateS?: number;
  nextGateBearingRad?: number;
  nextGateDistanceWu?: number;
  /** Free-roam tour (W9): event start marker near the player, if any. */
  nearEvent?: { trackId: string; name: string };
  /** Free-roam tour (W9): all event start markers (world coords) for the minimap. */
  eventMarkers?: { x: number; y: number; name: string; trackId: string }[];
  /** Free-roam tour (W10): tour hub within discovery/fast-travel range. */
  nearHub?: { hubId: string; name: string };
  /** Current weather: rain intensity and road wetness, both 0..1 */
  weather?: { rain: number; wetness: number };
  rulesMode?: RaceRulesMode;
  hp?: number;
  maxHp?: number;
  wrecked?: boolean;
  powerUps?: PowerUpId[];
  activeSlot?: number;
  shieldActive?: boolean;
  arcadeBoost?: boolean;
  playerAngle?: number;
  playerX?: number;
  playerY?: number;
  racers: {
    id: string;
    number: number;
    isPlayer: boolean;
    lap: number;
    position: number;
    finished: boolean;
    finishTime: number | null;
    x: number;
    y: number;
    s: number;
    angle?: number;
    nextGate?: number;
  }[];
}

export interface RaceResult {
  id: string;
  label: string;
  carId: CarId;
  number: number;
  isPlayer: boolean;
  position: number;
  timeMs: number | null;
  bestLapMs: number | null;
}

export interface RaceStats {
  driftSeconds: number;
  offroadSeconds: number;
  hits: number;
  cleanLaps: number;
  lapsCompleted: number;
}

export interface RaceResults {
  results: RaceResult[];
  playerPosition: number;
  playerBestLapMs: number | null;
  previousBestLapMs: number | null;
  isNewRecord: boolean;
  totalTimeMs: number;
  totalLaps?: number;
  stats?: RaceStats;
  weather?: WeatherMode;
  tire?: TireId;
}

export type SavedCameraMode = 'top' | 'chase' | 'cockpit';
export type DrivingLineMode = 'off' | 'brake' | 'full';
export type LapCount = 3 | 4 | 5;

export interface CarColorOption {
  id: string;
  label: string;
  palette: CarPalette;
}

export interface TourEventRecord {
  bestMs: number | null;
  stars: number;
}

/** Free-roam tour progression (W10, plan §8.3). Keys are bare event ids. */
export interface TourProgress {
  version: 1;
  completed: Record<string, TourEventRecord>;
  discoveredHubs: string[];
  collectibles: string[];
  xpTour: number;
}

export interface SaveData {
  version: 2;
  selectedCarId: CarId;
  selectedTrackId: TrackId;
  bestLapMs: Partial<Record<string, number>>;
  audioMuted: boolean;
  cameraMode?: SavedCameraMode;
  drivingLineMode?: DrivingLineMode;
  selectedColors?: Partial<Record<CarId, number>>;
  selectedLaps?: LapCount;
  unlocks?: string[];
  selectedTire?: TireId;
  selectedWeather?: WeatherMode;
  selectedRulesMode?: RaceRulesMode;
  xp?: number;
  tour?: TourProgress;
  cosmetics?: Partial<Record<CarId, CarCosmetics>>;
  accessories?: Partial<Record<CarId, Partial<Record<AccessorySlot, string>>>>;
  carUsage?: Partial<Record<CarId, CarUsage>>;
}

export interface HudUpdate {
  screen: 'countdown' | 'racing';
  snapshot: RaceSnapshot;
}

// ---------------------------------------------------------------------------
// Online Multiplayer Protocol Types (shared between client & WebSocket server)
// ---------------------------------------------------------------------------

export interface NetRacerState {
  id: string;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  steer: number;
  nitro: number;
  nitroActive: boolean;
  drifting: boolean;
  impact: number;
  impactKind?: 'wall' | 'car';
  padCooldown?: number;
  wrongWayTime?: number;
  stuckTime?: number;
  lap: number;
  s: number;
  /** Index of next sequential checkpoint gate to clear (used by voxel gate progression). */
  nextGate?: number;
  progress: number;
  startedLap: boolean;
  passedHalf: boolean;
  finished: boolean;
  finishTime: number | null;
  wrongWay: boolean;
  yawRate: number;
  longAccel: number;
  recovery?: number;
}

export interface SequencedInput {
  seq: number;
  input: PlayerInput;
}

export interface WorldSnapshot {
  tick: number;
  elapsed: number;
  mode: 'countdown' | 'racing' | 'finished';
  countdown: number | null;
  lastProcessedSeq: Record<string, number>;
  racers: NetRacerState[];
}

export interface RoomPlayerInfo {
  id: string;
  name: string;
  carId: CarId;
  colorIndex: number;
  ready: boolean;
  isHost: boolean;
  connected?: boolean;
}

export interface RoomStatePacket {
  type: 'room_state';
  roomCode: string;
  trackId: TrackId;
  /** Alpine package content hash for world-event tracks (W13 handshake); absent for builtin tracks. */
  worldHash?: string;
  totalLaps?: LapCount;
  weather?: WeatherMode;
  hostId: string;
  status: 'lobby' | 'countdown' | 'racing' | 'finished';
  players: RoomPlayerInfo[];
}

export type ClientMessage =
  | { type: 'create_room'; name: string; carId: CarId; colorIndex: number; trackId: TrackId; worldHash?: string }
  | { type: 'join_room'; roomCode: string; name: string; carId: CarId; colorIndex: number }
  | { type: 'rejoin_room'; roomCode: string; playerId: string }
  | { type: 'update_loadout'; carId: CarId; colorIndex: number; name?: string }
  | { type: 'set_track'; trackId: TrackId; worldHash?: string }
  | { type: 'set_laps'; totalLaps: LapCount }
  | { type: 'set_weather'; weather: WeatherMode }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'start_race' }
  | { type: 'input'; seq: number; input: PlayerInput; inputs?: SequencedInput[] }
  | { type: 'ping'; sentAt: number };

export type ServerMessage =
  | { type: 'welcome'; playerId: string }
  | RoomStatePacket
  | { type: 'race_started'; trackId: TrackId; worldHash?: string; totalLaps?: LapCount; weather?: WeatherMode; weatherSeed?: number; isSpectator?: boolean; participants: { id: string; name: string; carId: CarId; colorIndex: number; isHuman: boolean; number: number }[] }
  | { type: 'snapshot'; snapshot: WorldSnapshot }
  | { type: 'race_finished'; results: RaceResults }
  | { type: 'pong'; sentAt: number; serverTime: number }
  | { type: 'error'; message: string };
