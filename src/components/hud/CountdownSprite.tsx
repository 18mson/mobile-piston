'use client';

import { useEffect, useState } from 'react';

const COUNTDOWN_RANGES: Record<number, { start: number; end: number; fps: number }> = {
  3: { start: 0, end: 18, fps: 22 },
  2: { start: 19, end: 37, fps: 22 },
  1: { start: 38, end: 55, fps: 22 },
  0: { start: 56, end: 88, fps: 36 },
};

const COLS = 10;
const ROWS = 10;

export default function CountdownSprite({ value }: { value: number }) {
  const key = value <= 0 ? 0 : value >= 3 ? 3 : value;
  const range = COUNTDOWN_RANGES[key] ?? COUNTDOWN_RANGES[3];
  const [frame, setFrame] = useState(range.start);

  useEffect(() => {
    setFrame(range.start);
    const startedAt = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const elapsedSec = (now - startedAt) / 1000;
      const nextFrame = Math.min(range.end, range.start + Math.floor(elapsedSec * range.fps));
      setFrame(nextFrame);
      if (nextFrame < range.end) {
        raf = requestAnimationFrame(tick);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key, range.start, range.end, range.fps]);

  const col = frame % COLS;
  const row = Math.floor(frame / COLS);
  const posX = (col / (COLS - 1)) * 100;
  const posY = (row / (ROWS - 1)) * 100;

  return (
    <>
      <div
        className="countdown-sprite"
        aria-hidden="true"
        style={{ backgroundPosition: `${posX}% ${posY}%` }}
      />
      <span className="sr-only">{key === 0 ? 'GO!' : key}</span>
    </>
  );
}
