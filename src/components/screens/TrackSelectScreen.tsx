'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LapCount, RaceRulesMode, Track, TrackId, WeatherMode } from '../../game/types';
import type { TrackRecordsMap } from '../../game/records';
import type { CustomTrackEntry } from '../../game/voxel/customTrack';
import { WEATHER_LABELS, WEATHER_MODES } from '../../game/weather';
import { isTrackUnlocked, trackUnlockDef } from '../../game/progression';
import styles from '../progression.module.css';
import { TRACK_ORDER, getTrack } from '../../game/track/tracks';
import { alpineEventTrackIds, primeWorldGrid } from '../../game/world/eventRegistry';
import { detectQualityProfile } from '../../game/render3d/qualityProfile';
import { ALPINE_CROSSROADS_ID, isWorldEventTrackId } from '../../game/types';
import { formatTime } from '../../game/utils';
import { BackIcon } from '../ActionIcons';
import TrackPreview from '../TrackPreview';
import TrackLeaderboard from '../TrackLeaderboard';

const ALL_TRACK_IDS: TrackId[] = [...TRACK_ORDER, ...alpineEventTrackIds()];

const LAP_OPTIONS: LapCount[] = [3, 4, 5];
const ROUTE_KIND: Record<string, string> = {
  'lereng-kopi': 'pegunungan',
  pelabuhan: 'pelabuhan',
  'rimba-lumpur': 'hutan',
  'touge-haruna': 'sprint gunung',
  'alpine-crossroads': 'rute terbuka',
};

function WeatherIcon({ mode }: { mode: WeatherMode }) {
  if (mode === 'clear') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" aria-hidden="true">
        <circle cx="12" cy="12" r="4.5" />
        <path d="M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77" />
      </svg>
    );
  }
  if (mode === 'rain') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" aria-hidden="true">
        <path d="M6.5 15h11a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 7.3 6.7 4 4 0 0 0 6.5 15Z" />
        <path d="M8 18.5 7 21M12.5 18.5 11.5 21M17 18.5 16 21" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="square" aria-hidden="true">
      <circle cx="8" cy="7.5" r="2.8" />
      <path d="M8 2.5v1M3 7.5h1M4.5 4l.7.7M11.5 4l-.7.7" />
      <path d="M8 15.5h9.5a3 3 0 0 0 .4-5.97 4.5 4.5 0 0 0-8.6-.9A3.5 3.5 0 0 0 8 15.5Z" />
      <path d="M10.5 18.5 9.5 21M15 18.5 14 21" />
    </svg>
  );
}

export default function TrackSelectScreen({
  selectedTrackId,
  selectedLaps = 3,
  bestLapMs,
  onSelect,
  onSelectLaps,
  onBack,
  onStart,
  weather = 'clear',
  onSelectWeather,
  rulesMode = 'classic',
  onSelectRulesMode,
  tireName,
  xp = 0,
  unlocks,
  trackRecords,
  customTracks = [],
  onOpenEditor,
  onPlayCustomTrack,
  onEditCustomTrack,
  onDeleteCustomTrack,
}: {
  selectedTrackId: TrackId;
  selectedLaps?: LapCount;
  bestLapMs: Partial<Record<string, number>>;
  onSelect: (id: TrackId) => void;
  onSelectLaps?: (laps: LapCount) => void;
  onBack: () => void;
  onStart: () => void;
  weather?: WeatherMode;
  onSelectWeather?: (mode: WeatherMode) => void;
  rulesMode?: RaceRulesMode;
  onSelectRulesMode?: (mode: RaceRulesMode) => void;
  tireName?: string;
  xp?: number;
  unlocks?: string[];
  trackRecords?: TrackRecordsMap;
  customTracks?: CustomTrackEntry[];
  onOpenEditor?: () => void;
  onPlayCustomTrack?: (entry: CustomTrackEntry) => void;
  onEditCustomTrack?: (entry: CustomTrackEntry) => void;
  onDeleteCustomTrack?: (id: string) => void;
}) {
  const [previewId, setPreviewId] = useState<TrackId | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollState = useCallback(() => {
    const el = gridRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  // Preload the shared world grid in the background so picking a world
  // event later is instant (engine primes it on demand as a fallback).
  // Preload at this device's offline dressing density (W14); multiplayer
  // primes pin density 1 separately in the engine.
  useEffect(() => {
    if (alpineEventTrackIds().length > 0) {
      void primeWorldGrid(detectQualityProfile().propDensity).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    syncScrollState();
    const el = gridRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncScrollState) : null;
    ro?.observe(el);
    window.addEventListener('resize', syncScrollState);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncScrollState);
    };
  }, [syncScrollState]);

  const scrollTracks = (dir: -1 | 1) => {
    const el = gridRef.current;
    if (!el) return;
    const step = Math.max(240, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  const hasOverflow = canScrollLeft || canScrollRight;
  const shownId: TrackId = previewId ?? selectedTrackId;
  const shown: Track = getTrack(shownId);
  const shownUnlocked = isTrackUnlocked(shownId, { xp, unlocks });
  const shownLockLevel = shownUnlocked ? null : (trackUnlockDef(shownId)?.level ?? null);
  const shownRecord = bestLapMs[shownId] ?? null;

  return (
    <section className="screen track-select-screen" data-menu-scope="active" aria-labelledby="track-select-heading">
      <div className="garage-panel">
        <div className="screen-heading-row">
          <button
            className="btn btn-quiet btn-icon-only"
            type="button"
            onClick={onBack}
            aria-label="Kembali"
            title="Kembali"
            data-nav
            data-gamepad-back
          >
            <BackIcon />
          </button>
          <div>
            <p className="eyebrow">Langkah 2 / 2</p>
            <h2 id="track-select-heading">Pilih lintasan</h2>
          </div>
          {onOpenEditor && (
            <button
              className="btn btn-quiet"
              type="button"
              onClick={onOpenEditor}
              data-nav
            >
              Build Editor
            </button>
          )}
          <button
            className="btn btn-primary screen-heading-cta"
            type="button"
            disabled={shownLockLevel != null}
            aria-label={
              shownLockLevel != null
                ? `Lintasan terkunci, capai Level ${shownLockLevel} untuk membuka ${shown.name}`
                : `Mulai balapan di ${shown.name}`
            }
            title={
              shownLockLevel != null
                ? `Capai Level ${shownLockLevel} untuk membuka ${shown.name}`
                : `Mulai balapan di ${shown.name}`
            }
            onClick={() => {
              if (shownLockLevel != null) return;
              onStart();
            }}
            data-nav
          >
            Mulai
          </button>
        </div>

        <div className="garage-layout">
          <aside className="track-detail panel" aria-label={`Detail ${shown.name}`}>
            <div className={shownLockLevel != null ? `track-detail-visual ${styles.lockedPreview}` : 'track-detail-visual'}>
              <span className="track-stage-kind" aria-hidden="true">
                {ROUTE_KIND[shownId] ?? 'sirkuit'}
              </span>
              <TrackPreview track={shown} />
            </div>

            <div className="track-detail-info">
              <div className="car-detail-heading">
                <div>
                  <span className="label">
                    {shownLockLevel != null
                      ? 'Pratinjau (terkunci)'
                      : shownId === ALPINE_CROSSROADS_ID
                        ? 'Checkpoint wajib · rute bebas'
                        : `Rute ${ROUTE_KIND[shownId] ?? 'khusus'}`}
                  </span>
                  <h3>{shown.name}</h3>
                </div>
                <span className="track-detail-record">
                  {shownLockLevel != null
                    ? `Level ${shownLockLevel}`
                    : `Rekor: ${shownRecord == null ? 'Belum ada' : formatTime(shownRecord)}`}
                </span>
              </div>

              <p className="car-blurb">{shown.subtitle}</p>
              <p className="track-select-meta">
                {shown.sprint ? 'Sprint, tanpa putaran' : `${selectedLaps} putaran`} / {rulesMode === 'arcade' ? 'Arcade Power-Up' : 'Klasik'} / 8 mobil / start P8{tireName ? ` / Ban ${tireName}` : ''}
              </p>

              {(onSelectLaps || onSelectWeather || onSelectRulesMode) && (
                <div className="track-select-options">
                  {onSelectRulesMode && (
                    <div className="lap-picker" role="group" aria-label="Mode balapan">
                      <span className="label">Mode</span>
                      <div className="lap-pills">
                        {(
                          [
                            { id: 'classic', label: 'Klasik' },
                            { id: 'arcade', label: 'Arcade' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className="btn btn-small lap-pill"
                            data-active={rulesMode === opt.id}
                            aria-pressed={rulesMode === opt.id}
                            onClick={() => onSelectRulesMode(opt.id)}
                            data-nav
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {onSelectLaps && !shown.sprint && (
                    <div className="lap-picker" role="group" aria-label="Jumlah putaran">
                      <span className="label">Putaran</span>
                      <div className="lap-pills">
                        {LAP_OPTIONS.map((laps) => (
                          <button
                            key={laps}
                            type="button"
                            className="btn btn-small lap-pill"
                            data-active={selectedLaps === laps}
                            aria-pressed={selectedLaps === laps}
                            onClick={() => onSelectLaps(laps)}
                            data-nav
                          >
                            {laps}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {onSelectWeather && (
                    <div className="lap-picker" role="group" aria-label="Cuaca balapan">
                      <span className="label">Cuaca</span>
                      <div className="lap-pills">
                        {WEATHER_MODES.map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            className="btn btn-small lap-pill weather-icon-pill"
                            data-active={mode === weather}
                            aria-pressed={mode === weather}
                            aria-label={`${WEATHER_LABELS[mode].name}: ${WEATHER_LABELS[mode].blurb}`}
                            title={`${WEATHER_LABELS[mode].name}: ${WEATHER_LABELS[mode].blurb}`}
                            onClick={() => onSelectWeather(mode)}
                            data-nav
                          >
                            <WeatherIcon mode={mode} />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {shownLockLevel != null && (
                <p className={styles.lockNote} role="status">
                  Terkunci. Capai Level {shownLockLevel} untuk membuka {shown.name}.
                </p>
              )}

              <TrackLeaderboard trackName={shown.name} entries={trackRecords?.[shownId] ?? []} compact />

              {customTracks.length > 0 && (
                <div style={{ marginTop: 10, borderTop: '1px solid rgba(245,235,210,0.25)', paddingTop: 8 }}>
                  <span className="label">Lintasan Kustom ({customTracks.length})</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                    {customTracks.map((entry) => (
                      <div
                        key={entry.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '6px 8px',
                          background: '#132530',
                          border: '1px solid rgba(245,235,210,0.35)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '0.82rem', color: '#f5ebd2' }}>
                            {entry.name}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#d7cdb6' }}>
                            Rekor: {entry.bestMs == null ? 'Belum ada' : formatTime(entry.bestMs)}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {onPlayCustomTrack && (
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ padding: '6px 10px', minHeight: 44, fontSize: '0.74rem' }}
                              onClick={() => onPlayCustomTrack(entry)}
                              data-nav
                            >
                              Main
                            </button>
                          )}
                          {onEditCustomTrack && (
                            <button
                              type="button"
                              className="btn btn-quiet"
                              style={{ padding: '6px 10px', minHeight: 44, fontSize: '0.74rem' }}
                              onClick={() => onEditCustomTrack(entry)}
                              data-nav
                            >
                              Edit
                            </button>
                          )}
                          {onDeleteCustomTrack && (
                            <button
                              type="button"
                              className="btn btn-quiet"
                              style={{ padding: '6px 10px', minHeight: 44, fontSize: '0.74rem' }}
                              aria-label={`Hapus ${entry.name}`}
                              onClick={() => onDeleteCustomTrack(entry.id)}
                              data-nav
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>

          <div className="car-carousel">
            {hasOverflow && (
              <button
                type="button"
                className="car-carousel-btn car-carousel-prev"
                aria-label="Geser daftar lintasan ke kiri"
                disabled={!canScrollLeft}
                onClick={() => scrollTracks(-1)}
              >
                <span aria-hidden="true">&#9664;</span>
              </button>
            )}
            <div
              ref={gridRef}
              className="track-select-grid"
              role="group"
              aria-label="Daftar lintasan"
              onScroll={syncScrollState}
            >
              {ALL_TRACK_IDS.map((id) => {
                const track = getTrack(id);
                const unlocked = isTrackUnlocked(id, { xp, unlocks });
                const lockLevel = unlocked ? null : (trackUnlockDef(id)?.level ?? null);
                const isSelected = id === selectedTrackId && previewId == null;
                const isPreview = id === previewId;
                return (
                  <button
                    key={id}
                    type="button"
                    className={lockLevel == null ? 'track-select-card' : `track-select-card ${styles.lockedCard}`}
                    data-selected={isSelected || isPreview}
                    data-locked={lockLevel != null}
                    aria-pressed={isSelected}
                    onFocus={(event) => {
                      event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                      if (unlocked) {
                        setPreviewId(null);
                        if (id !== selectedTrackId) onSelect(id);
                      } else {
                        setPreviewId(id);
                      }
                    }}
                    onClick={() => {
                      if (!unlocked) {
                        setPreviewId(id);
                        return;
                      }
                      setPreviewId(null);
                      onSelect(id);
                    }}
                    data-nav
                  >
                    <span className="track-select-copy">
                      <span className="track-card-head">
                        <strong>{track.name}</strong>
                        <span className="track-card-badge">
                          {lockLevel != null ? `Lv ${lockLevel}` : isSelected ? 'Terpilih' : ROUTE_KIND[id] ?? (isWorldEventTrackId(id) ? 'event alpine' : 'khusus')}
                        </span>
                      </span>
                      <span className="track-select-subtitle">{track.subtitle}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {hasOverflow && (
              <button
                type="button"
                className="car-carousel-btn car-carousel-next"
                aria-label="Geser daftar lintasan ke kanan"
                disabled={!canScrollRight}
                onClick={() => scrollTracks(1)}
              >
                <span aria-hidden="true">&#9654;</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
