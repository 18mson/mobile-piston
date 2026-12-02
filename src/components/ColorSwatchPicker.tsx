'use client';

import type { CarColorOption } from '../game/types';

export default function ColorSwatchPicker({
  options,
  activeIndex,
  ariaLabel,
  disabled = false,
  onSelect,
}: {
  options: readonly CarColorOption[];
  activeIndex: number;
  ariaLabel?: string;
  disabled?: boolean;
  onSelect: (index: number) => void;
}) {
  return (
    <div className="color-swatches" role={ariaLabel ? 'group' : undefined} aria-label={ariaLabel}>
      {options.map((option, index) => (
        <button
          key={option.id}
          type="button"
          className="color-swatch"
          data-active={index === activeIndex}
          aria-label={`Warna ${option.label}`}
          aria-pressed={index === activeIndex}
          disabled={disabled}
          onClick={() => onSelect(index)}
          style={{
            background: `linear-gradient(135deg, ${option.palette.body} 62%, ${option.palette.stripe} 62%)`,
          }}
        />
      ))}
    </div>
  );
}
