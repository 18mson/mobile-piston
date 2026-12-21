import { clamp, mulberry32 } from '../utils';
import type { RoadEdge, RoadGraph } from './worldPackage';

/**
 * Decorative traffic simulation (W12, plan §8/§11): cars drive along the
 * curated road graph, choose turns at junctions (straight-biased), and
 * spawn/despawn in a band around the camera focus so density follows
 * the player. Pure simulation (no rendering, no collisions by design);
 * the renderer mirrors cars 1:1.
 */
export interface TrafficCarState {
  id: number;
  edgeId: string;
  /** Travel direction along the edge point order (+1 = a→b, -1 = b→a). */
  dir: 1 | -1;
  x: number;
  y: number;
  headingRad: number;
  speedWu: number;
  colorIndex: number;
}

export interface WorldTrafficOptions {
  count?: number;
  seed?: number;
  /** Spawn band around the focus in world units [min, max]. */
  spawnBandWu?: [number, number];
}

interface Pt {
  x: number;
  y: number;
}

interface PreparedEdge {
  id: string;
  a: string;
  b: string;
  oneWay: boolean;
  surface: RoadEdge['surface'];
  points: Pt[]; // world units, a->b order
  cumulative: number[];
  total: number;
}

const DEFAULT_BAND: [number, number] = [550, 950];

export class WorldTraffic {
  readonly cars: TrafficCarState[] = [];
  private readonly edges: PreparedEdge[] = [];
  private readonly byNode = new Map<string, PreparedEdge[]>();
  private readonly edgeById = new Map<string, PreparedEdge>();
  private readonly rng: () => number;
  private readonly targetCount: number;
  private readonly band: [number, number];
  private nextId = 1;

  constructor(
    graph: RoadGraph,
    factor: number,
    focusWu: Pt,
    options: WorldTrafficOptions = {},
  ) {
    this.rng = mulberry32(((options.seed ?? 1) ^ 0x77c3) >>> 0);
    this.targetCount = options.count ?? 18;
    this.band = options.spawnBandWu ?? DEFAULT_BAND;
    for (const edge of graph.edges) {
      const points = edge.points.map((p) => ({ x: p.x * factor, y: p.y * factor }));
      if (points.length < 2) continue;
      const cumulative = [0];
      for (let i = 0; i + 1 < points.length; i += 1) {
        cumulative.push(cumulative[i] + Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y));
      }
      const total = cumulative[cumulative.length - 1];
      if (total <= 0) continue;
      const prepared: PreparedEdge = {
        id: edge.id,
        a: edge.a,
        b: edge.b,
        oneWay: edge.oneWay === true,
        surface: edge.surface,
        points,
        cumulative,
        total,
      };
      this.edges.push(prepared);
      this.edgeById.set(prepared.id, prepared);
      if (!this.byNode.has(prepared.a)) this.byNode.set(prepared.a, []);
      if (!this.byNode.has(prepared.b)) this.byNode.set(prepared.b, []);
      this.byNode.get(prepared.a)!.push(prepared);
      this.byNode.get(prepared.b)!.push(prepared);
    }
    for (let i = 0; i < this.targetCount; i += 1) {
      this.spawnCar(focusWu);
    }
  }

  private pointAtArc(edge: PreparedEdge, arc: number): { point: Pt; tangent: Pt } {
    const clamped = clamp(arc, 0, edge.total);
    let seg = 0;
    while (seg + 1 < edge.cumulative.length && edge.cumulative[seg + 1] < clamped) seg += 1;
    const a = edge.points[seg];
    const b = edge.points[Math.min(seg + 1, edge.points.length - 1)];
    const segLen = Math.max(1e-6, edge.cumulative[seg + 1] - edge.cumulative[seg]);
    const t = clamp((clamped - edge.cumulative[seg]) / segLen, 0, 1);
    const tangent = { x: (b.x - a.x) / segLen, y: (b.y - a.y) / segLen };
    return { point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, tangent };
  }

  private placeCar(car: TrafficCarState & { arc: number; lateral: number }): void {
    const edge = this.edgeById.get(car.edgeId)!;
    const { point, tangent } = this.pointAtArc(edge, car.arc);
    const heading = car.dir === 1 ? tangent : { x: -tangent.x, y: -tangent.y };
    const right = { x: -heading.y, y: heading.x };
    car.x = point.x + right.x * car.lateral;
    car.y = point.y + right.y * car.lateral;
    car.headingRad = Math.atan2(heading.y, heading.x);
  }

  private spawnCar(focus: Pt): boolean {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      // Length-weighted edge pick.
      let pick = this.rng() * this.edges.reduce((sum, e) => sum + e.total, 0);
      let edge = this.edges[this.edges.length - 1];
      for (const candidate of this.edges) {
        pick -= candidate.total;
        if (pick <= 0) {
          edge = candidate;
          break;
        }
      }
      if (!edge) return false;
      const dir: 1 | -1 = edge.oneWay ? 1 : this.rng() < 0.5 ? 1 : -1;
      const arc = this.rng() * edge.total;
      const { point } = this.pointAtArc(edge, arc);
      const dist = Math.hypot(point.x - focus.x, point.y - focus.y);
      if (dist < this.band[0] || dist > this.band[1]) continue;
      const speedWu =
        edge.surface === 'asphalt' ? 110 + this.rng() * 60 : 65 + this.rng() * 45;
      const car: TrafficCarState & { arc: number; lateral: number } = {
        id: this.nextId++,
        edgeId: edge.id,
        dir,
        x: point.x,
        y: point.y,
        headingRad: 0,
        speedWu,
        arc,
        lateral: 10 + this.rng() * 14,
        colorIndex: Math.floor(this.rng() * 6),
      };
      this.placeCar(car);
      this.cars.push(car);
      return true;
    }
    return false;
  }

  private chooseNext(
    arrivedEdge: PreparedEdge,
    arrivedNode: string,
    incoming: Pt,
  ): { edge: PreparedEdge; dir: 1 | -1 } | null {
    const candidates: { edge: PreparedEdge; dir: 1 | -1; weight: number }[] = [];
    for (const edge of this.byNode.get(arrivedNode) ?? []) {
      const dirs: (1 | -1)[] = [];
      if (edge.a === arrivedNode) dirs.push(1);
      if (edge.b === arrivedNode && !edge.oneWay) dirs.push(-1);
      for (const dir of dirs) {
        const startArc = dir === 1 ? 0 : edge.total;
        const ahead = this.pointAtArc(edge, startArc + dir * Math.min(10, edge.total));
        const from = this.pointAtArc(edge, startArc);
        const out = { x: ahead.point.x - from.point.x, y: ahead.point.y - from.point.y };
        const outLen = Math.hypot(out.x, out.y) || 1;
        const dot = (out.x / outLen) * incoming.x + (out.y / outLen) * incoming.y;
        let weight = 0.35 + Math.max(0, dot) * 1.3;
        if (edge === arrivedEdge) weight *= 0.15; // avoid U-turns unless dead end
        candidates.push({ edge, dir, weight });
      }
    }
    if (candidates.length === 0) return null;
    const totalWeight = candidates.reduce((sum, c) => sum + c.weight, 0);
    let roll = this.rng() * totalWeight;
    for (const candidate of candidates) {
      roll -= candidate.weight;
      if (roll <= 0) return { edge: candidate.edge, dir: candidate.dir };
    }
    return candidates[candidates.length - 1];
  }

  update(dt: number, focusWu: Pt): void {
    const despawnDist = this.band[1] + 250;
    for (let i = this.cars.length - 1; i >= 0; i -= 1) {
      const car = this.cars[i] as TrafficCarState & { arc: number; lateral: number };
      let remaining = car.speedWu * dt;
      let dead = false;
      let guard = 0;
      while (remaining > 0 && guard < 8) {
        guard += 1;
        const edge = this.edgeById.get(car.edgeId)!;
        const avail = car.dir === 1 ? edge.total - car.arc : car.arc;
        if (remaining < avail) {
          car.arc += car.dir * remaining;
          remaining = 0;
          break;
        }
        remaining -= avail;
        const nodeId = car.dir === 1 ? edge.b : edge.a;
        const endTangent = this.pointAtArc(edge, car.dir === 1 ? edge.total - 0.001 : 0.001).tangent;
        const incoming = car.dir === 1 ? endTangent : { x: -endTangent.x, y: -endTangent.y };
        const next = this.chooseNext(edge, nodeId, incoming);
        if (!next) {
          dead = true;
          break;
        }
        car.edgeId = next.edge.id;
        car.dir = next.dir;
        car.arc = next.dir === 1 ? remaining : next.edge.total - remaining;
        // If the remainder overshoots the whole new edge, loop with the excess.
        if (next.dir === 1 && car.arc > next.edge.total) {
          remaining = car.arc - next.edge.total;
          car.arc = next.edge.total;
        } else if (next.dir === -1 && car.arc < 0) {
          remaining = -car.arc;
          car.arc = 0;
        } else {
          remaining = 0;
        }
      }
      if (dead) {
        this.cars.splice(i, 1);
        continue;
      }
      this.placeCar(car);
      const distToFocus = Math.hypot(car.x - focusWu.x, car.y - focusWu.y);
      if (distToFocus > despawnDist) {
        this.cars.splice(i, 1);
      }
    }
    let attempts = 0;
    while (this.cars.length < this.targetCount && attempts < 40) {
      attempts += 1;
      if (!this.spawnCar(focusWu)) break;
    }
  }
}
