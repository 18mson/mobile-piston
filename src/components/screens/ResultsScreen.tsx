'use client';

import type { RaceResults } from '../../game/types';
import { formatTime } from '../../game/utils';
import type { XpReport } from '../../game/progression';
import XpSummary from '../XpSummary';
import type { CourseSector } from '../../game/course/courseTypes';

export default function ResultsScreen({
  results,
  trackName,
  onRestart,
  onGarage,
  onMenu,
  onReturnToLobby,
  xpReport = null,
  tourStars = null,
  courseSectors = [],
  sectorTimesMs = [],
}: {
  results: RaceResults;
  xpReport?: XpReport | null;
  tourStars?: number | null;
  courseSectors?: CourseSector[];
  sectorTimesMs?: number[];
  trackName: string;
  onRestart: () => void;
  onGarage: () => void;
  onMenu: () => void;
  onReturnToLobby?: () => void;
}) {
  // sprint tracks (point to point) are a single run: no laps, so no "best lap"
  const sprint = results.totalLaps === 1;
  return (
    <section className="screen results-screen" data-menu-scope="active" aria-labelledby="results-heading">
      <div className="results-panel panel">
        <div className="results-heading">
          <div>
            <p className="eyebrow">
              {trackName} / {sprint ? 'sprint' : `${results.totalLaps ?? 3} putaran`}
            </p>
            <h2 id="results-heading">Hasil sprint</h2>
          </div>
          <div className="finish-plate" aria-label={`Kamu finis di posisi ${results.playerPosition}`}>
            <span className="label">Posisi kamu</span>
            <strong>P{results.playerPosition}</strong>
          </div>
        </div>

        <div className="race-summary" role="group" aria-label="Ringkasan balapan">
          <div>
            <span className="label">Waktu total</span>
            <strong>{formatTime(results.totalTimeMs)}</strong>
          </div>
          {tourStars != null && (
            <div>
              <span className="label">Bintang tour</span>
              <strong>{'★'.repeat(tourStars)}{'☆'.repeat(Math.max(0, 3 - tourStars))}</strong>
            </div>
          )}
          {!sprint && (
            <div>
              <span className="label">Lap terbaik</span>
              <strong>{formatTime(results.playerBestLapMs)}</strong>
            </div>
          )}
          <div>
                <span className="label">{sprint ? 'Rekor sprint sebelumnya' : 'Rekor putaran sebelumnya'}</span>
              <strong>{results.previousBestLapMs == null ? 'Belum ada' : formatTime(results.previousBestLapMs)}</strong>
          </div>
        </div>

        {courseSectors.length > 0 && (
          <div className="race-summary" role="group" aria-label="Sektor Crownline Mountain">
            {courseSectors.map((sector, index) => (
              <div key={sector.id}>
                <span className="label">{sector.name}</span>
                <strong>{sectorTimesMs[index] != null ? formatTime(sectorTimesMs[index]) : `${sector.minElevation}-${sector.maxElevation}m`}</strong>
              </div>
            ))}
          </div>
        )}

        {results.isNewRecord && (
          <p className="record-note" role="status">
            {sprint ? 'Rekor waktu baru tersimpan di perangkat ini.' : 'Rekor putaran baru tersimpan di perangkat ini.'}
          </p>
        )}

        {xpReport && xpReport.award.total > 0 && <XpSummary report={xpReport} />}

        <div className="results-table-wrap">
          <table className="results-table">
            <caption className="sr-only">Urutan finis Summit Sprint di {trackName}</caption>
            <thead>
              <tr>
                <th scope="col">Pos</th>
                <th scope="col">Pembalap</th>
                <th scope="col">Waktu</th>
                {!sprint && <th scope="col">Lap terbaik</th>}
              </tr>
            </thead>
            <tbody>
              {results.results.map((result) => (
                <tr key={result.id} data-player={result.isPlayer}>
                  <td>{result.position}</td>
                  <th scope="row">
                    {result.label}
                    {result.isPlayer && <span className="you-tag">Kamu</span>}
                  </th>
                  <td>{result.timeMs == null ? 'Belum finis' : formatTime(result.timeMs)}</td>
                  {!sprint && <td>{formatTime(result.bestLapMs)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="results-actions">
        {onReturnToLobby ? (
          <button className="btn btn-primary" type="button" onClick={onReturnToLobby} data-nav>
            Kembali ke Lobby
          </button>
        ) : (
          <>
            <button className="btn btn-primary" type="button" onClick={onRestart} data-nav>
              Balap lagi
            </button>
            <button className="btn" type="button" onClick={onGarage} data-nav>
              Ganti mobil
            </button>
          </>
        )}
        <button className="btn btn-quiet" type="button" onClick={onMenu} data-nav data-gamepad-back>
          Menu utama
        </button>
      </div>
    </section>
  );
}
