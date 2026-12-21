import { clamp, lerp } from '../utils';
import { FLAG_DECK_PILLAR, type VoxelGrid } from '../voxel/grid';
import type { RoadEdge, WorldPackage } from './worldPackage';
import { PX_TO_WU, roadWidthWuForSurface, type WorldScaleProfile } from './worldScale';

/**
 * DeckLayer builder (W4, plan §6): rasterizes the deck segments of a
 * WorldPackage into grid.deckLevels. The heightfield below a deck is left
 * untouched (underpass roads keep their ground height); deck columns get
 * the slab level. Ramp profiles use smoothstep from the heightfield at
 * the ramp ends up to zDeckWu across the deck piece; grades above 8% are
 * reported as warnings. Visual slabs/pillars are a rendering concern (W7).
 */
export interface DeckGradeWarning {
  deckId: string;
  side: 'in' | 'out';
  grade: number;
  zDeckWu: number;
  groundWu: number;
  rampWu: number;
}

export const MAX_DECK_GRADE = 0.08;

interface Pt {
  x: number;
  y: number;
}

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function polylineLength(points: Pt[]): number {
  let len = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    len += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  return len;
}

function pointAtArc(points: Pt[], arc: number): Pt {
  let remaining = arc;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const segLen = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    if (remaining <= segLen) {
      const t = segLen === 0 ? 0 : remaining / segLen;
      return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
    }
    remaining -= segLen;
  }
  return points[points.length - 1];
}

function slicePolyline(points: Pt[], fromArc: number, toArc: number): Pt[] {
  const out: Pt[] = [pointAtArc(points, fromArc)];
  let acc = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    acc += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    if (acc > fromArc && acc < toArc) out.push(points[i + 1]);
  }
  out.push(pointAtArc(points, toArc));
  return out;
}

interface RampWalk {
  /** Points from the deck endpoint outward (ref px). */
  points: Pt[];
  totalRefPx: number;
}

export function walkRamp(
  adjacency: Map<string, RoadEdge[]>,
  nodeCoord: Map<string, Pt>,
  surface: RoadEdge['surface'],
  deckEdge: RoadEdge,
  startNodeId: string,
  maxRefPx: number,
): RampWalk {
  const startPt = nodeCoord.get(startNodeId)!;
  const orientedDeck = deckEdge.a === startNodeId ? deckEdge.points : [...deckEdge.points].reverse();
  let dirX = startPt.x - orientedDeck[1].x;
  let dirY = startPt.y - orientedDeck[1].y;
  const dirLen = Math.hypot(dirX, dirY) || 1;
  dirX /= dirLen;
  dirY /= dirLen;

  const points: Pt[] = [startPt];
  let current = startNodeId;
  let prevEdge: RoadEdge | null = deckEdge;
  let total = 0;
  for (let guard = 0; guard < 64 && total < maxRefPx; guard += 1) {
    const candidates = (adjacency.get(current) ?? []).filter((e) => e !== prevEdge && e.surface === surface);
    if (candidates.length === 0) break;
    let best: RoadEdge | null = null;
    let bestDot = -Infinity;
    let bestPoints: Pt[] = [];
    for (const candidate of candidates) {
      const from = nodeCoord.get(current)!;
      const pts = candidate.a === current ? candidate.points : [...candidate.points].reverse();
      void from;
      const segLen = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const dot = ((pts[1].x - pts[0].x) / segLen) * dirX + ((pts[1].y - pts[0].y) / segLen) * dirY;
      if (dot > bestDot) {
        bestDot = dot;
        best = candidate;
        bestPoints = pts;
      }
    }
    if (!best) break;
    const remaining = maxRefPx - total;
    const edgeLen = polylineLength(bestPoints);
    const take = Math.min(edgeLen, remaining);
    const taken = slicePolyline(bestPoints, 0, take);
    points.push(...taken.slice(1));
    total += take;
    const lastSeg = taken[taken.length - 1];
    const prevSeg = taken[taken.length - 2] ?? lastSeg;
    const lLen = Math.hypot(lastSeg.x - prevSeg.x, lastSeg.y - prevSeg.y) || 1;
    dirX = (lastSeg.x - prevSeg.x) / lLen;
    dirY = (lastSeg.y - prevSeg.y) / lLen;
    current = best.a === current ? best.b : best.a;
    prevEdge = best;
    if (take < edgeLen) break;
  }
  // Graph walks can dead-end at mask breaks (bridge shadows, junction
  // fragments) before reaching the authored ramp length. Extend straight
  // along the last direction so the ramp still reaches its graded length
  // over the continuing road mask.
  if (total < maxRefPx) {
    const last = points[points.length - 1];
    const prevPt = points[points.length - 2] ?? { x: last.x - dirX, y: last.y - dirY };
    const segLen = Math.hypot(last.x - prevPt.x, last.y - prevPt.y) || 1;
    const ux = (last.x - prevPt.x) / segLen;
    const uy = (last.y - prevPt.y) / segLen;
    const extra = maxRefPx - total;
    points.push({ x: last.x + ux * extra, y: last.y + uy * extra });
    total = maxRefPx;
  }
  return { points, totalRefPx: total };
}

export function buildDeckLayer(grid: VoxelGrid, pkg: WorldPackage, profile?: WorldScaleProfile): DeckGradeWarning[] {
  const warnings: DeckGradeWarning[] = [];
  const { manifest, graph, decks } = pkg;
  if (decks.length === 0) return warnings;
  const scaleX = grid.colsX / manifest.refWidthPx;
  const scaleY = grid.colsY / manifest.refHeightPx;
  const edgeById = new Map(graph.edges.map((e) => [e.id, e]));
  const nodeCoord = new Map(graph.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const adjacency = new Map<string, RoadEdge[]>();
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.a)) adjacency.set(edge.a, []);
    if (!adjacency.has(edge.b)) adjacency.set(edge.b, []);
    adjacency.get(edge.a)!.push(edge);
    adjacency.get(edge.b)!.push(edge);
  }

  const groundAtRef = (p: Pt): number => grid.getHeightAtWorld(p.x * manifest.pxToWu, p.y * manifest.pxToWu);
  const nearestDist = new Float32Array(grid.colsX * grid.colsY).fill(Infinity);
  const touched: number[] = [];

  for (const deck of decks) {
    const edge = edgeById.get(deck.edgeId);
    if (!edge) {
      console.warn(`[deckLayer] deck ${deck.id}: edge "${deck.edgeId}" not found, skipped`);
      continue;
    }
    const totalRef = polylineLength(edge.points);
    const fromS = clamp(deck.fromS, 0, totalRef);
    const toS = clamp(deck.toS, fromS, totalRef);
    const rampInWalk = walkRamp(adjacency, nodeCoord, edge.surface, edge, edge.a, deck.rampInPx);
    const rampOutWalk = walkRamp(adjacency, nodeCoord, edge.surface, edge, edge.b, deck.rampOutPx);

    // rampIn profile runs far-end -> deck start (includes edge slice 0..fromS)
    const rampInPoints = [
      ...[...rampInWalk.points].reverse(),
      ...slicePolyline(edge.points, 0, fromS).slice(1),
    ];
    const rampInLen = rampInWalk.totalRefPx + fromS;
    const rampOutPoints = [
      ...slicePolyline(edge.points, toS, totalRef).slice(1),
      ...rampOutWalk.points.slice(1),
    ];
    const rampOutLen = rampOutWalk.totalRefPx + (totalRef - toS);

    const groundIn = groundAtRef(rampInPoints[0]);
    const groundOut = groundAtRef(rampOutPoints[rampOutPoints.length - 1]);
    // decks.json stores zDeckWu at the base scale (pxToWu = PX_TO_WU);
    // scale into the package profile's wu so slabs sit above the
    // profile-scaled terrain instead of at ~8 wu under 800 wu mountains.
    let zDeckWu = deck.zDeckWu * (manifest.pxToWu / PX_TO_WU);
    if (pkg.elevation && (edge.layer === 1 || !profile)) {
      // Absolute clearance on elevation-plan packages: at least 24 wu
      // above the highest ground column under the deck zone in this
      // profile, whatever the scaled file value gives. On profiled
      // builds (M/L) this applies to true layer-1 slabs only; layer-0
      // pieces ride at their file height (matching their gate z). On
      // legacy profile-less builds (S) every deck piece gets the
      // guarantee so slabs form above the S heightfield too.
      const zone = slicePolyline(edge.points, fromS, toS);
      for (let i = 0; i + 1 < zone.length; i += 1) {
        const a = zone[i];
        const b = zone[i + 1];
        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
        for (let s = 0; s <= steps; s += 1) {
          const t = s / steps;
          const g = groundAtRef({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
          if (g + 24 > zDeckWu) zDeckWu = g + 24;
        }
      }
    }
    const gradeIn = rampInLen > 0 ? (zDeckWu - groundIn) / (rampInLen * manifest.pxToWu) : Infinity;
    const gradeOut = rampOutLen > 0 ? (zDeckWu - groundOut) / (rampOutLen * manifest.pxToWu) : Infinity;
    if (gradeIn > MAX_DECK_GRADE) {
      warnings.push({ deckId: deck.id, side: 'in', grade: gradeIn, zDeckWu, groundWu: groundIn, rampWu: rampInLen * manifest.pxToWu });
    }
    if (gradeOut > MAX_DECK_GRADE) {
      warnings.push({ deckId: deck.id, side: 'out', grade: gradeOut, zDeckWu, groundWu: groundOut, rampWu: rampOutLen * manifest.pxToWu });
    }

    interface Sample {
      x: number;
      y: number;
      h: number;
    }
    const samples: Sample[] = [];
    const pushSamples = (pts: Pt[], heightAt: (arc: number, total: number) => number): void => {
      const total = polylineLength(pts);
      const steps = Math.max(1, Math.ceil((total * scaleX) / 2));
      for (let s = 0; s <= steps; s += 1) {
        const arc = (total / steps) * s;
        const p = pointAtArc(pts, arc);
        samples.push({ x: p.x, y: p.y, h: heightAt(arc, total) });
      }
    };
    if (rampInPoints.length >= 2 && rampInLen > 0) {
      pushSamples(rampInPoints, (arc) => lerp(groundIn, zDeckWu, smooth01(arc / rampInLen)));
    }
    const deckZone = slicePolyline(edge.points, fromS, toS);
    if (deckZone.length >= 2) {
      pushSamples(deckZone, () => zDeckWu);
    }
    if (rampOutPoints.length >= 2 && rampOutLen > 0) {
      pushSamples(rampOutPoints, (arc) => lerp(zDeckWu, groundOut, smooth01(arc / rampOutLen)));
    }

    const edgeWidthRefPx =
      profile && profile.id !== 'S' ? roadWidthWuForSurface(profile, edge.surface) / profile.pxToWu : edge.widthPx;
    const radiusX = (edgeWidthRefPx / 2) * scaleX;
    const radiusY = (edgeWidthRefPx / 2) * scaleY;
    // Nearest-sample assignment (not max-wins): overlapping discs along a
    // ramp would otherwise smear the profile outward by one radius.
    for (const sample of samples) {
      const level = grid.heightToLevel(sample.h);
      const gx = sample.x * scaleX;
      const gy = sample.y * scaleY;
      const x0 = Math.max(0, Math.floor(gx - radiusX));
      const x1 = Math.min(grid.colsX - 1, Math.ceil(gx + radiusX));
      const y0 = Math.max(0, Math.floor(gy - radiusY));
      const y1 = Math.min(grid.colsY - 1, Math.ceil(gy + radiusY));
      for (let cy = y0; cy <= y1; cy += 1) {
        const dy = cy + 0.5 - gy;
        const row = cy * grid.colsX;
        for (let cx = x0; cx <= x1; cx += 1) {
          const dx = cx + 0.5 - gx;
          if ((dx / Math.max(0.5, radiusX)) ** 2 + (dy / Math.max(0.5, radiusY)) ** 2 > 1) continue;
          const idx = row + cx;
          const d2 = dx * dx + dy * dy;
          if (d2 >= nearestDist[idx]) continue;
          if (nearestDist[idx] === Infinity) touched.push(idx);
          nearestDist[idx] = d2;
          if (level > grid.heights[idx] && level > grid.deckLevels[idx]) {
            grid.deckLevels[idx] = level;
          }
        }
      }
    }
    for (const idx of touched) nearestDist[idx] = Infinity;
    touched.length = 0;

    // Support pillars (W7 mesher): flag columns along the deck zone every
    // 24 wu where the slab stands well above the ground.
    if (deck.pillars) {
      const zoneLen = polylineLength(deckZone);
      const pillarStepRefPx = Math.max(1, 24 / manifest.pxToWu);
      for (let arcPos = 0; arcPos <= zoneLen; arcPos += pillarStepRefPx) {
        const p = pointAtArc(deckZone, arcPos);
        const cx = clamp(Math.floor(p.x * scaleX), 0, grid.colsX - 1);
        const cy = clamp(Math.floor(p.y * scaleY), 0, grid.colsY - 1);
        const idx = cy * grid.colsX + cx;
        if (grid.deckLevels[idx] > grid.heights[idx] + Math.max(1, Math.round(2 / grid.voxelZSizeWu))) {
          grid.flags[idx] |= FLAG_DECK_PILLAR;
        }
      }
    }
  }
  return warnings;
}
