'use client';

import type { GameEngine } from '../game/engine';
import type { ConnectionStatus } from '../game/net/client';
import type { PeerNetClient } from '../game/net/peerClient';
import type { PublicRoomInfo } from '../game/net/roomDirectory';
import { carUnlockDef, isCarUnlocked, type XpReport } from '../game/progression';
import type { TrackRecordsMap } from '../game/records';
import type { GarageFocus } from '../game/render3d/garageRoom';
import { getTrack } from '../game/track/tracks';
import { worldHashForTrack } from '../game/world/eventRegistry';
import type {
  AccessorySlot,
  CarId,
  CarPalette,
  LapCount,
  RaceResults,
  RaceRulesMode,
  RaceSnapshot,
  RoomStatePacket,
  SaveData,
  SavedCameraMode,
  TireId,
  Track,
  TrackId,
  WeatherMode,
} from '../game/types';
import { BootScreen, ErrorScreen } from './BootScreen';
import RaceHud from './hud/RaceHud';
import TouchControls from './hud/TouchControls';
import { NetDebugOverlay, SpectateBar, type NetDebugStatsView } from './OnlineRaceOverlays';
import CustomizeGarageScreen from './screens/CustomizeGarageScreen';
import GarageCatalogScreen from './screens/GarageCatalogScreen';
import GarageScreen from './screens/GarageScreen';
import MultiplayerLobbyScreen from './screens/MultiplayerLobbyScreen';
import PauseDialog from './screens/PauseDialog';
import ResultsScreen from './screens/ResultsScreen';
import TitleScreen from './screens/TitleScreen';
import TourMapScreen from './screens/TourMapScreen';
import { emptyTourProgress } from '../game/world/tourProgress';
import TrackSelectScreen from './screens/TrackSelectScreen';
import TrackEditorScreen from './screens/TrackEditorScreen';
import type { CustomTrackEntry } from '../game/voxel/customTrack';
import type { VoxelEditorController } from '../game/voxel/editorController';

export type AppScreen =
  | 'loading'
  | 'title'
  | 'garage'
  | 'customize-grid'
  | 'customize'
  | 'tracks'
  | 'editor'
  | 'multiplayer'
  | 'racing'
  | 'explore'
  | 'online-racing'
  | 'paused'
  | 'results'
  | 'tour'
  | 'error';

export default function GameScreenLayer({
  screen,
  bootProgress,
  errorMessage,
  save,
  saveRef,
  selectedTrack,
  selectedColorIndex,
  trackRecords,
  garageUnlocked,
  customizeFrom,
  snapshot,
  results,
  xpReport,
  cameraMode,
  showHint,
  isTouch,
  engineRef,
  playerName,
  hasCustomNameRef,
  setPlayerName,
  netClientRef,
  netStatus,
  netPlayerId,
  netPingMs,
  roomState,
  mpError,
  initialJoinCode,
  publicRooms,
  roomsLoading,
  onlineTrackId,
  isOnlineResult,
  isSpectating,
  spectateLabel,
  setSpectateLabel,
  netDebugEnabled,
  netDebugStats,
  onSetScreen,
  onEnterGarageScreen,
  onOpenCustomize,
  onOpenCustomizeDetail,
  onCloseCustomizeDetail,
  onCloseCustomizeGrid,
  onGarageShowcase,
  onGarageFocus,
  onGarageOrbit,
  onSelectTire,
  onSelectCar,
  onSelectCarColor,
  onSelectCosmetic,
  onSelectAccessory,
  onSelectTrack,
  onSelectLaps,
  onSelectWeather,
  onSelectRulesMode,
  onStartRace,
  onExploreWorld,
  onStartEventFromTour,
  onOpenTourMap,
  onFastTravel,
  onCloseTourMap,
  tourInExplore = false,
  tourStars = null,
  onOpenMultiplayer,
  onRefreshRooms,
  onOpenControls,
  onReturnToLobby,
  onPause,
  onCycleCamera,
  onResume,
  onRestart,
  onGoToGarage,
  onGoToTitle,
  onToggleMute,
  onToggleFullscreen,
  onCycleDrivingLine,
  customTracks = [],
  editorController,
  onOpenEditor,
  onEditCustomTrack,
  onPlayCustomTrack,
  onDeleteCustomTrack,
  onSaveCustomTrack,
  onTestDriveEditor,
  onImportCustomTrack,
  onExitEditor,
}: {
  screen: AppScreen;
  bootProgress: { done: number; total: number } | null;
  errorMessage: string;
  save: SaveData;
  saveRef: React.RefObject<SaveData>;
  selectedTrack: Track;
  selectedColorIndex: number;
  trackRecords: TrackRecordsMap;
  garageUnlocked: boolean;
  customizeFrom: 'title' | 'garage';
  snapshot: RaceSnapshot | null;
  results: RaceResults | null;
  xpReport: XpReport | null;
  cameraMode: SavedCameraMode;
  showHint: boolean;
  isTouch: boolean;
  engineRef: React.RefObject<GameEngine | null>;
  playerName: string;
  hasCustomNameRef: React.RefObject<boolean>;
  setPlayerName: (name: string) => void;
  netClientRef: React.RefObject<PeerNetClient | null>;
  netStatus: ConnectionStatus;
  netPlayerId: string | null;
  netPingMs: number | null;
  roomState: RoomStatePacket | null;
  mpError: string;
  initialJoinCode: string;
  publicRooms: PublicRoomInfo[];
  roomsLoading: boolean;
  onlineTrackId: TrackId;
  isOnlineResult: boolean;
  isSpectating: boolean;
  spectateLabel: string;
  setSpectateLabel: (label: string) => void;
  netDebugEnabled: boolean;
  netDebugStats: NetDebugStatsView | null;
  onSetScreen: (screen: AppScreen) => void;
  onEnterGarageScreen: (target: 'garage' | 'customize-grid') => void;
  onOpenCustomize: (from: 'title' | 'garage') => void;
  onOpenCustomizeDetail: (carId: CarId) => void;
  onCloseCustomizeDetail: () => void;
  onCloseCustomizeGrid: () => void;
  onGarageShowcase: (showcase: { carId: CarId; palette: CarPalette; number: number }) => void;
  onGarageFocus: (focus: GarageFocus) => void;
  onGarageOrbit: (deltaYaw: number, deltaPitch: number) => void;
  onSelectTire: (id: TireId) => void;
  onSelectCar: (id: CarId) => void;
  onSelectCarColor: (id: CarId, colorIndex: number) => void;
  onSelectCosmetic: (carId: CarId, slot: 'rim' | 'glass', id: string | null) => void;
  onSelectAccessory: (carId: CarId, slot: AccessorySlot, id: string | null) => void;
  onSelectTrack: (id: TrackId) => void;
  onSelectLaps: (laps: LapCount) => void;
  onSelectWeather: (mode: WeatherMode) => void;
  onSelectRulesMode: (mode: RaceRulesMode) => void;
  onStartRace: () => void;
  onExploreWorld?: () => void;
  onStartEventFromTour?: (trackId: string) => void;
  onOpenTourMap?: (fromExplore: boolean) => void;
  onFastTravel?: (hubId: string) => void;
  onCloseTourMap?: () => void;
  tourInExplore?: boolean;
  tourStars?: number | null;
  onOpenMultiplayer: () => void;
  onRefreshRooms: () => void;
  onOpenControls: () => void;
  onReturnToLobby: () => void;
  onPause: () => void;
  onCycleCamera: () => void;
  onResume: () => void;
  onRestart: () => void;
  onGoToGarage: () => void;
  onGoToTitle: () => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onCycleDrivingLine: () => void;
  customTracks?: CustomTrackEntry[];
  editorController?: VoxelEditorController | null;
  onOpenEditor?: () => void;
  onEditCustomTrack?: (entry: CustomTrackEntry) => void;
  onPlayCustomTrack?: (entry: CustomTrackEntry) => void;
  onDeleteCustomTrack?: (id: string) => void;
  onSaveCustomTrack?: (entry: CustomTrackEntry) => void;
  onTestDriveEditor?: (controller: VoxelEditorController) => void;
  onImportCustomTrack?: (entry: CustomTrackEntry) => void;
  onExitEditor?: () => void;
}) {
  const paused = screen === 'paused';
  const exploreScreen = screen === 'explore';
  const onlineScreen = screen === 'online-racing';
  const racingScreen = screen === 'racing' || exploreScreen || onlineScreen;

  return (
    <div className="screen-layer">
      {screen === 'loading' && <BootScreen progress={bootProgress} />}
      {screen === 'error' && (
        <ErrorScreen message={errorMessage} onReload={() => window.location.reload()} />
      )}
      {screen === 'title' && (
        <TitleScreen
          track={selectedTrack}
          trackRecords={trackRecords}
          onStart={() => onEnterGarageScreen('garage')}
          onMultiplayer={onOpenMultiplayer}
          onExploreWorld={onExploreWorld}
          onOpenTourMap={() => onOpenTourMap?.(false)}
          onGarage={() => onOpenCustomize('title')}
          garageUnlocked={garageUnlocked}
          onControls={onOpenControls}
          xp={save.xp ?? 0}
        />
      )}
      {screen === 'multiplayer' && (
        <MultiplayerLobbyScreen
          status={netStatus}
          playerId={netPlayerId}
          pingMs={netPingMs}
          room={roomState}
          error={mpError}
          playerName={playerName}
          selectedCarId={save.selectedCarId}
          selectedColorIndex={selectedColorIndex}
          selectedTrackId={save.selectedTrackId}
          initialJoinCode={initialJoinCode}
          publicRooms={publicRooms}
          roomsLoading={roomsLoading}
          onRefreshRooms={onRefreshRooms}
          onChangeName={(nextName) => {
            hasCustomNameRef.current = nextName.trim().length > 0;
            setPlayerName(nextName);
            if (roomState) {
              netClientRef.current?.updateLoadout(save.selectedCarId, selectedColorIndex, nextName);
            }
          }}
          carLockLevel={(id) => (isCarUnlocked(id, save) ? null : (carUnlockDef(id)?.level ?? null))}
          onSelectCar={(id) => {
            if (!isCarUnlocked(id, saveRef.current)) {
              onSelectCar(id);
              return;
            }
            const nextColor = saveRef.current.selectedColors?.[id] ?? 0;
            onSelectCar(id);
            if (roomState) {
              netClientRef.current?.updateLoadout(id, nextColor, playerName);
            }
          }}
          onSelectColor={(colorIndex) => {
            onSelectCarColor(save.selectedCarId, colorIndex);
            if (roomState) {
              netClientRef.current?.updateLoadout(save.selectedCarId, colorIndex, playerName);
            }
          }}
          onSelectTrack={(trackId) => {
            onSelectTrack(trackId);
            netClientRef.current?.setTrack(trackId, worldHashForTrack(trackId));
          }}
          onSelectLaps={(laps) => {
            onSelectLaps(laps);
            netClientRef.current?.setLaps(laps);
          }}
          onSelectWeather={(weather) => {
            onSelectWeather(weather);
            netClientRef.current?.setWeather(weather);
          }}
          onCreateRoom={() => {
            netClientRef.current?.createRoom(
              playerName,
              save.selectedCarId,
              selectedColorIndex,
              save.selectedTrackId,
              worldHashForTrack(save.selectedTrackId),
            );
          }}
          onJoinRoom={(code) => {
            const cleanCode = code.trim().toUpperCase();
            if (typeof window !== 'undefined' && cleanCode) {
              const url = new URL(window.location.href);
              url.searchParams.set('join', cleanCode);
              window.history.replaceState({}, '', url.toString());
            }
            netClientRef.current?.joinRoom(cleanCode, playerName, save.selectedCarId, selectedColorIndex);
          }}
          onToggleReady={() => {
            const me = roomState?.players.find((p) => p.id === netPlayerId);
            netClientRef.current?.setReady(!me?.ready);
          }}
          onStartRace={() => {
            netClientRef.current?.startRace();
          }}
          onLeaveRoom={onGoToTitle}
          onBack={onGoToTitle}
        />
      )}
      {screen === 'garage' && (
        <GarageScreen
          selectedCarId={save.selectedCarId}
          selectedColors={save.selectedColors ?? {}}
          cosmetics={save.cosmetics}
          accessories={save.accessories}
          garageUnlocked={garageUnlocked}
          onOpenCustomize={() => onOpenCustomize('garage')}
          onShowcaseChange={onGarageShowcase}
          onOrbit={onGarageOrbit}
          xp={save.xp ?? 0}
          unlocks={save.unlocks}
          selectedTire={save.selectedTire ?? 'standard'}
          onSelectTire={onSelectTire}
          onSelect={onSelectCar}
          onSelectColor={onSelectCarColor}
          onBack={() => onSetScreen('title')}
          onStart={() => onSetScreen('tracks')}
        />
      )}
      {screen === 'customize-grid' && (
        <GarageCatalogScreen
          selectedCarId={save.selectedCarId}
          selectedColors={save.selectedColors ?? {}}
          cosmetics={save.cosmetics ?? {}}
          accessories={save.accessories ?? {}}
          carUsage={save.carUsage ?? {}}
          xp={save.xp ?? 0}
          unlocks={save.unlocks}
          returnLabel={customizeFrom === 'garage' ? 'Pilih mobil' : 'Kembali'}
          onOpenCar={onOpenCustomizeDetail}
          onBack={onCloseCustomizeGrid}
          onShowcaseChange={onGarageShowcase}
          onOrbit={onGarageOrbit}
        />
      )}
      {screen === 'customize' && (
        <CustomizeGarageScreen
          selectedCarId={save.selectedCarId}
          selectedColors={save.selectedColors ?? {}}
          cosmetics={save.cosmetics ?? {}}
          accessories={save.accessories ?? {}}
          carUsage={save.carUsage ?? {}}
          xp={save.xp ?? 0}
          unlocks={save.unlocks}
          returnLabel="Semua mobil"
          onSelectCar={onSelectCar}
          onSelectColor={onSelectCarColor}
          onSelectCosmetic={onSelectCosmetic}
          onSelectAccessory={onSelectAccessory}
          onBack={onCloseCustomizeDetail}
          onShowcaseChange={onGarageShowcase}
          onFocusChange={onGarageFocus}
          onOrbit={onGarageOrbit}
        />
      )}
      {screen === 'tracks' && (
        <TrackSelectScreen
          selectedTrackId={save.selectedTrackId}
          selectedLaps={save.selectedLaps ?? 3}
          bestLapMs={save.bestLapMs}
          weather={save.selectedWeather ?? 'clear'}
          onSelectWeather={onSelectWeather}
          rulesMode={save.selectedRulesMode ?? 'classic'}
          onSelectRulesMode={onSelectRulesMode}
          tireName={save.selectedTire && save.selectedTire !== 'standard' ? save.selectedTire : undefined}
          xp={save.xp ?? 0}
          unlocks={save.unlocks}
          trackRecords={trackRecords}
          customTracks={customTracks}
          onOpenEditor={onOpenEditor}
          onPlayCustomTrack={onPlayCustomTrack}
          onEditCustomTrack={onEditCustomTrack}
          onDeleteCustomTrack={onDeleteCustomTrack}
          onSelect={onSelectTrack}
          onSelectLaps={onSelectLaps}
          onBack={() => onEnterGarageScreen('garage')}
          onStart={onStartRace}
        />
      )}
      {screen === 'editor' && editorController && (
        <TrackEditorScreen
          controller={editorController}
          engine={engineRef.current}
          onSave={(entry) => onSaveCustomTrack?.(entry)}
          onTestDrive={(ctrl) => onTestDriveEditor?.(ctrl)}
          onImportEntry={(entry) => onImportCustomTrack?.(entry)}
          onBack={() => onExitEditor?.()}
        />
      )}
      {racingScreen && (
        <>
          <RaceHud
            snapshot={snapshot}
            track={onlineScreen ? getTrack(onlineTrackId) : selectedTrack}
            onPause={exploreScreen || onlineScreen ? onGoToTitle : onPause}
            onCycleCamera={onCycleCamera}
            onResetCar={exploreScreen || onlineScreen ? undefined : () => engineRef.current?.resetCar()}
            onStartEvent={
              onStartEventFromTour && snapshot?.nearEvent
                ? () => onStartEventFromTour(snapshot.nearEvent!.trackId)
                : undefined
            }
            onOpenTourMap={() => onOpenTourMap?.(true)}
            onToggleFullscreen={onToggleFullscreen}
            cameraMode={cameraMode}
            showHint={showHint}
            isOnline={onlineScreen}
            pingMs={netPingMs}
          />
          {onlineScreen && netDebugEnabled && netDebugStats && (
            <NetDebugOverlay stats={netDebugStats} isTouch={isTouch} />
          )}
          {onlineScreen && isSpectating && (
            <SpectateBar
              label={spectateLabel}
              onCycle={(dir) => {
                const next = engineRef.current?.cycleSpectator(dir);
                if (next) setSpectateLabel(next.label);
              }}
            />
          )}
          {isTouch && !isSpectating && (
            <TouchControls
              isArcade={snapshot?.rulesMode === 'arcade'}
              onChange={(action, pressed) => engineRef.current?.setTouchControl(action, pressed)}
            />
          )}
        </>
      )}
      {paused && (
        <>
          <RaceHud
            snapshot={snapshot}
            track={selectedTrack}
            onPause={() => undefined}
            onCycleCamera={() => undefined}
            cameraMode={cameraMode}
            showHint={false}
          />
          <PauseDialog
            open={paused}
            muted={save.audioMuted}
            drivingLineMode={save.drivingLineMode ?? 'full'}
            onResume={onResume}
            onRestart={onRestart}
            onGarage={onGoToGarage}
            onMenu={onGoToTitle}
            onControls={onOpenControls}
            onToggleMute={onToggleMute}
            onCycleDrivingLine={onCycleDrivingLine}
          />
        </>
      )}
      {screen === 'tour' && (
        <TourMapScreen
          progress={save.tour ?? emptyTourProgress()}
          inTour={tourInExplore}
          onClose={() => onCloseTourMap?.()}
          onStartEvent={(trackId) => onStartEventFromTour?.(trackId)}
          onFastTravel={(hubId) => onFastTravel?.(hubId)}
        />
      )}
      {screen === 'results' && results && (
        <ResultsScreen
          results={results}
          trackName={isOnlineResult ? getTrack(onlineTrackId).name : selectedTrack.name}
          onRestart={onRestart}
          onGarage={onGoToGarage}
          onMenu={onGoToTitle}
          onReturnToLobby={isOnlineResult ? onReturnToLobby : undefined}
          xpReport={xpReport}
          tourStars={tourStars}
        />
      )}
    </div>
  );
}
