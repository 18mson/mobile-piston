/**
 * Binary-mask helpers for the world-building tools (W2).
 * Masks are Uint8Array of 0/1 in row-major order.
 * Morphology matches the OpenCV semantics of the Python seed
 * (tools/extract_masks.py): dilation pads with 0, erosion pads with 1
 * (cv2's morphologyDefaultBorderValue), kernels are odd squares.
 */

function integralImage(mask: Uint8Array, w: number, h: number, padValue: number, pad: number): Int32Array {
  const pw = w + pad * 2;
  const ph = h + pad * 2;
  const iw = pw + 1;
  const integral = new Int32Array(iw * (ph + 1));
  for (let y = 0; y < ph; y += 1) {
    let rowSum = 0;
    const srcY = y - pad;
    const dstRow = (y + 1) * iw;
    const prevRow = y * iw;
    for (let x = 0; x < pw; x += 1) {
      const srcX = x - pad;
      const inside = srcX >= 0 && srcX < w && srcY >= 0 && srcY < h;
      rowSum += inside ? mask[srcY * w + srcX] : padValue;
      integral[dstRow + x + 1] = integral[prevRow + x + 1] + rowSum;
    }
  }
  return integral;
}

function boxSums(mask: Uint8Array, w: number, h: number, k: number, padValue: number): Int32Array {
  const pad = Math.floor(k / 2);
  const sum = integralImage(mask, w, h, padValue, pad);
  const iw = w + pad * 2 + 1;
  const out = new Int32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const top = y * iw;
    const bottom = (y + k) * iw;
    const dst = y * w;
    for (let x = 0; x < w; x += 1) {
      out[dst + x] = sum[bottom + x + k] - sum[top + x + k] - sum[bottom + x] + sum[top + x];
    }
  }
  return out;
}

export function dilate(mask: Uint8Array, w: number, h: number, k: number): Uint8Array {
  if (k <= 1) return Uint8Array.from(mask);
  const sums = boxSums(mask, w, h, k, 0);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i += 1) out[i] = sums[i] >= 1 ? 1 : 0;
  return out;
}

export function erode(mask: Uint8Array, w: number, h: number, k: number): Uint8Array {
  if (k <= 1) return Uint8Array.from(mask);
  const sums = boxSums(mask, w, h, k, 1);
  const threshold = k * k;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i += 1) out[i] = sums[i] >= threshold ? 1 : 0;
  return out;
}

export function morphOpen(mask: Uint8Array, w: number, h: number, k: number): Uint8Array {
  return dilate(erode(mask, w, h, k), w, h, k);
}

export function morphClose(mask: Uint8Array, w: number, h: number, k: number): Uint8Array {
  return erode(dilate(mask, w, h, k), w, h, k);
}

export interface Components {
  /** Resolved component id per pixel (0 = background, 1..count otherwise). */
  labels: Int32Array;
  count: number;
  /** Indexed by component id (index 0 unused). */
  sizes: Int32Array;
  centX: Float64Array;
  centY: Float64Array;
}

/** 8-connectivity two-pass labeling with union-find (matches cv2.connectedComponents default). */
export function connectedComponents(mask: Uint8Array, w: number, h: number): Components {
  const labels = new Int32Array(w * h);
  const parent: number[] = [0];
  const find = (a: number): number => {
    let root = a;
    while (parent[root] !== root) root = parent[root];
    let cur = a;
    while (parent[cur] !== root) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (!mask[i]) continue;
      let label = 0;
      const consider = (other: number): void => {
        if (other === 0) return;
        if (label === 0) label = other;
        else union(label, other);
      };
      if (x > 0) consider(labels[i - 1]);
      if (y > 0) {
        const up = i - w;
        if (x > 0) consider(labels[up - 1]);
        consider(labels[up]);
        if (x + 1 < w) consider(labels[up + 1]);
      }
      if (label === 0) {
        label = parent.length;
        parent.push(label);
      }
      labels[i] = label;
    }
  }

  // Resolve roots and compact ids to 1..count.
  const remap = new Int32Array(parent.length);
  let count = 0;
  const sizeOf = new Map<number, number>();
  const resolved = new Int32Array(w * h);
  for (let i = 0; i < labels.length; i += 1) {
    const raw = labels[i];
    if (raw === 0) continue;
    const root = find(raw);
    let id = remap[root];
    if (id === 0) {
      count += 1;
      id = count;
      remap[root] = id;
    }
    resolved[i] = id;
    sizeOf.set(id, (sizeOf.get(id) ?? 0) + 1);
  }
  const finalSizes = new Int32Array(count + 1);
  const centX = new Float64Array(count + 1);
  const centY = new Float64Array(count + 1);
  for (const [id, size] of sizeOf) finalSizes[id] = size;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const id = resolved[row + x];
      if (id === 0) continue;
      centX[id] += x;
      centY[id] += y;
    }
  }
  for (let id = 1; id <= count; id += 1) {
    if (finalSizes[id] > 0) {
      centX[id] /= finalSizes[id];
      centY[id] /= finalSizes[id];
    }
  }
  return { labels: resolved, count, sizes: finalSizes, centX, centY };
}

export function filterSmallComponents(mask: Uint8Array, w: number, h: number, minSize: number): Uint8Array {
  const comps = connectedComponents(mask, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i += 1) {
    const id = comps.labels[i];
    if (id !== 0 && comps.sizes[id] >= minSize) out[i] = 1;
  }
  return out;
}

/**
 * Chamfer distance transform (weights 1 and sqrt2, two passes):
 * distance from every pixel to the nearest 0 pixel of `mask`.
 * Accurate enough for road-width estimation and distance metrics.
 */
export function distanceToBackground(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9;
  const SQRT2 = Math.SQRT2;
  const dist = new Float32Array(w * h);
  for (let i = 0; i < dist.length; i += 1) dist[i] = mask[i] ? INF : 0;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      let best = dist[i];
      if (x > 0) best = Math.min(best, dist[i - 1] + 1);
      if (y > 0) {
        const up = i - w;
        best = Math.min(best, dist[up] + 1);
        if (x > 0) best = Math.min(best, dist[up - 1] + SQRT2);
        if (x + 1 < w) best = Math.min(best, dist[up + 1] + SQRT2);
      }
      dist[i] = best;
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = row + x;
      let best = dist[i];
      if (x + 1 < w) best = Math.min(best, dist[i + 1] + 1);
      if (y + 1 < h) {
        const down = i + w;
        best = Math.min(best, dist[down] + 1);
        if (x + 1 < w) best = Math.min(best, dist[down + 1] + SQRT2);
        if (x > 0) best = Math.min(best, dist[down - 1] + SQRT2);
      }
      dist[i] = best;
    }
  }
  return dist;
}

export function countOnes(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) n += 1;
  return n;
}

export function diffPercent(a: Uint8Array, b: Uint8Array): number {
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) if ((a[i] !== 0) !== (b[i] !== 0)) diff += 1;
  return (diff / a.length) * 100;
}

export function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i += 1) {
    const inA = a[i] !== 0;
    const inB = b[i] !== 0;
    if (inA && inB) inter += 1;
    if (inA || inB) union += 1;
  }
  return union === 0 ? 1 : inter / union;
}
