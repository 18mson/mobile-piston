/**
 * Converts a drububu-style all-grey voxel OBJ export into the McQueen voxel
 * grids used at runtime (body + spoiler + 4 wheels, palette-role indexed).
 *
 * Usage: node scripts/obj-to-mcqueen-voxel.mjs <model.obj> [out.ts]
 *
 * The OBJ is a raw cube-per-voxel export (one group per voxel, single grey
 * material). Texture/livery is therefore painted procedurally here from
 * car-space regions (beltline, cabin, nose/tail faces, arch centers),
 * mirroring the sculpted patch rules in mcqueenVoxel.ts. Wheels are split
 * out by cylinder region so they can spin; the rear spoiler/ducktail cells
 * go to their own grid so accessories can hide them.
 */
import fs from 'node:fs';

const src = process.argv[2] ?? '/Users/a2238/Downloads/mobil_balap_3d_45x32x96.obj';
const outPath = process.argv[3] ?? 'src/game/render3d/cars/voxel/mcqueenModelData.ts';

const text = fs.readFileSync(src, 'utf8');
const centers = [];
let cur = null;
for (const line of text.split('\n')) {
  if (line.startsWith('g voxel_')) {
    if (cur) centers.push(curCenter(cur));
    cur = [];
  } else if (line.startsWith('v ') && cur) {
    cur.push(line.slice(2).trim().split(/\s+/).map(Number));
  }
}
if (cur) centers.push(curCenter(cur));
function curCenter(verts) {
  const c = [0, 0, 0];
  for (const p of verts) for (let i = 0; i < 3; i += 1) c[i] += p[i] / verts.length;
  return c;
}

// --- source grid indices ---
const mins = [Infinity, Infinity, Infinity];
const maxs = [-Infinity, -Infinity, -Infinity];
for (const c of centers) for (let i = 0; i < 3; i += 1) { mins[i] = Math.min(mins[i], c[i]); maxs[i] = Math.max(maxs[i], c[i]); }
const distinct = [0, 1, 2].map((axis) => new Set(centers.map((c) => c[axis].toFixed(3))).size);
const [DNX, DNY, DNZ] = distinct; // expected [45, 32, 96]
const pitch = [(maxs[0] - mins[0]) / (DNX - 1), (maxs[1] - mins[1]) / (DNY - 1), (maxs[2] - mins[2]) / (DNZ - 1)];
console.log('source dims', distinct, 'pitch', pitch.map((p) => p.toFixed(4)));

const srcIndex = (c) => c.map((v, i) => Math.round((v - mins[i]) / pitch[i]));
const srcCells = new Map(); // "ix,iy,iz" -> [ix,iy,iz]
for (const c of centers) {
  const [ix, iy, iz] = srcIndex(c);
  srcCells.set(`${ix},${iy},${iz}`, [ix, iy, iz]);
}
console.log('unique source cells', srcCells.size);

// --- wheel detection from the bottom profile (see analysis): the outer
// columns' bottom rises into two arch voids; tire bottoms touch iy=0 at
// iz≈25 (rear) and iz≈75 (front), arch crowns at iy≈14. ---
const centerX = (DNX - 1) / 2;
const WHEEL_CENTERS = [
  { name: 'rear', cIz: 25, cIy: 7, radius: 7.5 },
  { name: 'front', cIz: 75, cIy: 7, radius: 7.5 },
];
const wheels = [];
for (const side of [-1, 1]) {
  for (const wc of WHEEL_CENTERS) {
    wheels.push({ name: `${wc.name}${side < 0 ? 'L' : 'R'}`, side, ...wc });
  }
}
const wheelCells = wheels.map(() => []);
const bodySrc = new Map(srcCells);
for (const cell of srcCells.values()) {
  const [ix, iy, iz] = cell;
  const side = ix < centerX ? -1 : 1;
  if (Math.abs(ix - centerX) < 12) continue;
  wheels.forEach((w, wi) => {
    if (w.side !== side) return;
    if (Math.hypot(iz - w.cIz, iy - w.cIy) <= w.radius + 0.5) {
      wheelCells[wi].push(cell);
      bodySrc.delete(`${ix},${iy},${iz}`);
    }
  });
}
console.log('wheel cell counts', wheelCells.map((w) => w.length));

// --- spoiler: high cells at the rear tip (iz < 10, iy >= 24) ---
const spoilerSrc = [];
for (const cell of [...bodySrc.values()]) {
  const [ix, iy, iz] = cell;
  if (iz < 10 && iy >= 24) {
    spoilerSrc.push(cell);
    bodySrc.delete(`${ix},${iy},${iz}`);
  }
}
console.log('spoiler cells', spoilerSrc.length);

// Solidify the hollow source shell in source space: fill each vertical
// column between its lowest and highest occupied cells (6-connectivity
// flood leaks through diagonal surface contacts of voxel shells; column
// fill is leak-proof for car shapes and keeps wheel arches open below
// the arch crown). Filled cells are marked core (sentinel in target grid).
const CORE_SENTINEL = 99;
const coreSrc = new Set();
{
  const key = (ix, iy, iz) => `${ix},${iy},${iz}`;
  for (let iz = 0; iz < DNZ; iz += 1) {
    for (let ix = 0; ix < DNX; ix += 1) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let iy = 0; iy < DNY; iy += 1) {
        if (bodySrc.has(key(ix, iy, iz))) {
          lo = Math.min(lo, iy);
          hi = Math.max(hi, iy);
        }
      }
      if (hi < 0) continue;
      for (let iy = lo; iy <= hi; iy += 1) {
        const k = key(ix, iy, iz);
        if (!bodySrc.has(k)) {
          bodySrc.set(k, [ix, iy, iz]);
          coreSrc.add(k);
        }
      }
    }
  }
  console.log('interior core cells', coreSrc.size);
}

// --- target grid: sx = length (front +x), sy = height resampled 32->26, sz = width ---
const VS = 0.0646;
const SX = DNZ; // 96
const SY = 26;
const SZ = DNX; // 45
const SIDE_WINDOW_SHIFT = VS;
const SIDE_WINDOW_FRONT_X = 0.85 - SIDE_WINDOW_SHIFT;
const SIDE_WINDOW_REAR_X = -0.68 - SIDE_WINDOW_SHIFT;
const SIDE_WINDOW_TAPER_START_X = -0.1 - SIDE_WINDOW_SHIFT;
const SIDE_WINDOW_TAPER_SPAN = SIDE_WINDOW_TAPER_START_X - SIDE_WINDOW_REAR_X;
const SIDE_WINDOW_PILLAR_X = 0.66;
const SIDE_WINDOW_PILLAR_FRONT_X = SIDE_WINDOW_FRONT_X + SIDE_WINDOW_SHIFT;
// Half-voxel padding aligns the requested 3-left/4-right expansion with
// voxel centers, so boundary cells are included rather than rounded away.
const REAR_WINDOW_Z_MIN = -0.45 - 3.5 * VS;
const REAR_WINDOW_Z_MAX = 0.45 + 4.5 * VS;
const REAR_WINDOW_TOP_Y = 2.0 - VS;
const WINDSHIELD_FRAME_WIDTH = 0.32;
const MIN_X = -(SX * VS) / 2;
const MIN_Y = 0.42;
const MIN_Z = -(SZ * VS) / 2;
const resampleY = (srcIy) => Math.min(SY - 1, Math.max(0, Math.round(((srcIy + 0.5) * SY) / DNY - 0.5)));

function buildTargetGrid(cells, coreSet = null) {
  const grid = new Uint8Array(SX * SY * SZ);
  for (const [ix, iy, iz] of cells) {
    const sxI = iz; // source +z end is the nose -> car +x (front)
    const syI = resampleY(iy);
    const szI = ix;
    const at = (syI * SZ + szI) * SX + sxI;
    const isCore = coreSet?.has(`${ix},${iy},${iz}`);
    // Core cells use the sentinel so the texture pass can skip them; a
    // surface cell landing on the same target cell wins over the sentinel.
    if (!isCore || grid[at] === 0) grid[at] = isCore ? CORE_SENTINEL : 1;
    else if (grid[at] === CORE_SENTINEL) grid[at] = 1;
  }
  return grid;
}
const bodyGrid = buildTargetGrid(bodySrc.values(), coreSrc);
const spoilerGrid = buildTargetGrid(spoilerSrc);

// --- procedural texture (roles), in car coords ---
const ROLE = { BODY: 1, SHADE: 2, HIGHLIGHT: 3, STRIPE: 4, GLASS: 5, CHROME: 6, DARK_TRIM: 7, LIGHT: 8, TAIL: 9, NUMBER: 10, WHITE: 11, GREY: 12, AMBER: 13, GLINT: 14, BLACK: 15, DGLASS: 16 };
const at = (grid, ix, iy, iz) => (ix < 0 || iy < 0 || iz < 0 || ix >= SX || iy >= SY || iz >= SZ ? 0 : grid[(iy * SZ + iz) * SX + ix]);
const set = (grid, ix, iy, iz, role) => { if (ix >= 0 && iy >= 0 && iz >= 0 && ix < SX && iy < SY && iz < SZ) grid[(iy * SZ + iz) * SX + ix] = role; };
const carX = (ix) => MIN_X + (ix + 0.5) * VS;
const carY = (iy) => MIN_Y + (iy + 0.5) * VS;
const carZ = (iz) => MIN_Z + (iz + 0.5) * VS;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const sideWindowBounds = (x) => {
  const rearTaper = clamp01((SIDE_WINDOW_TAPER_START_X - x) / SIDE_WINDOW_TAPER_SPAN);
  return {
    bottom: x < SIDE_WINDOW_TAPER_START_X ? 1.62 + 0.13 * rearTaper : 1.5,
    top: 1.94 - 0.06 * rearTaper,
  };
};
const inRearWindow = (x, y, z) =>
  x > -1.9 && x < -0.7 &&
  z >= REAR_WINDOW_Z_MIN && z <= REAR_WINDOW_Z_MAX &&
  y >= 1.62 && y <= REAR_WINDOW_TOP_Y;

for (let iy = 0; iy < SY; iy += 1) {
  const y = carY(iy);
  for (let iz = 0; iz < SZ; iz += 1) {
    const z = carZ(iz);
    const az = Math.abs(z);
    for (let ix = 0; ix < SX; ix += 1) {
      const idx = (iy * SZ + iz) * SX + ix;
      if (!bodyGrid[idx] || bodyGrid[idx] === CORE_SENTINEL) continue;
      const x = carX(ix);
      const top = at(bodyGrid, ix, iy + 1, iz) === 0;
      const front = at(bodyGrid, ix + 1, iy, iz) === 0;
      const rear = at(bodyGrid, ix - 1, iy, iz) === 0;
      const side = at(bodyGrid, ix, iy, iz + 1) === 0 || at(bodyGrid, ix, iy, iz - 1) === 0;
      let role = ROLE.BODY;

      const inCabinX = x > -2.25 && x < 1.55;
      const isGlassZone = inCabinX && y >= 1.15;
      const isRoofTop = top && y > 1.9 && x >= -1.05 && x <= 0.35;
      const cabinHalf = lerp(1.36, 0.94, clamp01((y - 1.5) / 0.6));
      if (isRoofTop) {
        role = ROLE.BODY; // first-Cars red roof (number painted below)
      } else if (isGlassZone) {
        // Classify by pane coordinates, not whichever face happens to be
        // exposed on a stepped voxel. This avoids isolated body-color cells
        // showing through the windshield.
        const sideBounds = sideWindowBounds(x);
        const sidePane = x >= SIDE_WINDOW_REAR_X &&
          x <= Math.min(SIDE_WINDOW_FRONT_X, SIDE_WINDOW_PILLAR_X) &&
          y >= sideBounds.bottom && y <= sideBounds.top;
        const windshieldPane = x > 0.15 && y >= 1.49 && y <= 1.94 &&
          az <= cabinHalf - WINDSHIELD_FRAME_WIDTH;
        role = sidePane || windshieldPane || inRearWindow(x, y, z) ? ROLE.GLASS : ROLE.BODY;
      } else if (top && x > 1.02 && az < 1.3) {
        // Hood: red with white Rust-eze logo patch at the front
        role = x > 2.05 && x < 2.7 && az < 0.34 ? ROLE.WHITE : ROLE.BODY;
      } else if (top && x >= -0.9 && x <= 0.3 && az < 0.55 && y > 1.9) {
        role = ROLE.WHITE; // (superseded by roof rule above, kept for safety)
      } else if (front && x > 2.45 && y < 0.88 && az < 1.08) {
        role = ROLE.GREY; // grey bumper mouth (no black grille "mouth")
      } else if (side && x > 2.6 && y >= 0.5 && y < 0.88) {
        role = ROLE.GREY; // bumper corners wrap
      } else if (front && x > 2.5 && y >= 0.9 && y < 1.22 && az > 0.45 && az < 1.17) {
        role = y >= 1.13 ? ROLE.BLACK : az > 1.05 ? ROLE.AMBER : ROLE.WHITE; // eye headlights
      } else if (rear && x < -2.8 && y >= 1.0 && y < 1.3 && az < 1.3) {
        role = az > 1.24 ? ROLE.AMBER : az > 0.8 ? ROLE.TAIL : ROLE.DARK_TRIM;
      } else if (rear && x < -2.8 && y < 0.78 && az > 0.2 && az < 0.6) {
        role = ROLE.BLACK; // exhausts
      } else if (y < 0.56) {
        role = ROLE.SHADE;
      } else if (y < 0.66 && x > -1.2 && x < 0.9 && side) {
        role = ROLE.GREY; // side skirt strip
      } else if (side && y >= 0.7 && y < 1.5) {
        // First-Cars lightning bolt: yellow band sweeping from the front
        // fender low, rising toward the rear haunch
        const bolt = [
          [2.0, 0.72], [0.6, 1.02], [-1.4, 1.28], [-2.65, 1.3],
          [-2.65, 1.02], [-1.2, 0.92], [0.4, 0.62], [2.0, 0.5],
        ];
        let inside = false;
        for (let i = 0, j = bolt.length - 1; i < bolt.length; j = i, i += 1) {
          const [xi, yi] = bolt[i];
          const [xj, yj] = bolt[j];
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) role = ROLE.STRIPE;
      }
      // Solid B-pillar slab through the cabin zone; the side-glass leading
      // edge is a continuous red A-pillar, while the windshield keeps its
      // original narrow edge mask.
      if (isGlassZone && x > -1.35 && x < -1.1) role = ROLE.BODY;
      const aPillarFrame = side && x > SIDE_WINDOW_PILLAR_X &&
        x <= SIDE_WINDOW_PILLAR_FRONT_X && az > cabinHalf - WINDSHIELD_FRAME_WIDTH;
      if (isGlassZone && aPillarFrame) role = ROLE.BODY;
      bodyGrid[idx] = role;
    }
  }
}

// roof number 95 in yellow on the red roof (first Cars)
const DIGITS = { '9': ['111', '101', '111', '001', '111'], '5': ['111', '100', '111', '001', '111'] };
for (const [digitIdx, ch] of ['9', '5'].entries()) {
  const glyph = DIGITS[ch];
  const centerZ = (digitIdx - 0.5) * 0.44;
  glyph.forEach((row, rowIdx) => {
    const x = -0.36 + (2 - rowIdx) * 0.11;
    row.split('').forEach((bit, colIdx) => {
      if (bit !== '1') return;
      const z = centerZ + (colIdx - 1) * 0.11;
      const ix = Math.floor((x - MIN_X) / VS);
      const iz = Math.floor((z - MIN_Z) / VS);
      for (let iy = SY - 1; iy >= 0; iy -= 1) {
        if (at(bodyGrid, ix, iy, iz) !== 0) { set(bodyGrid, ix, iy, iz, ROLE.NUMBER); break; }
      }
    });
  });
}

// door numbers 95 on both sides (first Cars): glyph pixels projected onto
// the outermost filled cell of each (x,y) column
for (const sideSign of [-1, 1]) {
  ['9', '5'].forEach((ch, digitIdx) => {
    const glyph = DIGITS[ch];
    const digitCenterX = 0.58 - digitIdx * 0.42;
    glyph.forEach((row, rowIdx) => {
      const py = 1.42 - rowIdx * 0.11;
      row.split('').forEach((bit, colIdx) => {
        if (bit !== '1') return;
        const px = digitCenterX + (colIdx - 1) * 0.11;
        const ix = Math.floor((px - MIN_X) / VS);
        const iy = Math.floor((py - MIN_Y) / VS);
        for (let k = 0; k < SZ; k += 1) {
          const iz = sideSign > 0 ? SZ - 1 - k : k;
          // White door numbers above the yellow bolt readable against it
          if (at(bodyGrid, ix, iy, iz) !== 0) { set(bodyGrid, ix, iy, iz, ROLE.WHITE); break; }
        }
      });
    });
  });
}

// spoiler: white top row per column
for (let iz = 0; iz < SZ; iz += 1) {
  for (let ix = 0; ix < SX; ix += 1) {
    for (let iy = SY - 1; iy >= 0; iy -= 1) {
      if (at(spoilerGrid, ix, iy, iz) !== 0) { set(spoilerGrid, ix, iy, iz, ROLE.WHITE); break; }
    }
  }
}
// spoiler cells that are not topmost keep BODY (placeholder 1 -> BODY is 1, ok)

// (Interior solidification happens in source space before resampling —
// see coreSrc above. Resampling first would open gaps in the thin shell
// and the flood would leak into the cabin.)
// Keep the cabin interior uniformly dark behind the panes. Only the red
// structural pillars interrupt that core, independent of exposed-face noise.
{
  const snapshot = Uint8Array.from(bodyGrid);
  const occAt = (ix, iy, iz) =>
    ix >= 0 && iy >= 0 && iz >= 0 && ix < SX && iy < SY && iz < SZ && snapshot[(iy * SZ + iz) * SX + ix] !== 0;
  for (let iy = 0; iy < SY; iy += 1) {
    const y = carY(iy);
    for (let iz = 0; iz < SZ; iz += 1) {
      const z = carZ(iz);
      const az = Math.abs(z);
      for (let ix = 0; ix < SX; ix += 1) {
        const idx = (iy * SZ + iz) * SX + ix;
        if (bodyGrid[idx] !== CORE_SENTINEL) continue;
        const x = carX(ix);
        const side = !occAt(ix, iy, iz + 1) || !occAt(ix, iy, iz - 1);
        const cabinHalf = lerp(1.36, 0.94, clamp01((y - 1.5) / 0.6));
        const inCabin = x > -2.25 && x < 1.55 && y >= 1.15;
        const bPillar = x > -1.35 && x < -1.1;
        const aPillar = side && x > SIDE_WINDOW_PILLAR_X &&
          x <= SIDE_WINDOW_PILLAR_FRONT_X && az > cabinHalf - WINDSHIELD_FRAME_WIDTH;
        const glass = inCabin && !bPillar && !aPillar;
        bodyGrid[idx] = glass ? ROLE.GLASS : ROLE.BODY;
      }
    }
  }
}

// Extract glasshouse surface cells into a transparent shell grid; interior
// GLASS cells stay in the body as the opaque dark core behind the panes.
const glassGrid = new Uint8Array(SX * SY * SZ);
{
  // Exposure must be evaluated on a snapshot: mutating bodyGrid during the
  // scan would cascade the extraction inward layer by layer.
  const snapshot = Uint8Array.from(bodyGrid);
  for (let iy = 0; iy < SY; iy += 1) {
    const y = carY(iy);
    for (let iz = 0; iz < SZ; iz += 1) {
      const z = carZ(iz);
      const az = Math.abs(z);
      for (let ix = 0; ix < SX; ix += 1) {
        const idx = (iy * SZ + iz) * SX + ix;
        if (snapshot[idx] !== ROLE.GLASS) continue;
        const frontFace = at(snapshot, ix + 1, iy, iz) === 0;
        const rearFace = at(snapshot, ix - 1, iy, iz) === 0;
        const sideFace = at(snapshot, ix, iy, iz + 1) === 0 || at(snapshot, ix, iy, iz - 1) === 0;
        const topFace = at(snapshot, ix, iy + 1, iz) === 0;
        const cabinHalf = lerp(1.36, 0.94, clamp01((y - 1.5) / 0.6));
        const sideBounds = sideWindowBounds(carX(ix));
        const sidePane = y >= sideBounds.bottom && y <= sideBounds.top &&
          carX(ix) >= SIDE_WINDOW_REAR_X &&
          carX(ix) <= Math.min(SIDE_WINDOW_FRONT_X, SIDE_WINDOW_PILLAR_X);
        const windshieldPane = carX(ix) > 0.15 && y >= 1.49 && y <= 1.94 &&
          az <= cabinHalf - WINDSHIELD_FRAME_WIDTH;
        const rearPane = inRearWindow(carX(ix), y, z);
        const topPane = carX(ix) < SIDE_WINDOW_REAR_X
          ? rearPane
          : carX(ix) <= SIDE_WINDOW_FRONT_X
            ? sidePane
            : y >= 1.49 && y <= 1.94;
        const intendedPane =
          (sideFace && (sidePane || rearPane)) ||
          (frontFace && windshieldPane && !(sideFace &&
            carX(ix) > SIDE_WINDOW_PILLAR_X && carX(ix) <= SIDE_WINDOW_PILLAR_FRONT_X &&
            az > cabinHalf - WINDSHIELD_FRAME_WIDTH)) ||
          (rearFace && rearPane) ||
          (topFace && topPane);
        if (intendedPane) {
          glassGrid[idx] = ROLE.GLASS;
          bodyGrid[idx] = 0;
        }
      }
    }
  }
}
const glassCount = glassGrid.reduce((s, v) => s + (v ? 1 : 0), 0);
console.log('glass shell cells', glassCount);

// --- wheels: separate small grids in source resolution, banded roles ---
function buildWheelGrid(cells, wheel) {
  const minI = [Infinity, Infinity, Infinity];
  const maxI = [-Infinity, -Infinity, -Infinity];
  for (const c of cells) for (let i = 0; i < 3; i += 1) { minI[i] = Math.min(minI[i], c[i]); maxI[i] = Math.max(maxI[i], c[i]); }
  // Rebuild each radial cross-section from one shared circle; the OBJ wheel
  // cells have uneven voxelized edges. Preserve their width layers and depth
  // profile, but mirror each layer's measured radius around the wheel center.
  const radialRadius = Math.ceil(wheel.radius + 0.5);
  const radialSize = radialRadius * 2 + 1;
  const width = maxI[0] - minI[0] + 1;
  const dims = [radialSize, radialSize, width];
  const grid = new Uint8Array(dims[0] * dims[1] * dims[2]);
  const cIz = (minI[2] + maxI[2]) / 2;
  const cIy = (minI[1] + maxI[1]) / 2;
  const layerRadii = new Array(width).fill(0);
  for (const [ix, iy, iz] of cells) {
    const lz = ix - minI[0];
    layerRadii[lz] = Math.max(layerRadii[lz], Math.hypot(iz - cIz, iy - cIy));
  }
  const radialCenter = radialRadius;
  const radius = radialRadius * VS;
  for (let lz = 0; lz < width; lz += 1) {
    const layerRadius = Math.min(radialRadius, layerRadii[lz]);
    const radialCells = new Set();
    const addSymmetricCell = (lx, ly) => {
      if (lx < 0 || ly < 0 || lx >= radialSize || ly >= radialSize) return;
      radialCells.add(`${lx},${ly}`);
      radialCells.add(`${radialSize - 1 - lx},${ly}`);
      radialCells.add(`${lx},${radialSize - 1 - ly}`);
      radialCells.add(`${radialSize - 1 - lx},${radialSize - 1 - ly}`);
    };
    const sourceIx = minI[0] + lz;
    for (const [ix, iy, iz] of cells) {
      if (ix !== sourceIx) continue;
      addSymmetricCell(
        Math.round(radialCenter + iz - cIz),
        Math.round(radialCenter + iy - cIy),
      );
    }
    // Close only the outer tire band into a round, symmetric contour. Keep
    // the source wheel's sparse sidewall and hub cells for its depth detail.
    for (let ly = 0; ly < radialSize; ly += 1) {
      for (let lx = 0; lx < radialSize; lx += 1) {
        const sourceRadius = Math.hypot(lx - radialCenter, ly - radialCenter);
        if (sourceRadius > layerRadius || sourceRadius < layerRadius - 1.35) continue;
        radialCells.add(`${lx},${ly}`);
      }
    }
    for (const cell of radialCells) {
      const [lx, ly] = cell.split(',').map(Number);
      const sourceRadius = Math.hypot(lx - radialCenter, ly - radialCenter);
      if (sourceRadius > layerRadius) continue;
      const d = sourceRadius * VS;
      const role = d > radius - 0.13 ? ROLE.DARK_TRIM : d > 0.34 ? ROLE.GREY : d > 0.19 ? ROLE.BODY : ROLE.WHITE;
      grid[(ly * dims[2] + lz) * dims[0] + lx] = role;
    }
  }
  const centerCar = [
    MIN_X + (cIz + 0.5) * VS,
    (dims[1] * VS) / 2,
    MIN_Z + ((minI[0] + maxI[0]) / 2 + 0.5) * VS,
  ];
  return { cells: grid, dims, centerCar };
}
const wheelData = wheels.map((w, wi) => {
  const built = buildWheelGrid(wheelCells[wi], w);
  console.log(`wheel ${w.name}: dims=${built.dims} center=${built.centerCar.map((n) => n.toFixed(2))}`);
  return built;
});

// --- emit TS ---
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const lines = [];
lines.push('/**');
lines.push(' * GENERATED by scripts/obj-to-mcqueen-voxel.mjs from a drububu voxel OBJ');
lines.push(' * export (45x32x96). Do not edit by hand — regenerate from the OBJ.');
lines.push(' * Role-indexed Uint8 grids (base64), layout (iy*sz+iz)*sx+ix like MicroVoxelGrid.');
lines.push(' */');
lines.push(`export const MCQUEEN_BODY_B64 = '${b64(bodyGrid)}';`);
lines.push(`export const MCQUEEN_GLASS_B64 = '${b64(glassGrid)}';`);
lines.push(`export const MCQUEEN_SPOILER_B64 = '${b64(spoilerGrid)}';`);
lines.push(`export const MCQUEEN_GRID_DIMS = [${SX}, ${SY}, ${SZ}] as const;`);
lines.push(`export const MCQUEEN_MAPPING = { minX: ${MIN_X}, minY: ${MIN_Y}, minZ: ${MIN_Z}, voxel: ${VS} } as const;`);
lines.push('export interface McqueenWheelData { cellsB64: string; dims: [number, number, number]; center: [number, number, number] }');
lines.push('export const MCQUEEN_WHEELS: McqueenWheelData[] = [');
for (const w of wheelData) {
  lines.push(`  { cellsB64: '${b64(w.cells)}', dims: [${w.dims.join(', ')}], center: [${w.centerCar.map((n) => n.toFixed(4)).join(', ')}] },`);
}
lines.push('];');
fs.writeFileSync(outPath, lines.join('\n') + '\n');
const roleCounts = {};
for (const v of bodyGrid) if (v) roleCounts[v] = (roleCounts[v] ?? 0) + 1;
console.log('body role counts', roleCounts);
console.log('wrote', outPath);
