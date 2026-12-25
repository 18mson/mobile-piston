import { clamp } from '../utils';

export const RENDER_WIDTH = 960;
export const RENDER_HEIGHT = 540;
export const WORLD_SCALE = 0.25;
export const WORLD_CENTER_X = 1200;
export const WORLD_CENTER_Y = 800;
export const ROAD_Y = 1.32;

export function toSceneX(worldX: number): number {
  return (worldX - WORLD_CENTER_X) * WORLD_SCALE;
}

export function toSceneZ(worldY: number): number {
  return (worldY - WORLD_CENTER_Y) * WORLD_SCALE;
}

export function toWorldX(sceneX: number): number {
  return sceneX / WORLD_SCALE + WORLD_CENTER_X;
}

export function worldToScene(worldX: number, worldY: number): { x: number; z: number } {
  return { x: toSceneX(worldX), z: toSceneZ(worldY) };
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
