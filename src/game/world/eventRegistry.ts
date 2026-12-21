import { formatWorldEventTrackId, parseWorldEventTrackId, type Track, type TrackId } from '../types';
import type { VoxelGrid } from '../voxel/grid';
import type { CheckpointGate } from '../voxel/nav';
import { VoxelWorldQuery } from '../voxel/voxelWorldQuery';
import { buildEventTrack, type BuiltEvent } from './eventAdapter';
// maskLoader (browser) is imported lazily inside primeWorldGrid so Node
// consumers (multiplayer server) never evaluate its browser-only code.
import {
  loadAlpineWorldPackage,
  type EventDefinition,
  type WorldPackage,
} from './worldPackage';
import { voxelizeWorldPackage } from './voxelizeWorld';
import {
  cloneWorldPackageWithScaleProfile,
  getWorldScaleProfile,
  resolveActiveWorldScaleProfile,
  type WorldScaleProfile,
} from './worldScale';
import treesSeedJson from './packages/alpine/graph/raw/trees_seed.json';

/**
 * World-event registry (W5, plan §7.2/§7.4): caches the shared world grid
 * (built once from masks) and per-event built tracks/gates, so switching
 * events never re-voxelizes the world. The engine creates a fresh
 * VoxelWorldQuery per race from the cached grid+gates.
 */
export interface WorldEventRuntime {
  pkg: WorldPackage;
  event: EventDefinition;
  track: Track;
  gates: CheckpointGate[];
  grid: VoxelGrid;
  profile: WorldScaleProfile;
}

let cachedPkg: WorldPackage | null = null;
export function getAlpinePackage(): WorldPackage {
  if (!cachedPkg) cachedPkg = loadAlpineWorldPackage();
  return cachedPkg;
}

const builtCache = new Map<string, BuiltEvent>();
export function getBuiltEvent(pkg: WorldPackage, ev: EventDefinition, profile?: WorldScaleProfile): BuiltEvent {
  const key = `${formatWorldEventTrackId(pkg.manifest.id, ev.id)}#${profile?.id ?? pkg.manifest.pxToWu}`;
  const existing = builtCache.get(key);
  if (existing) return existing;
  const built = buildEventTrack(pkg, ev, profile);
  builtCache.set(key, built);
  return built;
}

function profileForPxToWu(pxToWu: number): WorldScaleProfile {
  if (pxToWu === 8) return getWorldScaleProfile('L');
  if (pxToWu === 6) return getWorldScaleProfile('M');
  return getWorldScaleProfile('S');
}

export function findEvent(pkg: WorldPackage, eventId: string): EventDefinition | undefined {
  return pkg.events.find((e) => e.id === eventId);
}

export function worldEventExists(trackId: string): boolean {
  const parsed = parseWorldEventTrackId(trackId);
  if (!parsed || parsed.worldId !== 'alpine') return false;
  return findEvent(getAlpinePackage(), parsed.eventId) !== undefined;
}

export function alpineEventTrackIds(): TrackId[] {
  return getAlpinePackage().events.map((e) => formatWorldEventTrackId('alpine', e.id));
}

/** Synchronous built track for a world-event id (adapter cache; no grid needed). */
export function getWorldEventTrack(trackId: string): Track {
  const parsed = parseWorldEventTrackId(trackId);
  if (!parsed || parsed.worldId !== 'alpine') {
    throw new Error(`Unknown world-event track "${trackId}"`);
  }
  const profile = resolveActiveWorldScaleProfile();
  const pkg = profile.id === 'S' ? getAlpinePackage() : cloneWorldPackageWithScaleProfile(getAlpinePackage(), profile);
  const ev = findEvent(pkg, parsed.eventId);
  if (!ev) throw new Error(`Unknown world-event track "${trackId}"`);
  return getBuiltEvent(pkg, ev, profile.id === 'S' ? undefined : profile).track;
}

export interface EventMarkerPoint {
  x: number;
  y: number;
  name: string;
  trackId: string;
}

const cachedMarkersByFactor = new Map<number, EventMarkerPoint[]>();

/** Event start markers for the free-roam tour (W9): start node per event, world units. */
export function getEventMarkers(pxToWu?: number): EventMarkerPoint[] {
  const factor = pxToWu ?? resolveActiveWorldScaleProfile().pxToWu;
  const cached = cachedMarkersByFactor.get(factor);
  if (cached) return cached;
  const pkg = getAlpinePackage();
  const markers: EventMarkerPoint[] = [];
  for (const ev of pkg.events) {
    const nodeId = ev.grid?.nodeId ?? ev.route.via[0];
    const node = pkg.graph.nodes.find((n) => n.id === nodeId);
    if (!node) continue;
    markers.push({
      x: node.x * factor,
      y: node.y * factor,
      name: ev.name,
      trackId: formatWorldEventTrackId(pkg.manifest.id, ev.id),
    });
  }
  cachedMarkersByFactor.set(factor, markers);
  return markers;
}

/** Nearest marker within maxDistWu of (x, y), or null. */
export function nearestEventMarker(
  markers: readonly EventMarkerPoint[],
  x: number,
  y: number,
  maxDistWu: number,
): EventMarkerPoint | null {
  let best: EventMarkerPoint | null = null;
  let bestDist = maxDistWu;
  for (const marker of markers) {
    const d = Math.hypot(marker.x - x, marker.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = marker;
    }
  }
  return best;
}

export interface TourHubPoint {
  id: string;
  name: string;
  x: number;
  y: number;
}

const cachedTourHubsByFactor = new Map<number, TourHubPoint[]>();

/** Tour hubs in world units (W10 fast travel + discovery). */
export function getTourHubs(pxToWu?: number): TourHubPoint[] {
  const factor = pxToWu ?? resolveActiveWorldScaleProfile().pxToWu;
  const cached = cachedTourHubsByFactor.get(factor);
  if (cached) return cached;
  const pkg = getAlpinePackage();
  const hubs = (pkg.tour?.hubs ?? []).map((hub) => ({
    id: hub.id,
    name: hub.name,
    x: hub.x * factor,
    y: hub.y * factor,
  }));
  cachedTourHubsByFactor.set(factor, hubs);
  return hubs;
}

export function nearestTourHub(
  hubs: readonly TourHubPoint[],
  x: number,
  y: number,
  maxDistWu: number,
): TourHubPoint | null {
  let best: TourHubPoint | null = null;
  let bestDist = maxDistWu;
  for (const hub of hubs) {
    const d = Math.hypot(hub.x - x, hub.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = hub;
    }
  }
  return best;
}

let cachedPackageHash: string | null = null;

/**
 * Stable content hash of the alpine package (W13 handshake): FNV-1a over
 * the canonical JSON of manifest+graph+decks+events+landmarks+tour.
 * Both server and clients compute it from their bundled assets; a
 * mismatch means different game builds and the race must not start.
 */
export function worldPackageHash(pkg: WorldPackage): string {
  if (cachedPackageHash && pkg === getAlpinePackage()) return cachedPackageHash;
  const text = JSON.stringify([pkg.manifest, pkg.graph, pkg.decks, pkg.events, pkg.landmarks, pkg.tour]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const hex = hash.toString(16).padStart(8, '0');
  if (pkg === getAlpinePackage()) cachedPackageHash = hex;
  return hex;
}

/** Hash to advertise for a track id (undefined for builtin tracks). */
export function worldHashForTrack(trackId: string): string | undefined {
  const parsed = parseWorldEventTrackId(trackId);
  if (!parsed || parsed.worldId !== 'alpine') return undefined;
  return worldPackageHash(getAlpinePackage());
}

/** Handshake check: builtin tracks always match; events require the exact package hash. */
export function worldEventHashMatches(trackId: string, remoteHash: string | undefined): boolean {
  if (!parseWorldEventTrackId(trackId)) return true;
  return remoteHash !== undefined && remoteHash === worldHashForTrack(trackId);
}

export function getWorldEventCheckpointNames(trackId: string): string[] {
  const parsed = parseWorldEventTrackId(trackId);
  if (!parsed || parsed.worldId !== 'alpine') return [];
  const ev = findEvent(getAlpinePackage(), parsed.eventId);
  return ev ? ev.checkpoints.map((cp) => cp.name ?? cp.id) : [];
}

export interface EventBoundaryOptions {
  boundary: EventDefinition['boundary'];
  corridorHalfWidthWu: number;
}

const CORRIDOR_UPGRADE_KINDS: EventDefinition['kind'][] = ['sprint', 'circuit', 'time-attack'];

/**
 * V3.1 event corridor resolution. On M/L profiles, open sprint/circuit/
 * time-attack events are upgraded to corridor-wall so the AI (and the
 * player) cannot shortcut cross-country between switchbacks; the wall
 * is virtual (queryBoundary contacts over the shared grid), never a
 * grid edit. S keeps authored boundaries and legacy defaults untouched.
 * Half width is authored per event in absolute wu (road widths are
 * near-constant in wu across profiles), falling back to
 * road half width + half shoulder.
 */
export function resolveEventBoundaryOptions(
  pkg: WorldPackage,
  ev: EventDefinition,
  track: Track,
): EventBoundaryOptions {
  const profile = profileForPxToWu(pkg.manifest.pxToWu);
  const upgrade =
    profile.id !== 'S' && CORRIDOR_UPGRADE_KINDS.includes(ev.kind) && ev.boundary === 'open';
  return {
    boundary: upgrade ? 'corridor-wall' : ev.boundary,
    corridorHalfWidthWu:
      ev.corridorHalfWidthWu ?? track.width / 2 + track.shoulder * 0.5,
  };
}

export function getEventBoundaryOptions(trackId: string): EventBoundaryOptions | undefined {
  const parsed = parseWorldEventTrackId(trackId);
  if (!parsed || parsed.worldId !== 'alpine') return undefined;
  const profile = resolveActiveWorldScaleProfile();
  const pkg = cloneWorldPackageWithScaleProfile(getAlpinePackage(), profile);
  const ev = findEvent(pkg, parsed.eventId);
  if (!ev) return undefined;
  const { track } = getBuiltEvent(pkg, ev, profile.id === 'S' ? undefined : profile);
  return resolveEventBoundaryOptions(pkg, ev, track);
}

/**
 * propDensity cache bucket (W14): densities are quantized to 0.05 steps so
 * near-equal requests share one grid. Grids are cached per bucket because
 * procedural dressing differs between buckets — terrain, heights and
 * decks are identical; only tree/rock scatter changes. Multiplayer
 * always uses bucket 1 (server prime and every client prime agree, W13);
 * offline low-end primes may use a sparser bucket.
 */
export function worldPropDensityBucket(propDensity?: number): number {
  const d = Number.isFinite(propDensity) ? (propDensity as number) : 1;
  return Math.round(Math.min(1, Math.max(0, d)) * 20) / 20;
}

export function getActiveWorldScaleProfileForDensity(
  propDensity?: number,
  profileOverride?: WorldScaleProfile,
): WorldScaleProfile {
  if (profileOverride) return profileOverride;
  const bucket = worldPropDensityBucket(propDensity);
  return resolveActiveWorldScaleProfile({ isMobileLow: bucket < 1 });
}

export function getActiveAlpinePackage(propDensity?: number, profileOverride?: WorldScaleProfile): WorldPackage {
  const profile = getActiveWorldScaleProfileForDensity(propDensity, profileOverride);
  const base = getAlpinePackage();
  return profile.id === 'S' ? base : cloneWorldPackageWithScaleProfile(base, profile);
}

const gridPromises = new Map<string, Promise<VoxelGrid>>();

/**
 * The shared alpine voxel grid, built once per density/profile bucket from
 * decoded masks (browser or Node server). Production and tests resolve to S;
 * development resolves to L (desktop) or M (mobile-low density).
 */
export function primeWorldGrid(propDensity?: number, profileOverride?: WorldScaleProfile): Promise<VoxelGrid> {
  const bucket = worldPropDensityBucket(propDensity);
  const profile = getActiveWorldScaleProfileForDensity(propDensity, profileOverride);
  const key = `${bucket}#${profile.id}`;
  let promise = gridPromises.get(key);
  if (!promise) {
    promise = (async () => {
      const masks =
        typeof window !== 'undefined'
          ? await (await import('./maskLoader')).loadAlpineMasks()
          : await (await import('./maskLoaderNode')).loadAlpineMasksNode();
      const pkg = profile.id === 'S' ? getAlpinePackage() : cloneWorldPackageWithScaleProfile(getAlpinePackage(), profile);
      return voxelizeWorldPackage(pkg, masks, {
        treeSeed: treesSeedJson as [number, number, number][],
        propDensity: bucket,
        ...(profile.id === 'S' ? {} : { profile }),
      });
    })();
    gridPromises.set(key, promise);
  }
  return promise;
}

const runtimeCache = new Map<string, WorldEventRuntime>();

function runtimeKey(trackId: string, propDensity?: number, profileOverride?: WorldScaleProfile): string {
  const profile = getActiveWorldScaleProfileForDensity(propDensity, profileOverride);
  return `${trackId}#${worldPropDensityBucket(propDensity)}#${profile.id}`;
}

export async function primeWorldEventRuntime(
  trackId: string,
  propDensity?: number,
  profileOverride?: WorldScaleProfile,
): Promise<WorldEventRuntime> {
  const key = runtimeKey(trackId, propDensity, profileOverride);
  const existing = runtimeCache.get(key);
  if (existing) return existing;
  const parsed = parseWorldEventTrackId(trackId);
  if (!parsed || parsed.worldId !== 'alpine') {
    throw new Error(`Unknown world-event track "${trackId}"`);
  }
  const profile = getActiveWorldScaleProfileForDensity(propDensity, profileOverride);
  const pkg = profile.id === 'S' ? getAlpinePackage() : cloneWorldPackageWithScaleProfile(getAlpinePackage(), profile);
  const ev = findEvent(pkg, parsed.eventId);
  if (!ev) throw new Error(`Unknown world-event track "${trackId}"`);
  const built = getBuiltEvent(pkg, ev, profile.id === 'S' ? undefined : profile);
  const grid = await primeWorldGrid(propDensity, profile);
  const runtime: WorldEventRuntime = { pkg, event: ev, track: built.track, gates: built.gates, grid, profile };
  runtimeCache.set(key, runtime);
  return runtime;
}

export function getWorldEventRuntimeSync(
  trackId: string,
  propDensity?: number,
  profileOverride?: WorldScaleProfile,
): WorldEventRuntime | null {
  return runtimeCache.get(runtimeKey(trackId, propDensity, profileOverride)) ?? null;
}

/**
 * Factory (plan §7.2): a race-ready query for one event over a shared grid.
 * Tests pass a grid built from sharp-decoded masks; the browser path goes
 * through primeWorldEventRuntime + the engine.
 */
export function createWorldForEvent(
  pkg: WorldPackage,
  ev: EventDefinition,
  grid: VoxelGrid,
): { query: VoxelWorldQuery; track: Track; gates: CheckpointGate[] } {
  const profile = profileForPxToWu(pkg.manifest.pxToWu);
  const built = getBuiltEvent(pkg, ev, profile.id === 'S' ? undefined : profile);
  const boundaryOptions = resolveEventBoundaryOptions(pkg, ev, built.track);
  const query = new VoxelWorldQuery(built.track, grid, built.gates, boundaryOptions);
  return { query, track: built.track, gates: built.gates };
}
