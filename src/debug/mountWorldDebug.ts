import type { GameEngine } from '../game/engine';
import {
  PROFILES,
  PX_TO_WU,
  REF_W,
  cloneWorldPackageWithScaleProfile,
  getWorldScaleProfile,
  normalizeWorldScaleProfile,
  profileGridSize,
  profileTravelTimeSec,
  profileTypedArrayBytes,
  profileWorldSizeWu,
  resolveActiveWorldScaleProfile,
  type WorldScaleProfile,
} from '../game/world/worldScale';
import { VoxelGrid } from '../game/voxel/grid';
import type { WorldMasks } from '../game/world/voxelizeWorld';
import type { WorldPackage } from '../game/world/worldPackage';
import treesSeedJson from '../game/world/packages/alpine/graph/raw/trees_seed.json';
import type { VoxelizeWorkerResponse } from '../game/world/voxelizeWorker';
import { detectQualityProfile } from '../game/render3d/qualityProfile';
import type { Track } from '../game/types';
import type { CheckpointGate } from '../game/voxel/nav';
import type { WorldCheckResult } from './worldChecks';

export const __WORLD_DEBUG_MARKER__ = 'local-world-debug-only';

declare global {
  interface Window {
    __dbg?: {
      teleportPx: (x: number, y: number) => Promise<boolean>;
      teleportNode: (id: string) => Promise<boolean>;
      setScale: (partial: Record<string, unknown>) => Record<string, unknown>;
      rebuildWorld: (profileId?: string) => Promise<string>;
      report: () => Record<string, number | string | null>;
      screenshotTop: () => string;
      checks: () => Promise<WorldCheckResult[]>;
      setReferenceOverlay: (enabled: boolean, opacity?: number) => void;
      setSlopeHeatmap: (enabled: boolean, opacity?: number) => void;
      setTimeScale: (scale: number) => number;
      setPaused: (paused: boolean) => void;
      stepFrame: () => boolean;
      setGodMode: (enabled: boolean) => void;
      setTopSpeedOverride: (topSpeedWuPerSec: number | null) => void;
      setFreeFly: (enabled: boolean) => void;
      spawnCarAtCamera: () => boolean;
      setVoxelOutline: (enabled: boolean) => void;
      setContactProbe: (enabled: boolean) => void;
      setRouteOverlay: (enabled: boolean) => void;
      setExploreSurfaceCaps: (caps: { grass?: number; dirt?: number; sand?: number }) => void;
      setGradeDragFactor: (factor: number) => void;
      resetToRoad: () => boolean;
      elevationData: () => { cols: number; rows: number; minWu: number; maxWu: number; heights: number[] } | null;
      benchmark: () => Promise<Record<string, unknown>>;
    };
  }
}

const css = `
  .world-debug { position:fixed; z-index:10000; top:12px; right:12px; width:min(390px,calc(100vw - 24px)); max-height:calc(100dvh - 24px); overflow:auto; color:#f5ebd2; background:#0c1820; border:2px solid #f5ebd2; box-shadow:4px 4px 0 #ff8f3d; font:13px/1.4 system-ui,sans-serif; }
  .world-debug[hidden] { display:none; }
  .world-debug * { box-sizing:border-box; }
  .world-debug header { display:flex; justify-content:space-between; align-items:center; padding:10px 12px; border-bottom:1px solid #66747a; }
  .world-debug h2 { margin:0; font:700 15px/1.2 system-ui,sans-serif; }
  .world-debug section { padding:10px 12px; border-bottom:1px solid #35434a; }
  .world-debug dl { display:grid; grid-template-columns:1fr auto; gap:4px 12px; margin:0; }
  .world-debug dt { color:#d4d9d5; }
  .world-debug dd { margin:0; font-variant-numeric:tabular-nums; text-align:right; }
  .world-debug label { display:block; margin:6px 0; }
  .world-debug input { width:100%; min-height:40px; padding:6px 8px; color:#0c1820; background:#f5ebd2; border:1px solid #66747a; font:inherit; }
  .world-debug input[type="checkbox"] { width:22px; min-height:22px; margin:0 8px 0 0; vertical-align:middle; accent-color:#ff8f3d; }
  .world-debug input[type="range"] { min-height:32px; padding:0; accent-color:#ff8f3d; }
  .world-debug .coord { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
  .world-debug .actions { display:flex; flex-wrap:wrap; gap:8px; }
  .world-debug button { min-height:44px; padding:7px 10px; color:#f5ebd2; background:#35434a; border:1px solid #f5ebd2; font:600 12px/1.2 system-ui,sans-serif; cursor:pointer; }
  .world-debug button:hover { background:#50616a; }
  .world-debug button:active { transform:translateY(1px); }
  .world-debug button:focus-visible, .world-debug input:focus-visible, .world-debug a:focus-visible { outline:3px solid #ff8f3d; outline-offset:2px; }
  .world-debug a { color:#f5ebd2; cursor:pointer; }
  .world-debug a:hover { text-decoration-thickness:2px; }
  .world-debug a:active { color:#ffcf54; }
  .world-debug .muted { color:#d4d9d5; }
  .world-debug .status { min-height:1.4em; margin:7px 0 0; color:#ffcf54; }
  .world-debug .map-target { display:block; width:100%; min-height:unset; margin-top:8px; padding:0; overflow:hidden; }
  .world-debug .map-target img { display:block; width:100%; height:auto; aspect-ratio:2576 / 1449; object-fit:contain; }
  @media(max-width:600px) { .world-debug { top:auto; bottom:12px; right:12px; max-height:min(72dvh,620px); } }
`;

type DebugHost = Window & { __MOBILE_PISTON__?: { getMode?: () => string } };

function number(value: unknown, digits = 1): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '–';
}

export function mountWorldDebug(engine: GameEngine): () => void {
  const host = document.createElement('aside');
  host.className = 'world-debug';
  host.setAttribute('aria-label', 'World debug tools');
  host.hidden = true;
  host.innerHTML = `
    <header><h2>WORLD DEBUG · V0</h2><button type="button" data-action="close" aria-label="Close world debug">Tutup</button></header>
    <section aria-label="World measurements"><dl data-metrics></dl></section>
    <section>
      <div class="coord">
        <label>Koordinat gambar X (px)<input inputmode="decimal" type="number" data-x value="1288"></label>
        <label>Koordinat gambar Y (px)<input inputmode="decimal" type="number" data-y value="724"></label>
      </div>
      <div class="actions">
        <button type="button" data-action="teleport">Teleport · mulai jelajah</button>
        <button type="button" data-action="snapshot">Simpan top-down penuh</button>
      </div>
      <p class="status" data-status role="status" aria-live="polite"></p>
    </section>
    <section>
      <p class="muted">Baseline dunia aktif. Skala tidak diubah pada V0.</p>
      <div class="actions">
        <a href="/world/alpine-reference.jpg" target="_blank" rel="noreferrer">Buka peta referensi</a>
        <button type="button" data-action="report">Salin laporan</button>
      </div>
      <button type="button" class="map-target" data-action="map-target" aria-label="Teleport ke tengah peta referensi">
        <img src="/world/alpine-reference.jpg" width="2576" height="1449" alt="Peta referensi alpine, klik untuk teleport ke titik peta" />
      </button>
      <label><input type="checkbox" data-overlay />Tumpuk peta referensi pada terrain</label>
      <label>Opacity overlay <output data-opacity-value>45%</output>
        <input type="range" data-opacity min="10" max="85" step="5" value="45" />
      </label>
    </section>
    <section aria-label="Debug simulation controls">
      <label><input type="checkbox" data-freefly />Free-fly / noclip (WASD + drag mouse, Shift cepat, Ctrl lambat, Q/E turun/naik)</label>
      <div class="actions">
        <button type="button" data-action="return-car">Kembali ke mobil</button>
        <button type="button" data-action="reset-road">Reset ke jalan</button>
        <button type="button" data-action="spawn-car">Spawn mobil di kamera</button>
      </div>
      <label><input type="checkbox" data-godmode />God mode (tanpa damage/auto-respawn pemain)</label>
      <label><input type="checkbox" data-contact-probe />Contact probe (hitbox + kontak roda)</label>
      <label><input type="checkbox" data-route-overlay />Route vs jalan (sampel + kelengkungan)</label>
      <label>Override topSpeed (wu/s, kosong = stok)
        <input type="number" data-top-speed min="1" step="1" placeholder="244" />
      </label>
      <label>Skala waktu <output data-timescale-value>1.0×</output>
        <input type="range" data-timescale min="0.1" max="3" step="0.1" value="1" />
      </label>
      <label><input type="checkbox" data-debug-pause />Pause debug</label>
      <div class="actions">
        <button type="button" data-action="step-frame">Step 1 frame</button>
        <button type="button" data-action="reset-speed">Reset topSpeed</button>
      </div>
    </section>
    <section aria-label="Scale Lab">
      <p class="muted">Scale Lab V1. Preset mengatur profil; Rebuild membangun ulang dunia di worker.</p>
      <div class="actions" role="group" aria-label="Preset skala">
        <button type="button" data-scale-preset="S">S · legacy</button>
        <button type="button" data-scale-preset="M">M · 6 wu/px</button>
        <button type="button" data-scale-preset="L">L · 8 wu/px</button>
      </div>
      <div class="coord">
        <label>pxToWu<input type="number" data-scale-px min="0.5" step="0.5" value="2"></label>
        <label>Voxel wu<input type="number" data-scale-voxel min="1" step="0.5" value="2"></label>
        <label>Height scale<input type="number" data-scale-height min="0.1" step="0.1" value="1"></label>
        <label>Puncak gunung wu<input type="number" data-scale-mountain min="0" step="10" value="90"></label>
        <label>Road dirt wu<input type="number" data-scale-road-dirt min="1" step="1" value="74"></label>
        <label>Road asphalt wu<input type="number" data-scale-road-asphalt min="1" step="1" value="104"></label>
      </div>
      <label>Lane asphalt wu<input type="number" data-scale-road-lane min="1" step="1" value="34"></label>
      <div class="coord">
        <label>Cap rumput explore %<input type="number" data-explore-grass min="5" max="150" step="5" value="55"></label>
        <label>Cap tanah explore %<input type="number" data-explore-dirt min="5" max="150" step="5" value="85"></label>
      </div>
      <label>Cap pasir explore %<input type="number" data-explore-sand min="5" max="150" step="5" value="65"></label>
      <label>Grade drag explore (opsional, default 0)<input type="number" data-grade-drag min="0" max="500" step="10" value="0"></label>
      <p class="muted" data-scale-summary aria-live="polite"></p>
      <progress data-rebuild-progress max="1" value="0" style="width:100%;min-height:20px"></progress>
      <div class="actions">
        <button type="button" data-action="rebuild-scale">Rebuild dunia</button>
        <button type="button" data-action="benchmark">Benchmark</button>
      </div>
    </section>
    <section aria-label="Slope heatmap and world checks">
      <label><input type="checkbox" data-heatmap />Heatmap kemiringan terrain</label>
      <label><input type="checkbox" data-voxel-outline />Outline voxel</label>
      <p class="muted">Hijau ≤3% · Kuning ≤8% · Oranye ≤12% · Merah >12% atau langkah >3 wu</p>
      <label>Opacity heatmap <output data-heatmap-opacity-value>60%</output>
        <input type="range" data-heatmap-opacity min="10" max="90" step="5" value="60" />
      </label>
      <div class="actions">
        <button type="button" data-action="checks">Jalankan Checks</button>
      </div>
      <p class="muted" data-check-empty>Belum ada hasil checks.</p>
      <ol data-check-results aria-live="polite"></ol>
      <label><input type="checkbox" data-elevation-overlay />Overlay elevasi hipsometrik + kontur</label>
      <canvas data-elevation-canvas width="256" height="144" style="width:100%;height:auto;display:none;background:#0b1e2e" aria-label="Peta elevasi hipsometrik dengan kontur tiap 20 wu"></canvas>
      <p class="muted" data-elevation-summary></p>
    </section>
  `;
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  document.body.append(host);

  const metrics = host.querySelector<HTMLElement>('[data-metrics]')!;
  const status = host.querySelector<HTMLElement>('[data-status]')!;
  const xInput = host.querySelector<HTMLInputElement>('[data-x]')!;
  const yInput = host.querySelector<HTMLInputElement>('[data-y]')!;
  const overlayInput = host.querySelector<HTMLInputElement>('[data-overlay]')!;
  const opacityInput = host.querySelector<HTMLInputElement>('[data-opacity]')!;
  const opacityValue = host.querySelector<HTMLOutputElement>('[data-opacity-value]')!;
  const heatmapInput = host.querySelector<HTMLInputElement>('[data-heatmap]')!;
  const voxelOutlineInput = host.querySelector<HTMLInputElement>('[data-voxel-outline]')!;
  const heatmapOpacityInput = host.querySelector<HTMLInputElement>('[data-heatmap-opacity]')!;
  const heatmapOpacityValue = host.querySelector<HTMLOutputElement>('[data-heatmap-opacity-value]')!;
  const elevationOverlayInput = host.querySelector<HTMLInputElement>('[data-elevation-overlay]')!;
  const elevationCanvas = host.querySelector<HTMLCanvasElement>('[data-elevation-canvas]')!;
  const elevationSummary = host.querySelector<HTMLElement>('[data-elevation-summary]')!;
  const freeFlyInput = host.querySelector<HTMLInputElement>('[data-freefly]')!;
  const godModeInput = host.querySelector<HTMLInputElement>('[data-godmode]')!;
  const contactProbeInput = host.querySelector<HTMLInputElement>('[data-contact-probe]')!;
  const routeOverlayInput = host.querySelector<HTMLInputElement>('[data-route-overlay]')!;
  const topSpeedInput = host.querySelector<HTMLInputElement>('[data-top-speed]')!;
  const timescaleInput = host.querySelector<HTMLInputElement>('[data-timescale]')!;
  const timescaleValue = host.querySelector<HTMLOutputElement>('[data-timescale-value]')!;
  const debugPauseInput = host.querySelector<HTMLInputElement>('[data-debug-pause]')!;
  const scalePxInput = host.querySelector<HTMLInputElement>('[data-scale-px]')!;
  const scaleVoxelInput = host.querySelector<HTMLInputElement>('[data-scale-voxel]')!;
  const scaleHeightInput = host.querySelector<HTMLInputElement>('[data-scale-height]')!;
  const scaleMountainInput = host.querySelector<HTMLInputElement>('[data-scale-mountain]')!;
  const scaleRoadDirtInput = host.querySelector<HTMLInputElement>('[data-scale-road-dirt]')!;
  const scaleRoadAsphaltInput = host.querySelector<HTMLInputElement>('[data-scale-road-asphalt]')!;
  const scaleRoadLaneInput = host.querySelector<HTMLInputElement>('[data-scale-road-lane]')!;
  const exploreGrassInput = host.querySelector<HTMLInputElement>('[data-explore-grass]')!;
  const exploreDirtInput = host.querySelector<HTMLInputElement>('[data-explore-dirt]')!;
  const exploreSandInput = host.querySelector<HTMLInputElement>('[data-explore-sand]')!;
  const gradeDragInput = host.querySelector<HTMLInputElement>('[data-grade-drag]')!;
  const scaleSummary = host.querySelector<HTMLElement>('[data-scale-summary]')!;
  const rebuildProgress = host.querySelector<HTMLProgressElement>('[data-rebuild-progress]')!;
  let frameCount = 0;
  let fps = 0;
  let lastFpsAt = performance.now();
  let lastUiAt = 0;
  let raf = 0;
  let disposed = false;
  let activeWorld: { pkg: WorldPackage; grid: VoxelGrid } | null = null;
  let activeProfileRuntime: {
    profile: WorldScaleProfile;
    pkg: WorldPackage;
    grid: VoxelGrid;
    track: Track;
    gates: CheckpointGate[];
  } | null = null;

  const renderMetrics = () => {
    frameCount += 1;
    const now = performance.now();
    if (now - lastFpsAt >= 1000) {
      fps = (frameCount * 1000) / (now - lastFpsAt);
      frameCount = 0;
      lastFpsAt = now;
    }
    if (now - lastUiAt < 250) {
      if (!disposed) raf = requestAnimationFrame(renderMetrics);
      return;
    }
    lastUiAt = now;
    const m = engine.debugWorldSnapshot();
    const carLength = 25.4;
    const rows: Array<[string, string]> = [
      ['Mode / track', `${m.mode} · ${m.track}`],
      ['Dunia', `${number(m.worldWidthWu, 0)} × ${number(m.worldHeightWu, 0)} wu`],
      ['Ukuran mobil', `${number(Number(m.worldWidthWu) / carLength, 1)} × ${number(Number(m.worldHeightWu) / carLength, 1)} mobil`],
      ['Lintas W→E @ 244 wu/s', `${number(Number(m.worldWidthWu) / 244, 1)} s`],
      ['Grid / kolom', `${m.colsX} × ${m.colsY} · ${m.columns}`],
      ['Typed arrays', `${number(Number(m.typedArrayBytes) / 1048576, 2)} MiB`],
      ['Voxel XYZ', `${number(m.voxelXYSizeWu, 1)} × ${number(m.voxelXYSizeWu, 1)} × ${number(m.voxelZSizeWu, 1)} wu`],
      ['Mobil dalam voxel', `${number(m.carLengthVoxels, 1)} × ${number(m.carWidthVoxels, 1)} voxel`],
      ['Jalan / lebar mobil', `${number(m.roadWidthCarLengths, 2)}×`],
      ['Mobil px / wu / z', `${number(Number(m.carX) / (Number(m.worldWidthWu) / REF_W || PX_TO_WU), 1)}, ${number(Number(m.carY) / (Number(m.worldWidthWu) / REF_W || PX_TO_WU), 1)} · ${number(m.carZ, 1)}`],
      ['Kecepatan / heading', `${number(Number(m.carSpeedWuPerSec), 1)} wu/s · ${number(Number(m.carHeadingRad) * 180 / Math.PI, 0)}°`],
      ['Jarak ke as jalan', `${number(m.nearestRoadDistanceWu, 1)} wu`],
      ['Grade lokal / material', `${number(m.localGradePercent, 1)}% · ${m.currentMaterialId ?? '–'}`],
      ['Dek aktif / z dek', `${m.deckHeightWu === null ? 'ground' : 'deck'} · ${number(m.deckHeightWu, 1)} wu`],
      ['Props / chunk aktif / antre', `${m.props} · ${m.activeChunks} · ${m.queuedChunks}`],
      ['FPS / heap JS', `${number(fps, 0)} · ${number((performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ? (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory!.usedJSHeapSize / 1048576 : NaN, 1)} MiB`],
      ['Debug sim', `${number(m.debugTimeScale, 1)}× · pause ${m.debugPaused ? 'on' : 'off'} · god ${m.debugGodMode ? 'on' : 'off'} · top ${m.debugTopSpeedOverride ?? 'stok'} · fly ${m.debugFreeFly ? 'on' : 'off'}`],
      ['Climb-block', `${m.climbBlockCount ?? 0}`],
      ...(m.debugContactProbe
        ? ([
            [
              'Kontak z',
              `fisika ${number(m.contactZPhysicsWu, 2)} · mesh ${number(m.contactZMeshWu, 2)} · Δ ${number(m.contactDeltaWu, 2)} wu`,
            ],
            [
              'Kontak kolom',
              `level ${m.contactLevel ?? '–'} · zBase ${number(m.contactZBaseWu, 1)} · voxel ${number(m.voxelXYSizeWu, 1)} · ${m.contactSource ?? '–'} · hint ${number(m.contactZHintWu, 2)}`,
            ],
          ] as Array<[string, string]>)
        : []),
    ];
    metrics.replaceChildren(...rows.flatMap(([label, value]) => {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      return [dt, dd];
    }));
    if (!disposed) raf = requestAnimationFrame(renderMetrics);
  };
  raf = requestAnimationFrame(renderMetrics);

  const ensureWorld = async (): Promise<boolean> => {
    if (activeProfileRuntime) {
      activeWorld = { pkg: activeProfileRuntime.pkg, grid: activeProfileRuntime.grid };
      engine.setTrack(activeProfileRuntime.track, activeProfileRuntime.grid, activeProfileRuntime.gates);
      engine.startExplore('top');
      return true;
    }
    const registry = await import('../game/world/eventRegistry');
    const runtime = await registry.primeWorldEventRuntime(
      'event:alpine:grand-tour',
      detectQualityProfile().propDensity,
    );
    activeWorld = { pkg: runtime.pkg, grid: runtime.grid };
    engine.setTrack(runtime.track, runtime.grid, runtime.gates);
    engine.startExplore('top');
    return true;
  };

  const ensurePlayableWorld = async (): Promise<void> => {
    const mode = String(engine.debugWorldSnapshot().mode);
    if (mode === 'explore' || mode === 'racing' || mode === 'countdown' || mode === 'finished') return;
    await ensureWorld();
  };

  const readScaleProfile = (idHint?: string): WorldScaleProfile => {
    const preset = idHint ? getWorldScaleProfile(idHint) : undefined;
    const base = preset ?? getWorldScaleProfile(activeProfileRuntime?.profile.id ?? 'S');
    const num = (input: HTMLInputElement, fallback: number): number => {
      const value = Number(input.value);
      return Number.isFinite(value) && value > 0 ? value : fallback;
    };
    const profile = normalizeWorldScaleProfile(
      {
        id: preset?.id ?? (activeProfileRuntime?.profile.id === 'custom' ? 'custom' : base.id),
        pxToWu: preset && idHint ? preset.pxToWu : num(scalePxInput, base.pxToWu),
        voxelWu: preset && idHint ? preset.voxelWu : num(scaleVoxelInput, base.voxelWu),
        heightScale: preset && idHint ? preset.heightScale : num(scaleHeightInput, base.heightScale),
        mountainPeakWu: preset && idHint ? preset.mountainPeakWu : num(scaleMountainInput, base.mountainPeakWu),
        roadWidthWu: {
          dirt: preset && idHint ? preset.roadWidthWu.dirt : num(scaleRoadDirtInput, base.roadWidthWu.dirt),
          asphaltCarriageway:
            preset && idHint ? preset.roadWidthWu.asphaltCarriageway : num(scaleRoadAsphaltInput, base.roadWidthWu.asphaltCarriageway),
          asphaltLane: preset && idHint ? preset.roadWidthWu.asphaltLane : num(scaleRoadLaneInput, base.roadWidthWu.asphaltLane),
        },
      },
      base,
    );
    if (!preset) {
      const match = Object.values(PROFILES).find(
        (presetProfile) =>
          profile.pxToWu === presetProfile.pxToWu &&
          profile.voxelWu === presetProfile.voxelWu &&
          profile.heightScale === presetProfile.heightScale &&
          profile.mountainPeakWu === presetProfile.mountainPeakWu &&
          profile.roadWidthWu.dirt === presetProfile.roadWidthWu.dirt &&
          profile.roadWidthWu.asphaltCarriageway === presetProfile.roadWidthWu.asphaltCarriageway &&
          profile.roadWidthWu.asphaltLane === presetProfile.roadWidthWu.asphaltLane,
      );
      profile.id = match ? match.id : 'custom';
    }
    return profile;
  };

  const fillScaleInputs = (profile: WorldScaleProfile): void => {
    scalePxInput.value = String(profile.pxToWu);
    scaleVoxelInput.value = String(profile.voxelWu);
    scaleHeightInput.value = String(profile.heightScale);
    scaleMountainInput.value = String(profile.mountainPeakWu);
    scaleRoadDirtInput.value = String(profile.roadWidthWu.dirt);
    scaleRoadAsphaltInput.value = String(profile.roadWidthWu.asphaltCarriageway);
    scaleRoadLaneInput.value = String(profile.roadWidthWu.asphaltLane);
  };

  const scaleSummaryText = (profile: WorldScaleProfile, actualGrid?: VoxelGrid): string => {
    const size = actualGrid
      ? { widthWu: actualGrid.worldWidth, heightWu: actualGrid.worldHeight }
      : profileWorldSizeWu(profile);
    const gridSize = actualGrid
      ? { colsX: actualGrid.colsX, colsY: actualGrid.colsY, columns: actualGrid.colsX * actualGrid.colsY }
      : profileGridSize(profile);
    const bytes = actualGrid ? actualGrid.memoryBytes() : profileTypedArrayBytes(profile);
    return (
      `${profile.id} · ${size.widthWu} × ${size.heightWu} wu · lintas ${(size.widthWu / 244).toFixed(1)} s · ` +
      `${gridSize.colsX} × ${gridSize.colsY} kolom · ${(bytes / 1048576).toFixed(1)} MiB typed · ` +
      `voxel ${profile.voxelWu} wu · jalan ${profile.roadWidthWu.dirt}/${profile.roadWidthWu.asphaltCarriageway} wu`
    );
  };

  const updateScaleSummary = (): void => {
    scaleSummary.textContent = scaleSummaryText(readScaleProfile());
  };

  const voxelizeInWorker = (pkg: WorldPackage, masks: WorldMasks, profile: WorldScaleProfile): Promise<VoxelGrid> =>
    new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(new URL('../game/world/voxelizeWorker.ts', import.meta.url), { type: 'module' });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const fail = (error: unknown): void => {
        worker.terminate();
        reject(error instanceof Error ? error : new Error(String(error)));
      };
      worker.onerror = (event) => fail(new Error(event.message || 'Voxelize worker failed.'));
      worker.onmessage = (event: MessageEvent<VoxelizeWorkerResponse>) => {
        const data = event.data;
        if (data.type === 'progress') {
          rebuildProgress.value = data.fraction;
          status.textContent = `Rebuild ${data.stage} ${Math.round(data.fraction * 100)}%…`;
          return;
        }
        if (data.type === 'error') {
          fail(new Error(data.message));
          return;
        }
        worker.terminate();
        const grid = new VoxelGrid(data.worldWidth, data.worldHeight, 0, 0, {
          scale: data.scale,
          prebuiltArrays: {
            heights: data.heights,
            materials: data.materials,
            flags: data.flags,
            deckLevels: data.deckLevels,
          },
        });
        for (const prop of data.props) {
          const { id: _id, ...rest } = prop;
          void _id;
          grid.addProp(rest);
        }
        for (const [chunkKey, blocks] of data.overlays) grid.overlays.set(chunkKey, blocks);
        grid.markAllDirty();
        resolve(grid);
      };
      worker.postMessage({
        pkg,
        masks,
        profile,
        treeSeed: treesSeedJson as [number, number, number][],
        propDensity: 1,
      });
    });

  const rebuildWithProfile = async (profile: WorldScaleProfile): Promise<string> => {
    rebuildProgress.value = 0;
    status.textContent = `Rebuild profil ${profile.id} dimulai…`;
    const registry = await import('../game/world/eventRegistry');
    const basePkg = registry.getAlpinePackage();
    const pkg = cloneWorldPackageWithScaleProfile(basePkg, profile);
    const event = basePkg.events.find((entry) => entry.id === 'grand-tour') ?? basePkg.events[0];
    if (!event) throw new Error('Event grand-tour tidak ditemukan untuk rebuild.');
    const [{ buildEventTrack }, masksModule] = await Promise.all([
      import('../game/world/eventAdapter'),
      import('../game/world/maskLoader'),
    ]);
    const built = buildEventTrack(pkg, event, profile);
    const masks = await masksModule.loadAlpineMasks();
    let grid: VoxelGrid;
    try {
      grid = await voxelizeInWorker(pkg, masks, profile);
    } catch (workerError) {
      status.textContent = `Worker gagal (${workerError instanceof Error ? workerError.message : 'error'}), mencoba rebuild di main thread…`;
      const { voxelizeWorldPackage } = await import('../game/world/voxelizeWorld');
      grid = voxelizeWorldPackage(pkg, masks, {
        profile,
        treeSeed: treesSeedJson as [number, number, number][],
        propDensity: 1,
        onProgress: (stage, fraction) => {
          rebuildProgress.value = fraction;
          status.textContent = `Rebuild ${stage} ${Math.round(fraction * 100)}%…`;
        },
      });
    }
    activeProfileRuntime = { profile, pkg, grid, track: built.track, gates: built.gates };
    activeWorld = { pkg, grid };
    engine.setTrack(built.track, grid, built.gates);
    engine.startExplore('top');
    fillScaleInputs(profile);
    const summary = scaleSummaryText(profile, grid);
    scaleSummary.textContent = summary;
    rebuildProgress.value = 1;
    localStorage.setItem('dbg.scaleProfile', JSON.stringify(profile));
    status.textContent = `Rebuild selesai. ${summary}`;
    return summary;
  };

  const runBenchmark = async (): Promise<Record<string, unknown>> => {
    const snapshotBeforeBuild = engine.debugWorldSnapshot();
    const savedState = {
      god: godModeInput.checked || Number(snapshotBeforeBuild.debugGodMode) === 1,
      freeFly: freeFlyInput.checked || Number(snapshotBeforeBuild.debugFreeFly) === 1,
      autopilot: Number(snapshotBeforeBuild.debugAutopilot) === 1,
      timeScale: Number(snapshotBeforeBuild.debugTimeScale) || 1,
      paused: debugPauseInput.checked || Number(snapshotBeforeBuild.debugPaused) === 1,
      cameraMode: (document.querySelector('canvas')?.dataset.cameraMode ?? 'top') as 'top' | 'chase' | 'cockpit',
      referenceOverlay: overlayInput.checked,
      heatmap: heatmapInput.checked,
      voxelOutline: voxelOutlineInput.checked,
      contactProbe: contactProbeInput.checked,
      routeOverlay: routeOverlayInput.checked,
    };
    const savedPose = {
      x: Number(snapshotBeforeBuild.carX),
      y: Number(snapshotBeforeBuild.carY),
      heading: Number(snapshotBeforeBuild.carHeadingRad) || 0,
    };
    const profile =
      activeProfileRuntime?.profile ??
      resolveActiveWorldScaleProfile({ isMobileLow: detectQualityProfile().propDensity < 1 });
    const buildStartedAt = performance.now();
    await rebuildWithProfile(profile);
    const factorAfterBuild = Number(engine.debugWorldSnapshot().worldWidthWu) / REF_W || PX_TO_WU;
    engine.debugTeleportWu(58 * factorAfterBuild, 1190 * factorAfterBuild);
    engine.debugSetCameraMode('chase');
    // Build time = rebuild in worker + teleport + first streamed chunks,
    // i.e. until the fixed scenario is actually drivable (not a cache hit).
    for (let i = 0; i < 100; i += 1) {
      const report = engine.debugWorldSnapshot();
      if (report.mode === 'explore' && Number(report.activeChunks) > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const buildTimeMs = Math.round(performance.now() - buildStartedAt);
    const before = engine.debugWorldSnapshot();
    engine.debugSetReferenceOverlay(false, Number(opacityInput.value) / 100);
    engine.debugSetSlopeHeatmap(false, Number(heatmapOpacityInput.value) / 100);
    engine.debugSetVoxelOutline(false);
    engine.debugSetContactProbe(false);
    engine.debugSetRouteOverlay(false);
    engine.debugSetFreeFly(false);
    freeFlyInput.checked = false;
    engine.debugSetGodMode(true);
    engine.debugSetTimeScale(1);
    timescaleInput.value = '1';
    timescaleValue.value = '1.0×';
    engine.debugSetPaused(false);
    debugPauseInput.checked = false;
    engine.debugSetAutopilot(true);
    status.textContent = 'Benchmark berjalan 20 detik (chase + autopilot). Jangan pindah tab.';
    const deltas: number[] = [];
    let last = performance.now();
    const benchStart = last;
    let maxQueued = 0;
    let maxAbsLateral = 0;
    let invalidReason: string | null = null;
    let slowSince: number | null = null;
    let lastSpeed = 0;
    let lastGas: boolean | null = null;
    const trace: Array<Record<string, unknown>> = [];
    const slowFrames: Array<Record<string, unknown>> = [];
    const trackWidth = Number(before.trackWidthWu) || 64;
    const graphFactor = Number(before.worldWidthWu) / REF_W || PX_TO_WU;
    const graphSegments: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
    for (const edge of activeWorld?.pkg.graph.edges ?? []) {
      for (let i = 0; i + 1 < edge.points.length; i += 1) {
        graphSegments.push({
          ax: edge.points[i].x * graphFactor,
          ay: edge.points[i].y * graphFactor,
          bx: edge.points[i + 1].x * graphFactor,
          by: edge.points[i + 1].y * graphFactor,
        });
      }
    }
    const distToRoadAxis = (x: number, y: number): number => {
      let best = Infinity;
      for (const seg of graphSegments) {
        const abx = seg.bx - seg.ax;
        const aby = seg.by - seg.ay;
        const lenSq = abx * abx + aby * aby || 1;
        const t = Math.max(0, Math.min(1, ((x - seg.ax) * abx + (y - seg.ay) * aby) / lenSq));
        best = Math.min(best, Math.hypot(x - (seg.ax + abx * t), y - (seg.ay + aby * t)));
      }
      return best;
    };
    let maxDistRoadAxis = 0;
    let axisExceededSince: number | null = null;
    const sampleTimer = window.setInterval(() => {
      const report = engine.debugWorldSnapshot();
      maxQueued = Math.max(maxQueued, Number(report.queuedChunks) || 0);
      const lateral = Math.abs(Number(report.lateralSignedWu) || 0);
      maxAbsLateral = Math.max(maxAbsLateral, lateral);
      const distRoadAxis = distToRoadAxis(Number(report.carX) || 0, Number(report.carY) || 0);
      maxDistRoadAxis = Math.max(maxDistRoadAxis, distRoadAxis);
      const roadHalfWidth =
        (Number(report.currentMaterialId) === 1
          ? profile.roadWidthWu.asphaltCarriageway
          : Number(report.currentMaterialId) === 3
            ? profile.roadWidthWu.dirt
            : trackWidth) / 2;
      lastSpeed = Number(report.carSpeedWuPerSec) || 0;
      lastGas = report.aiGas === null ? null : Boolean(report.aiGas);
      const now = performance.now();
      trace.push({
        tSec: Number(((now - benchStart) / 1000).toFixed(2)),
        x: report.carX,
        y: report.carY,
        s: report.routeDistanceWu,
        lateralWu: report.lateralSignedWu,
        distRoadAxisWu: Number(distRoadAxis.toFixed(2)),
        speedWuPerSec: Number(lastSpeed.toFixed(2)),
        steer: report.aiSteer,
        gas: lastGas,
        brake: report.aiBrake,
        curvature: report.aiCurvature,
        materialId: report.currentMaterialId,
        gradePercent: report.localGradePercent,
        surfaceGrip: report.surfaceGrip,
        surfaceDrag: report.surfaceDrag,
        climbBlockCount: report.climbBlockCount,
        contactDeltaWu: report.contactDeltaWu,
        flags: {
          autopilot: report.debugAutopilot,
          god: report.debugGodMode,
          freeFly: report.debugFreeFly,
          timeScale: report.debugTimeScale,
          paused: report.debugPaused,
        },
      });
      if (lastGas === true && lastSpeed < 20) {
        if (slowSince === null) slowSince = now;
        if (now - slowSince > 3000 && !invalidReason) invalidReason = 'speed below 20 wu/s for over 3s';
      } else {
        slowSince = null;
      }
      if (distRoadAxis > roadHalfWidth) {
        if (axisExceededSince === null) axisExceededSince = now;
        if (now - axisExceededSince > 1000 && !invalidReason) {
          invalidReason = 'distance to road axis above half road width for over 1s';
        }
      } else {
        axisExceededSince = null;
      }
    }, 250);
    let benchAfter: ReturnType<typeof engine.debugWorldSnapshot> | null = null;
    try {
      await new Promise<void>((done) => {
        const frame = (now: number): void => {
          const deltaMs = now - last;
          deltas.push(deltaMs);
          last = now;
          if (slowSince !== null && now - slowSince > 1000) {
            slowFrames.push({
              tSec: Number(((now - benchStart) / 1000).toFixed(3)),
              deltaMs: Number(deltaMs.toFixed(2)),
              speedWuPerSec: Number(lastSpeed.toFixed(2)),
              gas: lastGas,
              slowForMs: Math.round(now - slowSince),
            });
          }
          if (!invalidReason && now - benchStart < 20000) requestAnimationFrame(frame);
          else done();
        };
        requestAnimationFrame(frame);
      });
      benchAfter = engine.debugWorldSnapshot();
    } finally {
      window.clearInterval(sampleTimer);
      engine.debugSetAutopilot(savedState.autopilot);
      engine.debugSetFreeFly(savedState.freeFly);
      freeFlyInput.checked = savedState.freeFly;
      engine.debugSetGodMode(savedState.god);
      godModeInput.checked = savedState.god;
      engine.debugSetTimeScale(savedState.timeScale);
      timescaleInput.value = String(savedState.timeScale);
      timescaleValue.value = `${savedState.timeScale.toFixed(1)}×`;
      engine.debugSetPaused(savedState.paused);
      debugPauseInput.checked = savedState.paused;
      engine.debugSetCameraMode(savedState.cameraMode);
      engine.debugSetReferenceOverlay(savedState.referenceOverlay, Number(opacityInput.value) / 100);
      engine.debugSetSlopeHeatmap(savedState.heatmap, Number(heatmapOpacityInput.value) / 100);
      engine.debugSetVoxelOutline(savedState.voxelOutline);
      voxelOutlineInput.checked = savedState.voxelOutline;
      engine.debugSetContactProbe(savedState.contactProbe);
      contactProbeInput.checked = savedState.contactProbe;
      engine.debugSetRouteOverlay(savedState.routeOverlay);
      routeOverlayInput.checked = savedState.routeOverlay;
      if (Number.isFinite(savedPose.x) && Number.isFinite(savedPose.y) && snapshotBeforeBuild.carX !== null) {
        engine.debugTeleportWu(savedPose.x, savedPose.y, savedPose.heading);
      } else {
        engine.debugResetToRoad();
      }
    }
    deltas.shift();
    deltas.sort((a, b) => a - b);
    const sumMs = deltas.reduce((sum, value) => sum + value, 0);
    const seconds = sumMs / 1000;
    const after = benchAfter ?? engine.debugWorldSnapshot();
    const routeDelta = (Number(after.routeDistanceWu) || 0) - (Number(before.routeDistanceWu) || 0);
    const euclideanDelta = Math.hypot(
      (Number(after.carX) || 0) - (Number(before.carX) || 0),
      (Number(after.carY) || 0) - (Number(before.carY) || 0),
    );
    const distanceTraveledWu = Math.round(routeDelta > 0 ? routeDelta : euclideanDelta);
    if (!invalidReason && distanceTraveledWu < 3000) invalidReason = 'distance traveled below 3000 wu';
    const valid = invalidReason === null;
    const canvas = document.querySelector('canvas');
    const result: Record<string, unknown> = {
      profile: profile.id,
      scenario: 'grand-tour west-gate spawn, chase camera, autopilot, 20s, overlays off',
      measuredAt: new Date().toISOString(),
      headless: false,
      userAgent: navigator.userAgent,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      canvasSize: canvas ? { width: canvas.width, height: canvas.height, qualityTier: canvas.dataset.qualityTier ?? null } : null,
      buildTimeMs,
      frames: deltas.length,
      seconds: Number(seconds.toFixed(3)),
      avgFps: seconds > 0 ? Number((deltas.length / seconds).toFixed(2)) : 0,
      meanFrameMs: deltas.length > 0 ? Number((sumMs / deltas.length).toFixed(2)) : 0,
      p95FrameMs: Number((deltas[Math.floor(deltas.length * 0.95)] ?? 0).toFixed(2)),
      maxFrameMs: Number((deltas[deltas.length - 1] ?? 0).toFixed(2)),
      hitchCountOver50Ms: deltas.filter((value) => value > 50).length,
      maxQueuedChunksDuringRun: maxQueued,
      world: {
        widthWu: after.worldWidthWu,
        heightWu: after.worldHeightWu,
        colsX: after.colsX,
        colsY: after.colsY,
        typedArrayBytes: after.typedArrayBytes,
      },
      start: { x: before.carX, y: before.carY },
      end: { x: after.carX, y: after.carY, routeDistanceWu: after.routeDistanceWu },
      distanceTraveledWu,
      avgSpeedWuPerSec: seconds > 0 ? Number((distanceTraveledWu / seconds).toFixed(2)) : 0,
      maxAbsLateralWu: Number(maxAbsLateral.toFixed(2)),
      maxDistRoadAxisWu: Number(maxDistRoadAxis.toFixed(2)),
      trackWidthWu: trackWidth,
      valid,
      invalidReason,
      trace,
      slowFrames,
      activeChunks: after.activeChunks,
      queuedChunks: after.queuedChunks,
    };
    console.log('[WorldBenchmark]', result);
    status.textContent = valid
      ? `Benchmark VALID: ${result.avgFps} FPS rata-rata | p95 ${result.p95FrameMs} ms | frame maks ${result.maxFrameMs} ms | build ${buildTimeMs} ms | jarak ${distanceTraveledWu} wu.`
      : `Benchmark INVALID (${invalidReason}): jarak ${distanceTraveledWu} wu | frame maks ${result.maxFrameMs} ms | build ${buildTimeMs} ms. Detail di file invalid.`;
    try {
      await fetch('/api/world-bench', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(result),
      });
    } catch {
      // Console output above is the fallback record when the dev endpoint is absent.
    }
    return result;
  };

  const api = {
    teleportPx: async (x: number, y: number) => {
      await ensureWorld();
      const factor = Number(engine.debugWorldSnapshot().worldWidthWu) / REF_W || PX_TO_WU;
      return engine.debugTeleportWu(x * factor, y * factor);
    },
    teleportNode: async (id: string) => {
      const registry = await import('../game/world/eventRegistry');
      const node = registry.getAlpinePackage().graph.nodes.find((entry) => entry.id === id);
      if (!node) return false;
      return api.teleportPx(node.x, node.y);
    },
    setScale: (partial: Record<string, unknown>) => {
      const id = typeof partial.id === 'string' ? partial.id : undefined;
      const base = id ? getWorldScaleProfile(id) : readScaleProfile();
      const next = normalizeWorldScaleProfile(
        {
          ...(partial as Partial<WorldScaleProfile>),
          roadWidthWu: {
            ...base.roadWidthWu,
            ...((partial.roadWidthWu as Partial<WorldScaleProfile['roadWidthWu']> | undefined) ?? {}),
          },
        },
        base,
      );
      localStorage.setItem('dbg.scaleProfile', JSON.stringify(next));
      fillScaleInputs(next);
      updateScaleSummary();
      return next as unknown as Record<string, unknown>;
    },
    setReferenceOverlay: (enabled: boolean, opacity = Number(opacityInput.value) / 100) => {
      engine.debugSetReferenceOverlay(enabled, opacity);
    },
    setSlopeHeatmap: (enabled: boolean, opacity = 0.62) => {
      engine.debugSetSlopeHeatmap(enabled, opacity);
    },
    setVoxelOutline: (enabled: boolean) => {
      engine.debugSetVoxelOutline(enabled);
    },
    setContactProbe: (enabled: boolean) => {
      engine.debugSetContactProbe(enabled);
    },
    setRouteOverlay: (enabled: boolean) => {
      engine.debugSetRouteOverlay(enabled);
    },
    setExploreSurfaceCaps: (caps: { grass?: number; dirt?: number; sand?: number }) => {
      engine.debugSetExploreSurfaceCaps({
        ...(caps.grass !== undefined ? { grass: Number(caps.grass) / 100 } : {}),
        ...(caps.dirt !== undefined ? { dirt: Number(caps.dirt) / 100 } : {}),
        ...(caps.sand !== undefined ? { sand: Number(caps.sand) / 100 } : {}),
      });
    },
    setGradeDragFactor: (factor: number) => {
      engine.debugSetGradeDragFactor(Number(factor));
    },
    resetToRoad: () => engine.debugResetToRoad(),
    elevationData: () => engine.debugElevationData(),
    setTimeScale: (scale: number) => engine.debugSetTimeScale(scale),
    setPaused: (paused: boolean) => {
      engine.debugSetPaused(paused);
    },
    stepFrame: () => engine.debugStepFrame(),
    setGodMode: (enabled: boolean) => {
      engine.debugSetGodMode(enabled);
    },
    setTopSpeedOverride: (topSpeedWuPerSec: number | null) => {
      engine.debugSetTopSpeedOverride(topSpeedWuPerSec);
    },
    setFreeFly: (enabled: boolean) => {
      engine.debugSetFreeFly(enabled);
    },
    spawnCarAtCamera: () => engine.debugSpawnCarAtCamera(),
    benchmark: () => runBenchmark(),
    checks: async () => {
      await ensureWorld();
      const [{ collectWorldChecks }, masksModule] = await Promise.all([
        import('./worldChecks'),
        import('../game/world/maskLoader'),
      ]);
      if (!activeWorld) throw new Error('Dunia belum tersedia untuk pemeriksaan.');
      const masks = await masksModule.loadAlpineMasks();
      return collectWorldChecks(activeWorld.pkg, activeWorld.grid, masks);
    },
    rebuildWorld: async (profileId?: string) => rebuildWithProfile(profileId ? getWorldScaleProfile(profileId) : readScaleProfile()),
    report: () => engine.debugWorldSnapshot(),
    screenshotTop: () => {
      return engine.debugCanvasDataUrl();
    },
  };
  window.__dbg = api;

  const onOverlayChange = async () => {
    const enabled = overlayInput.checked;
    const opacity = Number(opacityInput.value) / 100;
    opacityValue.value = `${Math.round(opacity * 100)}%`;
    try {
      if (enabled) await ensureWorld();
      api.setReferenceOverlay(enabled, opacity);
      status.textContent = enabled ? 'Overlay aktif pada permukaan grid.' : 'Overlay dimatikan.';
    } catch (error) {
      overlayInput.checked = false;
      status.textContent = error instanceof Error ? error.message : 'Gagal mengaktifkan overlay.';
    }
  };
  const onOpacityInput = () => {
    const opacity = Number(opacityInput.value) / 100;
    opacityValue.value = `${Math.round(opacity * 100)}%`;
    if (overlayInput.checked) api.setReferenceOverlay(true, opacity);
  };
  const onHeatmapChange = async () => {
    const opacity = Number(heatmapOpacityInput.value) / 100;
    heatmapOpacityValue.value = `${Math.round(opacity * 100)}%`;
    if (heatmapInput.checked) {
      status.textContent = 'Memuat dunia untuk heatmap…';
      try {
        await ensureWorld();
      } catch (error) {
        heatmapInput.checked = false;
        status.textContent = error instanceof Error ? error.message : 'Gagal memuat dunia.';
        return;
      }
    }
    engine.debugSetSlopeHeatmap(heatmapInput.checked, opacity);
    status.textContent = heatmapInput.checked ? 'Heatmap kemiringan aktif.' : 'Heatmap kemiringan dimatikan.';
  };
  const onVoxelOutlineChange = () => {
    engine.debugSetVoxelOutline(voxelOutlineInput.checked);
    status.textContent = voxelOutlineInput.checked ? 'Outline voxel aktif.' : 'Outline voxel dimatikan.';
  };
  const onHeatmapOpacityInput = () => {
    const opacity = Number(heatmapOpacityInput.value) / 100;
    heatmapOpacityValue.value = `${Math.round(opacity * 100)}%`;
    if (heatmapInput.checked) engine.debugSetSlopeHeatmap(true, opacity);
  };
  const onFreeFlyChange = async () => {
    try {
      if (freeFlyInput.checked) await ensurePlayableWorld();
      api.setFreeFly(freeFlyInput.checked);
      status.textContent = freeFlyInput.checked
        ? 'Free-fly aktif. WASD bergerak, drag mouse melihat, Shift cepat, Ctrl lambat.'
        : 'Free-fly dimatikan; kamera kembali mengikuti mobil.';
    } catch (error) {
      freeFlyInput.checked = false;
      status.textContent = error instanceof Error ? error.message : 'Gagal mengaktifkan free-fly.';
    }
  };
  const onRouteOverlayChange = () => {
    api.setRouteOverlay(routeOverlayInput.checked);
    status.textContent = routeOverlayInput.checked ? 'Overlay rute aktif.' : 'Overlay rute dimatikan.';
  };
  const onContactProbeChange = () => {
    api.setContactProbe(contactProbeInput.checked);
    status.textContent = contactProbeInput.checked ? 'Contact probe aktif.' : 'Contact probe dimatikan.';
  };
  const onGodModeChange = () => {
    api.setGodMode(godModeInput.checked);
    status.textContent = godModeInput.checked ? 'God mode aktif untuk pemain.' : 'God mode dimatikan.';
  };
  const onTopSpeedChange = () => {
    const raw = topSpeedInput.value.trim();
    const value = raw === '' ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value <= 0)) {
      status.textContent = 'TopSpeed override harus berupa angka positif atau kosong.';
      return;
    }
    api.setTopSpeedOverride(value);
    status.textContent = value === null ? 'TopSpeed kembali ke stok mobil.' : `TopSpeed pemain dioverride ke ${value} wu/s.`;
  };
  const onTimescaleInput = () => {
    const scale = api.setTimeScale(Number(timescaleInput.value));
    timescaleValue.value = `${scale.toFixed(1)}×`;
    status.textContent = `Skala waktu debug ${scale.toFixed(1)}×.`;
  };
  const onDebugPauseChange = () => {
    api.setPaused(debugPauseInput.checked);
    status.textContent = debugPauseInput.checked ? 'Simulasi debug dijeda. Gunakan Step untuk maju satu frame.' : 'Simulasi debug dilanjutkan.';
  };
  const onScaleInput = () => {
    updateScaleSummary();
  };
  const onExploreCapsInput = () => {
    api.setExploreSurfaceCaps({
      grass: Number(exploreGrassInput.value),
      dirt: Number(exploreDirtInput.value),
      sand: Number(exploreSandInput.value),
    });
    status.textContent = `Cap explore: rumput ${exploreGrassInput.value}% · tanah ${exploreDirtInput.value}% · pasir ${exploreSandInput.value}%.`;
  };
  const onGradeDragInput = () => {
    const factor = Number(gradeDragInput.value) / 100;
    api.setGradeDragFactor(factor);
    status.textContent =
      factor > 0
        ? `Grade drag explore aktif (faktor ${factor}): tanjakan melambat proporsional grade. Hanya mode explore.`
        : 'Grade drag explore mati (default).';
  };
  const onScalePresetClick = (event: Event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-scale-preset]');
    if (!button) return;
    const profile = getWorldScaleProfile(button.dataset.scalePreset);
    fillScaleInputs(profile);
    updateScaleSummary();
    status.textContent = `Preset ${profile.id} dipilih. Klik Rebuild dunia untuk membangun ulang.`;
  };
  overlayInput.addEventListener('change', onOverlayChange);
  opacityInput.addEventListener('input', onOpacityInput);
  heatmapInput.addEventListener('change', onHeatmapChange);
  voxelOutlineInput.addEventListener('change', onVoxelOutlineChange);
  heatmapOpacityInput.addEventListener('input', onHeatmapOpacityInput);
  freeFlyInput.addEventListener('change', onFreeFlyChange);
  godModeInput.addEventListener('change', onGodModeChange);
  contactProbeInput.addEventListener('change', onContactProbeChange);
  routeOverlayInput.addEventListener('change', onRouteOverlayChange);
  topSpeedInput.addEventListener('change', onTopSpeedChange);
  timescaleInput.addEventListener('input', onTimescaleInput);
  debugPauseInput.addEventListener('change', onDebugPauseChange);
  for (const input of [scalePxInput, scaleVoxelInput, scaleHeightInput, scaleMountainInput, scaleRoadDirtInput, scaleRoadAsphaltInput, scaleRoadLaneInput]) {
    input.addEventListener('input', onScaleInput);
  }
  host.addEventListener('click', onScalePresetClick);
  for (const input of [exploreGrassInput, exploreDirtInput, exploreSandInput]) {
    input.addEventListener('input', onExploreCapsInput);
  }
  gradeDragInput.addEventListener('input', onGradeDragInput);
  const drawElevationOverlay = (): void => {
    const data = api.elevationData();
    if (!data) {
      elevationSummary.textContent = 'Data elevasi tidak tersedia; muat dunia dulu.';
      return;
    }
    const ctx = elevationCanvas.getContext('2d');
    if (!ctx) return;
    elevationCanvas.width = data.cols;
    elevationCanvas.height = data.rows;
    const image = ctx.createImageData(data.cols, data.rows);
    const bandColor = (h: number): [number, number, number] => {
      if (h < 0) return [18, 58, 110];
      if (h < 20) return [34, 110, 96];
      if (h < 80) return [62, 140, 74];
      if (h < 180) return [150, 150, 84];
      if (h < 320) return [168, 118, 72];
      if (h < 500) return [140, 110, 92];
      return [240, 244, 248];
    };
    for (let y = 0; y < data.rows; y += 1) {
      for (let x = 0; x < data.cols; x += 1) {
        const i = y * data.cols + x;
        const h = data.heights[i];
        let [r, g, b] = bandColor(h);
        const level = Math.floor(h / 20);
        const right = x + 1 < data.cols ? data.heights[i + 1] : h;
        const below = y + 1 < data.rows ? data.heights[i + data.cols] : h;
        if (Math.floor(right / 20) !== level || Math.floor(below / 20) !== level) {
          r = Math.round(r * 0.45);
          g = Math.round(g * 0.45);
          b = Math.round(b * 0.45);
        }
        const o = i * 4;
        image.data[o] = r;
        image.data[o + 1] = g;
        image.data[o + 2] = b;
        image.data[o + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    elevationSummary.textContent =
      `Elevasi ${Math.round(data.minWu)}…${Math.round(data.maxWu)} wu · kontur tiap 20 wu · ` +
      'biru <0 · hijau <80 · tanah <180 · cokelat <320 · abu <500 · salju ≥500.';
  };
  const onElevationOverlayChange = () => {
    elevationCanvas.style.display = elevationOverlayInput.checked ? 'block' : 'none';
    if (elevationOverlayInput.checked) drawElevationOverlay();
  };
  elevationOverlayInput.addEventListener('change', onElevationOverlayChange);

  const onClick = async (event: Event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'close') {
      host.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    } else if (action === 'teleport') {
      status.textContent = 'Memuat dunia alpine…';
      try {
        const ok = await api.teleportPx(Number(xInput.value), Number(yInput.value));
        status.textContent = ok ? 'Pemain dipindahkan ke titik yang dipilih.' : 'Teleport gagal. Mulai jelajah dahulu.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Gagal memuat dunia.';
      }
    } else if (action === 'snapshot') {
      status.textContent = 'Menyiapkan raster top-down seluruh dunia…';
      try {
        await ensureWorld();
        const dataUrl = api.screenshotTop();
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = 'world-top-orthographic.png';
        link.click();
        status.textContent = 'Raster top-down ortografik seluruh grid disimpan.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Gagal membuat raster ortografik.';
      }
    } else if (action === 'report') {
      try {
        await navigator.clipboard.writeText(JSON.stringify(api.report(), null, 2));
        status.textContent = 'Snapshot metrik disalin.';
      } catch {
        status.textContent = JSON.stringify(api.report());
      }
    } else if (action === 'checks') {
      const list = host.querySelector<HTMLOListElement>('[data-check-results]')!;
      status.textContent = 'Memeriksa graf, terrain, dek, event, dan prop…';
      button.disabled = true;
      try {
        const results = await api.checks();
        const violations = results.reduce((sum, check) => sum + (check.informational ? 0 : check.violations), 0);
        host.querySelector<HTMLElement>('[data-check-empty]')!.hidden = true;
        list.replaceChildren(...results.map((check) => {
          const item = document.createElement('li');
          const summary = document.createElement('p');
          const statusLabel = check.informational ? 'INFO' : check.violations === 0 ? 'PASS' : 'ISSUE';
          summary.textContent = `${statusLabel} · ${check.label}: ${check.violations}`;
          item.append(summary);
          if (check.examples.length > 0) {
            const examples = document.createElement('ul');
            for (const example of check.examples) {
              const entry = document.createElement('li');
              const jump = document.createElement('button');
              jump.type = 'button';
              jump.dataset.checkX = String(example.x);
              jump.dataset.checkY = String(example.y);
              jump.textContent = `${example.message} · teleport`;
              entry.append(jump);
              examples.append(entry);
            }
            item.append(examples);
          }
          return item;
        }));
        status.textContent = `${results.length} pemeriksaan selesai · ${violations} pelanggaran tercatat.`;
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Pemeriksaan gagal.';
      } finally {
        button.disabled = false;
      }
    } else if (action === 'rebuild-scale') {
      button.disabled = true;
      try {
        await api.rebuildWorld();
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Rebuild gagal.';
      } finally {
        button.disabled = false;
      }
    } else if (action === 'benchmark') {
      button.disabled = true;
      try {
        await runBenchmark();
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Benchmark gagal.';
      } finally {
        button.disabled = false;
      }
    } else if (action === 'reset-road') {
      const ok = api.resetToRoad();
      status.textContent = ok ? 'Mobil ditaruh kembali di as jalan.' : 'Reset ke jalan gagal; mulai jelajah dahulu.';
    } else if (action === 'return-car') {
      freeFlyInput.checked = false;
      api.setFreeFly(false);
      status.textContent = 'Kamera kembali mengikuti mobil.';
    } else if (action === 'spawn-car') {
      try {
        await ensurePlayableWorld();
        const ok = api.spawnCarAtCamera();
        status.textContent = ok ? 'Mobil dipindahkan ke titik kamera dengan heading kamera.' : 'Spawn di kamera gagal; aktifkan free-fly/teleport dahulu.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Spawn di kamera gagal.';
      }
    } else if (action === 'step-frame') {
      try {
        await ensurePlayableWorld();
        const ok = api.stepFrame();
        status.textContent = ok ? `Step selesai. elapsed=${number(api.report().elapsed, 4)} s.` : 'Step gagal; tidak ada simulasi yang dapat dimajukan.';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Step gagal.';
      }
    } else if (action === 'reset-speed') {
      topSpeedInput.value = '';
      api.setTopSpeedOverride(null);
      status.textContent = 'TopSpeed kembali ke stok mobil.';
    } else if (action === 'map-target') {
      const image = button.querySelector('img');
      const rect = image?.getBoundingClientRect();
      if (rect) {
        const pointer = event as MouseEvent;
        const x = (pointer.detail === 0 ? 0.5 : (pointer.clientX - rect.left) / rect.width) * 2576;
        const y = (pointer.detail === 0 ? 0.5 : (pointer.clientY - rect.top) / rect.height) * 1449;
        status.textContent = 'Memuat dunia alpine…';
        const ok = await api.teleportPx(x, y);
        status.textContent = ok ? `Teleport ke ${x.toFixed(0)} px, ${y.toFixed(0)} px.` : 'Teleport gagal.';
      }
    }
  };
  const onCheckExampleClick = async (event: Event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-check-x][data-check-y]');
    if (!target) return;
    const x = Number(target.dataset.checkX);
    const y = Number(target.dataset.checkY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    await api.teleportPx(x, y);
    status.textContent = `Teleport ke temuan (${x.toFixed(1)}, ${y.toFixed(1)} px).`;
  };
  host.addEventListener('click', onClick);
  host.addEventListener('click', onCheckExampleClick);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.textContent = 'WORLD DEBUG';
  toggle.setAttribute('aria-label', 'Toggle world debug panel');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.style.cssText = 'position:fixed;z-index:10001;right:12px;bottom:12px;min-height:44px;padding:8px 12px;background:#0c1820;color:#f5ebd2;border:2px solid #f5ebd2;box-shadow:3px 3px 0 #ff8f3d;font:700 12px system-ui;cursor:pointer';
  document.body.append(toggle);
  const togglePanel = () => {
    host.hidden = !host.hidden;
    toggle.setAttribute('aria-expanded', String(!host.hidden));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.code !== 'Backquote' || event.repeat) return;
    const target = event.target as HTMLElement | null;
    if (target?.matches('input,textarea,select,[contenteditable="true"]')) return;
    event.preventDefault();
    togglePanel();
  };
  toggle.addEventListener('click', togglePanel);
  window.addEventListener('keydown', onKeyDown);

  try {
    const saved = localStorage.getItem('dbg.scaleProfile');
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<WorldScaleProfile>;
      fillScaleInputs(normalizeWorldScaleProfile(parsed, getWorldScaleProfile(parsed.id)));
    } else {
      fillScaleInputs(
        resolveActiveWorldScaleProfile({ isMobileLow: detectQualityProfile().propDensity < 1 }),
      );
    }
  } catch {
    // Ignore malformed debug-only scale preferences.
  }
  updateScaleSummary();

  if (new URLSearchParams(location.search).get('debug') === '1') {
    host.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
  }

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKeyDown);
    host.removeEventListener('click', onClick);
    host.removeEventListener('click', onCheckExampleClick);
    overlayInput.removeEventListener('change', onOverlayChange);
    opacityInput.removeEventListener('input', onOpacityInput);
    heatmapInput.removeEventListener('change', onHeatmapChange);
    voxelOutlineInput.removeEventListener('change', onVoxelOutlineChange);
    heatmapOpacityInput.removeEventListener('input', onHeatmapOpacityInput);
    freeFlyInput.removeEventListener('change', onFreeFlyChange);
    godModeInput.removeEventListener('change', onGodModeChange);
    contactProbeInput.removeEventListener('change', onContactProbeChange);
    routeOverlayInput.removeEventListener('change', onRouteOverlayChange);
    topSpeedInput.removeEventListener('change', onTopSpeedChange);
    timescaleInput.removeEventListener('input', onTimescaleInput);
    debugPauseInput.removeEventListener('change', onDebugPauseChange);
    for (const input of [scalePxInput, scaleVoxelInput, scaleHeightInput, scaleMountainInput, scaleRoadDirtInput, scaleRoadAsphaltInput, scaleRoadLaneInput]) {
      input.removeEventListener('input', onScaleInput);
    }
    host.removeEventListener('click', onScalePresetClick);
    for (const input of [exploreGrassInput, exploreDirtInput, exploreSandInput]) {
      input.removeEventListener('input', onExploreCapsInput);
    }
    gradeDragInput.removeEventListener('input', onGradeDragInput);
    elevationOverlayInput.removeEventListener('change', onElevationOverlayChange);
    engine.debugSetReferenceOverlay(false, 0);
    engine.debugSetSlopeHeatmap(false, 0.62);
    engine.debugSetVoxelOutline(false);
    engine.debugSetContactProbe(false);
    engine.debugSetRouteOverlay(false);
    engine.debugSetFreeFly(false);
    engine.debugSetAutopilot(false);
    engine.debugSetPaused(false);
    engine.debugSetGodMode(false);
    engine.debugSetTopSpeedOverride(null);
    engine.debugSetTimeScale(1);
    toggle.removeEventListener('click', togglePanel);
    host.remove();
    toggle.remove();
    style.remove();
    delete window.__dbg;
  };
}
