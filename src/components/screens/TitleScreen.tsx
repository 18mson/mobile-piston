'use client';

import ProgressBadge from '../ProgressBadge';

export default function TitleScreen({
   onStart,
   onMountain,
  onGarage,
  garageUnlocked = false,
  xp = 0,
}: {
  xp?: number;
  onStart: () => void;
  onMountain: () => void;
  onGarage?: () => void;
  garageUnlocked?: boolean;
  onControls?: () => void;
}) {
  return (
    <section className="screen title-screen" data-menu-scope="active" aria-labelledby="main-menu-heading">
      <h2 id="main-menu-heading" className="sr-only">
         Menu utama Voxel Race
      </h2>

      <div className="title-panel">
        <div className="title-copy">
          <div className="wordmark-wrap">
            <p className="wordmark" aria-hidden="true">
               <span className="wordmark-kicker">Voxel</span>
               <span className="wordmark-title">Race</span>
            </p>
            <span className="wordmark-emblem" aria-hidden="true">▲</span>
          </div>
        </div>

        <div className="title-bottom-row">
          <ProgressBadge xp={xp} />

          <div className="title-cta-stack">
            <div className="title-actions">
               <button className="btn btn-primary" type="button" onClick={onStart} data-nav>
                 Mulai Summit Sprint
               </button>
              <button className="btn btn-cyan" type="button" onClick={onMountain} data-nav>
                Lihat rute gunung
              </button>
              <button
                className="btn btn-cyan"
                type="button"
                disabled={!garageUnlocked}
                onClick={onGarage}
                aria-label={garageUnlocked ? 'Garasi kustomisasi mobil' : 'Garasi terkunci, capai Level 3'}
                title={garageUnlocked ? 'Kustomisasi jendela dan velg mobil' : 'Terbuka di Level 3'}
                data-nav
              >
                {garageUnlocked ? 'Garasi' : 'Garasi · Level 3'}
              </button>
            </div>
            <div className="title-notes">
               <p>Tekan Esc untuk kembali ke menu dari lintasan.</p>
              <p className="portrait-note">Putar perangkat ke lanskap untuk course yang lebih lebar.</p>
            </div>
          </div>
        </div>
      </div>

    </section>
  );
}
