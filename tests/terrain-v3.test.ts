import { describe, expect, it } from 'vitest';
import { loadAlpineWorldPackage } from '../src/game/world/worldPackage';
import { validateElevationPlan, type ElevationPlan } from '../src/game/world/elevationPlan';
import {
  buildMacroField,
  countClampedLevels,
  macroElevationAtPx,
  ridgeNoiseAtPx,
  sampleMacroField,
  solveRoadProfile,
} from '../src/game/world/terrainGen';
import { PROFILES, cloneWorldPackageWithScaleProfile } from '../src/game/world/worldScale';

const pkg = loadAlpineWorldPackage();
const plan = pkg.elevation!;
const pkgL = cloneWorldPackageWithScaleProfile(pkg, PROFILES.L);

describe('V3 elevation plan', () => {
  it('ships a valid plan keyed by semantic node names', () => {
    expect(pkg.elevation).not.toBeNull();
    const validation = validateElevationPlan(plan, pkg.graph, pkg.manifest.refWidthPx, pkg.manifest.refHeightPx);
    expect(validation.errors).toEqual([]);
    // Named hubs carry the plan table elevations (L-scale wu).
    expect(plan.nodeElevations['west-gate']).toBe(0);
    expect(plan.nodeElevations['pit']).toBe(60);
    expect(plan.nodeElevations['east-forest']).toBe(180);
    expect(Object.keys(plan.nodeElevations).every((key) => !/^n\d+$/.test(key))).toBe(true);
  });

  it('rejects unknown node names and out-of-range heights', () => {
    const bad: ElevationPlan = {
      ...plan,
      nodeElevations: { 'no-such-node': 10 },
      anchors: [{ x: 10, y: 10, zWu: 5000, radiusPx: 100 }],
    };
    const validation = validateElevationPlan(bad, pkg.graph, pkg.manifest.refWidthPx, pkg.manifest.refHeightPx);
    expect(validation.valid).toBe(false);
    expect(validation.errors.join('\n')).toContain('no-such-node');
  });

  it('seeds the plan table regions (valley 0, summit +320, NW peaks 600+)', () => {
    expect(macroElevationAtPx(plan, 1250, 1025)).toBeLessThan(30);
    expect(macroElevationAtPx(plan, 1850, 110)).toBeGreaterThan(280);
    expect(macroElevationAtPx(plan, 250, 180)).toBeGreaterThan(600);
    expect(macroElevationAtPx(plan, 1647, 694)).toBeGreaterThan(40);
  });

  it('macro field and ridge noise are deterministic', () => {
    const a = buildMacroField(plan, pkg.manifest.refWidthPx, pkg.manifest.refHeightPx);
    const b = buildMacroField(plan, pkg.manifest.refWidthPx, pkg.manifest.refHeightPx);
    expect(a.values).toEqual(b.values);
    expect(ridgeNoiseAtPx(plan, 500, 500)).toBe(ridgeNoiseAtPx(plan, 500, 500));
    expect(Math.abs(ridgeNoiseAtPx(plan, 500, 500))).toBeLessThanOrEqual(1);
    expect(sampleMacroField(a, 1850, 110)).toBeGreaterThan(280);
  });
});

describe('V3 road profile solver', () => {
  it('enforces plan grade limits on the L graph with no violations', () => {
    const field = buildMacroField(plan, pkgL.manifest.refWidthPx, pkgL.manifest.refHeightPx);
    const solved = solveRoadProfile(
      pkgL.graph,
      plan,
      PROFILES.L.pxToWu / 8,
      pkgL.manifest.pxToWu,
      (x, y) => sampleMacroField(field, x, y) * (PROFILES.L.pxToWu / 8),
      { asphalt: 0.08, dirt: 0.12, smoothingIters: 24 },
    );
    expect(solved.gradeViolations).toEqual([]);
    const byId = new Map(pkgL.graph.nodes.map((n, i) => [n.id, i]));
    const heightOf = (id: string) => solved.nodeHeightsWu[byId.get(id)!];
    // Plan node elevations survive the solve at their hubs.
    expect(heightOf('west-gate')).toBeGreaterThan(-20);
    expect(heightOf('west-gate')).toBeLessThan(20);
    expect(heightOf('east-forest')).toBeGreaterThan(120);
  });

  it('counts clamped Uint8 levels', () => {
    const heights = new Uint8Array([0, 100, 245, 250, 255]);
    expect(countClampedLevels(heights)).toBe(3);
    expect(countClampedLevels(heights, 255)).toBe(1);
  });
});
