import * as THREE from 'three';
import { hash2d, mulberry32 } from '../utils';

function canvasTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  nearest = true,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.magFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
  texture.minFilter = nearest ? THREE.NearestFilter : THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = !nearest;
  texture.needsUpdate = true;
  return texture;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function createAsphaltTexture(): THREE.CanvasTexture {
  // 64x128 pixel-art road tile with 2x2 asphalt grain, thin 1-px edge lines, and a long subtle center dash
  const w = 64;
  const h = 128;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(8123);
  ctx.fillStyle = '#364348';
  ctx.fillRect(0, 0, w, h);

  // Subtle dithered tire-wear lanes (2x2 pixel blocks)
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const inWear = (x >= 12 && x <= 20) || (x >= 42 && x <= 50);
      const checker = ((x >> 1) + (y >> 1)) % 2 === 0;
      if (inWear && checker) {
        ctx.fillStyle = '#2d383d';
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }

  // Pixel-art aggregate speckles & asphalt cracks (2x2 pixel blocks)
  for (let i = 0; i < 420; i += 1) {
    const x = Math.floor(rng() * (w / 2)) * 2;
    const y = Math.floor(rng() * (h / 2)) * 2;
    const tone = rng();
    ctx.fillStyle = tone > 0.72 ? '#4b595e' : tone > 0.4 ? '#2b363b' : '#58666b';
    ctx.fillRect(x, y, 2, 2);
  }
  for (let i = 0; i < 12; i += 1) {
    const x = 4 + Math.floor(rng() * ((w - 12) / 2)) * 2;
    const y = Math.floor(rng() * ((h - 4) / 2)) * 2;
    ctx.fillStyle = '#232c30';
    ctx.fillRect(x, y, 4 + Math.floor(rng() * 3) * 2, 2);
    ctx.fillRect(x + 2, y + 2, 2 + Math.floor(rng() * 2) * 2, 2);
  }

  // Crisp 1-px dark pixel-art road edge lines
  ctx.fillStyle = '#20282c';
  ctx.fillRect(0, 0, 1, h);
  ctx.fillRect(w - 1, 0, 1, h);

  // Thin, long, muted pixel-art dashed center line so it never mimics the start/finish gridline
  ctx.fillStyle = '#9ea6a8';
  ctx.fillRect(31, 16, 1, 64);

  const texture = canvasTexture(canvas, 1, 0.5, true);
  texture.anisotropy = 1;
  return texture;
}

export function createShoulderTexture(): THREE.CanvasTexture {
  // Chunky 16x16 pixel-art gravel shoulder
  const size = 16;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(4421);
  ctx.fillStyle = '#8d744b';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if ((x + y) % 2 === 0 && rng() > 0.45) {
        ctx.fillStyle = '#7b633f';
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  for (let i = 0; i < 46; i += 1) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    ctx.fillStyle = rng() > 0.55 ? '#a98a5a' : '#655033';
    ctx.fillRect(x, y, 1, 1);
  }
  return canvasTexture(canvas, 2, 2, true);
}

export function createCurbTexture(): THREE.CanvasTexture {
  const canvas = makeCanvas(16, 8);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#f1dfb9';
  ctx.fillRect(0, 0, 16, 8);
  ctx.fillStyle = '#e25e39';
  ctx.fillRect(8, 0, 8, 8);
  ctx.fillStyle = '#b5442b';
  ctx.fillRect(8, 6, 8, 2);
  ctx.fillStyle = '#d3c09a';
  ctx.fillRect(0, 6, 8, 2);
  // Crisp 1-px pixel-art border/seam
  ctx.fillStyle = '#1e262c';
  ctx.fillRect(0, 0, 16, 1);
  ctx.fillRect(0, 0, 1, 8);
  ctx.fillRect(8, 0, 1, 8);
  return canvasTexture(canvas, 1, 1, true);
}

export function createGridTexture(): THREE.CanvasTexture {
  const canvas = makeCanvas(128, 16);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  for (let x = 0; x < 16; x += 1) {
    for (let y = 0; y < 2; y += 1) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f5ebd2' : '#17222a';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  return canvasTexture(canvas, 1, 1, true);
}

export function createCheckerTexture(): THREE.CanvasTexture {
  const canvas = makeCanvas(64, 64);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  for (let x = 0; x < 8; x += 1) {
    for (let y = 0; y < 8; y += 1) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f5ebd2' : '#15222a';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  return canvasTexture(canvas, 1, 1, true);
}

export function createBoostTexture(): THREE.CanvasTexture {
  const canvas = makeCanvas(96, 48);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 96, 48);
  for (let i = 0; i < 3; i += 1) {
    const x = 14 + i * 26;
    ctx.fillStyle = i === 2 ? '#f5ebd2' : '#ff8f3d';
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x + 18, 24);
    ctx.lineTo(x, 42);
    ctx.lineTo(x + 7, 24);
    ctx.closePath();
    ctx.fill();
  }
  const texture = canvasTexture(canvas, 1, 1, true);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function createTerrainDetailTexture(): THREE.CanvasTexture {
  // Chunky 16x16 Bayer-dithered pixel-art ground texture
  const size = 16;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const bayer = ((x & 1) * 2 + (y & 1)) * 8;
      const noise = Math.floor(hash2d(x, y, 19) * 32);
      const value = Math.min(255, 198 + bayer + noise);
      const index = (y * size + x) * 4;
      image.data[index] = value;
      image.data[index + 1] = value;
      image.data[index + 2] = value;
      image.data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = canvasTexture(canvas, 1, 1, true);
  return texture;
}

export function createWaterTexture(): THREE.CanvasTexture {
  const size = 32;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(9921);
  ctx.fillStyle = '#2c86b0';
  ctx.fillRect(0, 0, size, size);
  for (let row = 0; row < 8; row += 1) {
    const y = row * 4 + 1;
    let x = Math.floor(rng() * 6);
    while (x < size) {
      const length = 2 + Math.floor(rng() * 5);
      ctx.fillStyle = row % 2 === 0 ? '#62c4d2' : '#369dbb';
      ctx.fillRect(x, y, length, 1);
      if (rng() > 0.72) {
        ctx.fillStyle = '#c8f2e8';
        ctx.fillRect(x + 1, y, 2, 1);
      }
      x += length + 4 + Math.floor(rng() * 7);
    }
  }
  for (let i = 0; i < 42; i += 1) {
    ctx.fillStyle = rng() > 0.45 ? '#2d8fb2' : '#15577f';
    ctx.fillRect(Math.floor(rng() * size), Math.floor(rng() * size), 1, 1);
  }
  const texture = canvasTexture(canvas, 16, 16, true);
  return texture;
}

export function createCloudTexture(seed = 7): THREE.CanvasTexture {
  const canvas = makeCanvas(128, 64);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 128, 64);
  const rng = mulberry32(seed);
  const drawPuff = (cx: number, cy: number, rx: number, ry: number, style: string) => {
    ctx.fillStyle = style;
    for (let y = -ry; y <= ry; y += 2) {
      const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry))));
      if (half > 0) ctx.fillRect(Math.round(cx - half), Math.round(cy + y), half * 2, 2);
    }
  };
  const puffs = [
    { x: 43, y: 33, rx: 26, ry: 14 },
    { x: 65, y: 29, rx: 30, ry: 16 },
    { x: 87, y: 34, rx: 24, ry: 13 },
    { x: 57, y: 24, rx: 19, ry: 14 },
    { x: 78, y: 23, rx: 17, ry: 12 },
    { x: 31, y: 37, rx: 15, ry: 9 },
  ];
  for (const puff of puffs) drawPuff(puff.x + 3, puff.y + 4, puff.rx, puff.ry, 'rgba(75, 108, 119, 0.22)');
  for (const puff of puffs) {
    drawPuff(puff.x, puff.y, puff.rx, puff.ry, '#eef3e4');
    drawPuff(puff.x, puff.y - 2, puff.rx * 0.8, puff.ry * 0.65, '#fbf6df');
  }
  ctx.fillStyle = 'rgba(148, 169, 160, 0.55)';
  for (let i = 0; i < 26; i += 1) {
    ctx.fillRect(24 + Math.floor(rng() * 82), 40 + Math.floor(rng() * 7), 2 + Math.floor(rng() * 7), 1);
  }
  const texture = canvasTexture(canvas, 1, 1, true);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function createSmokeTexture(): THREE.CanvasTexture {
  const canvas = makeCanvas(32, 32);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 32, 32);
  const rng = mulberry32(331);
  for (let i = 0; i < 20; i += 1) {
    const size = 3 + Math.floor(rng() * 6);
    ctx.fillStyle = rng() > 0.5 ? 'rgba(238, 232, 210, 0.55)' : 'rgba(199, 193, 171, 0.42)';
    ctx.fillRect(4 + Math.floor(rng() * 24), 4 + Math.floor(rng() * 24), size, size);
  }
  return canvasTexture(canvas, 1, 1, true);
}

export function createNumberTexture(number: number, color = '#f5ebd2'): THREE.CanvasTexture {
  const canvas = makeCanvas(64, 64);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 64, 64);
  ctx.fillStyle = color;
  ctx.font = 'bold 44px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), 32, 34);
  const texture = canvasTexture(canvas, 1, 1, true);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function createStartBannerTexture(trackName: string, caption = 'PUTARAN 3 / 8 MOBIL'): THREE.CanvasTexture {
  const canvas = makeCanvas(1024, 96);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#0c1820';
  ctx.fillRect(0, 0, 1024, 96);
  ctx.strokeStyle = '#f5ebd2';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, 1012, 84);
  ctx.fillStyle = '#ff8f3d';
  ctx.fillRect(20, 18, 10, 10);
  ctx.fillStyle = '#f5ebd2';
  ctx.font = 'bold 18px monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(caption, 42, 27);
  ctx.font = 'bold 52px monospace';
  ctx.fillText(trackName.toUpperCase(), 42, 62);
  ctx.fillStyle = '#ff8f3d';
  ctx.fillRect(942, 20, 46, 5);
  ctx.fillRect(942, 32, 32, 5);
  const texture = canvasTexture(canvas, 1, 1, true);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function createSideVinylTexture(
  carId: string,
  stripeColor: string,
  highlightColor: string,
  number: number,
): THREE.CanvasTexture {
  const canvas = makeCanvas(256, 96);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 256, 96);

  if (carId === 'mcqueen') {
    // Signature jagged lightning bolt + bold number
    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.moveTo(14, 62);
    ctx.lineTo(132, 30);
    ctx.lineTo(118, 48);
    ctx.lineTo(242, 22);
    ctx.lineTo(144, 68);
    ctx.lineTo(158, 50);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#ff6a1a';
    ctx.lineWidth = 4;
    ctx.stroke();
  } else if (carId === 'doc' || carId === 'chick') {
    // Classic twin NASCAR/Hornet side stripes
    ctx.fillStyle = stripeColor;
    ctx.fillRect(10, 36, 236, 12);
    ctx.fillStyle = highlightColor;
    ctx.fillRect(10, 52, 236, 5);
  } else if (carId === 'cruz' || carId === 'storm') {
    // Swept modern angular aero streak
    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.moveTo(12, 66);
    ctx.lineTo(160, 26);
    ctx.lineTo(244, 26);
    ctx.lineTo(222, 46);
    ctx.lineTo(128, 46);
    ctx.lineTo(42, 74);
    ctx.closePath();
    ctx.fill();
  } else if (carId === 'luigi' || carId === 'francesco') {
    // Italian tricolore racing stripe
    ctx.fillStyle = '#2ea353';
    ctx.fillRect(12, 34, 232, 8);
    ctx.fillStyle = '#f5f2ea';
    ctx.fillRect(12, 42, 232, 8);
    ctx.fillStyle = '#d9322b';
    ctx.fillRect(12, 50, 232, 8);
  } else if (carId === 'mater') {
    // Rust patina & tow service door emblem
    ctx.fillStyle = 'rgba(72, 44, 28, 0.55)';
    ctx.fillRect(18, 58, 72, 16);
    ctx.fillRect(168, 54, 64, 18);
    ctx.fillStyle = stripeColor;
    ctx.fillRect(88, 32, 80, 32);
  } else if (carId === 'ramone') {
    // Scalloped lowrider flame streak
    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.moveTo(14, 58);
    ctx.lineTo(104, 34);
    ctx.lineTo(94, 48);
    ctx.lineTo(188, 30);
    ctx.lineTo(240, 44);
    ctx.lineTo(126, 66);
    ctx.closePath();
    ctx.fill();
  } else if (carId === 'fillmore') {
    // Psychedelic hippie flower, swirl waves, and peace motif
    ctx.fillStyle = '#4c7cc7';
    ctx.beginPath();
    ctx.moveTo(8, 72);
    ctx.quadraticCurveTo(64, 34, 134, 62);
    ctx.quadraticCurveTo(192, 82, 246, 46);
    ctx.lineTo(246, 78);
    ctx.lineTo(8, 84);
    ctx.closePath();
    ctx.fill();

    // Big orange & gold hippie flower on front door
    ctx.fillStyle = stripeColor;
    for (let p = 0; p < 6; p += 1) {
      const a = (p * Math.PI) / 3;
      ctx.beginPath();
      ctx.arc(184 + Math.cos(a) * 16, 46 + Math.sin(a) * 16, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffd45a';
    ctx.beginPath();
    ctx.arc(184, 46, 10, 0, Math.PI * 2);
    ctx.fill();

    // Coral/orange peace wave accent at rear quarter
    ctx.fillStyle = stripeColor;
    ctx.fillRect(14, 36, 56, 10);
    ctx.fillStyle = '#ffd45a';
    ctx.fillRect(22, 52, 42, 6);
  } else if (carId === 'shu') {
    // Sweeping crimson dragon-flame livery along the LMP1 flank
    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.moveTo(14, 72);
    ctx.lineTo(132, 42);
    ctx.lineTo(242, 16);
    ctx.lineTo(242, 36);
    ctx.lineTo(164, 54);
    ctx.lineTo(212, 68);
    ctx.lineTo(144, 74);
    ctx.lineTo(84, 78);
    ctx.closePath();
    ctx.fill();
  } else if (carId === 'finn' || carId === 'king') {
    ctx.fillStyle = stripeColor;
    ctx.fillRect(10, 38, 236, 10);
    ctx.fillStyle = highlightColor;
    ctx.fillRect(10, 52, 236, 4);
  } else {
    ctx.fillStyle = stripeColor;
    ctx.fillRect(14, 42, 228, 12);
  }

  // Crisp racing number roundel on door
  ctx.fillStyle = carId === 'mcqueen' ? '#e12b26' : 'rgba(20, 28, 38, 0.86)';
  ctx.beginPath();
  ctx.arc(128, 48, 25, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = stripeColor;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = carId === 'mcqueen' ? stripeColor : '#ffffff';
  ctx.font = 'bold 30px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), 128, 50);

  const texture = canvasTexture(canvas, 1, 1, false);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function createHoodVinylTexture(
  carId: string,
  stripeColor: string,
  highlightColor: string,
): THREE.CanvasTexture {
  const canvas = makeCanvas(128, 128);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 128, 128);

  if (carId === 'mcqueen') {
    // Hood emblem shield + twin speed hash
    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.ellipse(64, 64, 34, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c9231f';
    ctx.beginPath();
    ctx.ellipse(64, 64, 26, 17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = stripeColor;
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('95', 64, 65);
  } else if (carId === 'storm' || carId === 'cruz') {
    ctx.fillStyle = stripeColor;
    ctx.fillRect(16, 48, 96, 12);
    ctx.fillRect(16, 68, 96, 12);
  } else if (carId === 'doc' || carId === 'sally' || carId === 'chick' || carId === 'king') {
    ctx.fillStyle = stripeColor;
    ctx.fillRect(12, 42, 104, 16);
    ctx.fillStyle = highlightColor;
    ctx.fillRect(12, 70, 104, 16);
  } else if (carId === 'shu') {
    // Red Hinomaru sun disc + "日本" emblem on the dipped LMP1 nose
    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.arc(64, 62, 34, 0, Math.PI * 2);
    ctx.fill();

    // Crisp dark "日本" strokes across the sun disc
    ctx.fillStyle = '#111822';
    // 日
    ctx.fillRect(36, 46, 18, 5);
    ctx.fillRect(36, 46, 5, 30);
    ctx.fillRect(49, 46, 5, 30);
    ctx.fillRect(36, 59, 18, 4);
    ctx.fillRect(36, 72, 18, 5);
    // 本
    ctx.fillRect(62, 50, 30, 5);
    ctx.fillRect(74, 42, 6, 38);
    ctx.fillRect(64, 66, 26, 4);
    ctx.fillRect(62, 56, 6, 14);
    ctx.fillRect(86, 56, 6, 14);
  } else if (carId === 'ramone') {
    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.moveTo(18, 64);
    ctx.lineTo(108, 24);
    ctx.lineTo(94, 64);
    ctx.lineTo(108, 104);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = stripeColor;
    ctx.fillRect(16, 54, 96, 20);
  }

  const texture = canvasTexture(canvas, 1, 1, false);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/** Muddy dirt road with two darker wheel ruts (u across the road, v along it). */
export function createDirtTexture(): THREE.CanvasTexture {
  const size = 32;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(9137);
  ctx.fillStyle = '#7b5a39';
  ctx.fillRect(0, 0, size, size);
  // wheel ruts
  for (const cx of [0.3, 0.7]) {
    ctx.fillStyle = '#5f4429';
    ctx.fillRect(Math.round(size * cx) - 2, 0, 4, size);
    ctx.fillStyle = '#6c4f30';
    ctx.fillRect(Math.round(size * cx) - 3, 0, 1, size);
    ctx.fillRect(Math.round(size * cx) + 2, 0, 1, size);
  }
  for (let i = 0; i < 140; i += 1) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const roll = rng();
    ctx.fillStyle = roll > 0.62 ? '#9a7647' : roll > 0.3 ? '#5a4128' : '#8b6a43';
    ctx.fillRect(x, y, 1, 1);
  }
  // a few small pixel stones
  for (let i = 0; i < 8; i += 1) {
    ctx.fillStyle = rng() > 0.5 ? '#a8a08e' : '#847c6c';
    ctx.fillRect(Math.floor(rng() * size), Math.floor(rng() * size), 2, 1);
  }
  return canvasTexture(canvas, 1, 1, true);
}

/** 16x16 pixel-art foliage cluster texture (grayscale so instanceColor tints cleanly). */
export function createFoliagePixelTexture(): THREE.CanvasTexture {
  const size = 16;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(3109);
  ctx.fillStyle = '#d4d4d4';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cluster = ((x >> 1) + (y >> 1)) % 2 === 0;
      const r = rng();
      if (r > 0.72) ctx.fillStyle = '#ffffff';
      else if (r < 0.24 || (!cluster && r < 0.45)) ctx.fillStyle = '#8b8b8b';
      else if (cluster && r > 0.52) ctx.fillStyle = '#ebebeb';
      else continue;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return canvasTexture(canvas, 2, 2, true);
}

/** 16x16 pixel-art vertical tree bark texture. */
export function createBarkPixelTexture(): THREE.CanvasTexture {
  const size = 16;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(6217);
  ctx.fillStyle = '#d8d8d8';
  ctx.fillRect(0, 0, size, size);
  for (let x = 0; x < size; x += 2) {
    ctx.fillStyle = x % 4 === 0 ? '#9c9c9c' : '#efefef';
    ctx.fillRect(x, 0, 1, size);
  }
  for (let i = 0; i < 24; i += 1) {
    ctx.fillStyle = rng() > 0.5 ? '#787878' : '#ffffff';
    ctx.fillRect(Math.floor(rng() * size), Math.floor(rng() * size), 1, 2 + Math.floor(rng() * 3));
  }
  return canvasTexture(canvas, 2, 2, true);
}

/** 16x16 pixel-art faceted stone/rock texture. */
export function createRockPixelTexture(): THREE.CanvasTexture {
  const size = 16;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(4901);
  ctx.fillStyle = '#d2d2d2';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 36; i += 1) {
    ctx.fillStyle = rng() > 0.55 ? '#f2f2f2' : '#969696';
    ctx.fillRect(Math.floor(rng() * size), Math.floor(rng() * size), 2, 1);
  }
  // Pixel crack lines
  ctx.fillStyle = '#6e6e6e';
  ctx.fillRect(2, 5, 5, 1);
  ctx.fillRect(6, 6, 3, 1);
  ctx.fillRect(10, 11, 4, 1);
  return canvasTexture(canvas, 2, 2, true);
}

/** 32x8 pixel-art corrugated steel guardrail texture. */
export function createGuardrailPixelTexture(): THREE.CanvasTexture {
  const canvas = makeCanvas(32, 8);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#d8dee2';
  ctx.fillRect(0, 0, 32, 8);
  // Corrugated horizontal ribs
  ctx.fillStyle = '#f2f5f7';
  ctx.fillRect(0, 1, 32, 2);
  ctx.fillStyle = '#8b959b';
  ctx.fillRect(0, 4, 32, 2);
  ctx.fillStyle = '#475056';
  ctx.fillRect(0, 7, 32, 1);
  // Post seam & rivets every 8px
  for (let x = 0; x < 32; x += 8) {
    ctx.fillStyle = '#5a646b';
    ctx.fillRect(x, 0, 1, 8);
    ctx.fillStyle = '#252c31';
    ctx.fillRect(x + 1, 2, 1, 1);
    ctx.fillRect(x + 1, 5, 1, 1);
  }
  return canvasTexture(canvas, 1, 1, true);
}

/** 16x16 pixel-art wood plank texture for huts and bleachers. */
export function createWoodPlankPixelTexture(): THREE.CanvasTexture {
  const size = 16;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const rng = mulberry32(7319);
  ctx.fillStyle = '#dfd6c7';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 4) {
    ctx.fillStyle = '#7e715e';
    ctx.fillRect(0, y, size, 1);
    ctx.fillStyle = '#f2eadc';
    ctx.fillRect(0, y + 1, size, 1);
  }
  for (let i = 0; i < 18; i += 1) {
    ctx.fillStyle = rng() > 0.5 ? '#c2b6a3' : '#ece4d6';
    ctx.fillRect(Math.floor(rng() * size), Math.floor(rng() * size), 2, 1);
  }
  return canvasTexture(canvas, 2, 2, true);
}
