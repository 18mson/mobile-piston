'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameEngine } from '../../game/engine';
import {
  serializeCustomTrackJson,
  parseCustomTrackJson,
  type CustomTrackEntry,
} from '../../game/voxel/customTrack';
import {
  VoxelEditorController,
  type EditorPaintKind,
  type EditorPropToolKind,
  type EditorToolMode,
} from '../../game/voxel/editorController';
import { BackIcon } from '../ActionIcons';
import styles from './trackEditor.module.css';

const PAINT_LABELS: Array<{ kind: EditorPaintKind; label: string }> = [
  { kind: 'asphalt', label: 'Aspal' },
  { kind: 'dirt', label: 'Tanah' },
  { kind: 'puddle', label: 'Genangan' },
  { kind: 'ice', label: 'Es' },
  { kind: 'sand', label: 'Pasir' },
  { kind: 'boost', label: 'Boost' },
  { kind: 'grass', label: 'Rumput' },
  { kind: 'wall', label: 'Tembok' },
];

const PROP_LABELS: Array<{ kind: EditorPropToolKind; label: string }> = [
  { kind: 'tire-stack', label: 'Ban' },
  { kind: 'crate', label: 'Peti' },
  { kind: 'tree', label: 'Pohon' },
  { kind: 'conifer', label: 'Pinus' },
  { kind: 'erase', label: 'Hapus Prop' },
];

export default function TrackEditorScreen({
  controller,
  engine,
  onSave,
  onTestDrive,
  onBack,
  onImportEntry,
}: {
  controller: VoxelEditorController;
  engine: GameEngine | null;
  onSave: (entry: CustomTrackEntry) => void;
  onTestDrive: (controller: VoxelEditorController) => void;
  onBack: () => void;
  onImportEntry: (entry: CustomTrackEntry) => void;
}) {
  const [name, setName] = useState(controller.trackName);
  const [tool, setTool] = useState<EditorToolMode>(controller.tool);
  const [paintKind, setPaintKind] = useState<EditorPaintKind>(controller.paintKind);
  const [propKind, setPropKind] = useState<EditorPropToolKind>(controller.propKind);
  const [brushSize, setBrushSize] = useState(controller.brushRadiusWu);
  const [panMode, setPanMode] = useState(false);
  const [connected, setConnected] = useState(() => controller.validate().connected);
  const [notice, setNotice] = useState('');
  const [, setTick] = useState(0);

  const draggingRef = useRef<'none' | 'paint' | 'pan'>('none');
  const lastClientRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastWorldRef = useRef<{ x: number; y: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshValidation = useCallback(() => {
    setConnected(controller.validate().connected);
    setTick((v) => v + 1);
  }, [controller]);

  useEffect(() => {
    setName(controller.trackName);
    refreshValidation();
  }, [controller, refreshValidation]);

  const selectTool = (nextTool: EditorToolMode) => {
    setPanMode(false);
    setTool(nextTool);
    controller.tool = nextTool;
  };

  const applyStrokeAt = (clientX: number, clientY: number) => {
    if (!engine) return;
    const worldPt = engine.screenToWorld(clientX, clientY);
    if (!worldPt) return;
    let yaw = 0;
    if (lastWorldRef.current) {
      const dx = worldPt.x - lastWorldRef.current.x;
      const dy = worldPt.y - lastWorldRef.current.y;
      if (Math.hypot(dx, dy) > 1) yaw = Math.atan2(dy, dx);
    }
    lastWorldRef.current = worldPt;
    const changed = controller.applyAt(worldPt.x, worldPt.y, yaw);
    if (changed) {
      if (controller.tool === 'prop') engine.refreshEditorProps();
      refreshValidation();
    }
  };

  const handlePointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.currentTarget.setPointerCapture(ev.pointerId);
    lastClientRef.current = { x: ev.clientX, y: ev.clientY };
    if (panMode || ev.button === 2 || ev.shiftKey) {
      draggingRef.current = 'pan';
      return;
    }
    draggingRef.current = 'paint';
    lastWorldRef.current = null;
    controller.beginStroke();
    applyStrokeAt(ev.clientX, ev.clientY);
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current === 'none') return;
    if (draggingRef.current === 'pan') {
      const dx = ev.clientX - lastClientRef.current.x;
      const dy = ev.clientY - lastClientRef.current.y;
      lastClientRef.current = { x: ev.clientX, y: ev.clientY };
      engine?.panEditor(-dx * 1.6, -dy * 1.6);
      return;
    }
    applyStrokeAt(ev.clientX, ev.clientY);
  };

  const handlePointerUp = () => {
    draggingRef.current = 'none';
    lastWorldRef.current = null;
  };

  const handleSave = () => {
    controller.trackName = name.trim() || 'SIRKUIT KUSTOM';
    const check = controller.validate();
    setConnected(check.connected);
    if (!check.connected) {
      setNotice('Jalur terputus antara checkpoint! Perbaiki jalan sebelum menyimpan.');
      return;
    }
    const entry = controller.exportEntry();
    onSave(entry);
    setNotice(`Lintasan "${entry.name}" tersimpan.`);
  };

  const handleExport = () => {
    controller.trackName = name.trim() || 'SIRKUIT KUSTOM';
    const entry = controller.exportEntry();
    const json = serializeCustomTrackJson(entry);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.mpvox.json`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice('File .mpvox.json diekspor.');
  };

  const handleImportFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const text = await file.text();
    const parsed = parseCustomTrackJson(text);
    if (!parsed) {
      setNotice('File tidak valid.');
      return;
    }
    onImportEntry(parsed);
    setNotice(`Lintasan "${parsed.name}" dimuat.`);
  };

  return (
    <section className={styles.editorOverlay} aria-label="Editor Lintasan Voxel">
      <header className={styles.topBar}>
        <button
          type="button"
          className="btn btn-quiet btn-icon-only"
          onClick={onBack}
          aria-label="Kembali ke pilih lintasan"
          title="Kembali"
        >
          <BackIcon />
        </button>

        <input
          type="text"
          className={styles.nameInput}
          aria-label="Nama lintasan"
          maxLength={32}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            controller.trackName = e.target.value;
          }}
        />

        <span className={`${styles.statusBadge} ${connected ? styles.statusOk : styles.statusBroken}`}>
          {connected ? `Jalur Sah (${controller.gates.length} Gate)` : 'Jalur Terputus'}
        </span>

        <button
          type="button"
          className="btn btn-quiet"
          disabled={!controller.history.canUndo}
          onClick={() => {
            if (controller.undo()) refreshValidation();
          }}
        >
          Undo
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          disabled={!controller.history.canRedo}
          onClick={() => {
            if (controller.redo()) refreshValidation();
          }}
        >
          Redo
        </button>

        <button type="button" className="btn btn-quiet" onClick={handleExport}>
          Ekspor
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => fileInputRef.current?.click()}>
          Impor
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.mpvox.json"
          style={{ display: 'none' }}
          onChange={handleImportFile}
        />

        <span className={styles.spacer} />
        {notice && <span className={styles.notice} role="status">{notice}</span>}

        <button type="button" className="btn btn-quiet" onClick={handleSave}>
          Simpan
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            controller.trackName = name.trim() || 'SIRKUIT KUSTOM';
            const check = controller.validate();
            setConnected(check.connected);
            if (!check.connected) {
              setNotice('Perbaiki jalur yang terputus sebelum Test Drive.');
              return;
            }
            onTestDrive(controller);
          }}
        >
          Test Drive
        </button>
      </header>

      <div
        className={styles.canvasHitArea}
        data-pan={panMode}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={(e) => engine?.zoomEditor(e.deltaY * 0.12)}
      />

      <footer className={styles.bottomDock}>
        <div className={styles.toolRow}>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={!panMode && tool === 'paint'}
            onClick={() => selectTool('paint')}
          >
            Cat
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={!panMode && tool === 'raise'}
            onClick={() => selectTool('raise')}
          >
            Naik
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={!panMode && tool === 'lower'}
            onClick={() => selectTool('lower')}
          >
            Turun
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={!panMode && tool === 'flatten'}
            onClick={() => selectTool('flatten')}
          >
            Rata
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={!panMode && tool === 'ramp'}
            onClick={() => selectTool('ramp')}
          >
            Ramp
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={!panMode && tool === 'prop'}
            onClick={() => selectTool('prop')}
          >
            Prop
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={!panMode && tool === 'gate'}
            onClick={() => selectTool('gate')}
          >
            Gate
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            data-active={panMode}
            onClick={() => setPanMode((v) => !v)}
          >
            Geser Kamera
          </button>

          <button type="button" className={styles.toolBtn} onClick={() => engine?.zoomEditor(-22)}>
            +Zoom
          </button>
          <button type="button" className={styles.toolBtn} onClick={() => engine?.zoomEditor(22)}>
            -Zoom
          </button>

          <label className={styles.brushWrap}>
            Kuas: {brushSize} wu
            <input
              type="range"
              min={8}
              max={36}
              step={2}
              value={brushSize}
              onChange={(e) => {
                const v = Number(e.target.value);
                setBrushSize(v);
                controller.setBrushRadius(v);
              }}
            />
          </label>
        </div>

        {tool === 'paint' && !panMode && (
          <div className={styles.subRow}>
            {PAINT_LABELS.map((item) => (
              <button
                key={item.kind}
                type="button"
                className={styles.toolBtn}
                data-active={paintKind === item.kind}
                onClick={() => {
                  setPaintKind(item.kind);
                  controller.paintKind = item.kind;
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {tool === 'prop' && !panMode && (
          <div className={styles.subRow}>
            {PROP_LABELS.map((item) => (
              <button
                key={item.kind}
                type="button"
                className={styles.toolBtn}
                data-active={propKind === item.kind}
                onClick={() => {
                  setPropKind(item.kind);
                  controller.propKind = item.kind;
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </footer>
    </section>
  );
}
