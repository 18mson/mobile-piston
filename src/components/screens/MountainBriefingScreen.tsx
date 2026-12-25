'use client';

import type { CourseRoute, VoxelCourse } from '../../game/course/courseTypes';
import type { CustomTrackEntry } from '../../game/voxel/customTrack';

export default function MountainBriefingScreen({
  course,
  routes,
  selectedRouteId,
  onSelectRoute,
  onStart,
  onBack,
  customTracks = [],
  onOpenEditor,
  onPlayCustomTrack,
  onEditCustomTrack,
  onDeleteCustomTrack,
}: {
  course: VoxelCourse;
  routes: CourseRoute[];
  selectedRouteId: string;
  onSelectRoute: (routeId: string) => void;
  onStart: () => void;
  onBack: () => void;
  customTracks?: CustomTrackEntry[];
  onOpenEditor?: () => void;
  onPlayCustomTrack?: (entry: CustomTrackEntry) => void;
  onEditCustomTrack?: (entry: CustomTrackEntry) => void;
  onDeleteCustomTrack?: (entry: CustomTrackEntry) => void;
}) {
  const selected = routes.find((route) => route.id === selectedRouteId) ?? routes[0];
  return (
    <section className="screen mountain-briefing" data-menu-scope="active" aria-labelledby="mountain-heading">
      <div className="mountain-briefing__header">
        <button className="btn btn-cyan" type="button" onClick={onBack} aria-label="Kembali ke menu utama">
          Kembali
        </button>
        <div>
           <p className="mountain-briefing__eyebrow">Summit Sprint</p>
          <h1 id="mountain-heading">{course.name}</h1>
          <p>{course.subtitle}</p>
        </div>
      </div>

      <div className="mountain-briefing__layout">
         <div className="mountain-briefing__route-map" aria-label="Urutan sektor Crownline Mountain">
          <div className="mountain-briefing__summit-mark" aria-hidden="true">SUMMIT</div>
          <ol>
            {course.sectors.map((sector) => (
              <li key={sector.id}>
                <span className="mountain-briefing__sector-line" aria-hidden="true" />
                <div>
                  <strong>{sector.name}</strong>
                  <span>{sector.minElevation} - {sector.maxElevation} elevasi</span>
                </div>
              </li>
            ))}
          </ol>
          <p className="mountain-briefing__route-note">Landmark besar menjaga arah saat jalur naik dan bercabang.</p>
        </div>

        <div className="mountain-briefing__choices">
          <h2>Pilih jalur pendakian</h2>
           <div className="mountain-briefing__route-list" role="list" aria-label="Pilihan jalur">
            {routes.map((route) => {
              const active = route.id === selected.id;
              return (
                <button
                  key={route.id}
                  className={`mountain-route ${active ? 'mountain-route--active' : ''}`}
                  type="button"
                  onClick={() => onSelectRoute(route.id)}
                  aria-pressed={active}
                >
                  <span className="mountain-route__name">{route.name}</span>
                  <span className="mountain-route__risk">{route.risk === 'safe' ? 'Jalur utama' : 'Shortcut vertikal'}</span>
                  <span className="mountain-route__detail">
                    {route.controlPoints.length} titik route, {route.sectors.length} sektor
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mountain-briefing__selected">
            <span>Route dipilih</span>
            <strong>{selected.name}</strong>
            <p>{selected.risk === 'safe' ? 'Ruang lebih lebar untuk membaca tanjakan.' : 'Lebih pendek, tetapi kesalahan lompatan lebih mahal.'}</p>
          </div>
          <button className="btn btn-primary mountain-briefing__start" type="button" onClick={() => onStart()}>
            Mulai Summit Sprint
          </button>
          {(onOpenEditor || customTracks.length > 0) && (
            <div className="mountain-briefing__custom">
              <h2>Lintasan kustom</h2>
              {customTracks.map((entry) => (
                <div key={entry.id} className="mountain-custom-row">
                  <span>{entry.name}</span>
                  {onPlayCustomTrack && (
                    <button className="btn btn-small" type="button" onClick={() => onPlayCustomTrack(entry)} aria-label={`Mainkan lintasan kustom ${entry.name}`}>
                      Main
                    </button>
                  )}
                  {onEditCustomTrack && (
                    <button className="btn btn-small" type="button" onClick={() => onEditCustomTrack(entry)} aria-label={`Edit lintasan kustom ${entry.name}`}>
                      Edit
                    </button>
                  )}
                  {onDeleteCustomTrack && (
                    <button className="btn btn-small" type="button" onClick={() => onDeleteCustomTrack(entry)} aria-label={`Hapus lintasan kustom ${entry.name}`}>
                      Hapus
                    </button>
                  )}
                </div>
              ))}
              {onOpenEditor && (
                <button className="btn btn-quiet" type="button" onClick={onOpenEditor}>
                  Buat lintasan kustom baru
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

