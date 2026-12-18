/**
 * Live 3-Minute Clinical Vital Trends Strip (Adaptive Day & Night Single-Series Chart).
 */
import React, { useState } from 'react';
import { TrendingUp, X } from 'lucide-react';
import type { VitalTrendPoint } from '../types/monitor';

interface VitalTrendsStripProps {
  points: VitalTrendPoint[];
  onClose: () => void;
}

type TrendMetric = 'hr' | 'spo2' | 'map' | 'etco2';

const METRICS: {
  id: TrendMetric;
  label: string;
  unit: string;
  colorVar: string;
  min: number;
  max: number;
}[] = [
  { id: 'hr', label: 'Heart Rate', unit: 'bpm', colorVar: 'var(--vp-ecg)', min: 0, max: 260 },
  { id: 'spo2', label: 'SpO₂', unit: '%', colorVar: 'var(--vp-spo2)', min: 50, max: 100 },
  { id: 'map', label: 'MAP', unit: 'mmHg', colorVar: 'var(--vp-abp)', min: 0, max: 160 },
  { id: 'etco2', label: 'EtCO₂', unit: 'mmHg', colorVar: 'var(--vp-etco2)', min: 0, max: 80 },
];

export const VitalTrendsStrip: React.FC<VitalTrendsStripProps> = ({ points, onClose }) => {
  const [metric, setMetric] = useState<TrendMetric>('hr');
  const meta = METRICS.find((m) => m.id === metric) || METRICS[0];

  const values = points.map((p) => p[metric]);
  const latest = values.length > 0 ? values[values.length - 1] : null;
  const peak = values.length > 0 ? Math.max(...values) : null;
  const trough = values.length > 0 ? Math.min(...values) : null;

  const yMax =
    metric === 'hr' && peak !== null && peak > meta.max
      ? Math.ceil(peak / 50) * 50
      : meta.max;
  const yMin = meta.min;
  const yRange = Math.max(1, yMax - yMin);
  const yTicks = [yMax, Math.round(yMin + yRange * 0.66), Math.round(yMin + yRange * 0.33), yMin];

  const W = 540;
  const H = 104;
  const padL = 38;
  const padR = 10;
  const padT = 8;
  const padB = 14;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const polylinePoints = points
    .map((pt, idx) => {
      const x = padL + (points.length <= 1 ? plotW : (idx / (points.length - 1)) * plotW);
      const clamped = Math.max(yMin, Math.min(yMax, pt[metric]));
      const y = padT + plotH * (1 - (clamped - yMin) / yRange);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <section
      aria-label="Live clinical vital trends"
      className="border-t border-[var(--vp-monitor-border)] bg-[var(--vp-surface-alt)] px-3 py-2"
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-3.5 w-3.5 text-[var(--alnas-cyan)]" />
          <span className="text-xs font-bold text-[var(--vp-text)]">Live Trend ({points.length}s)</span>

          <div className="flex items-center gap-1 border-l border-[var(--vp-border)] pl-2">
            {METRICS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMetric(m.id)}
                className={`cursor-pointer border-b-2 px-2 py-0.5 text-xs font-semibold transition ${
                  metric === m.id
                    ? 'border-[var(--alnas-cyan)] text-[var(--vp-text)]'
                    : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="font-mono-num text-[var(--vp-text)]">
            Now: <strong style={{ color: meta.colorVar }}>{latest ?? '—'}</strong> {meta.unit}
          </span>
          <span className="font-mono-num hidden text-[var(--vp-muted)] sm:inline">
            Min {trough ?? '—'} · Max {peak ?? '—'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Hide trend strip"
            className="cursor-pointer rounded p-1 text-[var(--vp-muted)] hover:bg-[var(--vp-hover)] hover:text-[var(--vp-text)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-[96px] w-full"
        role="img"
        aria-label={`${meta.label} trend over time`}
      >
        {yTicks.map((tick) => {
          const y = padT + plotH * (1 - (tick - yMin) / yRange);
          return (
            <g key={tick}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--vp-border)" strokeWidth="1" />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fill="var(--vp-muted)"
                fontSize="11"
                fontFamily="JetBrains Mono, monospace"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {points.length > 1 && (
          <polyline
            fill="none"
            stroke={meta.colorVar}
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polylinePoints}
          />
        )}
      </svg>
    </section>
  );
};
