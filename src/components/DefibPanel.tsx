/**
 * Re-organized Hospital Defibrillator, SYNC Cardioversion, Transcutaneous Pacer & CPR Dock.
 * Clean 3-zone structure adapted seamlessly for both Day (Morning) & Night (Dark ICU) modes.
 */
import React, { useEffect, useState } from 'react';
import { Activity, Check, HeartPulse, Radio, ShieldAlert, Zap } from 'lucide-react';
import type { PatientState } from '../types/monitor';

const ENERGY_STEPS = [5, 10, 12, 15, 20, 24, 30, 40, 50, 70, 80, 100, 120, 150, 200, 300, 360];

interface DefibPanelProps {
  state: PatientState;
  onUpdateDefib: (patch: Partial<PatientState['defib']>, logMsg?: string) => void;
  onCharge: () => void;
  onDeliverShock: () => void;
  onToggleCpr: () => void;
}

export const DefibPanel: React.FC<DefibPanelProps> = ({
  state,
  onUpdateDefib,
  onCharge,
  onDeliverShock,
  onToggleCpr,
}) => {
  const { defib } = state;
  const [cprElapsed, setCprElapsed] = useState(0);

  useEffect(() => {
    if (!state.cprActive) {
      setCprElapsed(0);
      return;
    }
    const id = window.setInterval(() => setCprElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [state.cprActive]);

  const stepEnergy = (dir: -1 | 1) => {
    let closestIdx = 0;
    let bestDiff = Infinity;
    ENERGY_STEPS.forEach((val, idx) => {
      const d = Math.abs(val - defib.energyJoules);
      if (d < bestDiff) {
        bestDiff = d;
        closestIdx = idx;
      }
    });
    const nextIdx = Math.max(0, Math.min(ENERGY_STEPS.length - 1, closestIdx + dir));
    onUpdateDefib({ energyJoules: ENERGY_STEPS[nextIdx] });
  };

  const tcpCapturing =
    defib.pacerActive &&
    defib.pacerMa >= defib.pacerThresholdMa &&
    state.rhythm !== 'vfib_coarse' &&
    state.rhythm !== 'vfib_fine';

  const jPerKg = (defib.energyJoules / Math.max(1, state.weightKg)).toFixed(1);
  const mins = String(Math.floor(cprElapsed / 60)).padStart(2, '0');
  const secs = String(cprElapsed % 60).padStart(2, '0');

  return (
    <div className="grid grid-cols-1 gap-2 border-t border-[var(--vp-monitor-border)] bg-[var(--vp-surface-alt)] p-2.5 lg:grid-cols-12">
      {/* ZONE 1: DEFIBRILLATOR & CARDIOVERSION */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-3 py-2 lg:col-span-6">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Zap className="h-4 w-4 text-[var(--alnas-warm)]" />
            <span className="text-xs font-bold text-[var(--vp-text)]">Defib</span>
          </div>
          {state.profile !== 'adult' && (
            <span className="font-mono-num rounded border border-[var(--alnas-cyan)]/40 bg-[var(--vp-active-bg)] px-1.5 py-0.5 text-xs font-semibold text-[var(--alnas-cyan-strong)]">
              {jPerKg} J/kg
            </span>
          )}
          <div className="flex items-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)]">
            <button
              type="button"
              onClick={() => stepEnergy(-1)}
              aria-label="Decrease defibrillator energy"
              className="min-h-[34px] min-w-[30px] cursor-pointer px-1.5 text-sm font-bold text-[var(--vp-text)] hover:bg-[var(--vp-hover)]"
            >
              −
            </button>
            <div className="font-mono-num min-w-[56px] px-1 text-center text-sm font-bold text-[var(--alnas-warm)]">
              {defib.energyJoules} J
            </div>
            <button
              type="button"
              onClick={() => stepEnergy(1)}
              aria-label="Increase defibrillator energy"
              className="min-h-[34px] min-w-[30px] cursor-pointer px-1.5 text-sm font-bold text-[var(--vp-text)] hover:bg-[var(--vp-hover)]"
            >
              +
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onUpdateDefib(
                { syncMode: !defib.syncMode },
                `SYNC Cardioversion ${!defib.syncMode ? 'ENABLED' : 'DISABLED'}`
              )
            }
            aria-pressed={defib.syncMode}
            className={`min-h-[34px] cursor-pointer rounded-md border px-2.5 text-xs font-bold transition ${
              defib.syncMode
                ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
            }`}
          >
            SYNC {defib.syncMode ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={onCharge}
            disabled={defib.charging}
            className={`min-h-[34px] cursor-pointer rounded-md border px-3 text-xs font-bold transition ${
              defib.charged
                ? 'border-[var(--alnas-warm)] bg-[var(--alnas-warm)] text-white'
                : defib.charging
                ? 'animate-pulse border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                : 'border-[var(--vp-warn-border)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)] hover:opacity-90'
            }`}
          >
            {defib.charging ? 'Charging…' : defib.charged ? 'Ready' : 'Charge'}
          </button>

          <button
            type="button"
            onClick={onDeliverShock}
            disabled={!defib.charged}
            className={`min-h-[34px] flex items-center gap-1 rounded-md px-3 text-xs font-extrabold uppercase transition ${
              defib.charged
                ? 'cursor-pointer bg-[#e11d48] text-white hover:bg-[#be123c]'
                : 'cursor-not-allowed border border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)]'
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            Shock {defib.shockCount > 0 ? `#${defib.shockCount}` : ''}
          </button>
        </div>
      </div>

      {/* ZONE 2: TRANSCUTANEOUS PACER */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-3 py-2 lg:col-span-4">
        <button
          type="button"
          onClick={() =>
            onUpdateDefib(
              { pacerActive: !defib.pacerActive },
              `Transcutaneous Pacer ${!defib.pacerActive ? 'STARTED' : 'STOPPED'}`
            )
          }
          aria-pressed={defib.pacerActive}
          className={`min-h-[34px] flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-bold transition ${
            defib.pacerActive
              ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
              : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
          }`}
        >
          <Radio className="h-3.5 w-3.5 text-[var(--alnas-cyan)]" />
          Pacer {defib.pacerActive ? 'ON' : 'OFF'}
        </button>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-[var(--vp-muted)]">
            <span>Rate</span>
            <input
              type="number"
              min={30}
              max={180}
              step={5}
              aria-label="Pacer rate in pulses per minute"
              value={defib.pacerRate}
              onChange={(e) =>
                onUpdateDefib({ pacerRate: Math.max(30, Math.min(180, Number(e.target.value) || 70)) })
              }
              className="font-mono-num min-h-[32px] w-13 rounded border border-[var(--vp-border)] bg-[var(--vp-ground)] px-1 text-center text-xs font-bold text-[var(--vp-ecg)]"
            />
          </label>

          <label className="flex items-center gap-1 text-xs text-[var(--vp-muted)]">
            <span>mA</span>
            <input
              type="number"
              min={0}
              max={200}
              step={5}
              aria-label="Pacer output in milliamps"
              value={defib.pacerMa}
              onChange={(e) =>
                onUpdateDefib({ pacerMa: Math.max(0, Math.min(200, Number(e.target.value) || 0)) })
              }
              className="font-mono-num min-h-[32px] w-13 rounded border border-[var(--vp-border)] bg-[var(--vp-ground)] px-1 text-center text-xs font-bold text-[var(--alnas-warm)]"
            />
          </label>
        </div>

        {defib.pacerActive && (
          <span
            className={`rounded px-2 py-0.5 text-xs font-bold ${
              tcpCapturing
                ? 'bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
                : 'bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
            }`}
          >
            {tcpCapturing ? (
              <span className="inline-flex items-center gap-1">
                Capture <Check className="h-3 w-3" />
              </span>
            ) : (
              `<${defib.pacerThresholdMa} mA`
            )}
          </span>
        )}
      </div>

      {/* ZONE 3: CPR METRONOME & 2-MIN TIMER */}
      <div className="flex items-center gap-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-2 lg:col-span-2">
        <button
          type="button"
          onClick={onToggleCpr}
          aria-pressed={state.cprActive}
          className={`min-h-[34px] flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-bold transition ${
            state.cprActive
              ? 'border-[#e11d48] bg-[#e11d48] text-white'
              : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-text)] hover:border-[var(--alnas-heart)]'
          }`}
        >
          {state.cprActive ? (
            <Activity className="h-3.5 w-3.5 animate-pulse" />
          ) : (
            <HeartPulse className="h-3.5 w-3.5 text-[var(--alnas-heart)]" />
          )}
          <span className="font-mono-num">{state.cprActive ? `CPR ${mins}:${secs}` : 'Start CPR'}</span>
        </button>

        {state.cprActive && cprElapsed > 0 && cprElapsed % 120 >= 115 && (
          <span className="flex items-center gap-1 rounded bg-[var(--vp-warn-bg)] px-1.5 py-1 text-xs font-bold text-[var(--alnas-warm)]">
            <ShieldAlert className="h-3.5 w-3.5" /> Check
          </span>
        )}
      </div>
    </div>
  );
};
