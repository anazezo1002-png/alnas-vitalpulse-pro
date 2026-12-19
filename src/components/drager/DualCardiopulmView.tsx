/**
 * Integrated Dual Cardiopulmonary ICU Station (Cardiac Monitor LEFT + Dräger Ventilator RIGHT)
 * with Live Cause -> Effect -> Bedside Intervention Teaching Strip and Auto-Physiology Coupling.
 * Uses matchMedia so hidden mobile/tablet pane does not run a background 60fps canvas loop.
 */
import React, { useEffect, useState } from 'react';
import { Activity, ArrowRight, HeartPulse, Link2, RotateCcw, Wind, Zap } from 'lucide-react';
import type {
  DefibState,
  EcgDisplayMode,
  PatientState,
  VentilatorState,
  VentManeuver,
  VitalTrendPoint,
} from '../../types/monitor';
import type { ActiveAlarm } from '../../engine/transitionEngine';
import type { VentTelemetry } from '../../engine/ventilator';
import { buildLiveReasoningStrip, COUPLED_ICU_CASES } from '../../engine/cardiopulmCoupling';
import { MonitorView } from '../MonitorView';
import { DragerVentView } from './DragerVentView';

interface DualCardiopulmViewProps {
  state: PatientState;
  stateRef: React.MutableRefObject<PatientState>;
  shockSignalRef: React.MutableRefObject<number>;
  alarms: ActiveAlarm[];
  trends: VitalTrendPoint[];
  showTrends: boolean;
  ventTelemetry: VentTelemetry;
  activeManeuver: VentManeuver;
  maneuverRemainingSec: number;
  ventAudioPausedSec: number;
  isDarkTheme: boolean;
  audioActive: boolean;
  transitionCountdownSec: number;
  onToggleTrends: () => void;
  onBeatPulse?: () => void;
  onToggleMuteAlarms: () => void;
  qrsBeepMuted?: boolean;
  autoMuteQrsDuringCpr?: boolean;
  onToggleQrsBeep?: () => void;
  onUpdateDefib: (patch: Partial<DefibState>, reason?: string) => void;
  onCharge: () => void;
  onDisarm?: () => void;
  onDeliverShock: () => void;
  onApplyMagnet?: () => void;
  onToggleCpr: () => void;
  cprStartedAt?: number | null;
  onNibpMeasure: () => void;
  onChangeDisplayMode: (mode: EcgDisplayMode) => void;
  onDismissCue: () => void;
  onUpdateVent: (patch: Partial<VentilatorState>, reason?: string) => void;
  onTriggerManeuver: (kind: VentManeuver, durationSec?: number) => void;
  onPauseVentAudio: () => void;
  onApplyCoupledCase: (caseId: string) => void;
  onApplyCoupledRescue: (caseId: string) => void;
  onResetAll: () => void;
}

export const DualCardiopulmView: React.FC<DualCardiopulmViewProps> = ({
  state,
  stateRef,
  shockSignalRef,
  alarms,
  trends,
  showTrends,
  ventTelemetry,
  activeManeuver,
  maneuverRemainingSec,
  ventAudioPausedSec,
  isDarkTheme,
  audioActive,
  transitionCountdownSec,
  onToggleTrends,
  onBeatPulse,
  onToggleMuteAlarms,
  qrsBeepMuted,
  autoMuteQrsDuringCpr = true,
  onToggleQrsBeep,
  onUpdateDefib,
  onCharge,
  onDisarm,
  onDeliverShock,
  onApplyMagnet,
  onToggleCpr,
  cprStartedAt = null,
  onNibpMeasure,
  onChangeDisplayMode,
  onDismissCue,
  onUpdateVent,
  onTriggerManeuver,
  onPauseVentAudio,
  onApplyCoupledCase,
  onApplyCoupledRescue,
  onResetAll,
}) => {
  const [mobilePane, setMobilePane] = useState<'cardiac' | 'ventilator'>('ventilator');
  const [isXl, setIsXl] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1280px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1280px)');
    const sync = () => setIsXl(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const reasoning = buildLiveReasoningStrip(state, ventTelemetry);
  const showCardiacPane = isXl || mobilePane === 'cardiac';
  const showVentPane = isXl || mobilePane === 'ventilator';

  const severityBorder =
    reasoning.severity === 'critical'
      ? 'border-[var(--alnas-heart)] bg-[var(--vp-danger-bg)]'
      : reasoning.severity === 'warning'
      ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)]'
      : 'border-[var(--vp-border)] bg-[var(--vp-surface)]';

  return (
    <div className="flex flex-col gap-2 xl:h-full xl:min-h-0">
      {/* TOP COUPLED SCENARIO & AUTO-PHYSIOLOGY CONTROL STRIP */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--vp-border)] bg-[var(--vp-surface)] px-3.5 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onUpdateVent(
                { couplingEnabled: !state.vent.couplingEnabled },
                `Auto-Physiology Coupling ${!state.vent.couplingEnabled ? 'ON' : 'OFF'}`
              )
            }
            aria-pressed={state.vent.couplingEnabled}
            className={`flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-extrabold transition ${
              state.vent.couplingEnabled
                ? 'border-[var(--alnas-emerald)] bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
                : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>Coupling: {state.vent.couplingEnabled ? 'ON' : 'OFF'}</span>
          </button>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {COUPLED_ICU_CASES.map((c) => {
              const active = state.vent.activeCoupledCaseId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onApplyCoupledCase(c.id)}
                  className={`min-h-[30px] shrink-0 cursor-pointer rounded-md border px-2.5 text-[12px] font-bold transition ${
                    active
                      ? 'border-[#0074A8] bg-[#0074A8] text-white'
                      : c.profile === 'infant'
                      ? 'border-[var(--alnas-purple)]/45 bg-[var(--vp-picu-bg)] text-[var(--alnas-purple)] hover:border-[var(--alnas-purple)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-text)] hover:border-[#0074A8]'
                  }`}
                >
                  {c.shortName}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Mobile/Tablet Pane Switcher (< xl) */}
          <div className="flex rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-0.5 xl:hidden">
            <button
              type="button"
              aria-pressed={mobilePane === 'cardiac'}
              onClick={() => setMobilePane('cardiac')}
              className={`flex min-h-[28px] cursor-pointer items-center gap-1 rounded px-2 text-[12px] font-bold ${
                mobilePane === 'cardiac' ? 'bg-[#0076A3] text-white' : 'text-[var(--vp-muted)]'
              }`}
            >
              <HeartPulse className="h-3.5 w-3.5" />
              <span>Monitor</span>
            </button>
            <button
              type="button"
              aria-pressed={mobilePane === 'ventilator'}
              onClick={() => setMobilePane('ventilator')}
              className={`flex min-h-[28px] cursor-pointer items-center gap-1 rounded px-2 text-[12px] font-bold ${
                mobilePane === 'ventilator' ? 'bg-[#0074A8] text-white' : 'text-[var(--vp-muted)]'
              }`}
            >
              <Wind className="h-3.5 w-3.5" />
              <span>Dräger</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onResetAll}
            className="flex min-h-[30px] cursor-pointer items-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* MAIN SIDE-BY-SIDE CARDIAC MONITOR + DRÄGER VENTILATOR */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 xl:grid-cols-12">
        {showCardiacPane && (
          <div className="min-h-0 xl:col-span-6">
            <MonitorView
              state={state}
              stateRef={stateRef}
              shockSignalRef={shockSignalRef}
              alarms={alarms}
              trends={trends}
              showTrends={showTrends}
              onToggleTrends={onToggleTrends}
              onBeatPulse={onBeatPulse}
              onToggleMuteAlarms={onToggleMuteAlarms}
              qrsBeepMuted={qrsBeepMuted}
              autoMuteQrsDuringCpr={autoMuteQrsDuringCpr}
              onToggleQrsBeep={onToggleQrsBeep}
              onUpdateDefib={onUpdateDefib}
              onCharge={onCharge}
              onDisarm={onDisarm}
              onDeliverShock={onDeliverShock}
              onApplyMagnet={onApplyMagnet}
              onToggleCpr={onToggleCpr}
              cprStartedAt={cprStartedAt}
              onNibpMeasure={onNibpMeasure}
              onChangeDisplayMode={onChangeDisplayMode}
              onDismissCue={onDismissCue}
              transitionCountdownSec={transitionCountdownSec}
              compact
            />
          </div>
        )}

        {showVentPane && (
          <div className="min-h-0 xl:col-span-6">
            <DragerVentView
              state={state}
              tel={ventTelemetry}
              activeManeuver={activeManeuver}
              maneuverRemainingSec={maneuverRemainingSec}
              ventAudioPausedSec={ventAudioPausedSec}
              isDarkTheme={isDarkTheme}
              audioActive={audioActive}
              compact
              onUpdateVent={onUpdateVent}
              onTriggerManeuver={onTriggerManeuver}
              onPauseAudio={onPauseVentAudio}
            />
          </div>
        )}
      </div>

      {/* BOTTOM LIVE CAUSE → EFFECT → BEDSIDE ACTION REASONING BAR */}
      <div
        className={`flex shrink-0 flex-col gap-2 rounded-lg border px-3.5 py-2.5 lg:flex-row lg:items-center lg:justify-between ${severityBorder}`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="h-4 w-4 shrink-0 text-[var(--alnas-cyan-strong)]" />
            <span className="text-[13px] font-extrabold text-[var(--vp-text)]">{reasoning.title}</span>
            <span className="rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 py-0.5 text-[11.5px] font-bold text-[var(--vp-muted)]">
              {reasoning.subtitle}
            </span>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-[var(--vp-text)]">
            <span>
              <strong className="text-[var(--alnas-cyan-strong)]">Cause:</strong> {reasoning.causeText}
            </span>
            <ArrowRight className="hidden h-3.5 w-3.5 shrink-0 text-[var(--alnas-warm)] sm:inline" aria-hidden="true" />
            <span>
              <strong className="text-[var(--vp-abp)]">Effect:</strong> {reasoning.effectText}
            </span>
            <ArrowRight className="hidden h-3.5 w-3.5 shrink-0 text-[var(--alnas-emerald)] sm:inline" aria-hidden="true" />
            <span>
              <strong className="text-[var(--alnas-emerald)]">Action:</strong> {reasoning.actionText}
            </span>
          </div>
        </div>

        {reasoning.caseId && reasoning.interventionLabel && (
          <button
            type="button"
            onClick={() => onApplyCoupledRescue(reasoning.caseId!)}
            className="flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#0074A8] px-3.5 text-[13px] font-extrabold text-white transition hover:bg-[#005B85]"
          >
            <Zap className="h-4 w-4" />
            <span>{reasoning.interventionLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
};
