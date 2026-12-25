'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CARS, getCarPalette } from '../game/data/cars';
import { applyCosmetics } from '../game/data/cosmetics';
import { GameEngine } from '../game/engine';
import { applyCarUsage } from '../game/garage';
import {
  applyXp,
  computeRaceXp,
  isCarUnlocked,
  isGarageUnlocked,
  isTireUnlocked,
  type XpReport,
} from '../game/progression';
import { fetchTrackRecords, submitTrackRecord, type TrackRecordsMap } from '../game/records';
import {
  buildTrackDescriptorForCustom,
  decodeCustomTrackGrid,
  deleteCustomTrack,
  loadCustomTracks,
  recordCustomTrackTime,
  upsertCustomTrack,
  type CustomTrackEntry,
} from '../game/voxel/customTrack';
import { VoxelEditorController } from '../game/voxel/editorController';
import { warmCarPreviews } from '../game/render3d/preview';
import { loadSave } from '../game/save';
import { getTrack } from '../game/track/tracks';
import { getVoxelAscentRoute, VOXEL_ASCENT } from '../game/course/voxelAscent';
import { courseRouteToTrack } from '../game/course/courseTrackAdapter';
import { recordCourseCompletion } from '../game/course/courseProgression';
import type {
  CarId,
  RaceResults,
  RaceSnapshot,
  SaveData,
  TireId,
  Track,
  TrackId,
} from '../game/types';
import { formatTime } from '../game/utils';
import { randomWeatherSeed } from '../game/weather';
import AppTopBar from './AppTopBar';
import { loadOrCreateGuestName } from './GameAppHelpers';
import GameScreenLayer, { type AppScreen } from './GameScreenLayer';
import { useAuthAndCloudSave } from './hooks/useAuthAndCloudSave';
import { useGarageLoadout } from './hooks/useGarageLoadout';
import { useMultiplayerController } from './hooks/useMultiplayerController';
import AuthDialog from './screens/AuthDialog';
import ControlsDialog from './screens/ControlsDialog';
import { useGamepadMenu } from './useGamepadMenu';
import { useMenuNavigation } from './useMenuNavigation';

declare global {
  interface Window {
    __VOXEL_RACE__?: {
      finishRace: () => boolean;
      getMode: () => string;
      getDebugState: () => Record<string, number | string>;
    };
  }
}

export default function GameApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [screen, setScreen] = useState<AppScreen>('loading');
  const [selectedMountainRouteId, setSelectedMountainRouteId] = useState('main-ascent');
  const [activeCourseTrack, setActiveCourseTrack] = useState<Track | null>(null);
  const activeCourseRouteRef = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<RaceSnapshot | null>(null);
  const [results, setResults] = useState<RaceResults | null>(null);
  const [xpReport, setXpReport] = useState<XpReport | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [controlsOpen, setControlsOpen] = useState(false);
  const [bootProgress, setBootProgress] = useState<{ done: number; total: number } | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [trackRecords, setTrackRecords] = useState<TrackRecordsMap>({});
  const [isTouch, setIsTouch] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [playerName, setPlayerName] = useState('Pembalap');
  const playerNameRef = useRef('Pembalap');
  const hasCustomNameRef = useRef(false);
  const hintTimer = useRef<number | null>(null);
  const lapRef = useRef(0);
  const [customTracks, setCustomTracks] = useState<CustomTrackEntry[]>([]);
  const [editorController, setEditorController] = useState<VoxelEditorController | null>(null);
  const activeCustomIdRef = useRef<string | null>(null);
  const activeCustomTrackRef = useRef<Track | null>(null);

  useEffect(() => {
    setCustomTracks(loadCustomTracks());
  }, []);

  useEffect(() => {
    playerNameRef.current = playerName;
  }, [playerName]);

  const enterFullscreenLandscape = useCallback(async () => {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen may be unsupported on some mobile browsers
    }
    try {
      const orientation = window.screen?.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      // Orientation lock may not be permitted outside fullscreen
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    } else {
      await enterFullscreenLandscape();
    }
  }, [enterFullscreenLandscape]);

  const authUserIdProxyRef = useRef<string | null>(null);
  const saveProxyRef = useRef<SaveData>(null as unknown as SaveData);

  const mp = useMultiplayerController({
    screen,
    engineRef,
    canvasRef,
    saveRef: saveProxyRef,
    authUserIdRef: authUserIdProxyRef,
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
  });

  const handleAccountUsername = useCallback((username: string | null) => {
    if (username) {
      setPlayerName((prev) =>
        !hasCustomNameRef.current || prev === 'Pembalap' || !prev.trim() ? username : prev,
      );
    }
  }, []);

  const handleGuestFallback = useCallback(() => {
    hasCustomNameRef.current = false;
    setPlayerName(loadOrCreateGuestName());
  }, []);

  const {
    save,
    setSave,
    saveRef,
    commitSave,
    authUsername,
    authUsernameRef,
    authUserIdRef,
    storageWarning,
    handleLogout,
  } = useAuthAndCloudSave({
    engineRef,
    setAnnouncement,
    onAccountUsername: handleAccountUsername,
    onGuestFallback: handleGuestFallback,
    onPageHideExtra: mp.cleanupHostedRoomKeepalive,
    onDisposeExtra: mp.cleanupHostedRoom,
  });

  saveProxyRef.current = save;
  useEffect(() => {
    authUserIdProxyRef.current = authUserIdRef.current;
  });

  const garage = useGarageLoadout({
    engineRef,
    saveRef,
    commitSave,
    setAnnouncement,
    setScreen,
  });

  const selectedColorIndex = save.selectedColors?.[save.selectedCarId] ?? 0;
  const garageUnlocked = isGarageUnlocked(save);
  const selectedTrack = activeCustomTrackRef.current ?? getTrack('voxel-ascent');

  useEffect(() => {
    if (screen === 'title') {
      void fetchTrackRecords().then(setTrackRecords);
    }
  }, [screen]);

  useEffect(() => {
    const loaded = loadSave();
    setSave(loaded);
    saveRef.current = loaded;
    if (!authUserIdRef.current && !hasCustomNameRef.current) {
      setPlayerName(loadOrCreateGuestName());
    }
    const touchCapable =
      window.matchMedia('(pointer: coarse)').matches ||
      navigator.maxTouchPoints > 0 ||
      'ontouchstart' in window;
    setIsTouch(touchCapable);

    const canvas = canvasRef.current;
    if (!canvas) {
      setScreen('error');
      setErrorMessage('Kanvas game tidak ditemukan.');
      return;
    }

    let disposed = false;
    let engine: GameEngine | null = null;
    let finishTimer = 0;

    const unlockOnce = () => {
      void engine?.audioController.unlock();
    };

    const rafId = window.requestAnimationFrame(() => {
      if (disposed) return;
      try {
        engine = new GameEngine(
          canvas,
          {
            onReady: () => {
              if (disposed) return;
              const entries = Object.values(CARS).map((car) => ({ car, number: car.number ?? 1 }));
              setBootProgress({ done: 0, total: entries.length });
              void Promise.all([
                warmCarPreviews(entries, (done, total) => {
                  if (!disposed) setBootProgress({ done, total });
                }),
                typeof fetch !== 'undefined' ? fetch('/audio/bgm.mp3').catch(() => undefined) : Promise.resolve(),
              ]).then(() => {
                if (disposed) return;
                setBootProgress({ done: entries.length, total: entries.length });
                finishTimer = window.setTimeout(() => {
                  if (!disposed) setScreen('title');
                }, 100);
              });
            },
            onSnapshot: (next) => {
              setSnapshot(next);
              if (next.lap !== lapRef.current) {
                lapRef.current = next.lap;
                setAnnouncement(`Putaran ${next.lap} dari ${next.laps}.`);
              }
            },
            onFinished: (nextResults) => {
              setResults(nextResults);
              setScreen('results');
              setShowHint(false);
              const current = saveRef.current;
              const trackId: TrackId = 'voxel-ascent';
              const nextSave: SaveData = {
                ...current,
                bestLapMs: { ...current.bestLapMs },
              };
              if (nextResults.playerBestLapMs != null) {
                const prior = nextSave.bestLapMs[trackId];
                if (prior == null || nextResults.playerBestLapMs < prior) {
                  nextSave.bestLapMs[trackId] = nextResults.playerBestLapMs;
                }
              }
              // Spectators earn no XP or car usage.
              const award = mp.isSpectatingRef.current ? { rows: [], total: 0 } : computeRaceXp(nextResults);
              let finalSave = nextSave;
              if (activeCourseRouteRef.current && !mp.isSpectatingRef.current) {
                const route = getVoxelAscentRoute(activeCourseRouteRef.current);
                finalSave = {
                  ...finalSave,
                  courseProgression: recordCourseCompletion(
                    finalSave.courseProgression ?? { completedRoutes: [], bestTotalMs: {}, bestSectorMs: {} },
                    VOXEL_ASCENT,
                    route,
                    nextResults.totalTimeMs,
                    nextResults.sectorTimesMs,
                  ),
                };
              }
              let levelUpNote = '';
              const xpApplied = award.total > 0 ? applyXp(nextSave, award) : null;
              if (xpApplied) {
                finalSave = xpApplied.save;
                if (xpApplied.report.levelAfter > xpApplied.report.levelBefore) {
                  const names = xpApplied.report.unlocked.map((item) => item.label).join(', ');
                  levelUpNote = ` Naik ke level ${xpApplied.report.levelAfter}.${names ? ` Terbuka: ${names}.` : ''}`;
                }
              }
              const usageResult = mp.isSpectatingRef.current
                ? { save: finalSave, unlocked: null }
                : applyCarUsage(finalSave, nextResults);
              finalSave = usageResult.save;
              if (usageResult.unlocked) {
                const cName = CARS[usageResult.unlocked.carId].name;
                const cItems = usageResult.unlocked.items.map((item) => item.label).join(', ');
                levelUpNote += ` Terbuka untuk ${cName}: ${cItems}.`;
              }
              setXpReport(xpApplied ? { ...xpApplied.report, cosmeticUnlocks: usageResult.unlocked } : null);
              commitSave(finalSave);
              const isCustomRace = Boolean(activeCustomIdRef.current || activeCustomTrackRef.current);
              if (activeCustomIdRef.current && nextResults.playerBestLapMs != null) {
                const updated = recordCustomTrackTime(activeCustomIdRef.current, nextResults.playerBestLapMs);
                setCustomTracks(updated.entries);
              }
              const finishedPlayer = nextResults.results.find((r) => r.isPlayer);
              if (
                !isCustomRace &&
                !mp.isSpectatingRef.current &&
                finishedPlayer &&
                finishedPlayer.timeMs != null &&
                nextResults.playerBestLapMs != null &&
                nextResults.playerBestLapMs >= 1000
              ) {
                const recordTrackId = mp.isOnlineResultRef.current ? mp.onlineTrackIdRef.current : trackId;
                const recordName = authUsernameRef.current ? `@${authUsernameRef.current}` : playerNameRef.current;
                const recordColor = finalSave.selectedColors?.[finishedPlayer.carId] ?? 0;
                void submitTrackRecord({
                  trackId: recordTrackId,
                  playerName: recordName,
                  carId: finishedPlayer.carId,
                  colorIndex: recordColor,
                  bestLapMs: nextResults.playerBestLapMs,
                  totalTimeMs: nextResults.totalTimeMs,
                  laps: nextResults.totalLaps ?? 3,
                  userId: authUserIdRef.current,
                }).then(setTrackRecords);
              }
              setAnnouncement(
                `Finis di posisi ${nextResults.playerPosition}. Waktu total ${formatTime(nextResults.totalTimeMs)}.${levelUpNote}`,
              );
            },
            onPause: () => {
              setScreen((currentScreen) => (currentScreen === 'racing' ? 'paused' : currentScreen));
            },
            onExitExplore: () => {
              setScreen('title');
              setSnapshot(null);
              setShowHint(false);
            },
            onError: (message) => {
              setErrorMessage(message);
              setScreen('error');
            },
          },
          getTrack('voxel-ascent'),
        );
      } catch (error) {
        console.error('[GameApp] engine init failed:', error);
        setErrorMessage('WebGL tidak tersedia di browser ini. Aktifkan akselerasi grafis lalu muat ulang.');
        setScreen('error');
        return;
      }

      if (disposed) {
        engine.destroy();
        engine = null;
        return;
      }

      engineRef.current = engine;
      engine.setMuted(loaded.audioMuted);
      engine.setDrivingLineMode(loaded.drivingLineMode ?? 'off');
      engine.setTouchDevice(touchCapable);

      window.addEventListener('pointerdown', unlockOnce, { once: true });
      window.addEventListener('keydown', unlockOnce, { once: true });

      if (process.env.NODE_ENV !== 'production') {
        window.__VOXEL_RACE__ = {
          finishRace: () => engine!.debugFinishRace(),
          getMode: () => engine!.currentMode,
          getDebugState: () => engine!.debugState(),
        };
      }
    });

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      if (finishTimer) window.clearTimeout(finishTimer);
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
      if (process.env.NODE_ENV !== 'production') delete window.__VOXEL_RACE__;
      engine?.destroy();
      engineRef.current = null;
    };
  }, [authUserIdRef, authUsernameRef, commitSave, mp.isOnlineResultRef, mp.isSpectatingRef, mp.onlineTrackIdRef, saveRef, setSave]);

  useEffect(() => {
    const inMenu =
      screen === 'title' ||
      screen === 'garage' ||
      screen === 'customize-grid' ||
      screen === 'customize' ||
      screen === 'multiplayer';
    engineRef.current?.audioController.setMenuMusic(inMenu);
    const inGarageRoom = screen === 'garage' || screen === 'customize-grid' || screen === 'customize';
    if (inGarageRoom) {
      const currentSave = saveRef.current;
      const cId = currentSave.selectedCarId;
      const cIdx = currentSave.selectedColors?.[cId] ?? 0;
      const palette = applyCosmetics(
        getCarPalette(cId, cIdx),
        currentSave.cosmetics?.[cId],
        currentSave.accessories?.[cId],
      );
      engineRef.current?.enterGarage(cId, palette, CARS[cId].number ?? 1, 'overview');
    } else if (screen === 'title' || screen === 'multiplayer') {
      engineRef.current?.exitGarage();
    }
  }, [saveRef, screen]);

  useEffect(() => {
    if ((screen === 'customize' || screen === 'customize-grid') && !isGarageUnlocked(save)) {
      setScreen('title');
    }
  }, [screen, save]);

  useEffect(() => {
    return () => {
      if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      mp.netClientRef.current?.disconnect();
    };
  }, [mp.netClientRef]);

  const startExplore = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    activeCustomIdRef.current = null;
    activeCustomTrackRef.current = null;
    engine.setTrack(getTrack('voxel-ascent'));
    if (isTouch) void enterFullscreenLandscape();
    setSnapshot(null);
    setResults(null);
    mp.clearOnlineRaceFlags();
    setControlsOpen(false);
    setAnnouncement('Mode jelajah aktif. Kelilingi Crownline Mountain secara bebas.');
    setShowHint(true);
    if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setShowHint(false), 6000);
    setScreen('explore');
    engine.startExplore();
    window.requestAnimationFrame(() => canvasRef.current?.focus({ preventScroll: true }));
  }, [enterFullscreenLandscape, isTouch, mp, saveRef]);

  const openMountainBriefing = useCallback(() => {
    engineRef.current?.setCourse(VOXEL_ASCENT, getVoxelAscentRoute(selectedMountainRouteId));
    setScreen('mountain');
  }, [selectedMountainRouteId]);

  const startMountainRace = useCallback(
    (carId?: CarId) => {
      const engine = engineRef.current;
      if (!engine) return;
      activeCustomIdRef.current = null;
      activeCustomTrackRef.current = null;
      if (isTouch) void enterFullscreenLandscape();
      const requested =
        typeof carId === 'string' && carId in CARS ? (carId as CarId) : saveRef.current.selectedCarId;
      const id: CarId = isCarUnlocked(requested, saveRef.current) ? requested : 'mcqueen';
      const palette = applyCosmetics(
        getCarPalette(id, saveRef.current.selectedColors?.[id] ?? 0),
        saveRef.current.cosmetics?.[id],
        saveRef.current.accessories?.[id],
      );
      const tire = saveRef.current.selectedTire ?? 'standard';
      const route = getVoxelAscentRoute(selectedMountainRouteId);
      activeCourseRouteRef.current = route.id;
      setActiveCourseTrack(courseRouteToTrack(VOXEL_ASCENT, route));
      mp.clearOnlineRaceFlags();
      setControlsOpen(false);
      setSnapshot(null);
      setResults(null);
      setShowHint(true);
      lapRef.current = 0;
      if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
      hintTimer.current = window.setTimeout(() => setShowHint(false), 8000);
      engine.startCourseRace(VOXEL_ASCENT, route, id, palette, tire);
      setAnnouncement(`Summit Sprint dimulai melalui ${route.name}.`);
      setScreen('racing');
      window.requestAnimationFrame(() => canvasRef.current?.focus({ preventScroll: true }));
    },
    [enterFullscreenLandscape, isTouch, mp, saveRef, selectedMountainRouteId],
  );

  const startRace = useCallback(
    (carId?: CarId) => {
      startMountainRace(carId);
    },
    [startMountainRace],
  );

  const toggleMute = () => {
    const nextSave: SaveData = { ...saveRef.current, audioMuted: !saveRef.current.audioMuted };
    commitSave(nextSave);
    engineRef.current?.setMuted(nextSave.audioMuted);
    engineRef.current?.audioController.click();
  };

  const openNewEditor = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const ctrl = VoxelEditorController.createBlank();
    setEditorController(ctrl);
    engine.enterEditor(ctrl.track, ctrl.grid, ctrl.gates);
    setScreen('editor');
  }, []);

  const editCustomTrack = useCallback((entry: CustomTrackEntry) => {
    const engine = engineRef.current;
    if (!engine) return;
    const track = buildTrackDescriptorForCustom(entry);
    const grid = decodeCustomTrackGrid(entry);
    const ctrl = new VoxelEditorController(track, grid, entry.gates, {
      id: entry.id,
      name: entry.name,
      baseTrackId: entry.baseTrackId,
      createdAt: entry.createdAt,
      bestMs: entry.bestMs,
    });
    setEditorController(ctrl);
    engine.enterEditor(ctrl.track, ctrl.grid, ctrl.gates);
    setScreen('editor');
  }, []);

  const launchCustomWorldRace = useCallback(
    (track: Track, grid: VoxelEditorController['grid'], gates: VoxelEditorController['gates'], customId: string | null) => {
      const engine = engineRef.current;
      if (!engine) return;
      activeCustomIdRef.current = customId;
      activeCustomTrackRef.current = track;
      engine.setTrack(track, grid, gates);
      if (isTouch) void enterFullscreenLandscape();
      const requested = saveRef.current.selectedCarId;
      const id: CarId = isCarUnlocked(requested, saveRef.current) ? requested : 'mcqueen';
      const colorIdx = saveRef.current.selectedColors?.[id] ?? 0;
      const totalLaps = saveRef.current.selectedLaps ?? 3;
      const palette = applyCosmetics(
        getCarPalette(id, colorIdx),
        saveRef.current.cosmetics?.[id],
        saveRef.current.accessories?.[id],
      );
      setSnapshot(null);
      setResults(null);
      mp.clearOnlineRaceFlags();
      setControlsOpen(false);
      setShowHint(true);
      lapRef.current = 0;
      if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
      hintTimer.current = window.setTimeout(() => setShowHint(false), 6000);
      setScreen('racing');
      const wantedTire = saveRef.current.selectedTire ?? 'standard';
      const tire: TireId = isTireUnlocked(wantedTire, saveRef.current) ? wantedTire : 'standard';
      const weather = { mode: saveRef.current.selectedWeather ?? 'clear', seed: randomWeatherSeed() };
      const rulesMode = saveRef.current.selectedRulesMode ?? 'classic';
      engine.startRace(id, null, palette, totalLaps, tire, weather, rulesMode);
      window.requestAnimationFrame(() => canvasRef.current?.focus({ preventScroll: true }));
    },
    [enterFullscreenLandscape, isTouch, mp, saveRef],
  );

  const playCustomTrack = useCallback(
    (entry: CustomTrackEntry) => {
      const track = buildTrackDescriptorForCustom(entry);
      const grid = decodeCustomTrackGrid(entry);
      launchCustomWorldRace(track, grid, entry.gates, entry.id);
    },
    [launchCustomWorldRace],
  );

  const handleTestDriveEditor = useCallback(
    (ctrl: VoxelEditorController) => {
      launchCustomWorldRace(ctrl.track, ctrl.grid, ctrl.gates, null);
    },
    [launchCustomWorldRace],
  );

  const handleSaveCustomTrack = useCallback((entry: CustomTrackEntry) => {
    setCustomTracks(upsertCustomTrack(entry));
  }, []);

  const handleDeleteCustomTrack = useCallback((id: string) => {
    setCustomTracks(deleteCustomTrack(id));
  }, []);

  const handleImportCustomTrack = useCallback((entry: CustomTrackEntry) => {
    setCustomTracks(upsertCustomTrack(entry));
    editCustomTrack(entry);
  }, [editCustomTrack]);

  const handleExitEditor = useCallback(() => {
    engineRef.current?.exitEditor();
    setScreen('mountain');
  }, []);

  const cycleDrivingLine = () => {
    const cur = saveRef.current.drivingLineMode ?? 'off';
    const nextMode = cur === 'off' ? 'full' : cur === 'full' ? 'brake' : 'off';
    const nextSave: SaveData = { ...saveRef.current, drivingLineMode: nextMode === 'off' ? undefined : nextMode };
    commitSave(nextSave);
    engineRef.current?.setDrivingLineMode(nextMode);
    engineRef.current?.audioController.click();
  };

  const resumeRace = () => {
    engineRef.current?.resume();
    setScreen('racing');
    setAnnouncement('Balapan dilanjutkan.');
  };

  const goToGarage = () => {
    engineRef.current?.quitToTitle();
    void garage.enterGarageScreen('garage');
    setSnapshot(null);
    setResults(null);
    setShowHint(false);
  };

  const goToTitle = () => {
    mp.disconnectFromLobby();
    engineRef.current?.quitToTitle();
    setScreen('title');
    setSnapshot(null);
    setResults(null);
    setShowHint(false);
    setActiveCourseTrack(null);
    activeCourseRouteRef.current = null;
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Escape' || event.repeat || event.defaultPrevented) return;
      if (controlsOpen) {
        event.preventDefault();
        setControlsOpen(false);
        return;
      }
      if (authOpen) {
        event.preventDefault();
        setAuthOpen(false);
        return;
      }
      if (screen === 'garage') {
        event.preventDefault();
        setScreen('title');
      } else if (screen === 'customize') {
        event.preventDefault();
        garage.closeCustomizeDetail();
      } else if (screen === 'customize-grid') {
        event.preventDefault();
        garage.closeCustomizeGrid();
      } else if (screen === 'multiplayer' || screen === 'results') {
        event.preventDefault();
        goToTitle();
      } else if (screen === 'paused') {
        event.preventDefault();
        resumeRace();
      } else if (screen === 'title') {
        event.preventDefault();
        startExplore();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const menuNavActive =
    controlsOpen ||
    authOpen ||
    (screen !== 'racing' && screen !== 'explore' && screen !== 'online-racing' && screen !== 'loading' && screen !== 'editor');
  useGamepadMenu(menuNavActive);
  useMenuNavigation(menuNavActive, `${screen}:${controlsOpen ? 'c' : ''}:${authOpen ? 'a' : ''}`);

  const displayTrack = activeCourseTrack && (screen === 'racing' || screen === 'paused' || screen === 'results')
    ? activeCourseTrack
    : selectedTrack;

  const showChrome =
    screen === 'title' ||
    screen === 'garage' ||
    screen === 'customize-grid' ||
    screen === 'customize' ||
    screen === 'mountain' ||
    screen === 'multiplayer';

  return (
    <div
      className="app-shell"
      data-screen={screen}
      data-touch={isTouch ? 'true' : 'false'}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
    >
       <h1 className="sr-only">Voxel Race</h1>

      <AppTopBar
        hidden={!showChrome}
        authUsername={authUsername}
        playerName={playerName}
           trackName={screen === 'title' || screen === 'mountain' ? VOXEL_ASCENT.name : displayTrack.name}
        audioMuted={save.audioMuted}
        isFullscreen={isFullscreen}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        onToggleMute={toggleMute}
        onToggleFullscreen={toggleFullscreen}
        onOpenControls={() => setControlsOpen(true)}
      />

      <main className="game-main">
        <canvas
          ref={canvasRef}
          className="game-canvas"
          width={960}
          height={540}
          tabIndex={-1}
          role="img"
          aria-label={`Balapan 3D di lintasan ${screen === 'title' || screen === 'mountain' ? VOXEL_ASCENT.name : displayTrack.name}. Gunakan tombol di layar, keyboard, atau gamepad untuk mengemudi.`}
        />

        <GameScreenLayer
          screen={screen}
          bootProgress={bootProgress}
          errorMessage={errorMessage}
          save={save}
          saveRef={saveRef}
          selectedTrack={displayTrack}
          selectedColorIndex={selectedColorIndex}
          trackRecords={trackRecords}
          garageUnlocked={garageUnlocked}
          customizeFrom={garage.customizeFrom}
          snapshot={snapshot}
          results={results}
          xpReport={xpReport}
          showHint={showHint}
          isTouch={isTouch}
          engineRef={engineRef}
          playerName={playerName}
          hasCustomNameRef={hasCustomNameRef}
          setPlayerName={setPlayerName}
          netClientRef={mp.netClientRef}
          netStatus={mp.netStatus}
          netPlayerId={mp.netPlayerId}
          netPingMs={mp.netPingMs}
          roomState={mp.roomState}
          mpError={mp.mpError}
          initialJoinCode={mp.initialJoinCode}
          publicRooms={mp.publicRooms}
          roomsLoading={mp.roomsLoading}
          onlineTrackId={mp.onlineTrackId}
          isOnlineResult={mp.isOnlineResult}
          isSpectating={mp.isSpectating}
          spectateLabel={mp.spectateLabel}
          setSpectateLabel={mp.setSpectateLabel}
          netDebugEnabled={mp.netDebugEnabled}
          netDebugStats={mp.netDebugStats}
          onSetScreen={setScreen}
          onEnterGarageScreen={garage.enterGarageScreen}
          onOpenCustomize={garage.openCustomize}
          onOpenCustomizeDetail={garage.openCustomizeDetail}
          onCloseCustomizeDetail={garage.closeCustomizeDetail}
          onCloseCustomizeGrid={garage.closeCustomizeGrid}
          onGarageShowcase={garage.handleGarageShowcase}
          onGarageFocus={garage.handleGarageFocus}
          onGarageOrbit={garage.handleGarageOrbit}
          onSelectTire={garage.selectTire}
          onSelectCar={garage.selectCar}
          onSelectCarColor={garage.selectCarColor}
          onSelectCosmetic={garage.selectCosmetic}
          onSelectAccessory={garage.selectAccessory}
           onOpenMountain={openMountainBriefing}
           onSelectMountainRoute={setSelectedMountainRouteId}
           selectedMountainRouteId={selectedMountainRouteId}
           onStartMountain={startMountainRace}
          onSelectLaps={garage.selectLaps}
          onSelectWeather={garage.selectWeather}
          onSelectRulesMode={garage.selectRulesMode}
          onStartRace={() => startRace()}
          onRefreshRooms={mp.refreshPublicRooms}
          onOpenControls={() => setControlsOpen(true)}
          onReturnToLobby={mp.returnToLobby}
          onPause={() => engineRef.current?.pause()}
          onResume={resumeRace}
          onRestart={() => startRace(saveRef.current.selectedCarId)}
          onGoToGarage={goToGarage}
          onGoToTitle={goToTitle}
          onToggleMute={toggleMute}
          onToggleFullscreen={toggleFullscreen}
          onCycleDrivingLine={cycleDrivingLine}
          customTracks={customTracks}
          editorController={editorController}
          onOpenEditor={openNewEditor}
          onEditCustomTrack={editCustomTrack}
          onPlayCustomTrack={playCustomTrack}
          onDeleteCustomTrack={handleDeleteCustomTrack}
          onSaveCustomTrack={handleSaveCustomTrack}
          onTestDriveEditor={handleTestDriveEditor}
          onImportCustomTrack={handleImportCustomTrack}
          onExitEditor={handleExitEditor}
        />
      </main>

       <footer className="app-footer" hidden={!showChrome}>
         <span>Voxel Race / {screen === 'title' || screen === 'mountain' ? VOXEL_ASCENT.name : displayTrack.name}</span>
        <span>
          {authUsername
            ? `Akun @${authUsername}: progres tersinkron ke cloud.`
            : 'Mode Tamu: progres disimpan lokal di browser ini (localStorage).'}
        </span>
      </footer>

      {controlsOpen && <ControlsDialog open={controlsOpen} onClose={() => setControlsOpen(false)} />}
      {authOpen && (
        <AuthDialog
          open={authOpen}
          onClose={() => {
            setAuthOpen(false);
            if (!authUsername) {
              setAnnouncement('Bermain sebagai tamu. Progres disimpan di browser ini.');
            }
          }}
          onSuccess={() => setAnnouncement('Berhasil masuk akun. Progres disinkronkan.')}
        />
      )}
      {storageWarning && (
        <div className="storage-warning" role="alert">
          {storageWarning}
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </div>
  );
}
