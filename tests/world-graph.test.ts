import { describe, expect, it } from 'vitest';
import { loadAlpineWorldPackage, type Surface } from '../src/game/world/worldPackage';

/**
 * W2 curated-graph guards: topology from Appendix A of the plan must hold
 * (hubs reachable, asphalt spine connected, dirt hairpin -> NE loop), and
 * the D1..D10 deck draft must reference real edges with sane geometry.
 * Precision metrics live in `npm run world:verify` (docs/world/verify-report.md).
 */
const pkg = loadAlpineWorldPackage();
const nodeIds = new Set(pkg.graph.nodes.map((n) => n.id));
const edgeById = new Map(pkg.graph.edges.map((e) => [e.id, e]));

function reachable(from: string, to: string, surface?: Surface): boolean {
  expect(nodeIds.has(from)).toBe(true);
  expect(nodeIds.has(to)).toBe(true);
  const adjacency = new Map<string, string[]>();
  for (const node of pkg.graph.nodes) adjacency.set(node.id, []);
  for (const edge of pkg.graph.edges) {
    if (surface && edge.surface !== surface) continue;
    adjacency.get(edge.a)!.push(edge.b);
    adjacency.get(edge.b)!.push(edge.a);
  }
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === to) return true;
    for (const next of adjacency.get(cur) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return false;
}

describe('curated alpine graph topology (W2)', () => {
  it('snaps all Appendix-A hubs onto the graph', () => {
    for (const hub of ['west-gate', 'pit', 'east-junction', 'west-hairpin', 'east-forest', 'south-rim']) {
      expect(nodeIds.has(hub), hub).toBe(true);
    }
  });

  it('connects every hub in the full road graph', () => {
    for (const hub of ['pit', 'east-junction', 'west-hairpin', 'east-forest', 'south-rim']) {
      expect(reachable('west-gate', hub), hub).toBe(true);
    }
  });

  it('keeps the asphalt spine connected: trunk -> diagonal -> pit -> east junction', () => {
    expect(reachable('west-gate', 'east-junction', 'asphalt')).toBe(true);
    expect(reachable('west-gate', 'pit', 'asphalt')).toBe(true);
  });

  it('keeps the dirt spine connected: hairpin -> upper snake -> NE loop', () => {
    expect(reachable('west-hairpin', 'east-forest', 'dirt')).toBe(true);
  });

  it('gives every edge a sane width and length', () => {
    for (const edge of pkg.graph.edges) {
      expect(edge.widthPx, edge.id).toBeGreaterThanOrEqual(10);
      expect(edge.widthPx, edge.id).toBeLessThanOrEqual(130);
      expect(edge.points.length, edge.id).toBeGreaterThanOrEqual(2);
      expect(edge.a, edge.id).not.toBe(edge.b);
    }
  });

  it('has a single road component (no orphaned fragments)', () => {
    // Single BFS from west-gate (reachable() rebuilds adjacency per call).
    const adjacency = new Map<string, string[]>();
    for (const node of pkg.graph.nodes) adjacency.set(node.id, []);
    for (const edge of pkg.graph.edges) {
      adjacency.get(edge.a)!.push(edge.b);
      adjacency.get(edge.b)!.push(edge.a);
    }
    const seen = new Set(['west-gate']);
    const stack = ['west-gate'];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const next of adjacency.get(cur) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    expect(seen.size).toBe(pkg.graph.nodes.length);
  });

  it('marks synthesized gap connectors', () => {
    expect(pkg.graph.edges.some((e) => e.connector === true)).toBe(true);
    for (const edge of pkg.graph.edges) {
      if (edge.connector !== undefined) expect(typeof edge.connector).toBe('boolean');
    }
  });
});

describe('deck draft D1..D10 (W2)', () => {
  it('resolves all ten crossings onto real edges', () => {
    expect(pkg.decks.map((d) => d.id)).toEqual(['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10']);
    for (const deck of pkg.decks) {
      expect(edgeById.has(deck.edgeId), deck.id).toBe(true);
      expect(deck.toS, deck.id).toBeGreaterThan(deck.fromS);
      expect(deck.zDeckWu, deck.id).toBeGreaterThan(0);
      expect(deck.rampInPx, deck.id).toBeGreaterThanOrEqual(0);
      expect(deck.rampOutPx, deck.id).toBeGreaterThanOrEqual(0);
    }
  });

  it('marks overpass deck edges layer 1 and underpass pieces layer -1', () => {
    for (const id of ['D1', 'D2', 'D3', 'D4', 'D5']) {
      const deck = pkg.decks.find((d) => d.id === id)!;
      expect(edgeById.get(deck.edgeId)?.layer, id).toBe(1);
    }
    const underpasses = pkg.graph.edges.filter((e) => e.layer === -1);
    expect(underpasses.length).toBeGreaterThanOrEqual(5);
    for (const id of ['D6', 'D7', 'D8', 'D9', 'D10']) {
      const deck = pkg.decks.find((d) => d.id === id)!;
      expect(edgeById.get(deck.edgeId)?.id, id).toBe(`${id.toLowerCase()}-deck`);
    }
  });
});
