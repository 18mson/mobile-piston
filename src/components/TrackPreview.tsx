'use client';

import { useEffect, useRef } from 'react';
import type { Track } from '../game/types';

export default function TrackPreview({ track, className = '' }: { track: Track; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const width = 176;
    const height = 104;
    canvas.width = width;
    canvas.height = height;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const sample of track.samples) {
      minX = Math.min(minX, sample.x);
      maxX = Math.max(maxX, sample.x);
      minY = Math.min(minY, sample.y);
      maxY = Math.max(maxY, sample.y);
    }
    const padding = 12;
    const scale = Math.min((width - padding * 2) / (maxX - minX), (height - padding * 2) / (maxY - minY));
    const offsetX = (width - (maxX - minX) * scale) / 2;
    const offsetY = (height - (maxY - minY) * scale) / 2;
    const project = (x: number, y: number) => [offsetX + (x - minX) * scale, offsetY + (y - minY) * scale] as const;

    ctx.strokeStyle = '#f5ebd2';
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    for (let i = 0; i < track.samples.length; i += 5) {
      const sample = track.samples[i];
      const [x, y] = project(sample.x, sample.y);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (track.sprint) {
      const end = track.samples[track.samples.length - 1];
      const [ex, ey] = project(end.x, end.y);
      ctx.lineTo(ex, ey);
    }
    if (!track.sprint) ctx.closePath();
    ctx.stroke();
    ctx.globalAlpha = 1;

    const startPoint = track.sprint ? { x: track.startPoint.x, y: track.startPoint.y } : track.samples[0];
    const [sx, sy] = project(startPoint.x, startPoint.y);
    ctx.fillStyle = '#ff8f3d';
    ctx.fillRect(Math.round(sx) - 2, Math.round(sy) - 2, 4, 4);
    ctx.fillStyle = '#f5ebd2';
    ctx.fillRect(Math.round(sx), Math.round(sy), 1, 1);
    if (track.sprint) {
      // finish marker
      const finishIndex = Math.min(track.samples.length - 1, Math.round((track.finishS ?? 0) / (track.length / track.samples.length)));
      const [fx, fy] = project(track.samples[finishIndex].x, track.samples[finishIndex].y);
      ctx.fillStyle = '#f5ebd2';
      ctx.fillRect(Math.round(fx) - 2, Math.round(fy) - 2, 4, 4);
      ctx.fillStyle = '#17222a';
      ctx.fillRect(Math.round(fx) - 1, Math.round(fy) - 1, 2, 2);
    }
  }, [track]);

  return <canvas ref={ref} className={`track-preview ${className}`} aria-hidden="true" />;
}
