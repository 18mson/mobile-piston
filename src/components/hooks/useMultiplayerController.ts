'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameEngine } from '../../game/engine';
import type { ConnectionStatus } from '../../game/net/client';
import { PeerNetClient } from '../../game/net/peerClient';
import {
  listPublicRooms,
  publishPublicRoom,
  removePublicRoom,
  removePublicRoomKeepalive,
  type PublicRoomInfo,
} from '../../game/net/roomDirectory';
import { getTrack } from '../../game/track/tracks';
import { worldEventHashMatches } from '../../game/world/eventRegistry';
import type {
  RaceResults,
  RaceSnapshot,
  RoomStatePacket,
  SaveData,
  SavedCameraMode,
  TrackId,
} from '../../game/types';
import { loadOrCreateGuestName } from '../GameAppHelpers';
import type { NetDebugStatsView } from '../OnlineRaceOverlays';

export function useMultiplayerController({
  screen,
  engineRef,
  canvasRef,
  saveRef,
  authUserIdRef,
  hasCustomNameRef,
  playerName,
  setPlayerName,
  isTouch,
  enterFullscreenLandscape,
  setScreen,
  setSnapshot,
  setResults,
  setControlsOpen,
  setShowHint,
  hintTimer,
  setCameraMode,
}: {
  screen: string;
  engineRef: React.RefObject<GameEngine | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  saveRef: React.RefObject<SaveData>;
  authUserIdRef: React.RefObject<string | null>;
  hasCustomNameRef: React.RefObject<boolean>;
  playerName: string;
  setPlayerName: (name: string) => void;
  isTouch: boolean;
  enterFullscreenLandscape: () => Promise<void>;
  setScreen: (screen: 'title' | 'multiplayer' | 'online-racing') => void;
  setSnapshot: (snap: RaceSnapshot | null) => void;
  setResults: (res: RaceResults | null) => void;
  setControlsOpen: (open: boolean) => void;
  setShowHint: (show: boolean) => void;
  hintTimer: React.RefObject<number | null>;
  setCameraMode: (mode: SavedCameraMode) => void;
}) {
  const netClientRef = useRef<PeerNetClient | null>(null);
  const [netStatus, setNetStatus] = useState<ConnectionStatus>('disconnected');
  const [netPlayerId, setNetPlayerId] = useState<string | null>(null);
  const [netPingMs, setNetPingMs] = useState<number | null>(null);
  const [roomState, setRoomState] = useState<RoomStatePacket | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomInfo[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const hostedRoomCodeRef = useRef<string | null>(null);
  const [mpError, setMpError] = useState('');
  const [onlineTrackId, setOnlineTrackId] = useState<TrackId>('lereng-kopi');
  const onlineTrackIdRef = useRef<TrackId>('lereng-kopi');
  const [isOnlineResult, setIsOnlineResult] = useState(false);
  const isOnlineResultRef = useRef(false);
  const [isSpectating, setIsSpectating] = useState(false);
  const isSpectatingRef = useRef(false);
  const [spectateLabel, setSpectateLabel] = useState('');
  const [initialJoinCode, setInitialJoinCode] = useState('');
  const [netDebugEnabled, setNetDebugEnabled] = useState(false);
  const [netDebugStats, setNetDebugStats] = useState<NetDebugStatsView | null>(null);

  useEffect(() => {
    onlineTrackIdRef.current = onlineTrackId;
  }, [onlineTrackId]);

  useEffect(() => {
    isOnlineResultRef.current = isOnlineResult;
  }, [isOnlineResult]);

  const cleanupHostedRoomKeepalive = useCallback(() => {
    if (hostedRoomCodeRef.current) {
      removePublicRoomKeepalive(hostedRoomCodeRef.current);
      hostedRoomCodeRef.current = null;
    }
    netClientRef.current?.disconnect();
  }, []);

  const cleanupHostedRoom = useCallback(() => {
    if (hostedRoomCodeRef.current) {
      void removePublicRoom(hostedRoomCodeRef.current);
      hostedRoomCodeRef.current = null;
    }
  }, []);

  const clearOnlineRaceFlags = useCallback(() => {
    setIsOnlineResult(false);
    isOnlineResultRef.current = false;
    isSpectatingRef.current = false;
    setIsSpectating(false);
    setSpectateLabel('');
  }, []);

  const returnToLobby = useCallback(() => {
    engineRef.current?.quitToTitle();
    setScreen('multiplayer');
    setSnapshot(null);
    setResults(null);
    setIsOnlineResult(false);
    isOnlineResultRef.current = false;
    isSpectatingRef.current = false;
    setIsSpectating(false);
    setSpectateLabel('');
    setShowHint(false);
  }, [engineRef, setResults, setScreen, setShowHint, setSnapshot]);

  const openMultiplayer = useCallback(() => {
    setMpError('');
    if (!authUserIdRef.current && !hasCustomNameRef.current) {
      setPlayerName(loadOrCreateGuestName());
    }
    setRoomState(null);
    setScreen('multiplayer');
    if (!netClientRef.current) {
      netClientRef.current = new PeerNetClient();
    }
    const client = netClientRef.current;
    client.setCallbacks({
      onStatusChange: (status) => setNetStatus(status),
      onWelcome: (id) => setNetPlayerId(id),
      onPing: (ping) => setNetPingMs(ping),
      onRoomState: (room) => {
        setRoomState(room);
        setOnlineTrackId(room.trackId);
        setMpError('');
      },
      onError: (message) => setMpError(message),
      onRaceStarted: (payload) => {
        const engine = engineRef.current;
        if (!engine) return;
        // W13 handshake: refuse desynced world-event builds outright.
        if (!worldEventHashMatches(payload.trackId, payload.worldHash)) {
          setMpError('Versi dunia event tidak cocok dengan host. Perbarui aplikasi lalu coba lagi.');
          return;
        }
        if (isTouch) void enterFullscreenLandscape();
        const savedCam = saveRef.current.cameraMode ?? 'top';
        const track = getTrack(payload.trackId);
        setOnlineTrackId(payload.trackId);
        setSnapshot(null);
        setResults(null);
        setControlsOpen(false);
        setShowHint(true);
        setCameraMode(savedCam);
        if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
        hintTimer.current = window.setTimeout(() => setShowHint(false), 6000);
        setScreen('online-racing');
        const spectating = Boolean(payload.isSpectator);
        isSpectatingRef.current = spectating;
        setIsSpectating(spectating);
        setSpectateLabel(payload.participants[0]?.name ?? '');
        engine.startOnlineRace(
          track,
          payload.participants.map((p) => ({
            id: p.id,
            label: p.name,
            carId: p.carId,
            colorIndex: p.colorIndex,
            number: p.number,
          })),
          client.playerId ?? payload.participants[0]?.id ?? 'player',
          client,
          savedCam,
          payload.totalLaps,
          spectating,
          payload.weather ? { mode: payload.weather, seed: payload.weatherSeed ?? 1 } : undefined,
        );
        window.requestAnimationFrame(() => canvasRef.current?.focus({ preventScroll: true }));
      },
      onSnapshot: (worldSnap) => {
        engineRef.current?.applyOnlineSnapshot(worldSnap);
      },
      onRaceFinished: (raceResults) => {
        setIsOnlineResult(true);
        const myId = client.playerId;
        const myRow = myId ? raceResults.results.find((r) => r.id === myId) : undefined;
        const personalizedResults: RaceResults = myRow
          ? {
              ...raceResults,
              results: raceResults.results.map((r) => ({ ...r, isPlayer: r.id === myId })),
              playerPosition: myRow.position,
              playerBestLapMs: myRow.bestLapMs,
              totalTimeMs: myRow.timeMs ?? raceResults.totalTimeMs,
            }
          : raceResults;
        engineRef.current?.finishOnlineRace(personalizedResults);
      },
    });
    client.connect();
  }, [
    authUserIdRef,
    canvasRef,
    engineRef,
    enterFullscreenLandscape,
    hasCustomNameRef,
    hintTimer,
    isTouch,
    saveRef,
    setCameraMode,
    setControlsOpen,
    setPlayerName,
    setResults,
    setScreen,
    setShowHint,
    setSnapshot,
  ]);

  const didInitJoinRef = useRef(false);
  useEffect(() => {
    if (didInitJoinRef.current || typeof window === 'undefined') return;
    didInitJoinRef.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get('netdebug') === '1') {
      setNetDebugEnabled(true);
    }
    const code = params.get('join')?.trim().toUpperCase();
    if (code && code.length >= 4) {
      setInitialJoinCode(code);
      openMultiplayer();
    }
  }, [openMultiplayer]);

  const refreshPublicRooms = useCallback(async () => {
    setRoomsLoading(true);
    try {
      const list = await listPublicRooms();
      setPublicRooms(list);
    } finally {
      setRoomsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (screen !== 'multiplayer' || roomState) return;
    void refreshPublicRooms();
    const timer = window.setInterval(() => {
      void refreshPublicRooms();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [screen, roomState, refreshPublicRooms]);

  useEffect(() => {
    if (!roomState || !netPlayerId || roomState.hostId !== netPlayerId) {
      return;
    }
    hostedRoomCodeRef.current = roomState.roomCode;
    const hostPlayer = roomState.players.find((p) => p.isHost) ?? roomState.players[0];
    const publish = () => {
      void publishPublicRoom({
        roomCode: roomState.roomCode,
        hostName: hostPlayer?.name ?? playerName,
        trackId: roomState.trackId,
        totalLaps: roomState.totalLaps ?? 3,
        playerCount: roomState.players.length,
        maxPlayers: 8,
        status: roomState.status,
      });
    };
    publish();
    const heartbeat = window.setInterval(publish, 5_000);
    return () => window.clearInterval(heartbeat);
  }, [roomState, netPlayerId, playerName]);

  useEffect(() => {
    if (!netDebugEnabled || screen !== 'online-racing') {
      setNetDebugStats(null);
      return;
    }
    const timer = window.setInterval(() => {
      setNetDebugStats(engineRef.current?.getNetDebugStats() ?? null);
    }, 150);
    return () => window.clearInterval(timer);
  }, [engineRef, netDebugEnabled, screen]);

  const disconnectFromLobby = useCallback(() => {
    if (hostedRoomCodeRef.current) {
      void removePublicRoom(hostedRoomCodeRef.current);
      hostedRoomCodeRef.current = null;
    }
    netClientRef.current?.disconnect();
    setRoomState(null);
    setMpError('');
    setInitialJoinCode('');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('join')) {
        url.searchParams.delete('join');
        window.history.replaceState({}, '', url.toString());
      }
    }
  }, []);

  return {
    netClientRef,
    netStatus,
    netPlayerId,
    netPingMs,
    roomState,
    publicRooms,
    roomsLoading,
    mpError,
    onlineTrackId,
    onlineTrackIdRef,
    isOnlineResult,
    isOnlineResultRef,
    isSpectating,
    isSpectatingRef,
    spectateLabel,
    setSpectateLabel,
    initialJoinCode,
    netDebugEnabled,
    netDebugStats,
    openMultiplayer,
    refreshPublicRooms,
    returnToLobby,
    clearOnlineRaceFlags,
    cleanupHostedRoom,
    cleanupHostedRoomKeepalive,
    disconnectFromLobby,
  };
}
