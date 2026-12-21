import alpineManifestJson from './packages/alpine/world.json';
import alpineGraphJson from './packages/alpine/graph.json';
import alpineDecksJson from './packages/alpine/decks.json';
import alpineEventsJson from './packages/alpine/events.json';
import alpineLandmarksJson from './packages/alpine/landmarks.json';
import alpineTourJson from './packages/alpine/tour.json';
import alpineElevationJson from './packages/alpine/elevation.json';
import { pxSizeToWu } from './worldScale';
import { validateElevationPlan, type ElevationPlan } from './elevationPlan';

/**
 * WorldPackage: the static data of one open world (plan §5).
 * Coordinates in this file's types are reference-image pixels (px)
 * unless a field name says Wu. Pixel <-> world-unit conversion lives
 * only in worldScale.ts.
 */

export type Surface = 'asphalt' | 'dirt';

export interface WorldManifest {
  id: string;
  name: string;
  /** Package schema version; bump when the JSON shape changes. */
  schemaVersion: number;
  /** Seed for every procedural pick (trees, props, height noise) in this world. */
  seed: number;
  refWidthPx: number;
  refHeightPx: number;
  pxToWu: number;
  masks: {
    asphalt: string;
    dirt: string;
    water?: string;
    waterUpper?: string;
    mountain?: string;
    heightHint?: string;
  };
  /** Uncurated skeleton output from the seed. Reference only, never loaded as a RoadGraph. */
  rawGraph?: {
    asphalt?: string;
    dirt?: string;
    trees?: string;
  };
}

export interface RoadNode {
  id: string;
  x: number; // px
  y: number; // px
  layer: number;
}

export interface RoadEdge {
  id: string;
  a: string;
  b: string;
  surface: Surface;
  widthPx: number;
  /** 0 = ground, 1 = upper deck, -1 = underpass. */
  layer: number;
  /** px polyline including both endpoint nodes. */
  points: { x: number; y: number }[];
  name?: string;
  oneWay?: boolean;
  /** True when synthesized by curation to bridge a mask gap (W2.1). */
  connector?: boolean;
}

export interface RoadGraph {
  nodes: RoadNode[];
  edges: RoadEdge[];
}

export interface DeckSegment {
  id: string;
  edgeId: string;
  /** Distance along the edge in px. */
  fromS: number;
  toS: number;
  zDeckWu: number;
  rampInPx: number;
  rampOutPx: number;
  pillars: boolean;
  rails: boolean;
}

export interface WorldCheckpoint {
  id: string;
  name?: string;
  x: number; // px
  y: number; // px
  radiusPx: number;
  headingDeg?: number;
  kind: 'gate' | 'circle';
  timeBonusSec?: number;
  optional?: boolean;
}

export interface WorldLandmark {
  id: string;
  name: string;
  kind: string;
  x: number; // px
  y: number; // px
  yawDeg?: number;
  layer?: number;
  /** DeckSegment id for bridge landmarks (drives span length in W8). */
  deckId?: string;
}

export interface WorldProp {
  x: number; // px
  y: number; // px
  kind?: string;
  diameterPx?: number;
}

export type EventKind =
  | 'sprint'
  | 'circuit'
  | 'checkpoint-rush'
  | 'time-attack'
  | 'speed-trap'
  | 'drift-zone'
  | 'free-roam';

export interface EventDefinition {
  id: string;
  name: string;
  kind: EventKind;
  /** Ordered node ids; the route is the shortest path between consecutive nodes. */
  route: { via: string[] };
  closed?: boolean;
  laps?: number;
  checkpoints: WorldCheckpoint[];
  ordered: boolean;
  boundary: 'open' | 'corridor-warn' | 'corridor-wall';
  corridorHalfWidthWu?: number;
  surfaceClass: 'asphalt' | 'dirt' | 'mixed';
  recommendedTires?: ('standard' | 'grip' | 'rain' | 'terrain')[];
  weather?: 'clear' | 'rain' | 'dynamic';
  parTimesSec: { gold: number; silver: number; bronze: number };
  /**
   * Per-profile par times (V3.1), computed from AI simulation per scale
   * profile. `{ pending: true }` marks profiles where the event does
   * not finish yet; consumers fall back to `parTimesSec`.
   */
  parTimesByProfile?: Partial<
    Record<'S' | 'M' | 'L', { gold: number; silver: number; bronze: number } | { pending: true }>
  >;
  reward: { xp: number; credits?: number; unlocks?: string[] };
  grid?: { nodeId: string; headingDeg: number; slots?: number };
}

/** Effective par times for a profile: per-profile entry when computed, else the legacy S pars. */
export function parTimesForEvent(
  ev: EventDefinition,
  profileId?: string,
): { gold: number; silver: number; bronze: number } {
  if (profileId === 'S' || profileId === 'M' || profileId === 'L') {
    const entry = ev.parTimesByProfile?.[profileId];
    if (entry && !('pending' in entry)) return entry;
  }
  return ev.parTimesSec;
}

export interface TourHub {
  id: string;
  name: string;
  x: number; // px
  y: number; // px
}

export interface TourDefinition {
  hubs: TourHub[];
  eventOrder: string[];
}

export interface WorldPackage {
  manifest: WorldManifest;
  graph: RoadGraph;
  decks: DeckSegment[];
  landmarks: WorldLandmark[];
  props: WorldProp[];
  events: EventDefinition[];
  tour: TourDefinition | null;
  /** V3 data-driven verticality plan; null keeps the legacy mask terrain. */
  elevation: ElevationPlan | null;
}

export interface WorldPackageValidation {
  valid: boolean;
  errors: string[];
}

export class WorldPackageError extends Error {
  readonly errors: string[];
  constructor(errors: string[]) {
    super(`Invalid world package:\n${errors.map((e) => ` - ${e}`).join('\n')}`);
    this.name = 'WorldPackageError';
    this.errors = errors;
  }
}

const EVENT_KINDS: EventKind[] = [
  'sprint',
  'circuit',
  'checkpoint-rush',
  'time-attack',
  'speed-trap',
  'drift-zone',
  'free-roam',
];
const BOUNDARIES: EventDefinition['boundary'][] = ['open', 'corridor-warn', 'corridor-wall'];
const SURFACE_CLASSES: EventDefinition['surfaceClass'][] = ['asphalt', 'dirt', 'mixed'];
const TIRE_IDS: NonNullable<EventDefinition['recommendedTires']>[number][] = ['standard', 'grip', 'rain', 'terrain'];
const WEATHER_MODES: NonNullable<EventDefinition['weather']>[] = ['clear', 'rain', 'dynamic'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isPointInRef(value: unknown, refW: number, refH: number): boolean {
  return (
    isRecord(value) &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    value.x >= 0 &&
    value.x <= refW &&
    value.y >= 0 &&
    value.y <= refH
  );
}

interface RefBounds {
  refW: number;
  refH: number;
}

function validateGraph(graph: unknown, bounds: RefBounds, errors: string[]): Set<string> {
  const nodeIds = new Set<string>();
  if (graph === undefined) return nodeIds;
  if (!isRecord(graph)) {
    errors.push('graph must be an object with nodes and edges.');
    return nodeIds;
  }
  const nodes = graph.nodes ?? [];
  const edges = graph.edges ?? [];
  if (!Array.isArray(nodes)) errors.push('graph.nodes must be an array.');
  if (!Array.isArray(edges)) errors.push('graph.edges must be an array.');
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return nodeIds;

  const nodeById = new Map<string, Record<string, unknown>>();
  for (const [index, node] of nodes.entries()) {
    const where = `graph.nodes[${index}]`;
    if (!isRecord(node)) {
      errors.push(`${where} must be an object.`);
      continue;
    }
    if (!isNonEmptyString(node.id)) errors.push(`${where}.id must be a non-empty string.`);
    else if (nodeIds.has(node.id)) errors.push(`${where}.id "${node.id}" is duplicated.`);
    else {
      nodeIds.add(node.id);
      nodeById.set(node.id, node);
    }
    if (!isPointInRef(node, bounds.refW, bounds.refH)) {
      errors.push(`${where} position must be finite px inside the reference image.`);
    }
    if (!Number.isInteger(node.layer)) errors.push(`${where}.layer must be an integer.`);
  }

  const edgeIds = new Set<string>();
  for (const [index, edge] of edges.entries()) {
    const where = `graph.edges[${index}]`;
    if (!isRecord(edge)) {
      errors.push(`${where} must be an object.`);
      continue;
    }
    if (!isNonEmptyString(edge.id)) errors.push(`${where}.id must be a non-empty string.`);
    else if (edgeIds.has(edge.id)) errors.push(`${where}.id "${edge.id}" is duplicated.`);
    else edgeIds.add(edge.id);

    const a = isNonEmptyString(edge.a) ? nodeById.get(edge.a) : undefined;
    const b = isNonEmptyString(edge.b) ? nodeById.get(edge.b) : undefined;
    if (!a) errors.push(`${where}.a must reference an existing node.`);
    if (!b) errors.push(`${where}.b must reference an existing node.`);
    if (a && b && edge.a === edge.b) errors.push(`${where} must connect two different nodes.`);
    if (edge.surface !== 'asphalt' && edge.surface !== 'dirt') {
      errors.push(`${where}.surface must be "asphalt" or "dirt".`);
    }
    if (!isFiniteNumber(edge.widthPx) || edge.widthPx <= 0) errors.push(`${where}.widthPx must be positive.`);
    if (!Number.isInteger(edge.layer)) errors.push(`${where}.layer must be an integer.`);
    if (edge.name !== undefined && typeof edge.name !== 'string') errors.push(`${where}.name must be a string.`);
    if (edge.oneWay !== undefined && typeof edge.oneWay !== 'boolean') errors.push(`${where}.oneWay must be a boolean.`);
    if (edge.connector !== undefined && typeof edge.connector !== 'boolean') errors.push(`${where}.connector must be a boolean.`);

    if (!Array.isArray(edge.points) || edge.points.length < 2) {
      errors.push(`${where}.points must contain at least two px points.`);
    } else {
      for (const [pointIndex, point] of edge.points.entries()) {
        if (!isPointInRef(point, bounds.refW, bounds.refH)) {
          errors.push(`${where}.points[${pointIndex}] must be finite px inside the reference image.`);
        }
      }
      const first = edge.points[0] as { x: number; y: number };
      const last = edge.points[edge.points.length - 1] as { x: number; y: number };
      if (a && isPointInRef(a, bounds.refW, bounds.refH) && Math.hypot(first.x - (a.x as number), first.y - (a.y as number)) > 0.5) {
        errors.push(`${where}.points[0] must match node a within 0.5 px.`);
      }
      if (b && isPointInRef(b, bounds.refW, bounds.refH) && Math.hypot(last.x - (b.x as number), last.y - (b.y as number)) > 0.5) {
        errors.push(`${where}.points[last] must match node b within 0.5 px.`);
      }
    }
  }
  return nodeIds;
}

function validateDecks(decks: unknown, edgeIds: Set<string>, errors: string[]): void {
  if (decks === undefined) return;
  if (!Array.isArray(decks)) {
    errors.push('decks must be an array.');
    return;
  }
  const ids = new Set<string>();
  for (const [index, deck] of decks.entries()) {
    const where = `decks[${index}]`;
    if (!isRecord(deck)) {
      errors.push(`${where} must be an object.`);
      continue;
    }
    if (!isNonEmptyString(deck.id)) errors.push(`${where}.id must be a non-empty string.`);
    else if (ids.has(deck.id)) errors.push(`${where}.id "${deck.id}" is duplicated.`);
    else ids.add(deck.id);
    if (!isNonEmptyString(deck.edgeId) || !edgeIds.has(deck.edgeId)) {
      errors.push(`${where}.edgeId must reference an existing graph edge.`);
    }
    if (!isFiniteNumber(deck.fromS) || !isFiniteNumber(deck.toS) || deck.fromS < 0 || deck.fromS >= deck.toS) {
      errors.push(`${where} needs 0 <= fromS < toS (px along the edge).`);
    }
    if (!isFiniteNumber(deck.zDeckWu)) errors.push(`${where}.zDeckWu must be a finite number.`);
    if (!isFiniteNumber(deck.rampInPx) || deck.rampInPx < 0) errors.push(`${where}.rampInPx must be >= 0.`);
    if (!isFiniteNumber(deck.rampOutPx) || deck.rampOutPx < 0) errors.push(`${where}.rampOutPx must be >= 0.`);
    if (typeof deck.pillars !== 'boolean') errors.push(`${where}.pillars must be a boolean.`);
    if (typeof deck.rails !== 'boolean') errors.push(`${where}.rails must be a boolean.`);
  }
}

function validateEvents(events: unknown, nodeIds: Set<string>, bounds: RefBounds, errors: string[]): Set<string> {
  const eventIds = new Set<string>();
  if (events === undefined) return eventIds;
  if (!Array.isArray(events)) {
    errors.push('events must be an array.');
    return eventIds;
  }
  for (const [index, event] of events.entries()) {
    const where = `events[${index}]`;
    if (!isRecord(event)) {
      errors.push(`${where} must be an object.`);
      continue;
    }
    const label = isNonEmptyString(event.id) ? `${where} "${event.id}"` : where;
    if (!isNonEmptyString(event.id)) errors.push(`${where}.id must be a non-empty string.`);
    else if (eventIds.has(event.id)) errors.push(`${where}.id "${event.id}" is duplicated.`);
    else eventIds.add(event.id);
    if (!isNonEmptyString(event.name)) errors.push(`${label}.name must be a non-empty string.`);
    if (!isNonEmptyString(event.kind) || !EVENT_KINDS.includes(event.kind as EventKind)) {
      errors.push(`${label}.kind must be one of: ${EVENT_KINDS.join(', ')}.`);
    }
    const via = isRecord(event.route) ? event.route.via : undefined;
    if (!Array.isArray(via) || via.length === 0) {
      errors.push(`${label}.route.via must be a non-empty array of node ids.`);
    } else {
      for (const nodeId of via) {
        if (!isNonEmptyString(nodeId) || !nodeIds.has(nodeId)) {
          errors.push(`${label}.route.via references unknown node "${String(nodeId)}".`);
        }
      }
    }
    if (event.closed !== undefined && typeof event.closed !== 'boolean') errors.push(`${label}.closed must be a boolean.`);
    if (event.laps !== undefined && (!Number.isInteger(event.laps) || (event.laps as number) < 1)) {
      errors.push(`${label}.laps must be a positive integer.`);
    }
    if (typeof event.ordered !== 'boolean') errors.push(`${label}.ordered must be a boolean.`);
    if (!isNonEmptyString(event.boundary) || !BOUNDARIES.includes(event.boundary as EventDefinition['boundary'])) {
      errors.push(`${label}.boundary must be one of: ${BOUNDARIES.join(', ')}.`);
    }
    if (
      event.corridorHalfWidthWu !== undefined &&
      (!isFiniteNumber(event.corridorHalfWidthWu) || event.corridorHalfWidthWu <= 0)
    ) {
      errors.push(`${label}.corridorHalfWidthWu must be positive.`);
    }
    if (!isNonEmptyString(event.surfaceClass) || !SURFACE_CLASSES.includes(event.surfaceClass as EventDefinition['surfaceClass'])) {
      errors.push(`${label}.surfaceClass must be one of: ${SURFACE_CLASSES.join(', ')}.`);
    }
    if (event.recommendedTires !== undefined) {
      if (!Array.isArray(event.recommendedTires) || event.recommendedTires.some((t) => !TIRE_IDS.includes(t as never))) {
        errors.push(`${label}.recommendedTires must only contain: ${TIRE_IDS.join(', ')}.`);
      }
    }
    if (event.weather !== undefined && (!isNonEmptyString(event.weather) || !WEATHER_MODES.includes(event.weather as never))) {
      errors.push(`${label}.weather must be one of: ${WEATHER_MODES.join(', ')}.`);
    }
    const par = event.parTimesSec;
    if (
      !isRecord(par) ||
      !isFiniteNumber(par.gold) ||
      !isFiniteNumber(par.silver) ||
      !isFiniteNumber(par.bronze) ||
      par.gold <= 0 ||
      par.gold > par.silver ||
      par.silver > par.bronze
    ) {
      errors.push(`${label}.parTimesSec needs 0 < gold <= silver <= bronze (seconds).`);
    }
    if (event.parTimesByProfile !== undefined) {
      const byProfile = event.parTimesByProfile;
      if (!isRecord(byProfile)) {
        errors.push(`${label}.parTimesByProfile must be an object keyed by S/M/L.`);
      } else {
        for (const [profileId, entry] of Object.entries(byProfile)) {
          if (profileId !== 'S' && profileId !== 'M' && profileId !== 'L') {
            errors.push(`${label}.parTimesByProfile key "${profileId}" must be S, M or L.`);
            continue;
          }
          if (isRecord(entry) && entry.pending === true) continue;
          if (
            !isRecord(entry) ||
            !isFiniteNumber(entry.gold) ||
            !isFiniteNumber(entry.silver) ||
            !isFiniteNumber(entry.bronze) ||
            entry.gold <= 0 ||
            entry.gold > entry.silver ||
            entry.silver > entry.bronze
          ) {
            errors.push(`${label}.parTimesByProfile.${profileId} needs {pending:true} or 0 < gold <= silver <= bronze.`);
          }
        }
      }
    }
    const reward = event.reward;
    if (!isRecord(reward) || !isFiniteNumber(reward.xp) || reward.xp < 0) {
      errors.push(`${label}.reward.xp must be a non-negative number.`);
    } else {
      if (reward.credits !== undefined && (!isFiniteNumber(reward.credits) || reward.credits < 0)) {
        errors.push(`${label}.reward.credits must be non-negative.`);
      }
      if (reward.unlocks !== undefined && (!Array.isArray(reward.unlocks) || reward.unlocks.some((u) => !isNonEmptyString(u)))) {
        errors.push(`${label}.reward.unlocks must be an array of strings.`);
      }
    }
    if (event.grid !== undefined) {
      const grid = event.grid;
      if (!isRecord(grid) || !isNonEmptyString(grid.nodeId) || !nodeIds.has(grid.nodeId) || !isFiniteNumber(grid.headingDeg)) {
        errors.push(`${label}.grid needs a known nodeId and a finite headingDeg.`);
      } else if (grid.slots !== undefined && (!Number.isInteger(grid.slots) || (grid.slots as number) < 1)) {
        errors.push(`${label}.grid.slots must be a positive integer.`);
      }
    }

    if (!Array.isArray(event.checkpoints)) {
      errors.push(`${label}.checkpoints must be an array.`);
      continue;
    }
    const checkpointIds = new Set<string>();
    for (const [cpIndex, checkpoint] of event.checkpoints.entries()) {
      const cpWhere = `${label}.checkpoints[${cpIndex}]`;
      if (!isRecord(checkpoint)) {
        errors.push(`${cpWhere} must be an object.`);
        continue;
      }
      if (!isNonEmptyString(checkpoint.id)) errors.push(`${cpWhere}.id must be a non-empty string.`);
      else if (checkpointIds.has(checkpoint.id)) errors.push(`${cpWhere}.id "${checkpoint.id}" is duplicated.`);
      else checkpointIds.add(checkpoint.id);
      if (!isPointInRef(checkpoint, bounds.refW, bounds.refH)) {
        errors.push(`${cpWhere} position must be finite px inside the reference image.`);
      }
      if (!isFiniteNumber(checkpoint.radiusPx) || checkpoint.radiusPx <= 0) {
        errors.push(`${cpWhere}.radiusPx must be positive.`);
      }
      if (checkpoint.kind !== 'gate' && checkpoint.kind !== 'circle') {
        errors.push(`${cpWhere}.kind must be "gate" or "circle".`);
      }
      if (checkpoint.headingDeg !== undefined && !isFiniteNumber(checkpoint.headingDeg)) {
        errors.push(`${cpWhere}.headingDeg must be finite.`);
      }
      if (checkpoint.timeBonusSec !== undefined && !isFiniteNumber(checkpoint.timeBonusSec)) {
        errors.push(`${cpWhere}.timeBonusSec must be finite.`);
      }
      if (checkpoint.optional !== undefined && typeof checkpoint.optional !== 'boolean') {
        errors.push(`${cpWhere}.optional must be a boolean.`);
      }
    }
  }
  return eventIds;
}

function validateTour(tour: unknown, eventIds: Set<string>, bounds: RefBounds, errors: string[]): void {
  if (tour === undefined || tour === null) return;
  if (!isRecord(tour)) {
    errors.push('tour must be an object with hubs and eventOrder.');
    return;
  }
  const hubs = tour.hubs ?? [];
  if (!Array.isArray(hubs)) {
    errors.push('tour.hubs must be an array.');
  } else {
    const hubIds = new Set<string>();
    for (const [index, hub] of hubs.entries()) {
      const where = `tour.hubs[${index}]`;
      if (!isRecord(hub) || !isNonEmptyString(hub.id) || !isNonEmptyString(hub.name) || !isPointInRef(hub, bounds.refW, bounds.refH)) {
        errors.push(`${where} needs id, name and a position inside the reference image.`);
        continue;
      }
      if (hubIds.has(hub.id)) errors.push(`${where}.id "${hub.id}" is duplicated.`);
      hubIds.add(hub.id);
    }
  }
  const order = tour.eventOrder ?? [];
  if (!Array.isArray(order)) {
    errors.push('tour.eventOrder must be an array of event ids.');
  } else {
    for (const eventId of order) {
      if (!isNonEmptyString(eventId) || !eventIds.has(eventId)) {
        errors.push(`tour.eventOrder references unknown event "${String(eventId)}".`);
      }
    }
  }
}

/**
 * Validate an untrusted world-package document ({ manifest, graph?, decks?,
 * landmarks?, props?, events?, tour? }). All graph/deck/event cross
 * references are checked here so loaders downstream can trust the data.
 * An otherwise-empty package (manifest only) is valid: graph/decks/events
 * default to empty until the curated files land (W2).
 */
export function validateWorldPackage(input: unknown): WorldPackageValidation {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { valid: false, errors: ['World package must be an object.'] };
  }
  const manifest = input.manifest;
  if (!isRecord(manifest)) {
    return { valid: false, errors: ['manifest is required and must be an object.'] };
  }
  if (!isNonEmptyString(manifest.id)) errors.push('manifest.id must be a non-empty string.');
  if (!isNonEmptyString(manifest.name)) errors.push('manifest.name must be a non-empty string.');
  if (!Number.isInteger(manifest.schemaVersion) || (manifest.schemaVersion as number) < 1) {
    errors.push('manifest.schemaVersion must be a positive integer.');
  }
  if (!Number.isInteger(manifest.seed)) errors.push('manifest.seed must be an integer.');
  const refW = isFiniteNumber(manifest.refWidthPx) && manifest.refWidthPx > 0 ? manifest.refWidthPx : NaN;
  const refH = isFiniteNumber(manifest.refHeightPx) && manifest.refHeightPx > 0 ? manifest.refHeightPx : NaN;
  if (!Number.isInteger(refW)) errors.push('manifest.refWidthPx must be a positive integer.');
  if (!Number.isInteger(refH)) errors.push('manifest.refHeightPx must be a positive integer.');
  if (!isFiniteNumber(manifest.pxToWu) || manifest.pxToWu <= 0) errors.push('manifest.pxToWu must be positive.');

  const masks = manifest.masks;
  if (!isRecord(masks)) {
    errors.push('manifest.masks is required (asphalt and dirt at minimum).');
  } else {
    if (!isNonEmptyString(masks.asphalt)) errors.push('manifest.masks.asphalt must be a non-empty path.');
    if (!isNonEmptyString(masks.dirt)) errors.push('manifest.masks.dirt must be a non-empty path.');
    for (const key of ['water', 'waterUpper', 'mountain', 'heightHint'] as const) {
      if (masks[key] !== undefined && !isNonEmptyString(masks[key])) {
        errors.push(`manifest.masks.${key} must be a non-empty path.`);
      }
    }
  }
  if (manifest.rawGraph !== undefined) {
    if (!isRecord(manifest.rawGraph)) {
      errors.push('manifest.rawGraph must be an object when present.');
    } else {
      for (const key of ['asphalt', 'dirt', 'trees'] as const) {
        if (manifest.rawGraph[key] !== undefined && !isNonEmptyString(manifest.rawGraph[key])) {
          errors.push(`manifest.rawGraph.${key} must be a non-empty path.`);
        }
      }
    }
  }

  const bounds: RefBounds = { refW: Number.isInteger(refW) ? refW : 0, refH: Number.isInteger(refH) ? refH : 0 };
  const nodeIds = validateGraph(input.graph, bounds, errors);

  const edgeIds = new Set<string>();
  if (isRecord(input.graph) && Array.isArray(input.graph.edges)) {
    for (const edge of input.graph.edges) {
      if (isRecord(edge) && isNonEmptyString(edge.id)) edgeIds.add(edge.id);
    }
  }
  validateDecks(input.decks, edgeIds, errors);

  if (input.landmarks !== undefined && !Array.isArray(input.landmarks)) {
    errors.push('landmarks must be an array.');
  } else if (Array.isArray(input.landmarks)) {
    const landmarkIds = new Set<string>();
    for (const [index, landmark] of input.landmarks.entries()) {
      const where = `landmarks[${index}]`;
      if (
        !isRecord(landmark) ||
        !isNonEmptyString(landmark.id) ||
        !isNonEmptyString(landmark.name) ||
        !isNonEmptyString(landmark.kind) ||
        !isPointInRef(landmark, bounds.refW, bounds.refH)
      ) {
        errors.push(`${where} needs id, name, kind and a position inside the reference image.`);
        continue;
      }
      if (landmarkIds.has(landmark.id)) errors.push(`${where}.id "${landmark.id}" is duplicated.`);
      landmarkIds.add(landmark.id);
      if (landmark.yawDeg !== undefined && !isFiniteNumber(landmark.yawDeg)) errors.push(`${where}.yawDeg must be finite.`);
      if (landmark.deckId !== undefined && !isNonEmptyString(landmark.deckId)) errors.push(`${where}.deckId must be a non-empty string.`);
    }
  }

  if (input.props !== undefined && !Array.isArray(input.props)) {
    errors.push('props must be an array.');
  } else if (Array.isArray(input.props)) {
    for (const [index, prop] of input.props.entries()) {
      const where = `props[${index}]`;
      if (!isRecord(prop) || !isPointInRef(prop, bounds.refW, bounds.refH)) {
        errors.push(`${where} needs a position inside the reference image.`);
        continue;
      }
      if (prop.diameterPx !== undefined && (!isFiniteNumber(prop.diameterPx) || prop.diameterPx < 0)) {
        errors.push(`${where}.diameterPx must be non-negative.`);
      }
    }
  }

  const eventIds = validateEvents(input.events, nodeIds, bounds, errors);
  validateTour(input.tour, eventIds, bounds, errors);

  if (input.elevation !== undefined && input.elevation !== null) {
    const graph =
      isRecord(input.graph) && Array.isArray(input.graph.nodes) && Array.isArray(input.graph.edges)
        ? (input.graph as unknown as RoadGraph)
        : { nodes: [], edges: [] };
    const elevationValidation = validateElevationPlan(input.elevation, graph, bounds.refW, bounds.refH);
    for (const error of elevationValidation.errors) errors.push(error);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate and load a world-package document. Missing optional sections
 * default to empty (graph/decks/landmarks/props/events) or null (tour), so
 * a manifest-only package loads as a valid empty world (W1).
 */
export function loadWorldPackage(input: unknown): WorldPackage {
  const validation = validateWorldPackage(input);
  if (!validation.valid) throw new WorldPackageError(validation.errors);
  const doc = input as {
    manifest: WorldManifest;
    graph?: RoadGraph;
    decks?: DeckSegment[];
    landmarks?: WorldLandmark[];
    props?: WorldProp[];
    events?: EventDefinition[];
    tour?: TourDefinition | null;
    elevation?: ElevationPlan | null;
  };
  return {
    manifest: doc.manifest,
    graph: doc.graph ?? { nodes: [], edges: [] },
    decks: doc.decks ?? [],
    landmarks: doc.landmarks ?? [],
    props: doc.props ?? [],
    events: doc.events ?? [],
    tour: doc.tour ?? null,
    elevation: doc.elevation ?? null,
  };
}

/** The bundled Alpine package: manifest + curated graph, deck draft (W2) and events (W5). */
export function loadAlpineWorldPackage(): WorldPackage {
  return loadWorldPackage({
    manifest: alpineManifestJson,
    graph: alpineGraphJson,
    decks: alpineDecksJson,
    events: alpineEventsJson,
    landmarks: alpineLandmarksJson,
    tour: alpineTourJson,
    elevation: alpineElevationJson,
  });
}

/** World size in world units, converted through worldScale (never inline). */
export function worldPackageSizeWu(pkg: WorldPackage): { widthWu: number; heightWu: number } {
  return {
    widthWu: pxSizeToWu(pkg.manifest.refWidthPx, pkg.manifest.pxToWu),
    heightWu: pxSizeToWu(pkg.manifest.refHeightPx, pkg.manifest.pxToWu),
  };
}
