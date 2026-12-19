/**
 * All-Vitals Interactive Scrub Deck (SimMon-style vertical drag + click-to-precision-tune).
 * Exposes ALL 8 physiological parameters (HR, SBP, DBP, SpO2, EtCO2, RR, Temp, CVP)
 * simultaneously from any Controller tab without switching screens.
 */
import React, { useRef, useState } from 'react';
import type { PatientState } from '../types/monitor';

export type VitalKey = 'hr' | 'sbp' | 'dbp' | 'spo2' | 'etco2' | 'rr' | 'temp' | 'cvp';

interface VitalMeta {
  key: VitalKey;
  shortLabel: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  bigStep: number;
  colorVar: string;
  quickValues: number[];
}

export const ALL_VITALS_META: VitalMeta[] = [
  {
    key: 'hr',
    shortLabel: 'HR',
    label: 'Heart Rate',
    unit: 'bpm',
    min: 0,
    max: 450,
    step: 1,
    bigStep: 20,
    colorVar: 'var(--vp-ecg)',
    quickValues: [35, 75, 130, 180, 250, 300, 400],
  },
  {
    key: 'sbp',
    shortLabel: 'SBP',
    label: 'Systolic BP',
    unit: 'mmHg',
    min: 0,
    max: 300,
    step: 1,
    bigStep: 10,
    colorVar: 'var(--vp-abp)',
    quickValues: [0, 70, 90, 120, 150, 180, 220],
  },
  {
    key: 'dbp',
    shortLabel: 'DBP',
    label: 'Diastolic BP',
    unit: 'mmHg',
    min: 0,
    max: 200,
    step: 1,
    bigStep: 10,
    colorVar: 'var(--vp-abp)',
    quickValues: [0, 40, 60, 78, 95, 115, 130],
  },
  {
    key: 'spo2',
    shortLabel: 'SpO₂',
    label: 'SpO₂ Saturation',
    unit: '%',
    min: 0,
    max: 100,
    step: 1,
    bigStep: 5,
    colorVar: 'var(--vp-spo2)',
    quickValues: [58, 75, 84, 90, 95, 99, 100],
  },
  {
    key: 'etco2',
    shortLabel: 'EtCO₂',
    label: 'End-Tidal CO₂',
    unit: 'mmHg',
    min: 0,
    max: 100,
    step: 1,
    bigStep: 5,
    colorVar: 'var(--vp-etco2)',
    quickValues: [0, 12, 24, 38, 50, 65, 80],
  },
  {
    key: 'rr',
    shortLabel: 'RR',
    label: 'Resp Rate',
    unit: '/min',
    min: 0,
    max: 80,
    step: 1,
    bigStep: 4,
    colorVar: 'var(--vp-resp)',
    quickValues: [0, 6, 12, 16, 24, 34, 48],
  },
  {
    key: 'temp',
    shortLabel: 'TEMP',
    label: 'Temperature',
    unit: '°C',
    min: 30,
    max: 43,
    step: 0.1,
    bigStep: 1,
    colorVar: 'var(--vp-temp)',
    quickValues: [34.5, 36.8, 38.2, 39.4, 40.5, 41.5],
  },
  {
    key: 'cvp',
    shortLabel: 'CVP',
    label: 'Central Venous Pressure',
    unit: 'mmHg',
    min: 0,
    max: 35,
    step: 1,
    bigStep: 3,
    colorVar: 'var(--vp-cvp)',
    quickValues: [2, 6, 10, 15, 20, 26],
  },
];

interface AllVitalsBarProps {
  state: PatientState;
  transitionSec: number;
  onPatch: (patch: Partial<PatientState>, transitionSec?: number, reason?: string) => void;
}

export const AllVitalsBar: React.FC<AllVitalsBarProps> = ({ state, transitionSec, onPatch }) => {
  const [selectedKey, setSelectedKey] = useState<VitalKey>('hr');
  const dragRef = useRef<{
    key: VitalKey;
    y: number;
    startVal: number;
    lastVal: number;
    moved: boolean;
  } | null>(null);

  const activeMeta = ALL_VITALS_META.find((m) => m.key === selectedKey) || ALL_VITALS_META[0];
  const activeValue = state[activeMeta.key];

  const clampFor = (meta: VitalMeta, raw: number): number => {
    const safe = Number.isFinite(raw) ? raw : meta.min;
    const rounded = meta.step < 1 ? Number(safe.toFixed(1)) : Math.round(safe);
    return Math.max(meta.min, Math.min(meta.max, rounded));
  };

  const commitVital = (meta: VitalMeta, nextVal: number, logEntry = true) => {
    const val = clampFor(meta, nextVal);
    if (meta.key === 'sbp') {
      const nextPulseless = val === 0;
      const nextAbp = nextPulseless
        ? 'pulseless'
        : state.abpVariant === 'pulseless'
        ? 'normal'
        : state.abpVariant;
      const nextDbp = nextPulseless
        ? 0
        : state.dbp === 0
        ? Math.max(20, Math.round(val * 0.62))
        : Math.min(state.dbp, Math.max(0, val - 5));
      onPatch(
        { sbp: val, dbp: nextDbp, pulseless: nextPulseless, abpVariant: nextAbp },
        transitionSec,
        logEntry ? `SBP → ${val}/${nextDbp} mmHg` : ''
      );
      return;
    }
    if (meta.key === 'dbp') {
      const nextSbp = val > state.sbp ? Math.min(300, val + 10) : state.sbp;
      onPatch(
        { dbp: val, sbp: nextSbp },
        transitionSec,
        logEntry ? `DBP → ${nextSbp}/${val} mmHg` : ''
      );
      return;
    }
    onPatch(
      { [meta.key]: val } as Partial<PatientState>,
      transitionSec,
      logEntry ? `${meta.shortLabel} → ${val} ${meta.unit}` : ''
    );
  };

  const handleTilePointerDown = (meta: VitalMeta, e: React.PointerEvent<HTMLButtonElement>) => {
    setSelectedKey(meta.key);
    // Preserve native vertical page scrolling on touch screens; enable drag-scrub on mouse/pen
    if (e.pointerType === 'touch') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const startVal = state[meta.key];
    dragRef.current = { key: meta.key, y: e.clientY, startVal, lastVal: startVal, moved: false };
  };

  const handleTilePointerMove = (meta: VitalMeta, e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current || dragRef.current.key !== meta.key) return;
    const dy = dragRef.current.y - e.clientY;
    if (Math.abs(dy) >= 4) {
      dragRef.current.moved = true;
      const steps = Math.round(dy / 5);
      const next = clampFor(meta, dragRef.current.startVal + steps * meta.step);
      if (next !== dragRef.current.lastVal) {
        dragRef.current.lastVal = next;
        // Skip per-pixel CodeTrack log spam during active drag; commit final log on release!
        commitVital(meta, next, false);
      }
    }
  };

  const handleTilePointerUp = (meta: VitalMeta) => {
    if (dragRef.current && dragRef.current.moved && dragRef.current.lastVal !== dragRef.current.startVal) {
      commitVital(meta, dragRef.current.lastVal, true);
    }
    dragRef.current = null;
  };

  const handleTilePointerCancel = () => {
    dragRef.current = null;
  };

  return (
    <div className="space-y-2 border-b border-[var(--vp-border)] bg-[var(--vp-surface)] p-2.5">
      {/* 8-VITAL INSTANT SCRUB GRID (Tap to tune OR drag ↕ directly on any tile) */}
      <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8 xl:grid-cols-4" role="group" aria-label="All vital signs quick scrubbers">
        {ALL_VITALS_META.map((meta) => {
          const isSelected = selectedKey === meta.key;
          const val = state[meta.key];
          const formatted = meta.step < 1 ? val.toFixed(1) : String(Math.round(val));
          return (
            <button
              key={meta.key}
              type="button"
              onPointerDown={(e) => handleTilePointerDown(meta, e)}
              onPointerMove={(e) => handleTilePointerMove(meta, e)}
              onPointerUp={() => handleTilePointerUp(meta)}
              onPointerCancel={handleTilePointerCancel}
              onClick={() => setSelectedKey(meta.key)}
              aria-pressed={isSelected}
              title={`Tap to tune (or drag vertically with mouse) to adjust ${meta.label}`}
              className={`flex min-h-[54px] cursor-pointer md:cursor-ns-resize select-none flex-col items-start justify-between rounded-md border px-2.5 py-1.5 text-left transition ${
                isSelected
                  ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-ground)] hover:border-[var(--alnas-cyan)]/50'
              }`}
            >
              <span className="flex w-full items-center justify-between text-[13px] font-bold leading-none text-[var(--vp-muted)]">
                <span>{meta.shortLabel}</span>
                <span aria-hidden="true" className="opacity-65">↕</span>
              </span>
              <span
                className="vp-num mt-1 text-[17px] leading-none font-extrabold"
                style={{ color: meta.colorVar }}
              >
                {formatted}
              </span>
            </button>
          );
        })}
      </div>

      {/* PRECISION TUNER FOR SELECTED VITAL */}
      <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <div className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-[13px] font-bold" style={{ color: activeMeta.colorVar }}>
              {activeMeta.label}
            </span>
            <span className="text-[13px] text-[var(--vp-muted)]">
              ({activeMeta.min}–{activeMeta.max} {activeMeta.unit})
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => commitVital(activeMeta, activeValue - activeMeta.bigStep)}
              aria-label={`Decrease ${activeMeta.label} by ${activeMeta.bigStep}`}
              className="min-h-[32px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-[13px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              −{activeMeta.bigStep}
            </button>
            <button
              type="button"
              onClick={() => commitVital(activeMeta, activeValue - activeMeta.step)}
              aria-label={`Decrease ${activeMeta.label} by ${activeMeta.step}`}
              className="min-h-[32px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-[13px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              −
            </button>
            <input
              type="number"
              min={activeMeta.min}
              max={activeMeta.max}
              step={activeMeta.step}
              aria-label={activeMeta.label}
              value={activeValue}
              onChange={(e) => commitVital(activeMeta, Number(e.target.value))}
              style={{ color: activeMeta.colorVar }}
              className="vp-num min-h-[32px] w-16 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-1.5 text-center text-sm font-bold"
            />
            <button
              type="button"
              onClick={() => commitVital(activeMeta, activeValue + activeMeta.step)}
              aria-label={`Increase ${activeMeta.label} by ${activeMeta.step}`}
              className="min-h-[32px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-[13px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => commitVital(activeMeta, activeValue + activeMeta.bigStep)}
              aria-label={`Increase ${activeMeta.label} by ${activeMeta.bigStep}`}
              className="min-h-[32px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-[13px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              +{activeMeta.bigStep}
            </button>
          </div>
        </div>

        <input
          type="range"
          min={activeMeta.min}
          max={activeMeta.max}
          step={activeMeta.step}
          aria-label={`${activeMeta.label} slider`}
          value={activeValue}
          onChange={(e) => commitVital(activeMeta, Number(e.target.value))}
          className="vp-slider w-full"
        />

        <div className="mt-2 flex flex-wrap gap-1">
          {activeMeta.quickValues.map((qv) => (
            <button
              key={qv}
              type="button"
              onClick={() => commitVital(activeMeta, qv)}
              className={`vp-num min-h-[30px] cursor-pointer rounded border px-2.5 text-[13px] font-semibold transition ${
                Math.abs(activeValue - qv) < activeMeta.step * 0.6
                  ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
              }`}
            >
              {qv}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
