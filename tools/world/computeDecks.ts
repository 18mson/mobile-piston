import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DeckSegment, RoadEdge } from '../../src/game/world/worldPackage';
import { loadAlpineWorldPackage } from '../../src/game/world/worldPackage';
import {
  PROFILES,
  cloneWorldPackageWithScaleProfile,
  PX_TO_WU,
} from '../../src/game/world/worldScale';
import { buildMacroField, sampleMacroField, solveRoadProfile } from '../../src/game/world/terrainGen';
import { elevationScaleForPxToWu } from '../../src/game/world/elevationPlan';
import { walkRamp } from '../../src/game/world/deckLayer';
import { loadAlpineMasksNode } from '../../src/game/world/maskLoaderNode';
import { voxelizeWorldPackage } from '../../src/game/world/voxelizeWorld';
import treesSeedJson from '../../src/game/world/packages/alpine/graph/raw/trees_seed.json';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const DECKS_PATH = join(ROOT, 'src/game/world/packages/alpine/decks.json');
const REPORT_PATH = join(ROOT, 'docs/world/verify/decks-report.json');
// Design clearance 34 wu so grid-measured clearance stays >= 24 wu
// after level rounding on both L (x1) and M (x0.75 via base scaling).
const CLEARANCE_WU = 34;
const RAMP_GRADE = { asphalt: 0.06, dirt: 0.08 } as const;

const basePkg = loadAlpineWorldPackage();
const profile = PROFILES.L;
const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
const plan = pkg.elevation!;
const planScale = elevationScaleForPxToWu(profile.pxToWu);
const macroField = buildMacroField(plan, pkg.manifest.refWidthPx, pkg.manifest.refHeightPx);

// Road profile heights (L wu) from the same solver voxelize uses.
const solved = solveRoadProfile(
  pkg.graph,
  plan,
  planScale,
  pkg.manifest.pxToWu,
  (xPx, yPx) => sampleMacroField(macroField, xPx, yPx) * planScale,
  { asphalt: 0.08, dirt: 0.12, smoothingIters: 12 },
);
const nodeIndex = new Map(pkg.graph.nodes.map((node, i) => [node.id, i]));
const nodeH = solved.nodeHeightsWu;

// Actual grid heights (with cut/fill + quantization) drive ramp grounds
// and the layer-1 auto-clearance mirror below; solver heights alone
// diverged from deckLayer's measured ramp grades.
const masks = await loadAlpineMasksNode();
const grid = voxelizeWorldPackage(pkg, masks, {
  profile,
  treeSeed: treesSeedJson as [number, number, number][],
  propDensity: 1,
});
const gridHeightAtRefPx = (x: number, y: number): number => {
  const cx = Math.max(0, Math.min(grid.colsX - 1, Math.round((x * grid.colsX) / pkg.manifest.refWidthPx)));
  const cy = Math.max(0, Math.min(grid.colsY - 1, Math.round((y * grid.colsY) / pkg.manifest.refHeightPx)));
  return grid.getHeightWu(cx, cy);
};

interface Pt {
  x: number;
  y: number;
}

function polylineLength(points: Pt[]): number {
  return points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);
}

function pointAtArc(points: Pt[], arcTarget: number): Pt {
  let remaining = arcTarget;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (remaining <= len) {
      const t = len === 0 ? 0 : remaining / len;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= len;
  }
  return points[points.length - 1];
}

function heightOnEdgeAt(edge: RoadEdge, x: number, y: number): { h: number; distSq: number } {
  const ia = nodeIndex.get(edge.a)!;
  const ib = nodeIndex.get(edge.b)!;
  let bestD2 = Infinity;
  let bestH = nodeH[ia];
  let accumulated = 0;
  const cumulative = [0];
  for (let i = 0; i + 1 < edge.points.length; i += 1) {
    accumulated += Math.hypot(edge.points[i + 1].x - edge.points[i].x, edge.points[i + 1].y - edge.points[i].y);
    cumulative.push(accumulated);
  }
  for (let i = 0; i + 1 < edge.points.length; i += 1) {
    const a = edge.points[i];
    const b = edge.points[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / lenSq));
    const dx = x - (a.x + abx * t);
    const dy = y - (a.y + aby * t);
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      const arc = cumulative[i] + t * (cumulative[i + 1] - cumulative[i]);
      bestH = nodeH[ia] + (nodeH[ib] - nodeH[ia]) * (accumulated > 0 ? arc / accumulated : 0);
    }
  }
  return { h: bestH, distSq: bestD2 };
}

function segmentIntersection(a: Pt, b: Pt, c: Pt, d: Pt): { x: number; y: number; t: number; u: number } | null {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const cdx = d.x - c.x;
  const cdy = d.y - c.y;
  const denom = abx * cdy - aby * cdx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * cdy - (c.y - a.y) * cdx) / denom;
  const u = ((c.x - a.x) * aby - (c.y - a.y) * abx) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + abx * t, y: a.y + aby * t, t, u };
}

interface Crossing {
  deckEdgeId: string;
  otherEdgeId: string;
  x: number;
  y: number;
  underHeightWu: number;
}

function findCrossings(deckEdge: RoadEdge): Crossing[] {
  const crossings: Crossing[] = [];
  for (const other of pkg.graph.edges) {
    if (other.id === deckEdge.id) continue;
    // Underpass pieces (layer -1) terminate at deck nodes by construction;
    // they still pass under the deck, so only skip same-layer neighbours.
    const sharesNode =
      other.a === deckEdge.a || other.a === deckEdge.b || other.b === deckEdge.a || other.b === deckEdge.b;
    if (sharesNode && other.layer === deckEdge.layer) continue;
    for (let i = 0; i + 1 < deckEdge.points.length; i += 1) {
      for (let j = 0; j + 1 < other.points.length; j += 1) {
        const hit = segmentIntersection(deckEdge.points[i], deckEdge.points[i + 1], other.points[j], other.points[j + 1]);
        if (hit) {
          crossings.push({
            deckEdgeId: deckEdge.id,
            otherEdgeId: other.id,
            x: Math.round(hit.x),
            y: Math.round(hit.y),
            underHeightWu: Number(heightOnEdgeAt(other, hit.x, hit.y).h.toFixed(1)),
          });
        }
      }
    }
  }
  return crossings;
}

// Adjacency for ramp walks along the approach roads.
const adjacency = new Map<string, RoadEdge[]>();
for (const edge of pkg.graph.edges) {
  if (!adjacency.has(edge.a)) adjacency.set(edge.a, []);
  if (!adjacency.has(edge.b)) adjacency.set(edge.b, []);
  adjacency.get(edge.a)!.push(edge);
  adjacency.get(edge.b)!.push(edge);
}
const nodeCoord = new Map(pkg.graph.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));

function walkRampEnd(deckEdge: RoadEdge, startNodeId: string, maxRefPx: number): Pt {
  // deckLayer's own walk (same candidate choice + straight extension),
  // so tool-side ramp grades match what buildDeckLayer measures.
  const walk = walkRamp(adjacency, nodeCoord, deckEdge.surface, deckEdge, startNodeId, maxRefPx);
  return walk.points[walk.points.length - 1];
}

const baseScale = PX_TO_WU / profile.pxToWu;
const edgeById = new Map(pkg.graph.edges.map((e) => [e.id, e]));
const reportDecks: Record<string, unknown> = {};
const crossingsWithoutDeck: Crossing[] = [];
const newDecks: DeckSegment[] = [];

for (const deck of basePkg.decks) {
  const edge = edgeById.get(deck.edgeId);
  if (!edge) throw new Error(`deck ${deck.id}: edge ${deck.edgeId} missing`);
  const crossings = findCrossings(edge);
  const underMax = crossings.length > 0 ? Math.max(...crossings.map((c) => c.underHeightWu)) : null;
  const mid = pointAtArc(edge.points, (deck.fromS + deck.toS) / 2);
  const fallbackUnder = sampleMacroField(macroField, mid.x, mid.y) * planScale;
  // The slab must also clear the deck route's own solved profile along
  // the zone, otherwise it never rises above the heightfield in the grid.
  let ownProfileMax = -Infinity;
  for (let arc = deck.fromS; arc <= deck.toS; arc += Math.max(2, (deck.toS - deck.fromS) / 20)) {
    const p = pointAtArc(edge.points, arc);
    ownProfileMax = Math.max(ownProfileMax, heightOnEdgeAt(edge, p.x, p.y).h);
  }
  // Effective slab height in the built grid: layer-1 decks auto-raise to
  // zone ground + 24 (deckLayer), layer-0 pieces ride at file height.
  let zoneMaxGrid = -Infinity;
  for (let arc = deck.fromS; arc <= deck.toS; arc += Math.max(2, (deck.toS - deck.fromS) / 24)) {
    const p = pointAtArc(edge.points, arc);
    zoneMaxGrid = Math.max(zoneMaxGrid, gridHeightAtRefPx(p.x, p.y));
  }
  // Layer-0 pieces have no auto-raise: their file height must itself
  // clear the built heightfield along the zone or the slab never forms.
  const underWu = Math.max(underMax ?? fallbackUnder, ownProfileMax, edge.layer === 0 ? zoneMaxGrid : -Infinity);
  const zDeckL = underWu + CLEARANCE_WU;
  const zDeckEff = edge.layer === 1 ? Math.max(zDeckL, zoneMaxGrid + 24) : zDeckL;
  const grade = RAMP_GRADE[edge.surface] * 0.85;

  const rampFor = (nodeId: string, seedRefPx: number): { refPx: number; endGroundWu: number; gradePercent: number } => {
    let refPx = seedRefPx;
    let endGround = underWu;
    for (let iter = 0; iter < 5; iter += 1) {
      const end = walkRampEnd(edge, nodeId, refPx);
      endGround = gridHeightAtRefPx(end.x, end.y);
      const dz = Math.abs(zDeckEff - endGround);
      refPx = Math.max(8, dz / grade / profile.pxToWu);
    }
    const achieved = refPx > 0 ? Math.abs(zDeckEff - endGround) / (refPx * profile.pxToWu) : Infinity;
    return { refPx: Math.round(refPx * 10) / 10, endGroundWu: Math.round(endGround * 10) / 10, gradePercent: Number((achieved * 100).toFixed(2)) };
  };

  const rampIn = rampFor(edge.a, deck.rampInPx);
  const rampOut = rampFor(edge.b, deck.rampOutPx);

  reportDecks[deck.id] = {
    edgeId: deck.edgeId,
    surface: edge.surface,
    layer: edge.layer,
    crossings: crossings.map((c) => ({ other: c.otherEdgeId, at: [c.x, c.y], underHeightWu: c.underHeightWu })),
    underHeightWu: Math.round(underWu * 10) / 10,
    ownProfileMaxWu: Math.round(ownProfileMax * 10) / 10,
    underSource: crossings.length > 0 ? 'crossing-edge profile' : 'macro field at deck midpoint',
    zDeckWuL: Math.round(zDeckL * 10) / 10,
    zDeckEffWuL: Math.round(zDeckEff * 10) / 10,
    zoneMaxGridWu: Math.round(zoneMaxGrid * 10) / 10,
    zDeckWuBaseStored: Math.round(zDeckL * baseScale * 100) / 100,
    rampIn: { refPx: rampIn.refPx, endGroundWu: rampIn.endGroundWu, gradePercent: rampIn.gradePercent },
    rampOut: { refPx: rampOut.refPx, endGroundWu: rampOut.endGroundWu, gradePercent: rampOut.gradePercent },
  };

  newDecks.push({
    ...deck,
    zDeckWu: Math.round(zDeckL * baseScale * 100) / 100,
    rampInPx: rampIn.refPx,
    rampOutPx: rampOut.refPx,
  });
}

// Layered crossings with no authored deck: deck-layer edges (layer != 0)
// intersecting layer-0 edges are covered above per deck; also scan
// layer0/layer0 crossings that do not share a node.
{
  const layer0 = pkg.graph.edges.filter((e) => e.layer === 0);
  for (let i = 0; i < layer0.length; i += 1) {
    for (let j = i + 1; j < layer0.length; j += 1) {
      const a = layer0[i];
      const b = layer0[j];
      if (a.a === b.a || a.a === b.b || a.b === b.a || a.b === b.b) continue;
      for (let sa = 0; sa + 1 < a.points.length; sa += 1) {
        for (let sb = 0; sb + 1 < b.points.length; sb += 1) {
          const hit = segmentIntersection(a.points[sa], a.points[sa + 1], b.points[sb], b.points[sb + 1]);
          if (hit) {
            crossingsWithoutDeck.push({
              deckEdgeId: a.id,
              otherEdgeId: b.id,
              x: Math.round(hit.x),
              y: Math.round(hit.y),
              underHeightWu: 0,
            });
          }
        }
      }
    }
  }
}

const report = {
  profile: profile.id,
  clearanceWu: CLEARANCE_WU,
  rampGrades: RAMP_GRADE,
  decks: reportDecks,
  layer0CrossingsWithoutDeck: crossingsWithoutDeck.slice(0, 40),
  layer0CrossingsWithoutDeckCount: crossingsWithoutDeck.length,
  gradeViolationsFromSolver: solved.gradeViolations.length,
};

await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
if (process.argv.includes('--write')) {
  await writeFile(DECKS_PATH, `${JSON.stringify(newDecks, null, 1)}\n`);
  console.log(`Wrote ${newDecks.length} decks to decks.json (zDeck at base scale pxToWu=${PX_TO_WU}).`);
}
console.log(JSON.stringify(report, null, 2));
