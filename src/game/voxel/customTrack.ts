import { buildTrack } from '../track/geometry';
import { getTrack, isValidTrackId } from '../track/tracks';
import type { Track, TrackId } from '../types';
import { voxelizeTrack } from './gen';
import { VoxelGrid } from './grid';
import { buildGatesFromTrack, type CheckpointGate } from './nav';
import { deserializeVoxelGrid, serializeVoxelGrid } from './serialize';

export const CUSTOM_TRACKS_STORAGE_KEY = 'mobile-piston.custom-tracks.v1';

export interface CustomTrackEntry {
  id: string;
  name: string;
  baseTrackId: TrackId;
  sprint: boolean;
  createdAt: number;
  updatedAt: number;
  voxelDataB64: string;
  gates: CheckpointGate[];
  bestMs: number | null;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Builds the legacy starter-oval `Track` descriptor (2000x1400). Retained only
 * so custom tracks saved from the old oval template still load with matching
 * dimensions; new editor workspaces always start from Crownline.
 */
export function createStarterOvalTemplate(): Track {
  const cx = 1000;
  const cy = 700;
  const rx = 560;
  const ry = 360;
  const points: { x: number; y: number }[] = [];
  const steps = 28;
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    points.push({
      x: Math.round(cx + Math.cos(a) * rx),
      y: Math.round(cy + Math.sin(a) * ry),
    });
  }

  return buildTrack({
    id: 'voxel-ascent',
    theme: 'mountain',
    name: 'SIRKUIT KUSTOM',
    subtitle: 'Lintasan voxel buatan pemain.',
    worldWidth: 2000,
    worldHeight: 1400,
    width: 168,
    shoulder: 22,
    points,
    startPoint: { x: cx, y: cy + ry },
    startHeading: Math.PI,
    attract: { fraction: 0.1, offsetX: 24, offsetY: -80 },
    gridSlots: [
      { distance: -44, lateral: -26 },
      { distance: -44, lateral: 26 },
      { distance: -80, lateral: -26 },
      { distance: -80, lateral: 26 },
      { distance: -116, lateral: -26 },
      { distance: -116, lateral: 26 },
      { distance: -152, lateral: -26 },
      { distance: -152, lateral: 26 },
    ],
    boostPadFractions: [{ fraction: 0.5, lateral: 0, length: 42 }],
  });
}

export function createStarterWorkspace(): { track: Track; grid: VoxelGrid; gates: CheckpointGate[] } {
  const track = getTrack('voxel-ascent');
  const grid = voxelizeTrack(track, { wetness: 0 });
  const gates = buildGatesFromTrack(track);
  return { track, grid, gates };
}

export function buildTrackDescriptorForCustom(entry: CustomTrackEntry): Track {
  // Legacy entries saved from the old oval starter (baseTrackId 'pelabuhan'
  // in storage) keep their 2000x1400 descriptor so decoded grids still match.
  const rawBaseId = entry.baseTrackId as string;
  const base =
    rawBaseId === 'pelabuhan' && entry.gates.length <= 12
      ? createStarterOvalTemplate()
      : getTrack(isValidTrackId(rawBaseId) ? rawBaseId : 'voxel-ascent');
  return {
    ...base,
    name: entry.name,
    subtitle: 'Lintasan kustom voxel',
  };
}

export function encodeCustomTrackEntry(
  id: string,
  name: string,
  baseTrackId: TrackId,
  sprint: boolean,
  grid: VoxelGrid,
  gates: CheckpointGate[],
  existingCreatedAt?: number,
  bestMs: number | null = null,
): CustomTrackEntry {
  const now = Date.now();
  const serialized = serializeVoxelGrid(grid);
  return {
    id,
    name: name.trim() || 'SIRKUIT KUSTOM',
    baseTrackId,
    sprint,
    createdAt: existingCreatedAt ?? now,
    updatedAt: now,
    voxelDataB64: uint8ToBase64(serialized),
    gates: gates.map((g, idx) => ({ ...g, index: idx })),
    bestMs,
  };
}

export function decodeCustomTrackGrid(entry: CustomTrackEntry): VoxelGrid {
  const bytes = base64ToUint8(entry.voxelDataB64);
  return deserializeVoxelGrid(bytes);
}

export function serializeCustomTrackJson(entry: CustomTrackEntry): string {
  return JSON.stringify(entry, null, 2);
}

export function parseCustomTrackJson(raw: string): CustomTrackEntry | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CustomTrackEntry>;
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      typeof parsed.name !== 'string' ||
      typeof parsed.baseTrackId !== 'string' ||
      typeof parsed.voxelDataB64 !== 'string' ||
      !Array.isArray(parsed.gates)
    ) {
      return null;
    }
    const grid = decodeCustomTrackGrid(parsed as CustomTrackEntry);
    if (grid.worldWidth < 200 || grid.worldHeight < 200) return null;
    return {
      id: parsed.id,
      name: parsed.name.slice(0, 40),
      baseTrackId: parsed.baseTrackId,
      sprint: Boolean(parsed.sprint),
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      voxelDataB64: parsed.voxelDataB64,
      gates: parsed.gates,
      bestMs: typeof parsed.bestMs === 'number' ? parsed.bestMs : null,
    };
  } catch {
    return null;
  }
}

export function loadCustomTracks(): CustomTrackEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_TRACKS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (item): item is CustomTrackEntry =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.voxelDataB64 === 'string' &&
        Array.isArray(item.gates),
    );
  } catch {
    return [];
  }
}

export function saveCustomTracks(entries: CustomTrackEntry[]): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    window.localStorage.setItem(CUSTOM_TRACKS_STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export function upsertCustomTrack(entry: CustomTrackEntry): CustomTrackEntry[] {
  const existing = loadCustomTracks();
  const idx = existing.findIndex((item) => item.id === entry.id);
  const next = idx >= 0 ? existing.map((item, i) => (i === idx ? entry : item)) : [entry, ...existing];
  saveCustomTracks(next);
  return next;
}

export function deleteCustomTrack(id: string): CustomTrackEntry[] {
  const next = loadCustomTracks().filter((item) => item.id !== id);
  saveCustomTracks(next);
  return next;
}

export function recordCustomTrackTime(id: string, timeMs: number): { entries: CustomTrackEntry[]; isNewBest: boolean } {
  const existing = loadCustomTracks();
  let isNewBest = false;
  const next = existing.map((item) => {
    if (item.id !== id) return item;
    if (item.bestMs == null || timeMs < item.bestMs) {
      isNewBest = true;
      return { ...item, bestMs: timeMs, updatedAt: Date.now() };
    }
    return item;
  });
  saveCustomTracks(next);
  return { entries: next, isNewBest };
}
