'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { CARS, CAR_COLORS, CAR_ORDER, getCarPalette } from '../../game/data/cars';
import type { ConnectionStatus } from '../../game/net/client';
import type { PublicRoomInfo } from '../../game/net/roomDirectory';
import type { CarId, LapCount, RoomStatePacket, TrackId, WeatherMode } from '../../game/types';
import LobbyEntryView from './multiplayer/LobbyEntryView';
import LobbyRoomView from './multiplayer/LobbyRoomView';

export default function MultiplayerLobbyScreen({
  status,
  playerId,
  pingMs,
  room,
  error,
  playerName,
  selectedCarId,
  selectedColorIndex,
  selectedTrackId,
  initialJoinCode = '',
  publicRooms = [],
  roomsLoading = false,
  onRefreshRooms,
  onChangeName,
  onSelectCar,
  carLockLevel,
  onSelectColor,
  onSelectTrack,
  onSelectLaps,
  onSelectWeather,
  onCreateRoom,
  onJoinRoom,
  onToggleReady,
  onStartRace,
  onLeaveRoom,
  onBack,
}: {
  status: ConnectionStatus;
  playerId: string | null;
  pingMs: number | null;
  room: RoomStatePacket | null;
  error: string;
  playerName: string;
  selectedCarId: CarId;
  selectedColorIndex: number;
  selectedTrackId: TrackId;
  initialJoinCode?: string;
  publicRooms?: PublicRoomInfo[];
  roomsLoading?: boolean;
  onRefreshRooms?: () => void;
  onChangeName: (name: string) => void;
  onSelectCar: (carId: CarId) => void;
  carLockLevel?: (carId: CarId) => number | null;
  onSelectColor: (colorIndex: number) => void;
  onSelectTrack: (trackId: TrackId) => void;
  onSelectLaps?: (laps: LapCount) => void;
  onSelectWeather?: (weather: WeatherMode) => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onToggleReady: () => void;
  onStartRace: () => void;
  onLeaveRoom: () => void;
  onBack: () => void;
}) {
  const [joinCode, setJoinCode] = useState(initialJoinCode);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  useEffect(() => {
    if (initialJoinCode) {
      setJoinCode(initialJoinCode.toUpperCase());
    }
  }, [initialJoinCode]);

  const inviteLink =
    room && typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?join=${room.roomCode}`
      : '';

  useEffect(() => {
    if (!inviteLink) {
      setQrUrl(null);
      return;
    }
    let active = true;
    QRCode.toDataURL(inviteLink, {
      width: 120,
      margin: 1,
      color: { dark: '#0c1820', light: '#f5ebd2' },
    })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {
        if (active) setQrUrl(null);
      });
    return () => {
      active = false;
    };
  }, [inviteLink]);

  const isConnected = status === 'connected';
  const me = room?.players.find((p) => p.id === playerId) ?? null;
  const isHost = Boolean(room && playerId && room.hostId === playerId);
  const activeColorOptions = CAR_COLORS[selectedCarId];
  const orderedCars = [...CAR_ORDER].sort((a, b) => {
    const la = carLockLevel?.(a) ?? 0;
    const lb = carLockLevel?.(b) ?? 0;
    if (la === lb) return 0;
    if (la === 0) return -1;
    if (lb === 0) return 1;
    return la - lb;
  });
  const roomLaps = room?.totalLaps ?? 3;
  const roomWeather = room?.weather ?? 'clear';
  const previewCar = {
    ...CARS[selectedCarId],
    palette: getCarPalette(selectedCarId, selectedColorIndex),
  };

  const carScrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncCarScroll = useCallback(() => {
    const el = carScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    syncCarScroll();
    const el = carScrollRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncCarScroll) : null;
    ro?.observe(el);
    window.addEventListener('resize', syncCarScroll);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncCarScroll);
    };
  }, [syncCarScroll, room]);

  const scrollCars = (dir: -1 | 1) => {
    const el = carScrollRef.current;
    if (!el) return;
    const step = Math.max(150, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  const handleCopyCode = () => {
    if (!room) return;
    navigator.clipboard
      ?.writeText(room.roomCode)
      .then(() => {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1800);
      })
      .catch(() => {});
  };

  const handleCopyLink = () => {
    if (!inviteLink) return;
    navigator.clipboard
      ?.writeText(inviteLink)
      .then(() => {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 1800);
      })
      .catch(() => {});
  };

  const statusText =
    status === 'connected'
      ? isHost
        ? 'Host P2P Aktif'
        : `Terhubung${pingMs != null ? ` (${pingMs} ms)` : ''}`
      : status === 'connecting'
        ? 'Menghubungkan P2P...'
        : 'Siap terhubung';

  return (
    <section className="screen garage-screen" data-menu-scope="active" aria-labelledby="mp-heading">
      <div className="garage-panel">
        <div className="screen-heading-row">
          <button
            className="btn btn-quiet"
            type="button"
            onClick={room ? onLeaveRoom : onBack}
            data-nav
            data-gamepad-back
          >
            {room ? 'Keluar room' : 'Kembali'}
          </button>
          <div>
            <p className="eyebrow">Multiplayer Online (6 Mobil)</p>
            <h2 id="mp-heading">{room ? `Room ${room.roomCode}` : 'Lobby Multiplayer'}</h2>
          </div>
          <span className="mp-status-pill" data-status={status}>
            {statusText}
          </span>
        </div>

        {error && (
          <p className="mp-error" role="alert">
            {error}
          </p>
        )}

        {!room ? (
          <LobbyEntryView
            playerName={playerName}
            previewCar={previewCar}
            orderedCars={orderedCars}
            selectedCarId={selectedCarId}
            selectedColorIndex={selectedColorIndex}
            activeColorOptions={activeColorOptions}
            isConnected={isConnected}
            joinCode={joinCode}
            publicRooms={publicRooms}
            roomsLoading={roomsLoading}
            carLockLevel={carLockLevel}
            onChangeName={onChangeName}
            onSelectCar={onSelectCar}
            onSelectColor={onSelectColor}
            onJoinCodeChange={(raw) => {
              const nextCode = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
              setJoinCode(nextCode);
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                if (nextCode.length >= 4) {
                  url.searchParams.set('join', nextCode);
                } else {
                  url.searchParams.delete('join');
                }
                window.history.replaceState({}, '', url.toString());
              }
            }}
            onCreateRoom={onCreateRoom}
            onJoinRoom={onJoinRoom}
            onRefreshRooms={onRefreshRooms}
          />
        ) : (
          <LobbyRoomView
            room={room}
            playerId={playerId}
            isHost={isHost}
            meReady={Boolean(me?.ready)}
            playerName={playerName}
            previewCar={previewCar}
            orderedCars={orderedCars}
            selectedCarId={selectedCarId}
            selectedColorIndex={selectedColorIndex}
            activeColorOptions={activeColorOptions}
            roomWeather={roomWeather}
            roomLaps={roomLaps}
            copiedCode={copiedCode}
            copiedLink={copiedLink}
            qrUrl={qrUrl}
            carScrollRef={carScrollRef}
            canScrollLeft={canScrollLeft}
            canScrollRight={canScrollRight}
            carLockLevel={carLockLevel}
            onCopyCode={handleCopyCode}
            onCopyLink={handleCopyLink}
            onChangeName={onChangeName}
            onSelectCar={onSelectCar}
            onSelectColor={onSelectColor}
            onScrollCars={scrollCars}
            onSyncCarScroll={syncCarScroll}
            onSelectTrack={onSelectTrack}
            onSelectWeather={onSelectWeather}
            onSelectLaps={onSelectLaps}
            onToggleReady={onToggleReady}
            onStartRace={onStartRace}
          />
        )}
      </div>
    </section>
  );
}
