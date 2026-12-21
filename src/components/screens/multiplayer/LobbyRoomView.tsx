'use client';

import type { RefObject } from 'react';
import { CARS, getCarPalette } from '../../../game/data/cars';
import { TRACK_ORDER, getTrack } from '../../../game/track/tracks';
import { alpineEventTrackIds } from '../../../game/world/eventRegistry';
import { WEATHER_LABELS, WEATHER_MODES } from '../../../game/weather';
import { ALPINE_CROSSROADS_ID, type CarColorOption, type CarId, type CarSpec, type LapCount, type RoomStatePacket, type TrackId, type WeatherMode } from '../../../game/types';
import CarThumb from '../../CarThumb';
import ColorSwatchPicker from '../../ColorSwatchPicker';
import StatBars from '../../StatBars';
import TrackPreview from '../../TrackPreview';
import LobbyCarPills from './LobbyCarPills';

const LAP_OPTIONS: LapCount[] = [3, 4, 5];

export default function LobbyRoomView({
  room,
  playerId,
  isHost,
  meReady,
  playerName,
  previewCar,
  orderedCars,
  selectedCarId,
  selectedColorIndex,
  activeColorOptions,
  roomWeather,
  roomLaps,
  copiedCode,
  copiedLink,
  qrUrl,
  carScrollRef,
  canScrollLeft,
  canScrollRight,
  carLockLevel,
  onCopyCode,
  onCopyLink,
  onChangeName,
  onSelectCar,
  onSelectColor,
  onScrollCars,
  onSyncCarScroll,
  onSelectTrack,
  onSelectWeather,
  onSelectLaps,
  onToggleReady,
  onStartRace,
}: {
  room: RoomStatePacket;
  playerId: string | null;
  isHost: boolean;
  meReady: boolean;
  playerName: string;
  previewCar: CarSpec;
  orderedCars: CarId[];
  selectedCarId: CarId;
  selectedColorIndex: number;
  activeColorOptions: readonly CarColorOption[];
  roomWeather: WeatherMode;
  roomLaps: LapCount;
  copiedCode: boolean;
  copiedLink: boolean;
  qrUrl: string | null;
  carScrollRef: RefObject<HTMLDivElement | null>;
  canScrollLeft: boolean;
  canScrollRight: boolean;
  carLockLevel?: (carId: CarId) => number | null;
  onCopyCode: () => void;
  onCopyLink: () => void;
  onChangeName: (name: string) => void;
  onSelectCar: (carId: CarId) => void;
  onSelectColor: (colorIndex: number) => void;
  onScrollCars: (dir: -1 | 1) => void;
  onSyncCarScroll: () => void;
  onSelectTrack: (trackId: TrackId) => void;
  onSelectWeather?: (weather: WeatherMode) => void;
  onSelectLaps?: (laps: LapCount) => void;
  onToggleReady: () => void;
  onStartRace: () => void;
}) {
  const allGuestsReady = room.players.filter((p) => !p.isHost).every((p) => p.ready);

  return (
    <div className="mp-room-grid">
      <div className="panel mp-card">
        <div className="mp-code-bar">
          <div>
            <span className="label">Kode Room</span>
            <strong className="mp-room-code">{room.roomCode}</strong>
            <div className="mp-copy-actions">
              <button className="btn btn-small" type="button" onClick={onCopyCode}>
                {copiedCode ? 'Kode Tersalin!' : 'Salin Kode'}
              </button>
              <button className="btn btn-small" type="button" onClick={onCopyLink}>
                {copiedLink ? 'Link Tersalin!' : 'Salin Link'}
              </button>
            </div>
          </div>
          {qrUrl && (
            <div className="mp-qr-box">
              <img
                className="mp-qr"
                src={qrUrl}
                width={96}
                height={96}
                alt={`QR Code undangan room ${room.roomCode}`}
              />
              <small>Scan untuk gabung</small>
            </div>
          )}
        </div>

        <span className="label">Pembalap ({room.players.length}/8 Manusia)</span>
        <ul className="mp-player-list">
          {Array.from({ length: 8 }).map((_, slotIdx) => {
            const p = room.players[slotIdx];
            if (!p) {
              return (
                <li key={`bot-${slotIdx}`} className="mp-player-row mp-slot-bot">
                  <span>Slot #{slotIdx + 1}</span>
                  <small>Bot AI (otomatis)</small>
                </li>
              );
            }
            const palette = getCarPalette(p.carId, p.colorIndex);
            return (
              <li key={p.id} className="mp-player-row" data-me={p.id === playerId}>
                <span className="mp-player-ident">
                  <span className="mp-dot" style={{ background: palette.body }} />
                  <strong>{p.name}</strong>
                  {p.isHost && <small className="mp-badge">HOST</small>}
                </span>
                <span className="mp-player-meta">
                  <span>{CARS[p.carId].name}</span>
                  <small className="mp-ready-tag" data-ready={p.ready}>
                    {p.ready ? 'SIAP' : 'BELUM'}
                  </small>
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="panel mp-card">
        <span className="label">Pengaturan Mobil & Lintasan</span>
        <label className="mp-field">
          <span>Nama pembalap</span>
          <input
            type="text"
            maxLength={16}
            value={playerName}
            onChange={(e) => onChangeName(e.target.value)}
            placeholder="Pembalap"
          />
        </label>
        <div className="mp-car-mini">
          <CarThumb car={previewCar} scale={3} />
          <div className="mp-car-pickers">
            <div className="mp-car-stats" aria-label={`Statistik ${previewCar.name}`}>
              <StatBars car={previewCar} compact />
            </div>
            <ColorSwatchPicker
              options={activeColorOptions}
              activeIndex={selectedColorIndex}
              onSelect={onSelectColor}
            />
          </div>
        </div>
        <div className="mp-car-carousel">
          <button
            type="button"
            className="btn btn-small mp-car-arrow"
            aria-label="Geser pilihan mobil ke kiri"
            disabled={!canScrollLeft}
            onClick={() => onScrollCars(-1)}
          >
            <span aria-hidden="true">&#9664;</span>
          </button>
          <div
            ref={carScrollRef}
            className="mp-car-pills mp-car-scroll"
            onScroll={onSyncCarScroll}
          >
            <LobbyCarPills
              orderedCars={orderedCars}
              selectedCarId={selectedCarId}
              carLockLevel={carLockLevel}
              onSelectCar={onSelectCar}
            />
          </div>
          <button
            type="button"
            className="btn btn-small mp-car-arrow"
            aria-label="Geser pilihan mobil ke kanan"
            disabled={!canScrollRight}
            onClick={() => onScrollCars(1)}
          >
            <span aria-hidden="true">&#9654;</span>
          </button>
        </div>

        <span className="label">Lintasan {isHost ? '(Host)' : '(Dipilih Host)'}</span>
        <div className="mp-car-mini">
          <TrackPreview track={getTrack(room.trackId)} />
          <div className="mp-car-pills">
            {[...TRACK_ORDER.filter((tid) => tid !== ALPINE_CROSSROADS_ID), ...alpineEventTrackIds()].map((tid) => (
              <button
                key={tid}
                type="button"
                className="btn btn-small"
                disabled={!isHost}
                data-active={room.trackId === tid}
                onClick={() => onSelectTrack(tid)}
              >
                {getTrack(tid).name}
              </button>
            ))}
          </div>
        </div>

        <div className="mp-race-options">
          <div className="mp-race-opt-group">
            <span className="label">Cuaca {isHost ? '(Host)' : '(Dipilih Host)'}</span>
            <div className="lap-pills mp-weather-pills" role="group" aria-label="Pilihan cuaca lintasan">
              {WEATHER_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="btn btn-small lap-pill"
                  disabled={!isHost}
                  data-active={roomWeather === mode}
                  aria-pressed={roomWeather === mode}
                  title={WEATHER_LABELS[mode].blurb}
                  onClick={() => onSelectWeather?.(mode)}
                >
                  {WEATHER_LABELS[mode].name}
                </button>
              ))}
            </div>
          </div>

          {!getTrack(room.trackId).sprint && (
            <div className="mp-race-opt-group">
              <span className="label">Putaran {isHost ? '(Host)' : '(Dipilih Host)'}</span>
              <div className="lap-pills" role="group" aria-label="Jumlah putaran">
                {LAP_OPTIONS.map((laps) => (
                  <button
                    key={laps}
                    type="button"
                    className="btn btn-small lap-pill"
                    disabled={!isHost}
                    data-active={roomLaps === laps}
                    aria-pressed={roomLaps === laps}
                    aria-label={`${laps} Putaran`}
                    onClick={() => onSelectLaps?.(laps)}
                  >
                    {laps}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="mp-room-actions">
          {isHost ? (
            <button
              className="btn btn-primary"
              type="button"
              disabled={!allGuestsReady}
              onClick={onStartRace}
            >
              {allGuestsReady ? 'Mulai Balapan' : 'Menunggu pemain lain siap...'}
            </button>
          ) : (
            <button className="btn btn-primary" type="button" onClick={onToggleReady}>
              {meReady ? 'Batal Siap' : 'Siap Balapan'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
