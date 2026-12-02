'use client';

export interface NetDebugStatsView {
  posError: number;
  avgPosError: number;
  angleError: number;
  avgAngleError: number;
  snapshotIntervalMs: number;
  interpDelayMs: number;
  starvationFrames: number;
  remoteJitterSpikes: number;
  maxRemoteJitterRatio: number;
  rttMs: number | null;
  pendingInputs: number;
}

export function NetDebugOverlay({ stats, isTouch }: { stats: NetDebugStatsView; isTouch: boolean }) {
  return (
    <div
      style={{
        position: 'fixed',
        left: 12,
        bottom: isTouch ? 140 : 12,
        zIndex: 40,
        background: 'rgba(10, 14, 20, 0.84)',
        color: '#e6f1ff',
        border: '1px solid rgba(255,255,255,0.18)',
        borderRadius: 6,
        padding: '8px 10px',
        fontFamily: 'monospace',
        fontSize: 11,
        lineHeight: 1.45,
        pointerEvents: 'none',
      }}
    >
      <div>NETDEBUG (?netdebug=1)</div>
      <div>
        posErr: {stats.posError.toFixed(2)}u (avg {stats.avgPosError.toFixed(2)}u)
      </div>
      <div>
        angErr: {stats.angleError.toFixed(4)}r (avg {stats.avgAngleError.toFixed(4)}r)
      </div>
      <div>
        snapGap: {stats.snapshotIntervalMs.toFixed(1)}ms | interp: {stats.interpDelayMs.toFixed(0)}ms
      </div>
      <div>
        starvation: {stats.starvationFrames} | jitter&gt;2x: {stats.remoteJitterSpikes} (max {stats.maxRemoteJitterRatio.toFixed(2)}x)
      </div>
      <div>
        RTT: {stats.rttMs ?? '-'}ms | pending: {stats.pendingInputs}
      </div>
    </div>
  );
}

export function SpectateBar({
  label,
  onCycle,
}: {
  label: string;
  onCycle: (dir: -1 | 1) => void;
}) {
  return (
    <div className="spectate-bar" role="group" aria-label="Kontrol penonton">
      <button
        type="button"
        className="btn btn-small"
        onClick={() => onCycle(-1)}
        aria-label="Pembalap sebelumnya"
      >
        &lt;
      </button>
      <span className="spectate-label">
        Penonton · {label || 'Pembalap'}
      </span>
      <button
        type="button"
        className="btn btn-small"
        onClick={() => onCycle(1)}
        aria-label="Pembalap berikutnya"
      >
        &gt;
      </button>
    </div>
  );
}
