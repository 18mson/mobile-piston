'use client';

/** Left-arrow icon for back / return-to-catalog buttons. */
export function BackIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <path d="M19 12H5" />
      <path d="M11 6l-6 6 6 6" />
    </svg>
  );
}

/** Wrench icon for car customization buttons. */
export function CustomizeIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <path d="M14.7 6.3a4.5 4.5 0 0 0-6.36 6.36L3 18v3h3l5.34-5.34a4.5 4.5 0 0 0 6.36-6.36l-2.1 2.1-2.12-.7-.7-2.12 2.02-2.28Z" />
    </svg>
  );
}
