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
      x: 60,
      y: 1180,
      z: 14,
      heading: Math.atan2(1680 - 1180, 460 - 60),
      width: 110,
      kind: 'sea-bridge',
      targetRegionHint: 'mainland-west',
      stubPoints: [
        { x: 60, y: 1180, z: 14 },
        { x: 340, y: 1530, z: 14 },
        { x: 620, y: 1880, z: 13.5 },
        { x: 870, y: 2190, z: 12 },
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
  worldWidth: 3200,
  worldHeight: 3200,
  width: PULAU_PANTAI_ROAD_WIDTH,
  shoulder: PULAU_PANTAI_SHOULDER_WIDTH,
  region: PULAU_PANTAI_REGION,
  points: [
    // 1. Southern straight near Mercusuar (C5, heading west)
    { x: 1840, y: 2740, z: 6 },
    { x: 1460, y: 2680, z: 6 },
    { x: 1180, y: 2560, z: 7 },

    // 2. Western cliff climb (B5 -> B4 -> B2, unguarded sea-facing edges)
    { x: 960, y: 2360, z: 9, openEdge: true },
    { x: 900, y: 2040, z: 12, openEdge: true },
    { x: 860, y: 1700, z: 15, openEdge: true },
    { x: 850, y: 1360, z: 19 },
    { x: 920, y: 1060, z: 23 },

    // 3. Tanjakan Bukit switchbacks (B2 -> C1 -> C2, smooth R >= 160 wu)
    { x: 1140, y: 920, z: 26 },
    { x: 1360, y: 800, z: 30 },
    { x: 1380, y: 580, z: 34 },
    { x: 1580, y: 470, z: 36 },
    { x: 1780, y: 610, z: 34 },

    // 4. Terowongan Utara (C2 -> D2 upper)
    { x: 1870, y: 830, z: 31, tunnel: true },
    { x: 2020, y: 980, z: 27, tunnel: true },

    // 5. Jembatan Timur Laut (D2 upper -> E3 over eastern bay & D2 lower)
    { x: 2220, y: 1140, z: 23, deck: true, openEdge: true },
    { x: 2440, y: 1360, z: 18, deck: true, openEdge: true },
    { x: 2560, y: 1620, z: 13 },

    // 6. Tikungan Pantai Timur (E3 -> D4) & connected D4 turn-in
    { x: 2510, y: 1920, z: 9 },
    { x: 2340, y: 2180, z: 7 },
    { x: 2080, y: 2240, z: 6 },

    // 7. Lower bay road (C3 under Jembatan Teluk -> D2 lower)
    { x: 1820, y: 2060, z: 5 },
    { x: 1590, y: 1850, z: 5 },
    { x: 1560, y: 1580, z: 6 },
    { x: 1810, y: 1360, z: 8 },
    { x: 2060, y: 1140, z: 9 },
    { x: 2260, y: 1200, z: 10 },
    { x: 2240, y: 1420, z: 12 },

    // 8. Climb back onto Jembatan Teluk (upper deck crossing C3 -> C4) -> Mercusuar
    { x: 1980, y: 1520, z: 15 },
    { x: 1760, y: 1740, z: 19, deck: true, openEdge: true },
    { x: 1560, y: 1980, z: 19, deck: true, openEdge: true },
    { x: 1580, y: 2220, z: 13 },
    { x: 1860, y: 2290, z: 9 },
    { x: 2180, y: 2420, z: 7 },
    { x: 2260, y: 2620, z: 6.5 },
    { x: 2080, y: 2760, z: 6 },
  ],
  startPoint: { x: 1640, y: 2700 },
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
