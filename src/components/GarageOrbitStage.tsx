'use client';

import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

/** Full-viewport transparent drag surface for orbiting the 3D garage camera. */
export default function GarageOrbitStage({
  label,
  onOrbit,
  className = '',
}: {
  label: string;
  onOrbit?: (deltaYaw: number, deltaPitch: number) => void;
  className?: string;
}) {
  const lastRef = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!onOrbit) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    lastRef.current = { x: event.clientX, y: event.clientY };
    setDragging(true);
  };

  const handleMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!lastRef.current || !onOrbit) return;
    const dx = event.clientX - lastRef.current.x;
    const dy = event.clientY - lastRef.current.y;
    lastRef.current = { x: event.clientX, y: event.clientY };
    onOrbit(dx * 0.0085, dy * 0.0055);
  };

  const stop = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    lastRef.current = null;
    setDragging(false);
  };

  return (
    <div
      className={className}
      data-dragging={dragging}
      role="region"
      aria-label={label}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={() => {
        lastRef.current = null;
        setDragging(false);
      }}
    />
  );
}
