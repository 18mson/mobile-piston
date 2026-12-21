'use client';

import { useRef, useState } from 'react';
import type { TourProgress } from '../../game/types';
import { formatTime } from '../../game/utils';
import { formatWorldEventTrackId } from '../../game/types';
import { canFastTravel, totalStars } from '../../game/world/tourProgress';
import { getActiveAlpinePackage, getEventMarkers, getTourHubs } from '../../game/world/eventRegistry';
import { detectQualityProfile } from '../../game/render3d/qualityProfile';
import { REF_H, REF_W } from '../../game/world/worldScale';
import referenceImg from '../../../docs/world/reference_topdown.jpg';

/**
 * Tour map (W10, plan §8.4): full reference map with zoom/pan, event and
 * hub markers, per-event stars/best times, event start and hub fast
 * travel (only to discovered hubs).
 */
export default function TourMapScreen({
  progress,
  inTour,
  onClose,
  onStartEvent,
  onFastTravel,
}: {
  progress: TourProgress;
  inTour: boolean;
  onClose: () => void;
  onStartEvent: (trackId: string) => void;
  onFastTravel: (hubId: string) => void;
}) {
  const pkg = getActiveAlpinePackage(detectQualityProfile().propDensity);
  const markers = getEventMarkers(pkg.manifest.pxToWu);
  const hubs = getTourHubs(pkg.manifest.pxToWu);
  const worldW = REF_W * pkg.manifest.pxToWu;
  const worldH = REF_H * pkg.manifest.pxToWu;
  const [view, setView] = useState({ scale: 1, tx: 0, ty: 0 });
  const [selected, setSelected] = useState<{ type: 'event'; trackId: string } | { type: 'hub'; hubId: string } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const eventByTrackId = new Map<string, (typeof pkg.events)[number]>(
    pkg.events.map((ev) => [formatWorldEventTrackId(pkg.manifest.id, ev.id), ev]),
  );
  const orderedEvents = (pkg.tour?.eventOrder ?? pkg.events.map((e) => e.id))
    .map((id) => pkg.events.find((e) => e.id === id))
    .filter((ev): ev is NonNullable<typeof ev> => ev !== undefined);
  const completedCount = pkg.events.filter((ev) => progress.completed[ev.id]).length;

  const zoomAt = (mx: number, my: number, factor: number) => {
    setView((v) => {
      const scale = Math.min(6, Math.max(1, v.scale * factor));
      const ratio = scale / v.scale;
      return { scale, tx: mx - (mx - v.tx) * ratio, ty: my - (my - v.ty) * ratio };
    });
  };

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    zoomAt(event.clientX - rect.left, event.clientY - rect.top, event.deltaY < 0 ? 1.2 : 1 / 1.2);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    dragRef.current = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty };
    (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setView((v) => ({ ...v, tx: drag.tx + (event.clientX - drag.x), ty: drag.ty + (event.clientY - drag.y) }));
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const selectedEvent =
    selected?.type === 'event' ? eventByTrackId.get(selected.trackId) : undefined;
  const selectedHub = selected?.type === 'hub' ? hubs.find((h) => h.id === selected.hubId) : undefined;

  return (
    <section className="screen tour-map-screen" aria-labelledby="tour-map-heading">
      <div className="garage-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div className="screen-heading-row">
          <h2 id="tour-map-heading">Peta Tour — Alpine</h2>
          <span>
            Bintang {totalStars(progress)}/{pkg.events.length * 3} · Selesai {completedCount}/{pkg.events.length} · XP tour{' '}
            {progress.xpTour}
          </span>
          <button className="btn btn-quiet" type="button" onClick={onClose} data-nav>
            Tutup
          </button>
        </div>

        <div style={{ display: 'flex', gap: 12, flex: 1, minHeight: 0 }}>
          <div
            ref={viewportRef}
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            style={{
              position: 'relative',
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              border: '1px solid #2b4c5c',
              background: '#000',
              touchAction: 'none',
              cursor: 'grab',
            }}
          >
            <div
              style={{
                position: 'absolute',
                inset: 0,
                aspectRatio: `${REF_W} / ${REF_H}`,
                transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`,
                transformOrigin: '0 0',
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={referenceImg.src}
                alt="Peta referensi Alpine"
                draggable={false}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
              />
              {markers.map((marker) => {
                const record = progress.completed[marker.trackId.split(':').pop() ?? ''];
                const isSelected = selected?.type === 'event' && selected.trackId === marker.trackId;
                return (
                  <button
                    key={marker.trackId}
                    type="button"
                    aria-label={`Event ${marker.name}`}
                    onClick={() => setSelected({ type: 'event', trackId: marker.trackId })}
                    style={{
                      position: 'absolute',
                      left: `${(marker.x / worldW) * 100}%`,
                      top: `${(marker.y / worldH) * 100}%`,
                      transform: 'translate(-50%, -50%)',
                      width: isSelected ? 22 : 16,
                      height: isSelected ? 22 : 16,
                      borderRadius: '50%',
                      border: '2px solid #0c1820',
                      background: record && record.stars > 0 ? '#ffd34d' : '#f5a623',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  />
                );
              })}
              {hubs.map((hub) => {
                const discovered = canFastTravel(progress, hub.id);
                const isSelected = selected?.type === 'hub' && selected.hubId === hub.id;
                return (
                  <button
                    key={hub.id}
                    type="button"
                    aria-label={`Hub ${hub.name}`}
                    onClick={() => setSelected({ type: 'hub', hubId: hub.id })}
                    style={{
                      position: 'absolute',
                      left: `${(hub.x / worldW) * 100}%`,
                      top: `${(hub.y / worldH) * 100}%`,
                      transform: 'translate(-50%, -50%) rotate(45deg)',
                      width: isSelected ? 18 : 13,
                      height: isSelected ? 18 : 13,
                      border: '2px solid #0c1820',
                      background: discovered ? '#38bdf8' : 'rgba(148,163,184,0.35)',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  />
                );
              })}
            </div>

            <div style={{ position: 'absolute', top: 8, right: 8, display: 'flex', gap: 6 }}>
              <button className="btn btn-quiet" type="button" onClick={() => zoomAt(200, 150, 1.3)}>+</button>
              <button className="btn btn-quiet" type="button" onClick={() => zoomAt(200, 150, 1 / 1.3)}>-</button>
              <button className="btn btn-quiet" type="button" onClick={() => setView({ scale: 1, tx: 0, ty: 0 })}>Reset</button>
            </div>

            {(selectedEvent || selectedHub) && (
              <div
                style={{
                  position: 'absolute',
                  left: 12,
                  bottom: 12,
                  background: 'rgba(10, 22, 30, 0.92)',
                  border: '1px solid #2b4c5c',
                  borderRadius: 8,
                  padding: '10px 14px',
                  color: '#e8f1f5',
                  maxWidth: 340,
                }}
              >
                {selectedEvent && (
                  <>
                    <strong>{selectedEvent.name}</strong>
                    <div style={{ fontSize: 12, color: '#9db8c4', margin: '4px 0' }}>
                      {selectedEvent.kind} · {selectedEvent.surfaceClass} ·{' '}
                      {'★'.repeat(progress.completed[selectedEvent.id]?.stars ?? 0)}
                      {'☆'.repeat(3 - (progress.completed[selectedEvent.id]?.stars ?? 0))}
                      {progress.completed[selectedEvent.id]?.bestMs != null &&
                        ` · Terbaik ${formatTime(progress.completed[selectedEvent.id]!.bestMs!)}`}
                    </div>
                    <button
                      className="btn btn-primary"
                      type="button"
                      onClick={() => onStartEvent(formatWorldEventTrackId(pkg.manifest.id, selectedEvent.id))}
                    >
                      Mulai Event
                    </button>
                  </>
                )}
                {selectedHub && (
                  <>
                    <strong>{selectedHub.name}</strong>
                    <div style={{ fontSize: 12, color: '#9db8c4', margin: '4px 0' }}>
                      {canFastTravel(progress, selectedHub.id) ? 'Hub ditemukan' : 'Hub belum ditemukan — kunjungi untuk membuka fast travel'}
                    </div>
                    <button
                      className="btn btn-cyan"
                      type="button"
                      disabled={!canFastTravel(progress, selectedHub.id)}
                      onClick={() => onFastTravel(selectedHub.id)}
                    >
                      {inTour ? 'Fast Travel ke Sini' : 'Jelajah ke Sini'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div style={{ width: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {orderedEvents.map((ev) => {
              const record = progress.completed[ev.id];
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => setSelected({ type: 'event', trackId: formatWorldEventTrackId(pkg.manifest.id, ev.id) })}
                  style={{
                    textAlign: 'left',
                    background: 'rgba(22, 48, 60, 0.85)',
                    border: '1px solid #2b4c5c',
                    borderRadius: 8,
                    color: '#e8f1f5',
                    padding: '8px 10px',
                    cursor: 'pointer',
                  }}
                >
                  <strong>{ev.name}</strong>{' '}
                  <span style={{ color: '#ffd34d' }}>{'★'.repeat(record?.stars ?? 0)}{'☆'.repeat(3 - (record?.stars ?? 0))}</span>
                  <div style={{ fontSize: 11, color: '#9db8c4' }}>
                    {ev.kind} · {ev.surfaceClass}
                    {record?.bestMs != null ? ` · ${formatTime(record.bestMs)}` : ' · belum selesai'}
                  </div>
                </button>
              );
            })}
            <div style={{ fontSize: 11, color: '#9db8c4', padding: '4px 2px' }}>
              Hub biru = fast travel (hijau setelah ditemukan). Emas = event.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
