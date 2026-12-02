'use client';

export function BootScreen({ progress }: { progress: { done: number; total: number } | null }) {
  const pct = progress
    ? 15 + Math.round((progress.done / Math.max(1, progress.total)) * 85)
    : 10;
  return (
    <div className="boot-screen" role="status" aria-live="polite">
      <div className="boot-mark" aria-hidden="true">
        <span>MOBILE</span>
        <strong>PISTON</strong>
      </div>
      <p className="boot-status">
        {progress
          ? `Menyiapkan aset & garasi (${progress.done}/${progress.total})`
          : 'Menyiapkan lintasan & mesin 3D'}
      </p>
      <div
        className="garage-loading-bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Progres memuat game"
      >
        <div className="garage-loading-fill" style={{ width: `${pct}%` }} />
      </div>
      <p className="boot-note">Memuat model mobil 3D, lintasan, dan audio.</p>
    </div>
  );
}

export function ErrorScreen({ message, onReload }: { message: string; onReload: () => void }) {
  return (
    <div className="error-screen" role="alert">
      <p className="eyebrow">Mesin berhenti</p>
      <h2>Game gagal dimuat</h2>
      <p>{message}</p>
      <button className="btn btn-primary" type="button" onClick={onReload} data-nav>
        Muat ulang
      </button>
    </div>
  );
}
