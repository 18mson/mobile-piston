'use client';

import { useEffect, useState } from 'react';
import styles from '../progression.module.css';
import { POWERUPS } from '../../game/data/powerups';
import { ALPINE_CROSSROADS_ID, isWorldEventTrackId, type PowerUpId, type RaceSnapshot, type Track } from '../../game/types';
import { formatTime } from '../../game/utils';
import { OPEN_WORLD_BLOCKOUT } from '../../game/world/openWorldMap';
import { getWorldEventCheckpointNames } from '../../game/world/eventRegistry';
import TrackMinimap from '../TrackMinimap';
import CountdownSprite from './CountdownSprite';

function PowerUpIcon({ id }: { id: PowerUpId }) {
  switch (id) {
    case 'nitro':
      return (
        <svg className="arcade-slot-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M13 2L4 14H11L10 22L20 10H13L13 2Z" fill="currentColor" />
        </svg>
      );
    case 'shunt':
      return (
        <svg className="arcade-slot-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3L19 14H14V21H10V14H5L12 3Z" fill="currentColor" />
        </svg>
      );
    case 'shield':
      return (
        <svg className="arcade-slot-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3L20 6.5V12.5C20 17 16.6 20.4 12 22C7.4 20.4 4 17 4 12.5V6.5L12 3Z" fill="none" stroke="currentColor" strokeWidth="2.4" />
        </svg>
      );
    case 'barge':
      return (
        <svg className="arcade-slot-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <rect x="9" y="9" width="6" height="6" fill="currentColor" />
        </svg>
      );
    case 'mine':
      return (
        <svg className="arcade-slot-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="7" y="7" width="10" height="10" fill="currentColor" />
          <path d="M12 2V5M12 19V22M2 12H5M19 12H22" stroke="currentColor" strokeWidth="2.4" />
        </svg>
      );
    case 'repair':
      return (
        <svg className="arcade-slot-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 4H14V10H20V14H14V20H10V14H4V10H10V4Z" fill="currentColor" />
        </svg>
      );
  }
}

export default function RaceHud({
  snapshot,
  track,
  onPause,
  onCycleCamera,
  onResetCar,
  onStartEvent,
  onOpenTourMap,
  onToggleFullscreen,
  cameraMode,
  showHint,
  isOnline,
  pingMs,
}: {
  snapshot: RaceSnapshot | null;
  track: Track;
  onPause: () => void;
  onCycleCamera: () => void;
  onResetCar?: () => void;
  onStartEvent?: () => void;
  onOpenTourMap?: () => void;
  onToggleFullscreen?: () => void;
  cameraMode?: string;
  showHint: boolean;
  isOnline?: boolean;
  pingMs?: number | null;
}) {
  if (!snapshot) return null;
  const countdown = snapshot.countdown;
  const nitro = Math.round(snapshot.nitro);
  const speedKmh = Math.round(snapshot.speed * 0.65);
  const speedRatio = Math.min(1, speedKmh / 220);

  const gear =
    speedKmh < 4
      ? 'N'
      : speedKmh < 40
        ? '1'
        : speedKmh < 75
          ? '2'
          : speedKmh < 115
            ? '3'
            : speedKmh < 150
              ? '4'
              : '5';
  const rpmRatio =
    speedKmh < 4
      ? 0.15
      : Math.min(1, 0.3 + ((speedKmh % 38) / 38) * 0.68);
  const arcCircumference = 2 * Math.PI * 42;
  const maxArc = arcCircumference * 0.72;
  const speedArcLen = maxArc * speedRatio;
  const rpmArcLen = maxArc * rpmRatio;

  const cameraLabel =
    cameraMode === 'top'
      ? 'KAM: TOP'
      : cameraMode === 'cockpit'
        ? 'KAM: KOKPIT'
        : cameraMode === 'chase'
          ? 'KAM: CHASE'
          : 'KAM';

  const isExplore = snapshot.mode === 'explore';
  const isOpenWorld = track.id === ALPINE_CROSSROADS_ID;
  const isWorldEvent = isWorldEventTrackId(track.id);
  // sprint tracks have no laps: show how far along the run the player is instead
  const playerRow = snapshot.racers.find((racer) => racer.isPlayer);
  const checkpointIds = [
    OPEN_WORLD_BLOCKOUT.startCheckpoint,
    ...OPEN_WORLD_BLOCKOUT.requiredCheckpointOrder,
    OPEN_WORLD_BLOCKOUT.finishCheckpoint,
  ];
  const nextGateIdx = snapshot.nextGateIndex ?? playerRow?.nextGate ?? 1;
  const eventCheckpointNames = isWorldEvent ? getWorldEventCheckpointNames(track.id) : [];
  const nextCheckpoint = OPEN_WORLD_BLOCKOUT.checkpoints.find(
    (checkpoint) =>
      checkpointIds[snapshot.playerFinished ? checkpointIds.length - 1 : nextGateIdx] === checkpoint.id,
  );
  const nextCheckpointLabel = isWorldEvent
    ? (eventCheckpointNames[Math.min(nextGateIdx, Math.max(0, eventCheckpointNames.length - 1))] ?? 'Checkpoint')
    : (nextCheckpoint?.name ?? 'Checkpoint');
  const checkpointDenominator = isWorldEvent
    ? Math.max(1, (snapshot.gateCount ?? eventCheckpointNames.length) - 1)
    : checkpointIds.length - 1;
  // Checkpoint-pass flash (W6): brief highlight when the target gate advances.
  const [gateFlash, setGateFlash] = useState(false);
  useEffect(() => {
    if (nextGateIdx <= 0) return;
    setGateFlash(true);
    const timer = setTimeout(() => setGateFlash(false), 600);
    return () => clearTimeout(timer);
  }, [nextGateIdx]);
  const runStart = track.startS ?? 0;
  const runEnd = track.finishS ?? track.length;
  const runPercent = snapshot.playerFinished
    ? 100
    : Math.max(0, Math.min(100, Math.floor((((playerRow?.s ?? 0) - runStart) / Math.max(1, runEnd - runStart)) * 100)));

  return (
    <div className="race-hud">
      {(!isExplore || isOpenWorld) && (
        <div className="hud-left">
          {!isExplore && (
            <div className="hud-plate hud-pos">
              <span className="hud-label">Posisi</span>
              <strong>
                P{snapshot.position}
                <span className="hud-total">/{snapshot.totalRacers}</span>
              </strong>
            </div>
          )}
          {isOpenWorld || (isWorldEvent && track.sprint) ? (
            <div
              className="hud-plate hud-lap"
              aria-live="polite"
              style={{
                transition: 'background-color 0.6s ease-out',
                backgroundColor: gateFlash ? 'rgba(255, 200, 60, 0.45)' : undefined,
              }}
            >
              <span className="hud-label">Checkpoint</span>
              <strong>
                {!snapshot.playerFinished && snapshot.nextGateBearingRad !== undefined && (
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                    style={{
                      verticalAlign: 'middle',
                      marginRight: 4,
                      transform: `rotate(${(snapshot.nextGateBearingRad * 180) / Math.PI}deg)`,
                    }}
                  >
                    <path d="M6 1 L11 10 L6 7.5 L1 10 Z" fill="#ffd34d" />
                  </svg>
                )}
                {snapshot.playerFinished ? 'FINIS' : nextCheckpointLabel}
                {!snapshot.playerFinished && snapshot.nextGateDistanceWu !== undefined && (
                  <span className="hud-total"> {Math.round(snapshot.nextGateDistanceWu)}m</span>
                )}
                <span className="hud-total">
                  {snapshot.playerFinished
                    ? ' Selesai'
                    : ` ${Math.min(nextGateIdx, checkpointDenominator)}/${checkpointDenominator}`}
                </span>
              </strong>
            </div>
          ) : track.sprint ? (
            <div className="hud-plate hud-lap">
              <span className="hud-label">Jarak</span>
              <strong>
                {runPercent}
                <span className="hud-total">%</span>
              </strong>
            </div>
          ) : (
            <div className="hud-plate hud-lap">
              <span className="hud-label">Putaran</span>
              <strong>
                {snapshot.lap}
                <span className="hud-total">/{snapshot.laps}</span>
              </strong>
            </div>
          )}
          {snapshot.weather && (snapshot.weather.rain > 0.04 || snapshot.weather.wetness > 0.2) && (
            <div className={`hud-plate ${styles.hudWeather}`} aria-live="polite">
              <span className="hud-label">Cuaca</span>
              <strong>{snapshot.weather.rain > 0.55 ? 'HUJAN' : snapshot.weather.rain > 0.04 ? 'GERIMIS' : 'BASAH'}</strong>
            </div>
          )}
        </div>
      )}

      <div className="hud-top-center">
        <button
          className="btn btn-icon pause-button hud-action-btn"
          type="button"
          onClick={onPause}
          aria-label={isExplore ? 'Kembali ke menu utama (Esc)' : 'Jeda balapan'}
          title={isExplore ? 'Menu (Esc)' : 'Jeda'}
        >
          {isExplore ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 5L8 12L15 19" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="square" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="6" y="5" width="4" height="14" fill="currentColor" />
              <rect x="14" y="5" width="4" height="14" fill="currentColor" />
            </svg>
          )}
        </button>
        <button
          className="btn btn-icon camera-button hud-action-btn"
          type="button"
          onClick={onCycleCamera}
          aria-label={`Ganti sudut kamera. Tampilan sekarang: ${cameraLabel}`}
          title={`Kamera: ${cameraLabel}`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 8H8L10 5H14L16 8H20V19H4V8Z" stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="miter" />
            <circle cx="12" cy="13.5" r="3" stroke="currentColor" strokeWidth="2" fill="none" />
          </svg>
        </button>
        {snapshot.eventMarkers && onOpenTourMap && (
          <button
            className="btn btn-icon hud-action-btn"
            type="button"
            onClick={onOpenTourMap}
            aria-label="Peta tour"
            title="Peta tour"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" aria-hidden="true">
              <path d="M3 5l4.5-1.5L12 5l4.5-1.5L21 5v13l-4.5 1.5L12 18l-4.5 1.5L3 18z" />
              <path d="M7.5 3.5v15M12 5v13M16.5 3.5v15" />
            </svg>
          </button>
        )}
        {onToggleFullscreen && (
          <button
            className="btn btn-icon fullscreen-button hud-action-btn"
            type="button"
            onClick={onToggleFullscreen}
            aria-label="Layar penuh otomatis lanskap"
            title="Layar penuh"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 9V4H9M20 9V4H15M4 15V20H9M20 15V20H15" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="square" />
            </svg>
          </button>
        )}
        {!isExplore && onResetCar && (
          <button
            className="btn btn-icon reset-button hud-action-btn"
            type="button"
            onClick={onResetCar}
            aria-label="Kembalikan mobil ke lintasan (R)"
            title="Reset posisi mobil (R)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12A8 8 0 1 1 6.5 17.8" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="square" />
              <path d="M4 7V12H9" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="square" />
            </svg>
          </button>
        )}
        {showHint && (
          <p className="race-hint">
            {isExplore
              ? 'Explore Map: W/Gas, Space/Rem, Shift/Nitro, V Kamera, Esc Menu'
              : 'W/Gas, Space/Rem, Shift/Nitro, V Kamera, R Reset'}
          </p>
        )}
      </div>

      {!isExplore && (
        <div className="hud-right">
          <div className="hud-plate hud-timer">
            <span className="hud-label">
              {isOnline ? `Online${pingMs != null ? ` (${pingMs} ms)` : ''}` : 'Waktu'}
            </span>
            <strong>{formatTime(snapshot.time)}</strong>
            <span className="hud-best">
              Terbaik {snapshot.bestLapMs == null ? '--:--.--' : formatTime(snapshot.bestLapMs)}
            </span>
          </div>
        </div>
      )}

      <div className="hud-bottom-left">
        <div className="hud-map-radar">
          <TrackMinimap snapshot={snapshot} track={track} />
        </div>
        <div className="hud-speed-dial hud-speed-left" aria-hidden="true">
          <svg className="dial-svg" viewBox="0 0 100 100">
            <circle
              className="dial-track"
              cx="50"
              cy="50"
              r="42"
              strokeDasharray={`${maxArc} ${arcCircumference}`}
            />
            <circle
              className="dial-fill dial-fill-speed"
              cx="50"
              cy="50"
              r="42"
              strokeDasharray={`${speedArcLen} ${arcCircumference}`}
            />
          </svg>
          <div className="dial-readout">
            <strong className="dial-number">{speedKmh}</strong>
            <small className="dial-unit">KM/H</small>
          </div>
        </div>
      </div>

      <div className="hud-bottom-right">
        <div className="hud-speed-dial hud-speed-right">
          <svg className="dial-svg" viewBox="0 0 100 100" aria-hidden="true">
            <circle
              className="dial-track"
              cx="50"
              cy="50"
              r="42"
              strokeDasharray={`${maxArc} ${arcCircumference}`}
            />
            <circle
              className="dial-fill dial-fill-rpm"
              cx="50"
              cy="50"
              r="42"
              strokeDasharray={`${rpmArcLen} ${arcCircumference}`}
              style={{ stroke: rpmRatio > 0.85 ? '#ff4820' : rpmRatio > 0.65 ? '#ffb338' : '#38bdf8' }}
            />
          </svg>
          <div className="dial-readout">
            <span className="dial-gear">{gear}</span>
            <strong className="dial-number">{speedKmh}</strong>
            <small className="dial-unit">KM/H</small>
          </div>
        </div>

        {snapshot.rulesMode !== 'arcade' && (
          <div className="hud-nitro-compact">
            <div className="meter-copy">
              <span className="hud-label">Nitro</span>
              <span>{nitro}%</span>
            </div>
            <div
              className="nitro-track"
              role="meter"
              aria-label="Meter nitro"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={nitro}
            >
              <span className="nitro-fill" style={{ width: `${nitro}%` }} />
            </div>
          </div>
        )}

        {snapshot.rulesMode === 'arcade' && (
          <div className="arcade-hud">
            <div className="arcade-hp-wrap">
              <div className="meter-copy">
                <span className="hud-label">HP</span>
                <span>
                  {snapshot.wrecked
                    ? 'HANCUR!'
                    : snapshot.shieldActive
                      ? `${Math.round(snapshot.hp ?? 100)} · SHD`
                      : `${Math.round(snapshot.hp ?? 100)}%`}
                </span>
              </div>
              <div
                className="arcade-hp-track"
                role="meter"
                aria-label="Ketahanan mobil"
                aria-valuemin={0}
                aria-valuemax={snapshot.maxHp ?? 100}
                aria-valuenow={Math.round(snapshot.hp ?? 100)}
              >
                <span
                  className="arcade-hp-fill"
                  data-low={(snapshot.hp ?? 100) <= 35}
                  style={{
                    width: `${Math.max(0, Math.min(100, Math.round(((snapshot.hp ?? 100) / Math.max(1, snapshot.maxHp ?? 100)) * 100)))}%`,
                  }}
                />
              </div>
            </div>

            <div className="arcade-slots" role="group" aria-label="Slot Power-Up">
              {[0, 1, 2].map((slotIdx) => {
                const powerId = snapshot.powerUps?.[slotIdx];
                const def = powerId ? POWERUPS[powerId] : null;
                const isActive = (snapshot.activeSlot ?? 0) === slotIdx && def != null;
                return (
                  <div
                    key={slotIdx}
                    className="arcade-slot"
                    data-active={isActive}
                    data-empty={!def}
                    style={
                      def
                        ? {
                            borderColor: def.color,
                            color: def.color,
                            boxShadow: isActive ? `0 0 12px ${def.color}55, inset 0 1px 0 rgba(255,255,255,0.45)` : undefined,
                          }
                        : undefined
                    }
                    title={def ? `${def.name}: ${def.blurb}` : 'Slot kosong'}
                  >
                    {def && powerId ? (
                      <>
                        <PowerUpIcon id={powerId} />
                        <strong>{def.short}</strong>
                      </>
                    ) : (
                      <span>--</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {snapshot.wrongWay && (
        <div className="wrong-way-banner" role="alert" aria-live="assertive">
          <span className="wrong-way-title">SALAH JALAN!</span>
          <span className="wrong-way-sub">PUTAR BALIK ATAU TEKAN [RESET]</span>
        </div>
      )}

      {snapshot.offCorridor && (
        <div className="wrong-way-banner" role="alert" aria-live="assertive">
          <span className="wrong-way-title">KEMBALI KE RUTE!</span>
          <span className="wrong-way-sub">DI LUAR KORIDOR — SEGERA KEMBALI</span>
        </div>
      )}

      {snapshot.nearEvent && (
        <div
          className="wrong-way-banner"
          role="button"
          aria-live="polite"
          onClick={onStartEvent}
          style={{ cursor: onStartEvent ? 'pointer' : undefined }}
        >
          <span className="wrong-way-title">EVENT: {snapshot.nearEvent.name.toUpperCase()}</span>
          <span className="wrong-way-sub">TEKAN [E] UNTUK MULAI</span>
        </div>
      )}

      {countdown != null && (
        <div className="countdown-overlay" role="status" aria-live="assertive">
          <CountdownSprite value={countdown} />
        </div>
      )}
    </div>
  );
}
