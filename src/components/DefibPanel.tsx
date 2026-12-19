/**
 * Hospital Defibrillator, SYNC Cardioversion, Transcutaneous Pacer, Magnet & CPR Dock.
 * Supports safe Disarm, auto-disarm on energy change, demand TCP status, persistent 2-min CPR timer,
 * and WCAG 2.2 AA contrast across Day & Night modes.
 */
import React, { useEffect, useState } from 'react';
import { Activity, Check, HeartPulse, Magnet, Radio, ShieldAlert, X, Zap } from 'lucide-react';
import type { PatientState } from '../types/monitor';
import { isTcpCapturing } from '../engine/clinicalHelpers';

const ENERGY_STEPS = [5, 10, 12, 15, 20, 24, 30, 40, 50, 70, 80, 100, 120, 150, 200, 300, 360];

interface DefibPanelProps {
  state: PatientState;
  onUpdateDefib: (patch: Partial<PatientState['defib']>, logMsg?: string) => void;
  onCharge: () => void;
  onDisarm?: () => void;
  onDeliverShock: () => void;
  onApplyMagnet?: () => void;
  onToggleCpr: () => void;
  cprStartedAt?: number | null;
}

export const DefibPanel: React.FC<DefibPanelProps> = ({
  state,
  onUpdateDefib,
  onCharge,
  onDisarm,
  onDeliverShock,
  onApplyMagnet,
  onToggleCpr,
  cprStartedAt = null,
}) => {
  const { defib } = state;
  const [cprElapsed, setCprElapsed] = useState(0);

  useEffect(() => {
    if (!state.cprActive) {
      setCprElapsed(0);
      return;
    }
    const base = cprStartedAt ?? Date.now();
    const tick = () => setCprElapsed(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [state.cprActive, cprStartedAt]);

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
    // Auto-disarm whenever clinician changes energy setting while charged/charging
    if (defib.charged || defib.charging) {
      onDisarm?.();
    }
    onUpdateDefib({ energyJoules: ENERGY_STEPS[nextIdx], charged: false, charging: false });
  };

  const tcpCapturing = isTcpCapturing(state);
  const isVf = state.rhythm === 'vfib_coarse' || state.rhythm === 'vfib_fine';
  const isDemandInhibited =
    defib.pacerActive &&
    !isVf &&
    state.rhythm !== 'asystole' &&
    defib.pacerMa >= defib.pacerThresholdMa &&
    defib.pacerRate <= state.hr;

  const isMagnetIndicated =
    state.rhythm === 'paced_pmt' || state.rhythm === 'paced_oversensing' || state.rhythm === 'paced_runaway';

  const jPerKg = (defib.energyJoules / Math.max(1, state.weightKg)).toFixed(1);
  const mins = String(Math.floor(cprElapsed / 60)).padStart(2, '0'); // taste-skill-ignore
  const secs = String(cprElapsed % 60).padStart(2, '0'); // taste-skill-ignore

  return (
    <div className="grid grid-cols-1 gap-2 border-t border-[var(--vp-monitor-border)] bg-[var(--vp-surface-alt)] p-2.5 lg:grid-cols-12">
      {/* ZONE 1: DEFIBRILLATOR & CARDIOVERSION */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-3 py-2 lg:col-span-6">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Zap className="h-4 w-4 text-[var(--alnas-warm)]" aria-hidden="true" />
            <span className="text-[13px] font-bold text-[var(--vp-text)]">Defib</span>
          </div>
          {state.profile !== 'adult' && (
            <span className="vp-num rounded border border-[var(--alnas-purple)]/40 bg-[var(--vp-picu-bg)] px-1.5 py-0.5 text-[12px] font-bold text-[var(--alnas-purple)]">
              {jPerKg} J/kg
            </span>
          )}
          <div className="flex items-center rounded-md border border-[var(--vp-control-border)] bg-[var(--vp-ground)]">
            <button
              type="button"
              onClick={() => stepEnergy(-1)}
              aria-label="Decrease defibrillator energy"
              className="min-h-[36px] min-w-[32px] cursor-pointer px-1.5 text-sm font-bold text-[var(--vp-text)] hover:bg-[var(--vp-hover)]"
            >
              −
            </button>
            <div className="vp-num min-w-[58px] px-1 text-center text-sm font-bold text-[var(--alnas-warm)]">
              {defib.energyJoules} J
            </div>
            <button
              type="button"
              onClick={() => stepEnergy(1)}
              aria-label="Increase defibrillator energy"
              className="min-h-[36px] min-w-[32px] cursor-pointer px-1.5 text-sm font-bold text-[var(--vp-text)] hover:bg-[var(--vp-hover)]"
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
            className={`min-h-[36px] cursor-pointer rounded-md border px-2.5 text-[13px] font-bold transition ${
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
            className={`min-h-[36px] cursor-pointer rounded-md border px-3 text-[13px] font-bold transition ${
              defib.charged
                ? 'border-[#FA9E00] bg-[#FA9E00] text-[#020D19]'
                : defib.charging
                ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                : 'border-[var(--vp-warn-border)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)] hover:opacity-90'
            }`}
          >
            {defib.charging ? 'Charging…' : defib.charged ? 'Ready' : 'Charge'}
          </button>

          {(defib.charging || defib.charged) && onDisarm && (
            <button
              type="button"
              onClick={onDisarm}
              aria-label="Disarm defibrillator"
              title="Disarm charged capacitor (X)"
              className="flex min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-[12.5px] font-bold text-[var(--vp-text)] transition hover:border-[var(--alnas-heart)] hover:text-[var(--alnas-heart)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Disarm
            </button>
          )}

          <button
            type="button"
            onClick={onDeliverShock}
            disabled={!defib.charged}
            className={`min-h-[36px] flex items-center gap-1 rounded-md px-3 text-[13px] font-extrabold uppercase transition ${
              defib.charged
                ? 'cursor-pointer bg-[#C91423] text-white hover:bg-[#A6101D]'
                : 'cursor-not-allowed border border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)]'
            }`}
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            Shock
          </button>

          {defib.shockCount > 0 && (
            <span
              className="vp-num rounded border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2 py-1 text-[11.5px] font-bold text-[var(--vp-muted)]"
              title="Total shocks delivered in session"
            >
              Shocks: {defib.shockCount}
            </span>
          )}
        </div>
      </div>

      {/* ZONE 2: TRANSCUTANEOUS PACER & MAGNET */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-3 py-2 lg:col-span-4">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onUpdateDefib(
                { pacerActive: !defib.pacerActive },
                `Transcutaneous Pacer ${!defib.pacerActive ? 'STARTED' : 'STOPPED'}`
              )
            }
            aria-pressed={defib.pacerActive}
            className={`min-h-[36px] flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-bold transition ${
              defib.pacerActive
                ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
            }`}
          >
            <Radio className="h-4 w-4 text-[var(--alnas-cyan)]" aria-hidden="true" />
            Pacer {defib.pacerActive ? 'ON' : 'OFF'}
          </button>

          {isMagnetIndicated && onApplyMagnet && (
            <button
              type="button"
              onClick={onApplyMagnet}
              title="Apply clinical pacemaker magnet (DOO/VOO asynchronous override)"
              className="flex min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[var(--alnas-purple)] bg-[var(--vp-picu-bg)] px-2 text-[12px] font-bold text-[var(--alnas-purple)] transition hover:opacity-90"
            >
              <Magnet className="h-3.5 w-3.5" aria-hidden="true" />
              Magnet
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-[13px] text-[var(--vp-muted)]">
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
              className="vp-num min-h-[34px] w-14 rounded border border-[var(--vp-control-border)] bg-[var(--vp-ground)] px-1 text-center text-[13px] font-bold text-[var(--vp-ecg)]"
            />
          </label>

          <label className="flex items-center gap-1 text-[13px] text-[var(--vp-muted)]">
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
              className="vp-num min-h-[34px] w-14 rounded border border-[var(--vp-control-border)] bg-[var(--vp-ground)] px-1 text-center text-[13px] font-bold text-[var(--alnas-warm)]"
            />
          </label>
        </div>

        {defib.pacerActive && (
          <span
            className={`rounded px-2 py-0.5 text-[12px] font-bold ${
              tcpCapturing
                ? 'bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
                : 'bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
            }`}
          >
            {tcpCapturing ? (
              <span className="inline-flex items-center gap-1">
                Capture <Check className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            ) : isVf ? (
              'No Capture (VF)'
            ) : isDemandInhibited ? (
              'Inhibited (Sensed)'
            ) : (
              `<${defib.pacerThresholdMa} mA`
            )}
          </span>
        )}
      </div>

      {/* ZONE 3: CPR METRONOME & PERSISTENT 2-MIN TIMER */}
      <div className="flex items-center gap-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-2 lg:col-span-2">
        <button
          type="button"
          onClick={onToggleCpr}
          aria-pressed={state.cprActive}
          className={`min-h-[36px] flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2.5 text-[13px] font-bold transition ${
            state.cprActive
              ? 'border-[#C91423] bg-[#C91423] text-white'
              : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-text)] hover:border-[var(--alnas-heart)]'
          }`}
        >
          {state.cprActive ? (
            <Activity className="h-4 w-4" aria-hidden="true" />
          ) : (
            <HeartPulse className="h-4 w-4 text-[var(--alnas-heart)]" aria-hidden="true" />
          )}
          <span className="vp-num">{state.cprActive ? `CPR ${mins}:${secs}` : 'Start CPR'}</span>
        </button>

        {state.cprActive && cprElapsed > 0 && cprElapsed % 120 >= 115 && (
          <span className="flex items-center gap-1 rounded bg-[var(--vp-warn-bg)] px-1.5 py-1 text-[12px] font-bold text-[var(--alnas-warm)]">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" /> Check
          </span>
        )}
      </div>
    </div>
  );
};
