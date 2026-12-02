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

// The world is 4800 x 3200 (twice the size of the circuits in each direction) so the pass can be ~3x longer
const WORLD_W = 4800;
const WORLD_H = 3200;

// upper switchbacks: lane centre lines, summit at the top right
const PASS_Y = [200, 460, 720, 980, 1240]; // A west, B east, C west, D east, E west
const START_X = 4520;
const WEST_X = 560; // centre x of the west hairpins
const EAST_X = 4200; // centre x of the east hairpins

// the five hairpins: six vertical passes
const STACK_X0 = 520;
const STACK_PITCH = 260;
const STACK_TOP = 2250; // centre y of the top arcs
const STACK_BOTTOM = 2850; // centre y of the bottom arcs
const FINAL_Y = STACK_TOP - R_STACK; // the long run to the finish leaves the stack here
const FINAL_END_X = 4400;

function rngFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Flowing kinks along a pass: a row of smooth bumps with random (but seeded, so repeatable) sign, size and spacing.
 * Small enough that neighbouring lanes (260 apart) keep a clear gap.
 */
function makeWiggle(seed: number, from: number, to: number, ampMin: number, ampMax: number): (x: number) => number {
  const rng = rngFrom(seed);
  const bumps: { c: number; w: number; a: number }[] = [];
  let x = from + 150 + rng() * 150;
  let sign = rng() < 0.5 ? -1 : 1;
  while (x < to - 150) {
    bumps.push({ c: x, w: 80 + rng() * 80, a: sign * (ampMin + rng() * (ampMax - ampMin)) });
    sign = rng() < 0.7 ? -sign : sign; // mostly alternate -> real S-bends
    x += 300 + rng() * 220;
  }
  return (v: number) => {
    let out = 0;
    for (const bump of bumps) {
      const t = (v - bump.c) / bump.w;
      if (Math.abs(t) < 3.5) out += bump.a * Math.exp(-t * t);
    }
    return out;
  };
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
  // upper switchbacks, summit start: A west, B east, C west, D east, E west
  for (let k = 0; k < PASS_Y.length; k += 1) {
    const goingWest = k % 2 === 0;
    const y = PASS_Y[k];
    const wiggle = makeWiggle(9100 + k * 37, WEST_X, EAST_X, 12, 28);
    if (goingWest) {
      pts.push(...straight({ x: k === 0 ? START_X : EAST_X, y }, { x: k === PASS_Y.length - 1 ? STACK_X0 + R_CORNER : WEST_X, y }, 56, wiggle));
      if (k < PASS_Y.length - 1) {
        pts.push(...arc(WEST_X, (y + PASS_Y[k + 1]) / 2, R_SWITCH, -Math.PI / 2, (-3 * Math.PI) / 2));
      }
    } else {
      pts.push(...straight({ x: WEST_X, y }, { x: EAST_X, y }, 56, wiggle));
      pts.push(...arc(EAST_X, (y + PASS_Y[k + 1]) / 2, R_SWITCH, -Math.PI / 2, Math.PI / 2));
    }
  }
  const lastY = PASS_Y[PASS_Y.length - 1];
  // corner down into the stack
  pts.push(...arc(STACK_X0 + R_CORNER, lastY + R_CORNER, R_CORNER, -Math.PI / 2, -Math.PI));

  // a long plunge, then the five hairpins: pass 0 south, then alternating bottom / top arcs
  pts.push(...straight({ x: STACK_X0, y: lastY + R_CORNER }, { x: STACK_X0, y: STACK_BOTTOM }, 56, makeWiggle(4410, lastY + R_CORNER, STACK_BOTTOM, 14, 26), false));
  for (let k = 0; k < 5; k += 1) {
    const cx = STACK_X0 + STACK_PITCH * k + R_STACK;
    const x = STACK_X0 + STACK_PITCH * (k + 1);
    if (k % 2 === 0) {
      pts.push(...arc(cx, STACK_BOTTOM, R_STACK, Math.PI, 0)); // bottom arc, south -> north
      pts.push(...straight({ x, y: STACK_BOTTOM }, { x, y: STACK_TOP }, 50, undefined, false));
    } else {
      pts.push(...arc(cx, STACK_TOP, R_STACK, Math.PI, Math.PI * 2)); // top arc, north -> south
      pts.push(...straight({ x, y: STACK_TOP }, { x, y: STACK_BOTTOM }, 50, undefined, false));
    }
  }
  // the last pass heads north; leave the stack to the east for the long run to the finish
  const lastX = STACK_X0 + STACK_PITCH * 5;
  pts.push(...arc(lastX + R_STACK, STACK_TOP, R_STACK, Math.PI, (3 * Math.PI) / 2));
  // wide open esses, fading out into a straight so the cars can brake after the line
  const finalWiggle = makeWiggle(7788, lastX + R_STACK, FINAL_END_X - 800, 55, 150);
  pts.push(...straight({ x: lastX + R_STACK, y: FINAL_Y }, { x: FINAL_END_X, y: FINAL_Y }, 56, finalWiggle));
  pts.push({ x: FINAL_END_X, y: FINAL_Y });
  return pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
}

export const TOUGE_HARUNA: Track = buildTrack({
  id: 'touge-haruna',
  theme: 'mountain',
  name: 'TOUGE HARUNA',
  subtitle:
    'Sprint turun gunung sepanjang ~30 km peta, tanpa putaran: lima switchback panjang dari puncak, lima tikungan jepit beruntun, lalu esses lebar menuju garis finis. Jalan sempit berpagar besi.',
  worldWidth: WORLD_W,
  worldHeight: WORLD_H,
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
