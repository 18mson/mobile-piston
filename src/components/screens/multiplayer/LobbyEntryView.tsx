'use client';

import type { PublicRoomInfo } from '../../../game/net/roomDirectory';
import { getTrack } from '../../../game/track/tracks';
import type { CarColorOption, CarId, CarSpec } from '../../../game/types';
import CarThumb from '../../CarThumb';
import ColorSwatchPicker from '../../ColorSwatchPicker';
import LobbyCarPills from './LobbyCarPills';

export default function LobbyEntryView({
  playerName,
  previewCar,
  orderedCars,
  selectedCarId,
  selectedColorIndex,
  activeColorOptions,
  isConnected,
  joinCode,
  publicRooms,
  roomsLoading,
  carLockLevel,
  onChangeName,
  onSelectCar,
  onSelectColor,
  onJoinCodeChange,
  onCreateRoom,
  onJoinRoom,
  onRefreshRooms,
}: {
  playerName: string;
  previewCar: CarSpec;
  orderedCars: CarId[];
  selectedCarId: CarId;
  selectedColorIndex: number;
  activeColorOptions: readonly CarColorOption[];
  isConnected: boolean;
  joinCode: string;
  publicRooms: PublicRoomInfo[];
  roomsLoading: boolean;
  carLockLevel?: (carId: CarId) => number | null;
  onChangeName: (name: string) => void;
  onSelectCar: (carId: CarId) => void;
  onSelectColor: (colorIndex: number) => void;
  onJoinCodeChange: (code: string) => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onRefreshRooms?: () => void;
}) {
  return (
    <div className="mp-entry-grid">
      <div className="panel mp-card">
        <span className="label">Identitas & Mobil</span>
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
            <div className="mp-car-pills">
              <LobbyCarPills
                orderedCars={orderedCars}
                selectedCarId={selectedCarId}
                carLockLevel={carLockLevel}
                onSelectCar={onSelectCar}
              />
            </div>
            <ColorSwatchPicker
              options={activeColorOptions}
              activeIndex={selectedColorIndex}
              onSelect={onSelectColor}
            />
          </div>
        </div>
      </div>

      <div className="panel mp-card">
        <span className="label">Buat atau gabung race room</span>
        <button
          className="btn btn-primary"
          type="button"
          disabled={!isConnected}
          onClick={onCreateRoom}
        >
          Buat race room
        </button>

        <div className="mp-divider">atau gabung dengan kode</div>

        <div className="mp-join-row">
          <input
            type="text"
            maxLength={6}
            value={joinCode}
            onChange={(e) => onJoinCodeChange(e.target.value)}
            placeholder="KODE (mis. A7K2P)"
          />
          <button
            className="btn"
            type="button"
            disabled={!isConnected || joinCode.trim().length < 4}
            onClick={() => onJoinRoom(joinCode)}
          >
            Gabung
          </button>
        </div>
        <p className="detail-note">Sisa slot dari total 8 mobil otomatis diisi oleh Bot AI.</p>
      </div>

      <div className="panel mp-card mp-public-rooms">
        <div className="mp-public-header">
            <span className="label">Race room aktif ({publicRooms.length})</span>
          {onRefreshRooms && (
            <button className="btn btn-small btn-quiet" type="button" onClick={onRefreshRooms} disabled={roomsLoading}>
              {roomsLoading ? 'Memuat...' : 'Muat ulang'}
            </button>
          )}
        </div>
        {publicRooms.length === 0 ? (
          <p className="detail-note">Belum ada room publik aktif. Buat room baru atau masukkan kode di atas.</p>
        ) : (
          <ul className="mp-room-list">
            {publicRooms.map((item) => {
              const isRacing = item.status !== 'lobby';
              const isFull = !isRacing && item.playerCount >= item.maxPlayers;
              return (
                <li key={item.roomCode} className="mp-room-list-item">
                  <div className="mp-room-list-info">
                    <strong>
                      {item.roomCode} · {item.hostName}{' '}
                      <span className="mp-room-status-tag" data-live={isRacing}>
                        {isRacing ? 'Sedang Balapan' : 'Lobby'}
                      </span>
                    </strong>
                    <small>
                       {getTrack(item.trackId).name} · {getTrack(item.trackId).sprint ? 'sprint' : `${item.totalLaps} lap`} · {item.playerCount}/{item.maxPlayers} pembalap
                    </small>
                  </div>
                  <button
                    className={`btn btn-small ${isRacing ? '' : 'btn-primary'}`}
                    type="button"
                    disabled={!isConnected || isFull}
                    onClick={() => onJoinRoom(item.roomCode)}
                  >
                    {isRacing ? 'Tonton' : isFull ? 'Penuh' : 'Gabung'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
