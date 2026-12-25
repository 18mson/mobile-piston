'use client';

import { useEffect, useRef } from 'react';
import type { DrivingLineMode } from '../../game/racingLine';

const DRIVING_LINE_LABELS: Record<DrivingLineMode, string> = {
  full: 'penuh',
  brake: 'rem saja',
  off: 'mati',
};

export default function PauseDialog({
  open,
  muted,
  drivingLineMode,
  onResume,
  onRestart,
  onGarage,
  onMenu,
  onControls,
  onToggleMute,
  onCycleDrivingLine,
}: {
  open: boolean;
  muted: boolean;
  drivingLineMode: DrivingLineMode;
  onResume: () => void;
  onRestart: () => void;
  onGarage: () => void;
  onMenu: () => void;
  onControls: () => void;
  onToggleMute: () => void;
  onCycleDrivingLine: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="dialog pause-dialog"
      aria-labelledby="pause-heading"
      onCancel={(event) => {
        event.preventDefault();
        onResume();
      }}
    >
      <p className="eyebrow">Summit Sprint dihentikan sementara</p>
      <h2 id="pause-heading">Jeda pendakian</h2>
      <p className="dialog-lead">Mobil berhenti, waktu juga berhenti.</p>

      <div className="pause-actions">
        <button className="btn btn-primary" type="button" onClick={onResume} data-nav data-gamepad-back>
          Lanjut
        </button>
        <button className="btn" type="button" onClick={onRestart} data-nav>
           Ulangi pendakian
        </button>
        <button className="btn" type="button" onClick={onGarage} data-nav>
          Ganti mobil
        </button>
        <button className="btn" type="button" onClick={onMenu} data-nav>
          Menu utama
        </button>
        <button className="btn btn-quiet" type="button" onClick={onControls} data-nav>
          Kontrol
        </button>
        <button className="btn btn-quiet" type="button" onClick={onToggleMute} data-nav>
          Suara: {muted ? 'mati' : 'nyala'}
        </button>
        <button className="btn btn-quiet" type="button" onClick={onCycleDrivingLine} data-nav>
           Panduan jalur: {DRIVING_LINE_LABELS[drivingLineMode]}
        </button>
      </div>
    </dialog>
  );
}
