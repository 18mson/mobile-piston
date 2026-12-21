import { FLAG_ROAD, type VoxelGrid } from '../game/voxel/grid';
import { walkRamp } from '../game/world/deckLayer';
import type { WorldMasks } from '../game/world/voxelizeWorld';
import type { RoadEdge, WorldPackage } from '../game/world/worldPackage';
import { PX_TO_WU, REF_H, REF_W } from '../game/world/worldScale';
import { mulberry32 } from '../game/utils';

export interface WorldCheckExample {
  x: number;
  y: number;
  message: string;
}

export interface WorldCheckResult {
  id: string;
  label: string;
  violations: number;
  examples: WorldCheckExample[];
  informational?: boolean;
}

const MAX_EXAMPLES = 20;

function addExample(result: WorldCheckResult, x: number, y: number, message: string): void {
  if (result.examples.length < MAX_EXAMPLES) result.examples.push({ x, y, message });
}

function edgeLengthPx(edge: RoadEdge): number {
  return edge.points.slice(1).reduce((sum, point, index) => {
    const previous = edge.points[index];
    return sum + Math.hypot(point.x - previous.x, point.y - previous.y);
  }, 0);
}

function nearestOnEdge(edge: RoadEdge, x: number, y: number): { distance: number; x: number; y: number } {
  let best = { distance: Infinity, x: edge.points[0].x, y: edge.points[0].y };
  for (let i = 1; i < edge.points.length; i += 1) {
    const a = edge.points[i - 1];
    const b = edge.points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const distance = Math.hypot(x - px, y - py);
    if (distance < best.distance) best = { distance, x: px, y: py };
  }
  return best;
}

function nearestRoad(
  graph: WorldPackage['graph'],
  x: number,
  y: number,
): { distance: number; x: number; y: number; edge: RoadEdge } {
  let best = { distance: Infinity, x, y, edge: graph.edges[0] };
  for (const edge of graph.edges) {
    const point = nearestOnEdge(edge, x, y);
    if (point.distance < best.distance) best = { ...point, edge };
  }
  return best;
}

function roadGraphComponents(pkg: WorldPackage): number[][] {
  const adjacency = new Map<string, string[]>();
  for (const node of pkg.graph.nodes) adjacency.set(node.id, []);
  for (const edge of pkg.graph.edges) {
    adjacency.get(edge.a)?.push(edge.b);
    adjacency.get(edge.b)?.push(edge.a);
  }
  const visited = new Set<string>();
  const components: number[][] = [];
  for (let i = 0; i < pkg.graph.nodes.length; i += 1) {
    const node = pkg.graph.nodes[i];
    if (visited.has(node.id)) continue;
    let size = 0;
    const queue = [node.id];
    visited.add(node.id);
    while (queue.length > 0) {
      const id = queue.pop()!;
      size += 1;
      for (const next of adjacency.get(id) ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    components.push([i, size]);
  }
  return components;
}

function maskContainsRoadNear(masks: WorldMasks, x: number, y: number, radiusPx: number): boolean {
  const minX = Math.max(0, Math.floor(x - radiusPx));
  const maxX = Math.min(masks.width - 1, Math.ceil(x + radiusPx));
  const minY = Math.max(0, Math.floor(y - radiusPx));
  const maxY = Math.min(masks.height - 1, Math.ceil(y + radiusPx));
  const radius2 = radiusPx * radiusPx;
  for (let py = minY; py <= maxY; py += 1) {
    for (let px = minX; px <= maxX; px += 1) {
      if ((px - x) ** 2 + (py - y) ** 2 > radius2) continue;
      const index = py * masks.width + px;
      if (masks.asphalt[index] || masks.dirt[index]) return true;
    }
  }
  return false;
}

function heightAtPx(grid: VoxelGrid, px: number, py: number, pxToWu: number): number {
  return grid.getHeightWu(grid.worldToColX(px * pxToWu), grid.worldToColY(py * pxToWu));
}

function checkRoadGrades(pkg: WorldPackage, grid: VoxelGrid): WorldCheckResult {
  const result: WorldCheckResult = { id: 'road-grade', label: 'Grade jalan melewati batas', violations: 0, examples: [] };
  for (const edge of pkg.graph.edges) {
    // Elevated deck edges (layer 1) travel on deckLevels, not the
    // heightfield; their grade is covered by the deck-ramp check.
    if (edge.layer > 0) continue;
    const limitPercent = edge.surface === 'asphalt' ? 8 : 12;
    for (let i = 1; i < edge.points.length; i += 1) {
      const a = edge.points[i - 1];
      const b = edge.points[i];
      const lengthPx = Math.hypot(b.x - a.x, b.y - a.y);
      if (lengthPx === 0) continue;
      const steps = Math.max(1, Math.ceil(lengthPx / 4));
      let previous = heightAtPx(grid, a.x, a.y, pkg.manifest.pxToWu);
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        const height = heightAtPx(grid, x, y, pkg.manifest.pxToWu);
        const grade = (Math.abs(height - previous) / (lengthPx * pkg.manifest.pxToWu / steps)) * 100;
        if (grade > limitPercent) {
          result.violations += 1;
          addExample(result, x, y, `${edge.id}: ${grade.toFixed(1)}% > ${limitPercent}%`);
        }
        previous = height;
      }
    }
  }
  return result;
}

function checkRoadWallSteps(grid: VoxelGrid): WorldCheckResult {
  const result: WorldCheckResult = { id: 'road-wall-steps', label: 'Langkah dinding di jalan', violations: 0, examples: [] };
  for (let y = 0; y < grid.colsY; y += 1) {
    for (let x = 0; x < grid.colsX; x += 1) {
      if ((grid.getFlags(x, y) & FLAG_ROAD) === 0) continue;
      const height = grid.getHeightWu(x, y);
      for (const [nx, ny] of [[x + 1, y], [x, y + 1]] as const) {
        if (!grid.inBoundsCol(nx, ny) || (grid.getFlags(nx, ny) & FLAG_ROAD) === 0) continue;
        const rise = Math.abs(height - grid.getHeightWu(nx, ny));
        if (rise <= grid.maxClimbStepWu) continue;
        result.violations += 1;
        const colsPerRefPxX = grid.colsX / Math.max(1, REF_W);
        const colsPerRefPxY = grid.colsY / Math.max(1, REF_H);
        addExample(
          result,
          (x + 0.5) / colsPerRefPxX,
          (y + 0.5) / colsPerRefPxY,
          `${rise.toFixed(1)} wu > ${grid.maxClimbStepWu} wu`,
        );
      }
    }
  }
  return result;
}

function checkDecks(pkg: WorldPackage, grid: VoxelGrid): WorldCheckResult[] {
  const clearance: WorldCheckResult = { id: 'deck-clearance', label: 'Clearance dek < 24 wu', violations: 0, examples: [] };
  const ramp: WorldCheckResult = { id: 'deck-ramp', label: 'Grade ramp dek > 8%', violations: 0, examples: [] };
  const tooLow: WorldCheckResult = {
    id: 'deck-too-low',
    label: 'Dek tidak lebih dari 1 level di atas tanah',
    violations: 0,
    examples: [],
  };
  const edgeById = new Map(pkg.graph.edges.map((edge) => [edge.id, edge]));
  const adjacency = new Map<string, RoadEdge[]>();
  for (const e of pkg.graph.edges) {
    if (!adjacency.has(e.a)) adjacency.set(e.a, []);
    if (!adjacency.has(e.b)) adjacency.set(e.b, []);
    adjacency.get(e.a)!.push(e);
    adjacency.get(e.b)!.push(e);
  }
  const nodeCoord = new Map(pkg.graph.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  // decks.json stores zDeckWu at base scale (pxToWu = PX_TO_WU); measure in
  // the grid profile's wu (same scaling as deckLayer).
  const deckScale = pkg.manifest.pxToWu / PX_TO_WU;
  for (const deck of pkg.decks) {
    const edge = edgeById.get(deck.edgeId);
    if (!edge || edge.points.length < 2) continue;
    const zDeckWu = deck.zDeckWu * deckScale;
    const middle = edge.points[Math.floor(edge.points.length / 2)];
    const ground = heightAtPx(grid, middle.x, middle.y, pkg.manifest.pxToWu);
    const gap = zDeckWu - ground;
    if (gap < 24) {
      clearance.violations += 1;
      addExample(clearance, middle.x, middle.y, `${deck.id}: ${gap.toFixed(1)} wu`);
    }
    let minGap = Infinity;
    let minPoint = middle;
    let arc = 0;
    for (let i = 0; i < edge.points.length; i += 1) {
      const point = edge.points[i];
      if (i > 0) {
        const previous = edge.points[i - 1];
        arc += Math.hypot(point.x - previous.x, point.y - previous.y);
      }
      if (arc < deck.fromS || arc > deck.toS) continue;
      const pointGap = zDeckWu - heightAtPx(grid, point.x, point.y, pkg.manifest.pxToWu);
      if (pointGap < minGap) {
        minGap = pointGap;
        minPoint = point;
      }
    }
    if (minGap <= grid.voxelZSizeWu + 1e-6) {
      tooLow.violations += 1;
      addExample(tooLow, minPoint.x, minPoint.y, `${deck.id}: gap min ${minGap.toFixed(1)} wu`);
    }
    // Ramp grade measured exactly as deckLayer builds it: walk the
    // approach road from the deck endpoint and compare the slab height
    // (built level at the midpoint, auto-clearance included) against
    // the ground at the ramp foot.
    const midColX = grid.worldToColX(middle.x * pkg.manifest.pxToWu);
    const midColY = grid.worldToColY(middle.y * pkg.manifest.pxToWu);
    const slabZ = grid.getDeckHeightWu(midColX, midColY) ?? zDeckWu;
    const totalRef = edgeLengthPx(edge);
    for (const [side, nodeId, rampPx, zoneSlice] of [
      ['in', edge.a, deck.rampInPx, deck.fromS],
      ['out', edge.b, deck.rampOutPx, totalRef - deck.toS],
    ] as const) {
      const node = pkg.graph.nodes.find((candidate) => candidate.id === nodeId);
      if (!node || rampPx <= 0) continue;
      const walk = walkRamp(adjacency, nodeCoord, edge.surface, edge, nodeId, rampPx);
      const end = walk.points[walk.points.length - 1];
      const rampLenWu = (walk.totalRefPx + zoneSlice) * pkg.manifest.pxToWu;
      if (rampLenWu <= 0) continue;
      const rampGrade = Math.abs(slabZ - heightAtPx(grid, end.x, end.y, pkg.manifest.pxToWu)) / rampLenWu;
      if (rampGrade <= 0.08) continue;
      ramp.violations += 1;
      addExample(ramp, end.x, end.y, `${deck.id} ${side}: ${(rampGrade * 100).toFixed(1)}%`);
    }
  }
  return [clearance, ramp, tooLow];
}

function checkCarContact(pkg: WorldPackage, grid: VoxelGrid): WorldCheckResult {
  const result: WorldCheckResult = {
    id: 'car-contact',
    label: 'Kontak mobil',
    violations: 0,
    examples: [],
  };
  const rng = mulberry32(20261216);
  const perClass = 2500;
  const quotas = { road: perClass, other: perClass };
  const diffs: number[] = [];
  let attempts = 0;
  while ((quotas.road > 0 || quotas.other > 0) && attempts < 300000) {
    attempts += 1;
    const cx = Math.floor(rng() * grid.colsX);
    const cy = Math.floor(rng() * grid.colsY);
    const isRoad = (grid.getFlags(cx, cy) & FLAG_ROAD) !== 0;
    if (isRoad && quotas.road <= 0) continue;
    if (!isRoad && quotas.other <= 0) continue;
    if (isRoad) quotas.road -= 1;
    else quotas.other -= 1;
    const x = (cx + rng()) * grid.voxelXYSizeWu;
    const y = (cy + rng()) * grid.voxelXYSizeWu;
    const zMesh = grid.columnTopWu(cx, cy);
    const zPhys = grid.groundHeightForWorld(x, y, zMesh);
    const diff = Math.abs(zPhys - zMesh);
    diffs.push(diff);
    // Physics samples the road bilinearly while the mesh is stepped
    // cubes: agreement within 3/4 of a z-quantum is sub-voxel and by
    // design (V2 smooth-road sampling). The raw max/mean Δ is still
    // reported in the label below.
    const diffToleranceWu = Math.max(0.5, grid.voxelZSizeWu * 0.75);
    if (diff > diffToleranceWu) {
      result.violations += 1;
      addExample(
        result,
        x / pkg.manifest.pxToWu,
        y / pkg.manifest.pxToWu,
        `${isRoad ? 'road' : 'non-road'}: fisik ${zPhys.toFixed(2)} vs mesh ${zMesh.toFixed(2)} (Δ ${diff.toFixed(2)} wu)`,
      );
    }
  }
  diffs.sort((a, b) => a - b);
  const mean = diffs.length > 0 ? diffs.reduce((sum, value) => sum + value, 0) / diffs.length : 0;
  const p95 = diffs.length > 0 ? diffs[Math.floor(diffs.length * 0.95)] ?? 0 : 0;
  const max = diffs.length > 0 ? diffs[diffs.length - 1] : 0;
  result.label = `Kontak mobil (rata-rata ${mean.toFixed(3)} wu, p95 ${p95.toFixed(3)}, maks ${max.toFixed(3)})`;
  return result;
}

function checkUint8Clamped(grid: VoxelGrid): WorldCheckResult {
  // V3 headroom policy: cube-voxel profiles (M/L) must stay at or below
  // level 245; the legacy S anisotropic grid saturates at 255 by design.
  const cap = grid.voxelZSizeWu >= 2 ? 245 : 255;
  const result: WorldCheckResult = {
    id: 'uint8-clamped-columns',
    label: `Kolom ter-clamp di level >= ${cap}`,
    violations: 0,
    examples: [],
  };
  const colsPerRefPxX = grid.colsX / Math.max(1, REF_W);
  const colsPerRefPxY = grid.colsY / Math.max(1, REF_H);
  for (let i = 0; i < grid.heights.length; i += 1) {
    if (grid.heights[i] < cap) continue;
    result.violations += 1;
    addExample(result, ((i % grid.colsX) + 0.5) / colsPerRefPxX, ((Math.floor(i / grid.colsX) + 0.5) / colsPerRefPxY), `level ${grid.heights[i]}`);
  }
  return result;
}

export function collectWorldChecks(pkg: WorldPackage, grid: VoxelGrid, masks: WorldMasks): WorldCheckResult[] {
  const shortEdges: WorldCheckResult = { id: 'short-edges', label: 'Edge graf < 20 px', violations: 0, examples: [] };
  for (const edge of pkg.graph.edges) {
    const length = edgeLengthPx(edge);
    if (length >= 20) continue;
    shortEdges.violations += 1;
    addExample(shortEdges, edge.points[0].x, edge.points[0].y, `${edge.id}: ${length.toFixed(1)} px`);
  }

  const degrees = new Map<string, number>();
  for (const node of pkg.graph.nodes) degrees.set(node.id, 0);
  for (const edge of pkg.graph.edges) {
    degrees.set(edge.a, (degrees.get(edge.a) ?? 0) + 1);
    degrees.set(edge.b, (degrees.get(edge.b) ?? 0) + 1);
  }
  const degreeTwo: WorldCheckResult = {
    id: 'degree-two-nodes',
    label: 'Node derajat 2 (kandidat merge, informatif)',
    violations: 0,
    examples: [],
    informational: true,
  };
  for (const node of pkg.graph.nodes) {
    if (degrees.get(node.id) !== 2) continue;
    degreeTwo.violations += 1;
    addExample(degreeTwo, node.x, node.y, `${node.id}: degree 2`);
  }

  const components = roadGraphComponents(pkg);
  const disconnected: WorldCheckResult = {
    id: 'disconnected-components',
    label: 'Komponen graf terpisah (di luar komponen terbesar)',
    violations: Math.max(0, components.length - 1),
    examples: [],
  };
  const largest = Math.max(0, ...components.map((component) => component[1]));
  for (const [nodeIndex, size] of components) {
    if (size === largest) continue;
    const node = pkg.graph.nodes[nodeIndex];
    addExample(disconnected, node.x, node.y, `${size} node di komponen kecil`);
  }

  const outsideMask: WorldCheckResult = { id: 'road-outside-mask', label: 'Sumbu jalan > 6 px dari mask', violations: 0, examples: [] };
  for (const edge of pkg.graph.edges) {
    for (const point of edge.points) {
      if (maskContainsRoadNear(masks, point.x, point.y, 6)) continue;
      outsideMask.violations += 1;
      addExample(outsideMask, point.x, point.y, `${edge.id}: (${point.x.toFixed(0)}, ${point.y.toFixed(0)})`);
    }
  }

  const brokenEvents: WorldCheckResult = { id: 'event-route-connectivity', label: 'Transisi rute event tidak terhubung', violations: 0, examples: [] };
  const nodeComponents = new Map<string, number>();
  components.forEach(([index], componentIndex) => nodeComponents.set(pkg.graph.nodes[index].id, componentIndex));
  for (const event of pkg.events) {
    for (let i = 1; i < event.route.via.length; i += 1) {
      const a = event.route.via[i - 1];
      const b = event.route.via[i];
      if (nodeComponents.get(a) === nodeComponents.get(b)) continue;
      const node = pkg.graph.nodes.find((candidate) => candidate.id === a);
      if (!node) continue;
      brokenEvents.violations += 1;
      addExample(brokenEvents, node.x, node.y, `${event.id}: ${a} → ${b}`);
    }
  }

  const offRoadCheckpoints: WorldCheckResult = { id: 'checkpoint-off-road', label: 'Checkpoint di luar koridor jalan', violations: 0, examples: [] };
  for (const event of pkg.events) {
    for (const checkpoint of event.checkpoints) {
      const nearest = nearestRoad(pkg.graph, checkpoint.x, checkpoint.y);
      if (nearest.distance <= checkpoint.radiusPx + 6) continue;
      offRoadCheckpoints.violations += 1;
      addExample(offRoadCheckpoints, checkpoint.x, checkpoint.y, `${event.id}/${checkpoint.id}: ${nearest.distance.toFixed(1)} px`);
    }
  }

  const blockedProps: WorldCheckResult = { id: 'props-block-road', label: 'Prop beririsan dengan badan jalan', violations: 0, examples: [] };
  for (const prop of grid.props) {
    const x = prop.x / pkg.manifest.pxToWu;
    const y = prop.y / pkg.manifest.pxToWu;
    const nearest = nearestRoad(pkg.graph, x, y);
    const radiusPx = prop.radius / pkg.manifest.pxToWu;
    if (nearest.distance >= radiusPx + nearest.edge.widthPx / 2) continue;
    blockedProps.violations += 1;
    addExample(blockedProps, x, y, `${prop.kind}: overlap ${(radiusPx + nearest.edge.widthPx / 2 - nearest.distance).toFixed(1)} px`);
  }

  let maxLevel = 0;
  let maxLevelIndex = 0;
  for (let i = 0; i < grid.heights.length; i += 1) {
    if (grid.heights[i] > maxLevel) {
      maxLevel = grid.heights[i];
      maxLevelIndex = i;
    }
  }
  const headroomLevels = 255 - maxLevel;
  const uint8Headroom: WorldCheckResult = {
    id: 'uint8-height-headroom',
    label: 'Headroom tinggi Uint8',
    violations: headroomLevels < 20 ? 1 : 0,
    examples: [],
  };
  addExample(
    uint8Headroom,
    ((maxLevelIndex % grid.colsX) + 0.5) / (grid.colsX / Math.max(1, pkg.manifest.refWidthPx)),
    ((Math.floor(maxLevelIndex / grid.colsX) + 0.5) / (grid.colsY / Math.max(1, pkg.manifest.refHeightPx))),
    `level maks ${maxLevel}, headroom ${headroomLevels} level`,
  );

  // V3.1: synthetic centerline inventory behind the redefined
  // max axis->skeleton metric (connector/deck approximations whose
  // traced skeleton is absent by design). Informational; examples are
  // clickable teleports in the panel.
  const syntheticEdges = pkg.graph.edges.filter((edge) => edge.connector === true || edge.layer !== 0);
  const syntheticPoints: WorldCheckResult = {
    id: 'synthetic-axis-points',
    label: `Titik sumbu sintetis connector/dek (${syntheticEdges.length} edge, informatif)`,
    violations: syntheticEdges.length,
    examples: [],
    informational: true,
  };
  for (const edge of syntheticEdges) {
    const mid = edge.points[Math.floor(edge.points.length / 2)];
    if (mid) addExample(syntheticPoints, mid.x, mid.y, `${edge.id} layer ${edge.layer}${edge.connector ? ' connector' : ''}`);
  }

  return [
    syntheticPoints,
    checkRoadGrades(pkg, grid),
    checkRoadWallSteps(grid),
    uint8Headroom,
    checkUint8Clamped(grid),
    checkCarContact(pkg, grid),
    ...checkDecks(pkg, grid),
    shortEdges,
    degreeTwo,
    disconnected,
    outsideMask,
    brokenEvents,
    offRoadCheckpoints,
    blockedProps,
  ];
}
