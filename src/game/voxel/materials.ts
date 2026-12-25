export const MAT_AIR = 0;
export const MAT_ASPHALT = 1;
export const MAT_SHOULDER = 2;
export const MAT_DIRT = 3;
export const MAT_PUDDLE = 4;
export const MAT_MUD_PUDDLE = 5;
export const MAT_GRASS = 6;
export const MAT_SAND = 7;
export const MAT_ROCK = 8;
export const MAT_SEA = 9;
export const MAT_POND = 10;
export const MAT_ICE = 11;
export const MAT_BOOST = 12;
export const MAT_WOOD = 13;
export const MAT_CONCRETE = 14;
export const MAT_STEEL = 15;
export const MAT_RUBBER = 16;
export const MAT_SNOW = 17;
export const MAT_RIVERBED = 18;
export const MAT_DECK = 19;
/** Darker twin tire lines stamped into dirt roads (visual only, asphalt grip). */
export const MAT_TRACK = 20;
/** Pale dirt-road surface for the Base Camp sector (visual only, asphalt grip). */
export const MAT_ROAD_DIRT = 21;
/** Debug-only magenta for corridor columns (render window only, never in grid data). */
export const MAT_DEBUG_MAGENTA = 22;

export type MaterialId = number;

export interface VoxelMaterialDef {
  readonly id: MaterialId;
  readonly name: string;
  readonly color: string;
  /** Tire grip multiplier relative to dry asphalt (1.0). */
  readonly grip: number;
  /** Rolling/surface drag factor (0 = clean asphalt). */
  readonly drag: number;
  readonly dirt: number;
  readonly puddle: number;
  readonly destructible: boolean;
  readonly hardness: number;
  readonly hazard: boolean;
}

const MATERIAL_DEFS: readonly VoxelMaterialDef[] = [
  { id: MAT_AIR, name: 'air', color: '#000000', grip: 1, drag: 0, dirt: 0, puddle: 0, destructible: false, hardness: 0, hazard: false },
  { id: MAT_ASPHALT, name: 'asphalt', color: '#35434a', grip: 1, drag: 0, dirt: 0, puddle: 0, destructible: false, hardness: 5, hazard: false },
  { id: MAT_SHOULDER, name: 'shoulder', color: '#6b6556', grip: 0.92, drag: 0.35, dirt: 0.25, puddle: 0, destructible: true, hardness: 3, hazard: false },
  { id: MAT_DIRT, name: 'dirt', color: '#c8944f', grip: 0.78, drag: 0.5, dirt: 1, puddle: 0, destructible: true, hardness: 2, hazard: false },
  { id: MAT_PUDDLE, name: 'puddle', color: '#4c7e96', grip: 0.68, drag: 0.6, dirt: 0, puddle: 1, destructible: false, hardness: 1, hazard: false },
  { id: MAT_MUD_PUDDLE, name: 'mud-puddle', color: '#5c5942', grip: 0.62, drag: 0.75, dirt: 1, puddle: 0.85, destructible: true, hardness: 2, hazard: false },
  { id: MAT_GRASS, name: 'grass', color: '#6cbf2e', grip: 0.76, drag: 0.7, dirt: 0.6, puddle: 0, destructible: true, hardness: 2, hazard: false },
  { id: MAT_SAND, name: 'sand', color: '#d8c28a', grip: 0.72, drag: 0.85, dirt: 0.8, puddle: 0, destructible: true, hardness: 1, hazard: false },
  { id: MAT_ROCK, name: 'rock', color: '#6f777d', grip: 0.85, drag: 0.4, dirt: 0.2, puddle: 0, destructible: true, hardness: 4, hazard: false },
  { id: MAT_SEA, name: 'sea', color: '#2b7a9e', grip: 0.35, drag: 1.5, dirt: 0, puddle: 1, destructible: false, hardness: 5, hazard: true },
  { id: MAT_POND, name: 'pond', color: '#3d8ea6', grip: 0.45, drag: 1.2, dirt: 0, puddle: 1, destructible: false, hardness: 5, hazard: true },
  { id: MAT_ICE, name: 'ice', color: '#b7e2f2', grip: 0.38, drag: 0.05, dirt: 0, puddle: 0.2, destructible: true, hardness: 2, hazard: false },
  { id: MAT_BOOST, name: 'boost', color: '#ff8f3d', grip: 1.05, drag: 0, dirt: 0, puddle: 0, destructible: false, hardness: 5, hazard: false },
  { id: MAT_WOOD, name: 'wood', color: '#9a6d43', grip: 0.9, drag: 0.1, dirt: 0, puddle: 0, destructible: true, hardness: 2, hazard: false },
  { id: MAT_CONCRETE, name: 'concrete', color: '#969da1', grip: 0.96, drag: 0.05, dirt: 0, puddle: 0, destructible: true, hardness: 4, hazard: false },
  { id: MAT_STEEL, name: 'steel', color: '#7c8b96', grip: 0.88, drag: 0.1, dirt: 0, puddle: 0, destructible: true, hardness: 5, hazard: false },
  { id: MAT_RUBBER, name: 'rubber', color: '#262b30', grip: 0.9, drag: 0.2, dirt: 0, puddle: 0, destructible: true, hardness: 1, hazard: false },
  { id: MAT_SNOW, name: 'snow', color: '#eef3f7', grip: 0.42, drag: 0.25, dirt: 0, puddle: 0.1, destructible: false, hardness: 3, hazard: false },
  { id: MAT_RIVERBED, name: 'riverbed', color: '#7a6a52', grip: 0.6, drag: 1.0, dirt: 0.9, puddle: 0.6, destructible: true, hardness: 1, hazard: false },
  { id: MAT_DECK, name: 'deck', color: '#8d9299', grip: 0.97, drag: 0.03, dirt: 0, puddle: 0, destructible: false, hardness: 5, hazard: false },
  { id: MAT_TRACK, name: 'track', color: '#a97c3f', grip: 1, drag: 0, dirt: 0, puddle: 0, destructible: true, hardness: 2, hazard: false },
  { id: MAT_ROAD_DIRT, name: 'road-dirt', color: '#c8944f', grip: 1, drag: 0, dirt: 0, puddle: 0, destructible: true, hardness: 2, hazard: false },
  { id: MAT_DEBUG_MAGENTA, name: 'debug-magenta', color: '#ff00ff', grip: 1, drag: 0, dirt: 0, puddle: 0, destructible: false, hardness: 5, hazard: false },
];

export const MATERIAL_COUNT = MATERIAL_DEFS.length;

export function getMaterialDef(id: MaterialId): VoxelMaterialDef {
  return MATERIAL_DEFS[id] ?? MATERIAL_DEFS[MAT_AIR];
}
