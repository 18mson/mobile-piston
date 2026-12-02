import type { Track } from '../types';
import { buildTrack } from './geometry';

export const TOUGE_ROAD_WIDTH = 136;
export const TOUGE_SHOULDER_WIDTH = 20;
/** Road behind the start line (where the grid sits) and road left after the finish line to roll out and stop */
export const TOUGE_RUNWAY = 300;

type P = { x: number; y: number };

/**
 * TOUGE HARUNA - a long downhill mountain pass in the spirit of the Japanese "touge" roads (think the Akina downhill):
 * a SPRINT (point to point, no laps). The road starts on the summit, runs three long switchback passes with
 * flowing kinks between them, drops into a stack of FIVE hairpins in a row, then leaves the last one for the finish.
 * Narrower than the circuits and guard-railed on both sides, so every mistake meets steel.
 */

const R_SWITCH = 130; // switchback hairpins
const R_STACK = 130; // the five hairpins
const R_CORNER = 150;

// upper switchbacks: lane centre lines
const YA = 200; // pass A, heading west (summit start)
const YB = 460; // pass B, heading east
const YC = 720; // pass C, heading west
const WEST_X = 560; // centre x of the west hairpin
const EAST_X = 2150; // centre x of the east hairpin

// the five hairpins: six vertical passes
const STACK_X0 = 520;
const STACK_PITCH = 260;
const STACK_TOP = 1050; // centre y of the top arcs
const STACK_BOTTOM = 1250; // centre y of the bottom arcs

function bump(x: number, c: number, w: number, amp: number): number {
  const t = (x - c) / w;
  return amp * Math.exp(-t * t);
}

/** Flowing kinks along each pass (world y offsets), small enough that neighbouring lanes keep a clear gap */
function wiggleA(x: number): number {
  return bump(x, 1780, 140, -26) + bump(x, 1330, 130, 20) + bump(x, 930, 120, -24) + bump(x, 700, 80, 14);
}
function wiggleB(x: number): number {
  return bump(x, 760, 110, -20) + bump(x, 1180, 140, 24) + bump(x, 1600, 120, -18) + bump(x, 1900, 90, 16);
}
function wiggleC(x: number): number {
  return bump(x, 1900, 120, 22) + bump(x, 1500, 110, -20) + bump(x, 1100, 140, 24) + bump(x, 820, 80, -14);
}

function straight(from: P, to: P, step = 56, wiggle?: (v: number) => number, horizontal = true): P[] {
  const out: P[] = [];
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const count = Math.max(1, Math.round(length / step));
  for (let i = 0; i < count; i += 1) {
    const t = i / count;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    const fade = Math.min(1, (t * length) / 110, ((1 - t) * length) / 110);
    const w = wiggle ? wiggle(horizontal ? x : y) * fade : 0;
    out.push(horizontal ? { x, y: y + w } : { x: x + w, y });
  }
  return out;
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number, step = 0.26): P[] {
  const out: P[] = [];
  const count = Math.max(3, Math.round(Math.abs(a1 - a0) / step));
  for (let i = 0; i < count; i += 1) {
    const a = a0 + ((a1 - a0) * i) / count;
    out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return out;
}

function buildPoints(): P[] {
  const pts: P[] = [];
  // pass A: summit start, west
  pts.push(...straight({ x: 2270, y: YA }, { x: WEST_X, y: YA }, 56, wiggleA));
  // west hairpin
  pts.push(...arc(WEST_X, (YA + YB) / 2, R_SWITCH, -Math.PI / 2, (-3 * Math.PI) / 2));
  // pass B: east
  pts.push(...straight({ x: WEST_X, y: YB }, { x: EAST_X, y: YB }, 56, wiggleB));
  // east hairpin
  pts.push(...arc(EAST_X, (YB + YC) / 2, R_SWITCH, -Math.PI / 2, Math.PI / 2));
  // pass C: west
  pts.push(...straight({ x: EAST_X, y: YC }, { x: STACK_X0 + R_CORNER, y: YC }, 56, wiggleC));
  // corner down into the stack
  pts.push(...arc(STACK_X0 + R_CORNER, YC + R_CORNER, R_CORNER, -Math.PI / 2, -Math.PI));

  // the five hairpins: pass 0 south, then alternating bottom / top arcs
  pts.push(...straight({ x: STACK_X0, y: YC + R_CORNER }, { x: STACK_X0, y: STACK_BOTTOM }, 56));
  for (let k = 0; k < 5; k += 1) {
    const cx = STACK_X0 + STACK_PITCH * k + R_STACK;
    if (k % 2 === 0) {
      // bottom arc, heading south -> north
      pts.push(...arc(cx, STACK_BOTTOM, R_STACK, Math.PI, 0));
      const x = STACK_X0 + STACK_PITCH * (k + 1);
      pts.push(...straight({ x, y: STACK_BOTTOM }, { x, y: STACK_TOP }, 50, undefined, false));
    } else {
      // top arc, heading north -> south
      pts.push(...arc(cx, STACK_TOP, R_STACK, Math.PI, Math.PI * 2));
      const x = STACK_X0 + STACK_PITCH * (k + 1);
      pts.push(...straight({ x, y: STACK_TOP }, { x, y: STACK_BOTTOM }, 50, undefined, false));
    }
  }
  // k = 4 was a bottom arc, so the last pass (x = STACK_X0 + 5 * pitch) already heads north. Leave towards the east.
  const lastX = STACK_X0 + STACK_PITCH * 5;
  pts.push(...arc(lastX + R_STACK, STACK_TOP, R_STACK, Math.PI, (3 * Math.PI) / 2));
  pts.push(...straight({ x: lastX + R_STACK, y: STACK_TOP - R_STACK }, { x: 2300, y: STACK_TOP - R_STACK }, 56));
  pts.push({ x: 2300, y: STACK_TOP - R_STACK });
  return pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
}

export const TOUGE_HARUNA: Track = buildTrack({
  id: 'touge-haruna',
  theme: 'mountain',
  name: 'TOUGE HARUNA',
  subtitle:
    'Sprint turun gunung, tanpa putaran: tiga switchback panjang dari puncak, lima tikungan jepit beruntun, lalu garis finis. Jalan sempit berpagar besi.',
  worldWidth: 2400,
  worldHeight: 1600,
  width: TOUGE_ROAD_WIDTH,
  shoulder: TOUGE_SHOULDER_WIDTH,
  points: buildPoints(),
  sprint: { runway: TOUGE_RUNWAY, runout: 690 },
  attract: { fraction: 0.5, offsetX: 34, offsetY: -104 },
  light: { color: '#ffcf8a', alpha: 0.05 },
  gridSlots: [
    { distance: -44, lateral: -26 },
    { distance: -44, lateral: 26 },
    { distance: -80, lateral: -26 },
    { distance: -80, lateral: 26 },
    { distance: -116, lateral: -26 },
    { distance: -116, lateral: 26 },
    { distance: -152, lateral: -26 },
    { distance: -152, lateral: 26 },
  ],
  boostPadFractions: [
    { fraction: 0.1, lateral: 0, length: 44 },
    { fraction: 0.36, lateral: 18, length: 44 },
    { fraction: 0.55, lateral: -16, length: 44 },
  ],
});
