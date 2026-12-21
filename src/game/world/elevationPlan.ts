/**
 * V3 elevation plan (plan §3.1): data-driven verticality for a world
 * package. All heights are world units at the L reference scale
 * (`pxToWu = 8`); consumers scale by `profile.pxToWu / 8` so grades stay
 * invariant across S/M/L. Coordinates are reference-image pixels.
 *
 * `nodeElevations` is keyed by node *name* (semantic ids such as
 * `west-gate`, `pit`, `east-junction`), never by the numeric skeleton ids.
 * Edge-name keys are also accepted by the validator and applied by
 * terrainGen as the average target of a node's incident named edges when
 * the node has no direct key.
 */
import type { RoadGraph } from './worldPackage';

export interface ElevationAnchor {
  x: number;
  y: number;
  zWu: number;
  radiusPx: number;
}

export interface ElevationPlan {
  anchors: ElevationAnchor[];
  nodeElevations: Record<string, number>;
  riverProfile: {
    points: { x: number; y: number; zWu: number }[];
    drops: { x: number; y: number; heightWu: number }[];
  };
  ridgeNoise: { amplitudeWu: number; scalePx: number; octaves: number; seed: number };
  cutFill: { maxCutWu: number; maxFillWu: number; blendPx: number };
}

/** Values in elevation.json are L-scale wu (pxToWu 8). */
export const ELEVATION_REFERENCE_PX_TO_WU = 8;

export function elevationScaleForPxToWu(pxToWu: number): number {
  return pxToWu / ELEVATION_REFERENCE_PX_TO_WU;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function pointInRef(value: Record<string, unknown>, refW: number, refH: number): boolean {
  return (
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    value.x >= 0 &&
    value.x <= refW &&
    value.y >= 0 &&
    value.y <= refH
  );
}

/**
 * Validate an elevation plan against the package graph. `nodeElevations`
 * keys must name an existing node id or edge name; numeric skeleton ids
 * supplied by mistake still validate mechanically, so callers that care
 * about naming should prefer semantic keys (the shipped plan does).
 */
export function validateElevationPlan(
  input: unknown,
  graph: RoadGraph,
  refW: number,
  refH: number,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(input)) return { valid: false, errors: ['elevation plan must be an object.'] };

  if (!Array.isArray(input.anchors) || input.anchors.length === 0) {
    errors.push('elevation.anchors must be a non-empty array.');
  } else {
    for (const [index, anchor] of input.anchors.entries()) {
      const where = `elevation.anchors[${index}]`;
      if (!isRecord(anchor) || !pointInRef(anchor, refW, refH)) {
        errors.push(`${where} needs a position inside the reference image.`);
        continue;
      }
      if (!isFiniteNumber(anchor.zWu) || anchor.zWu < -120 || anchor.zWu > 900) {
        errors.push(`${where}.zWu must be finite within [-120, 900].`);
      }
      if (!isFiniteNumber(anchor.radiusPx) || anchor.radiusPx <= 0) {
        errors.push(`${where}.radiusPx must be positive.`);
      }
    }
  }

  if (!isRecord(input.nodeElevations)) {
    errors.push('elevation.nodeElevations must be an object keyed by node/edge name.');
  } else {
    const nodeIds = new Set(graph.nodes.map((node) => node.id));
    const edgeNames = new Set(graph.edges.flatMap((edge) => (edge.name ? [edge.name] : [])));
    for (const [key, value] of Object.entries(input.nodeElevations)) {
      if (!nodeIds.has(key) && !edgeNames.has(key)) {
        errors.push(`elevation.nodeElevations["${key}"] does not name a graph node or edge.`);
      }
      if (!isFiniteNumber(value) || value < -120 || value > 900) {
        errors.push(`elevation.nodeElevations["${key}"] must be finite within [-120, 900].`);
      }
    }
  }

  const river = input.riverProfile;
  if (!isRecord(river)) {
    errors.push('elevation.riverProfile must be an object with points and drops.');
  } else {
    if (!Array.isArray(river.points) || river.points.length < 2) {
      errors.push('elevation.riverProfile.points needs at least 2 points.');
    } else {
      for (const [index, point] of river.points.entries()) {
        if (!isRecord(point) || !pointInRef(point, refW, refH) || !isFiniteNumber(point.zWu)) {
          errors.push(`elevation.riverProfile.points[${index}] needs position and zWu.`);
        }
      }
    }
    if (!Array.isArray(river.drops)) {
      errors.push('elevation.riverProfile.drops must be an array.');
    } else {
      for (const [index, drop] of river.drops.entries()) {
        if (
          !isRecord(drop) ||
          !pointInRef(drop, refW, refH) ||
          !isFiniteNumber(drop.heightWu) ||
          drop.heightWu <= 0 ||
          drop.heightWu > 60
        ) {
          errors.push(`elevation.riverProfile.drops[${index}] needs position and heightWu in (0, 60].`);
        }
      }
    }
  }

  const noise = input.ridgeNoise;
  if (!isRecord(noise)) {
    errors.push('elevation.ridgeNoise must be an object.');
  } else {
    if (!isFiniteNumber(noise.amplitudeWu) || noise.amplitudeWu < 0) errors.push('elevation.ridgeNoise.amplitudeWu must be >= 0.');
    if (!isFiniteNumber(noise.scalePx) || noise.scalePx <= 0) errors.push('elevation.ridgeNoise.scalePx must be positive.');
    if (!Number.isInteger(noise.octaves) || (noise.octaves as number) < 1 || (noise.octaves as number) > 8) {
      errors.push('elevation.ridgeNoise.octaves must be an integer in [1, 8].');
    }
    if (!Number.isInteger(noise.seed)) errors.push('elevation.ridgeNoise.seed must be an integer.');
  }

  const cutFill = input.cutFill;
  if (!isRecord(cutFill)) {
    errors.push('elevation.cutFill must be an object.');
  } else {
    for (const key of ['maxCutWu', 'maxFillWu', 'blendPx'] as const) {
      if (!isFiniteNumber(cutFill[key]) || (cutFill[key] as number) <= 0) {
        errors.push(`elevation.cutFill.${key} must be positive.`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Resolve the plan elevation for one graph node: a direct name key wins;
 * otherwise the average of incident edge-name keys; otherwise undefined
 * (terrainGen falls back to the macro field).
 */
export function planNodeElevationWu(
  plan: ElevationPlan,
  graph: RoadGraph,
  nodeId: string,
): number | undefined {
  const direct = plan.nodeElevations[nodeId];
  if (direct !== undefined) return direct;
  const values: number[] = [];
  for (const edge of graph.edges) {
    if ((edge.a === nodeId || edge.b === nodeId) && edge.name) {
      const value = plan.nodeElevations[edge.name];
      if (value !== undefined) values.push(value);
    }
  }
  if (values.length === 0) return undefined;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
