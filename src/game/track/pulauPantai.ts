import type { Track, TrackRegionMeta } from '../types';
import { buildTrack } from './geometry';

export const PULAU_PANTAI_ROAD_WIDTH = 145;
export const PULAU_PANTAI_SHOULDER_WIDTH = 20;

/**
 * Modular region & connector metadata for Pulau Pantai.
 * Kept self-contained so multiple island/mainland tracks can be stitched
 * into a single Open World later via `connectors` (starting with Jembatan Laut).
 */
export const PULAU_PANTAI_REGION: TrackRegionMeta = {
  regionId: 'pulau-pantai',
  biome: 'coastal-island',
  connectors: [
    {
      id: 'sea-bridge-west',
      x: 90,
      y: 1770,
      z: 28,
      heading: Math.atan2(1680 - 1180, 460 - 60),
      width: 120,
      kind: 'sea-bridge',
      targetRegionHint: 'mainland-west',
      stubPoints: [
        { x: 90, y: 1770, z: 28 },
        { x: 510, y: 2295, z: 28 },
        { x: 930, y: 2820, z: 28 },
        { x: 1305, y: 3285, z: 28 },
      ],
    },
  ],
};

/**
 * PULAU PANTAI — multi-level coastal island circuit (clockwise).
 * Route sequence (grid A1–E5):
 * 1. Start/Finish straight at southern shore near Mercusuar (C5, heading west)
 * 2. Western cliff climb (B5 -> B4 -> B2) alongside decorative Jembatan Laut
 * 3. Tanjakan Bukit switchbacks (B2 -> C1 -> C2) -> enter Terowongan Utara (C2)
 * 4. Exit D2 upper -> Jembatan Timur Laut (D2 -> E3) -> Tikungan Pantai (E3 -> D4)
 * 5. Connected D4 bend -> lower bay road (C3, under Jembatan Teluk) -> D2 lower
 * 6. Loop back onto upper Jembatan Teluk (C3 -> C4) -> Mercusuar (C5) finish
 */
export const PULAU_PANTAI: Track = buildTrack({
  id: 'pulau-pantai',
  name: 'PULAU PANTAI',
  subtitle: 'Sirkuit pulau bertingkat: tebing barat, tanjakan bukit, terowongan utara, tikungan pantai, dan jembatan teluk.',
  theme: 'coast',
  worldWidth: 4800,
  worldHeight: 4800,
  width: PULAU_PANTAI_ROAD_WIDTH,
  shoulder: PULAU_PANTAI_SHOULDER_WIDTH,
  region: PULAU_PANTAI_REGION,
  points: [
    // 1. Southern straight near Mercusuar (C5, heading west — flat beach level)
    { x: 2760, y: 4110, z: 4 },
    { x: 2190, y: 4020, z: 4 },
    { x: 1770, y: 3840, z: 4 },

    // 2. Western cliff climb (B5 -> B4 -> B2, steep noticeable climbs between terraces)
    { x: 1440, y: 3540, z: 10, openEdge: true },
    { x: 1350, y: 3060, z: 36, openEdge: true },
    { x: 1290, y: 2550, z: 54, openEdge: true },
    { x: 1275, y: 2040, z: 62 },
    { x: 1380, y: 1590, z: 86 },

    // 3. Tanjakan Bukit switchbacks (B2 -> C1 -> C2, dramatic peak at z = 132 wu = 33 scene units!)
    { x: 1710, y: 1380, z: 106 },
    { x: 2040, y: 1200, z: 122 },
    { x: 2070, y: 870, z: 132 },
    { x: 2370, y: 705, z: 132 },
    { x: 2670, y: 915, z: 116 },

    // 4. Terowongan Utara (C2 -> D2 upper, steep downhill inside mountain)
    { x: 2805, y: 1245, z: 96, tunnel: true },
    { x: 3030, y: 1470, z: 74, tunnel: true },

    // 5. Jembatan Timur Laut (D2 upper -> E3 over eastern bay & D2 lower, ~58 wu = 14.5 scene units clearance!)
    { x: 3330, y: 1710, z: 64, deck: true, openEdge: true },
    { x: 3660, y: 2040, z: 52, deck: true, openEdge: true },
    { x: 3840, y: 2430, z: 30 },

    // 6. Tikungan Pantai Timur (E3 -> D4, steep drop back to beach) & connected D4 turn-in
    { x: 3765, y: 2880, z: 8 },
    { x: 3510, y: 3270, z: 4 },
    { x: 3120, y: 3360, z: 4 },

    // 7. Lower bay road (C3 under Jembatan Teluk -> D2 lower, low at z = 4..6 wu)
    { x: 2730, y: 3090, z: 4 },
    { x: 2385, y: 2775, z: 4 },
    { x: 2340, y: 2370, z: 4 },
    { x: 2715, y: 2040, z: 5 },
    { x: 3090, y: 1710, z: 6 },
    { x: 3390, y: 1800, z: 8 },
    { x: 3360, y: 2130, z: 18 },

    // 8. Steep ramp up onto Jembatan Teluk (z = 56 wu -> 52 wu = 13 scene units clearance!) -> Mercusuar
    { x: 2970, y: 2280, z: 44 },
    { x: 2640, y: 2610, z: 56, deck: true, openEdge: true },
    { x: 2340, y: 2970, z: 56, deck: true, openEdge: true },
    { x: 2370, y: 3330, z: 28 },
    { x: 2790, y: 3435, z: 8 },
    { x: 3270, y: 3630, z: 4 },
    { x: 3390, y: 3930, z: 4 },
    { x: 3120, y: 4140, z: 4 },
  ],
  startPoint: { x: 2460, y: 4050 },
  startHeading: Math.PI,
  gridSlots: [
    { distance: -36, lateral: -26 },
    { distance: -56, lateral: 26 },
    { distance: -78, lateral: -26 },
    { distance: -98, lateral: 26 },
    { distance: -120, lateral: -26 },
    { distance: -140, lateral: 26 },
    { distance: -162, lateral: -26 },
    { distance: -182, lateral: 26 },
  ],
  boostPadFractions: [
    { fraction: 0.08, lateral: 0, length: 42 },
    { fraction: 0.38, lateral: 0, length: 42 },
    { fraction: 0.72, lateral: 0, length: 42 },
  ],
  attract: { fraction: 0.02, offsetX: -120, offsetY: -180 },
  light: { color: '#fff3d6', alpha: 0.06 },
});
