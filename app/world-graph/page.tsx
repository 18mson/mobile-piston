'use client';

/**
 * W2 graph overlay viewer ("graphEditor" dev page, plan §9.2).
 * Shows the reference topdown, the final masks and the curated RoadGraph
 * stacked in the same pixel space (2576x1449) so curation mistakes are
 * visible as graph lines leaving their roads.
 *
 * Scope note: this is a viewer with edge inspection (layer toggles,
 * surface filter, click-to-inspect incl. connector flag, W2.1).
 * Interactive editing (snap/merge/spur/delete, attribute editing)
 * is not implemented yet — see docs/world/w2-report.md.
 */
import { useState } from 'react';
import referenceImg from '../../docs/world/reference_topdown.jpg';
import asphaltMaskImg from '../../src/game/world/packages/alpine/masks/asphalt.png';
import dirtMaskImg from '../../src/game/world/packages/alpine/masks/dirt.png';
import graphJson from '../../src/game/world/packages/alpine/graph.json';
import type { RoadGraph, Surface } from '../../src/game/world/worldPackage';

const graph = graphJson as RoadGraph;
const HUB_LABELS = new Set(['west-gate', 'pit', 'east-junction', 'west-hairpin', 'east-forest', 'south-rim']);

type SurfaceFilter = Surface | 'all';

export default function WorldGraphPage() {
  const [showReference, setShowReference] = useState(true);
  const [showAsphaltMask, setShowAsphaltMask] = useState(false);
  const [showDirtMask, setShowDirtMask] = useState(false);
  const [showGraph, setShowGraph] = useState(true);
  const [filter, setFilter] = useState<SurfaceFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const visibleEdges = graph.edges.filter((e) => filter === 'all' || e.surface === filter);
  const hubNodes = graph.nodes.filter((n) => HUB_LABELS.has(n.id));
  const selected = graph.edges.find((e) => e.id === selectedId) ?? null;
  const selectedLength = selected
    ? Math.round(selected.points.reduce((sum, p, i) => (i === 0 ? sum : sum + Math.hypot(p.x - selected.points[i - 1].x, p.y - selected.points[i - 1].y)), 0))
    : 0;

  return (
    <main style={{ minHeight: '100vh', background: '#0c1820', color: '#e8f1f5', padding: 16, fontFamily: 'monospace' }}>
      <h1 style={{ fontSize: 18, margin: '0 0 4px' }}>Alpine world graph — overlay viewer (W2.1)</h1>
      <p style={{ margin: '0 0 12px', color: '#9db8c4', fontSize: 13 }}>
        {graph.nodes.length} nodes · {graph.edges.length} edges · reference 2576×1449 px · regenerate with
        <code> npm run world:curate </code> and check with <code> npm run world:verify </code>
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 12, fontSize: 13 }}>
        <label><input type="checkbox" checked={showReference} onChange={(e) => setShowReference(e.target.checked)} /> Reference</label>
        <label><input type="checkbox" checked={showAsphaltMask} onChange={(e) => setShowAsphaltMask(e.target.checked)} /> Asphalt mask</label>
        <label><input type="checkbox" checked={showDirtMask} onChange={(e) => setShowDirtMask(e.target.checked)} /> Dirt mask</label>
        <label><input type="checkbox" checked={showGraph} onChange={(e) => setShowGraph(e.target.checked)} /> Graph</label>
        <span>
          Surface:{' '}
          {(['all', 'asphalt', 'dirt'] as SurfaceFilter[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilter(s)}
              style={{
                marginRight: 4,
                padding: '2px 8px',
                cursor: 'pointer',
                background: filter === s ? '#2b6b82' : '#16303c',
                color: '#e8f1f5',
                border: '1px solid #2b4c5c',
                borderRadius: 4,
              }}
            >
              {s}
            </button>
          ))}
        </span>
      </div>

      <div style={{ position: 'relative', width: '100%', aspectRatio: '2576 / 1449', background: '#000', border: '1px solid #2b4c5c' }}>
        {showReference && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={referenceImg.src} alt="Reference topdown" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill' }} />
        )}
        {showAsphaltMask && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={asphaltMaskImg.src} alt="Asphalt mask" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill', opacity: 0.55 }} />
        )}
        {showDirtMask && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={dirtMaskImg.src} alt="Dirt mask" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill', opacity: 0.55 }} />
        )}
        {showGraph && (
          <svg viewBox="0 0 2576 1449" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
            {visibleEdges.map((edge) => {
              const isDeck = edge.id.endsWith('-deck');
              const isSelected = edge.id === selectedId;
              const stroke = isDeck ? '#ff4fd8' : edge.connector ? '#ffffff' : edge.surface === 'asphalt' ? '#22d3ee' : '#fbbf24';
              const d = edge.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
              return (
                <path
                  key={edge.id}
                  d={d}
                  stroke={stroke}
                  strokeWidth={isSelected ? 7 : edge.layer !== 0 ? 4 : 2.5}
                  fill="none"
                  opacity={0.9}
                  strokeDasharray={!isDeck && edge.connector ? '10 6' : undefined}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setSelectedId(edge.id)}
                />
              );
            })}
            {hubNodes.map((node) => (
              <g key={node.id}>
                <circle cx={node.x} cy={node.y} r={10} fill="#ffffff" stroke="#0c1820" strokeWidth={2} />
                <text x={node.x + 14} y={node.y + 4} fontSize={20} fill="#ffffff" stroke="#0c1820" strokeWidth={3} paintOrder="stroke">
                  {node.id}
                </text>
              </g>
            ))}
          </svg>
        )}
      </div>

      {selected && (
        <p style={{ marginTop: 12, fontSize: 13, color: '#e8f1f5' }}>
          Selected: <code>{selected.id}</code> · {selected.surface} · widthPx {selected.widthPx} · layer {selected.layer}
          {selected.connector ? ' · connector (mask-gap bridge)' : ''} · length {selectedLength} px · {selected.a} → {selected.b}
        </p>
      )}

      <p style={{ marginTop: 12, color: '#9db8c4', fontSize: 13 }}>
        Cyan = asphalt · amber = dirt · magenta = deck piece (D1–D10) · white dashed = connector · white dots = hubs.
        Click an edge to inspect it. Precision numbers: docs/world/verify-report.md · Diff images: docs/world/verify/.
      </p>
    </main>
  );
}
