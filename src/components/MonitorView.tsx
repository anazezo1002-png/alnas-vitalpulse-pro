/**
 * Al Nas VitalPulse Pro — Bedside ICU/PICU Telemetry Monitor View (English-Only · Day & Night Adaptive).
 * Oscilloscope waveform glass stays surgical dark (.vp-oscilloscope) in both themes,
 * while numeric readouts, telemetry bar, trends, and Defib dock adapt cleanly to Morning Day or Night ICU mode.
 */
import React, { useCallback, useState } from 'react';
import { Activity, AlertTriangle, Bell, BellOff, CheckCircle2, ChevronDown, ChevronUp, Heart, HeartOff, MessageSquare, TrendingUp, X, Zap } from 'lucide-react';
import type { EcgDisplayMode, PatientState, VitalTrendPoint } from '../types/monitor';
import { computeMap, RHYTHM_MAP } from '../engine/rhythms';
import { PATIENT_PROFILES } from '../engine/patientProfiles';
import type { ActiveAlarm } from '../engine/transitionEngine';
import { WaveformCanvas } from './WaveformCanvas';
import { DefibPanel } from './DefibPanel';
import { VitalTrendsStrip } from './VitalTrendsStrip';
import { clinicalAudio } from '../engine/audioEngine';

interface MonitorViewProps {
  state: PatientState;
  stateRef: React.MutableRefObject<PatientState>;
  shockSignalRef: React.MutableRefObject<number>;
  alarms: ActiveAlarm[];
  trends: VitalTrendPoint[];
  showTrends: boolean;
  onToggleTrends: () => void;
  onBeatPulse?: () => void;
  onToggleMuteAlarms: () => void;
  qrsBeepMuted?: boolean;
  onToggleQrsBeep?: () => void;
  onUpdateDefib: (patch: Partial<PatientState['defib']>, logMsg?: string) => void;
  onCharge: () => void;
  onDeliverShock: () => void;
  onToggleCpr: () => void;
  onNibpMeasure: () => void;
  onChangeDisplayMode: (mode: EcgDisplayMode) => void;
  onDismissCue: () => void;
  transitionCountdownSec: number;
  compact?: boolean;
}

export const MonitorView: React.FC<MonitorViewProps> = ({
  state,
  stateRef,
  shockSignalRef,
  alarms,
  trends,
  showTrends,
  onToggleTrends,
  onBeatPulse,
  onToggleMuteAlarms,
  qrsBeepMuted = false,
  onToggleQrsBeep,
  onUpdateDefib,
  onCharge,
  onDeliverShock,
  onToggleCpr,
  onNibpMeasure,
  onChangeDisplayMode,
  onDismissCue,
  transitionCountdownSec,
  compact = false,
}) => {
  const [heartPulse, setHeartPulse] = useState(false);
  const [nibpCycling, setNibpCycling] = useState(false);
  const [showCompactDefib, setShowCompactDefib] = useState(false);

  const handleBeatPulse = useCallback(() => {
    setHeartPulse(true);
    onBeatPulse?.();
    window.setTimeout(() => setHeartPulse(false), 110);
  }, [onBeatPulse]);

  const triggerNibp = () => {
    setNibpCycling(true);
    clinicalAudio.playNibpCycle();
    onNibpMeasure();
    window.setTimeout(() => setNibpCycling(false), 1600);
  };

  const topAlarm = alarms[0] || null;
  const rhythmInfo = RHYTHM_MAP[state.rhythm];
  const prof = PATIENT_PROFILES[state.profile || 'adult'];
  const mapVal = computeMap(state.sbp, state.dbp);

  const isPulseless =
    state.pulseless ||
    state.abpVariant === 'pulseless' ||
    state.rhythm === 'asystole' ||
    state.rhythm === 'vfib_coarse' ||
    state.rhythm === 'vfib_fine' ||
    state.rhythm === 'pea';

  const displayedHr =
    !state.sensors.ecg || state.morphology.artifact === 'lead_off'
      ? '—'
      : state.defib.pacerActive && state.defib.pacerMa >= state.defib.pacerThresholdMa
      ? Math.max(state.hr, state.defib.pacerRate)
      : state.rhythm === 'asystole' || state.rhythm === 'vfib_coarse' || state.rhythm === 'vfib_fine'
      ? '0'
      : Math.round(state.hr);

  return (
    <section
      data-skin={state.skin}
      aria-label="Bedside Patient Monitor"
      className="flex flex-col overflow-hidden rounded-lg border border-[var(--vp-monitor-border)] bg-[var(--vp-monitor-bg)] xl:h-full xl:min-h-0"
    >
      {/* TELEMETRY STATUS & IEC ALARM STRIP */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--vp-monitor-border)] bg-[var(--vp-surface-alt)] px-3 py-2">
        <div className="flex min-w-0 max-w-[44%] items-center gap-1.5">
          {!compact && (
            <>
              <span className="hidden truncate text-[13px] font-bold text-[var(--vp-text)] 2xl:inline">
                {state.patientLabel}
              </span>
              <span className="hidden h-4 w-px shrink-0 bg-[var(--vp-border)] 2xl:inline" aria-hidden="true" />
            </>
          )}
          {!state.hideRhythmBanner ? (
            <span className="truncate text-[13px] font-bold text-[var(--vp-ecg)]" title={rhythmInfo.name}>
              {compact ? rhythmInfo.shortName : rhythmInfo.name}
            </span>
          ) : (
            <span className="rounded bg-[var(--vp-warn-bg)] px-2 py-0.5 text-[12px] font-bold text-[var(--alnas-warm)]">
              {compact ? 'BLIND OSCE' : 'BLIND OSCE MODE'}
            </span>
          )}
          {transitionCountdownSec > 0 && (
            <span className="vp-num shrink-0 rounded bg-[var(--vp-active-bg)] px-2 py-0.5 text-[12px] font-bold text-[var(--alnas-cyan-strong)]">
              {compact ? `${transitionCountdownSec}s` : `${transitionCountdownSec}s`}
            </span>
          )}
        </div>

        {/* Live Accessible IEC Alarm Banner (Icon + Text — never collapses on long rhythm titles!) */}
        <div className="flex min-w-0 flex-1 items-center justify-center px-1" aria-live="assertive" aria-atomic="true">
          {topAlarm ? (
            <div
              className={`vp-num flex max-w-full items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-[12.5px] font-extrabold tracking-wide ${
                topAlarm.severity === 'high' ? 'alarm-banner-high' : 'alarm-banner-med'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="shrink-0">{topAlarm.code}</span>
              {!compact && <span className="hidden truncate 2xl:inline">· {topAlarm.message}</span>}
              {alarms.length > 1 && (
                <span className="shrink-0 rounded bg-black/30 px-1.5 text-[12px]">+{alarms.length - 1}</span>
              )}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold text-[var(--alnas-emerald)]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              NORMAL
            </span>
          )}
        </div>

        {/* Monitor Local Controls: Multi-Lead Switcher + Trends + Alarm Silence */}
        <div className="flex items-center gap-1.5">
          <div
            className="flex items-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] p-0.5"
            role="group"
            aria-label="Simultaneous ECG leads"
          >
            {(
              [
                { id: 'single', label: '1L' },
                { id: 'dual_ii_v1', label: '2L' },
                { id: 'triple_ii_v1_v5', label: '3L' },
              ] as { id: EcgDisplayMode; label: string }[]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeDisplayMode(m.id)}
                aria-pressed={(state.morphology.displayMode || 'single') === m.id}
                title={
                  m.id === 'single'
                    ? 'Single ECG Lead (5-channel monitor)'
                    : m.id === 'dual_ii_v1'
                    ? 'Dual ECG Leads (II + V1)'
                    : 'Triple ECG Leads (II + V1 + V5)'
                }
                className={`vp-num min-h-[30px] cursor-pointer rounded px-2 text-[13px] font-bold transition ${
                  (state.morphology.displayMode || 'single') === m.id
                    ? 'bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                    : 'text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleTrends}
            aria-pressed={showTrends}
            aria-label="Toggle vital trends"
            className={`flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-md border px-2 text-[13px] font-semibold transition ${
              showTrends
                ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
            }`}
          >
            <TrendingUp className="h-4 w-4" />
            {!compact && <span className="hidden sm:inline">Trends</span>}
          </button>

          {onToggleQrsBeep && (
            <button
              type="button"
              onClick={onToggleQrsBeep}
              aria-label={qrsBeepMuted ? 'Unmute HR pulse beep' : 'Mute HR pulse beep'}
              aria-pressed={qrsBeepMuted}
              title={qrsBeepMuted ? 'HR Pulse Beep Muted (click to enable)' : 'Mute HR Pulse Beep independently'}
              className={`flex min-h-[34px] min-w-[36px] cursor-pointer items-center justify-center gap-1 rounded-md border px-2 text-[12px] font-bold transition ${
                qrsBeepMuted
                  ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
              }`}
            >
              {qrsBeepMuted ? <HeartOff className="h-4 w-4" /> : <Heart className="h-4 w-4" />}
              {!compact && <span className="hidden xl:inline">{qrsBeepMuted ? 'HR Off' : 'HR'}</span>}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMuteAlarms}
            aria-label={state.alarmsMuted ? 'Unmute clinical alarms' : 'Silence clinical alarms'}
            aria-pressed={state.alarmsMuted}
            title={state.alarmsMuted ? 'Cardiac Alarms Muted' : 'Silence Cardiac Alarms'}
            className={`flex min-h-[34px] min-w-[36px] cursor-pointer items-center justify-center rounded-md border px-2 text-[13px] font-semibold transition ${
              state.alarmsMuted
                ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
            }`}
          >
            {state.alarmsMuted ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* OPTIONAL INSTRUCTOR CLINICAL CUE BANNER (PUSHED REMOTELY) */}
      {state.remoteCue && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 border-b border-[var(--alnas-cyan)]/40 bg-[var(--vp-active-bg)] px-3.5 py-2 text-[13px] font-bold text-[var(--vp-text)]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <MessageSquare className="h-4 w-4 shrink-0 text-[var(--alnas-cyan-strong)]" />
            <span className="truncate">{state.remoteCue}</span>
          </div>
          <button
            type="button"
            onClick={onDismissCue}
            aria-label="Dismiss clinical cue"
            className="shrink-0 cursor-pointer rounded p-1 text-[var(--vp-muted)] hover:text-[var(--vp-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* MAIN TELEMETRY BODY: DARK OSCILLOSCOPE CANVAS + ADAPTIVE PARAMETER COLUMN */}
      <div className="grid grid-cols-1 lg:min-h-0 lg:flex-1 lg:grid-cols-12">
        {/* Left: Always-Dark Surgical Oscilloscope Glass + Optional Trends Strip */}
        <div className="flex flex-col border-b border-[var(--vp-monitor-border)] lg:col-span-8 lg:min-h-0 lg:border-r lg:border-b-0 xl:col-span-9">
          <div className="vp-oscilloscope h-[245px] shrink-0 sm:h-[280px] lg:h-auto lg:min-h-0 lg:flex-1">
            <WaveformCanvas
              stateRef={stateRef}
              shockSignalRef={shockSignalRef}
              onBeatPulse={handleBeatPulse}
              compact={compact}
            />
          </div>
          {showTrends && <VitalTrendsStrip points={trends} onClose={onToggleTrends} />}
        </div>

        {/* Right: Clean Hairline-Divided Vital Parameter Stack */}
        <div className="grid grid-cols-2 divide-y divide-[var(--vp-monitor-border)] bg-[var(--vp-monitor-panel)] sm:grid-cols-4 lg:col-span-4 lg:grid-cols-1 lg:overflow-y-auto xl:col-span-3">
          {/* HR (Dominant Primary Telemetry Readout) */}
          <div className="flex flex-col justify-between border-r border-[var(--vp-monitor-border)] px-3.5 py-2.5 lg:border-r-0">
            <div className="flex items-center justify-between text-[13px] font-bold text-[var(--vp-ecg)]">
              <span>HR (bpm)</span>
              <span className="flex items-center gap-1.5">
                {state.morphology.stElevationMm !== 0 && (
                  <span className="vp-num rounded bg-[var(--vp-ok-bg)] px-1.5 py-0.5 text-[12px]">
                    ST {state.morphology.stElevationMm > 0 ? '+' : ''}
                    {state.morphology.stElevationMm.toFixed(1)}
                  </span>
                )}
                <Heart
                  className={`h-4 w-4 transition-transform duration-75 ${
                    heartPulse ? 'scale-125 fill-[var(--vp-ecg)] text-[var(--vp-ecg)]' : 'opacity-45'
                  }`}
                />
              </span>
            </div>
            <div className="vp-num my-1 text-[clamp(2.25rem,1.5rem+1.6vw,3.15rem)] leading-none font-extrabold tracking-tight text-[var(--vp-ecg)]">
              {displayedHr}
            </div>
            <div className="flex items-center justify-between gap-2 whitespace-nowrap text-[13px] text-[var(--vp-muted)]">
              <span className="vp-num">
                {prof.hrLimits[0]}–{prof.hrLimits[1]}
              </span>
              <span className="vp-num">
                K⁺ {state.morphology.potassium.toFixed(1)} · {state.morphology.qrsWidthMs}ms
              </span>
            </div>
          </div>

          {/* SpO2 */}
          <div className="flex flex-col justify-between border-r border-[var(--vp-monitor-border)] px-3.5 py-2.5 lg:border-r-0">
            <div className="flex items-center justify-between text-[13px] font-bold text-[var(--vp-spo2)]">
              <span>SpO₂ (%)</span>
              <span className="vp-num text-[13px] text-[var(--vp-muted)]">
                PI {isPulseless ? '0.0' : state.abpVariant === 'poor' ? '0.9' : '4.2'}
              </span>
            </div>
            <div className="vp-num my-1 text-[clamp(2rem,1.4rem+1.4vw,2.85rem)] leading-none font-extrabold tracking-tight text-[var(--vp-spo2)]">
              {!state.sensors.spo2 ? '—' : isPulseless ? '0' : Math.round(state.spo2)}
            </div>
            <div className="flex items-center justify-between text-[13px] text-[var(--vp-muted)]">
              <span className="vp-num">92–100</span>
              <span>Pitch Sync</span>
            </div>
          </div>

          {/* ABP / NIBP */}
          <div className="flex flex-col justify-between border-r border-[var(--vp-monitor-border)] px-3.5 py-2.5 lg:border-r-0">
            <div className="flex items-center justify-between text-[13px] font-bold text-[var(--vp-abp)]">
              <span>{state.sensors.abp ? 'ABP' : 'NIBP'}</span>
              <button
                type="button"
                onClick={triggerNibp}
                className="cursor-pointer rounded border border-[var(--vp-danger-border)] bg-[var(--vp-danger-bg)] px-2 py-0.5 text-[13px] font-bold text-[var(--vp-abp)] hover:opacity-85"
              >
                {nibpCycling ? 'Cuff…' : 'NIBP Now'}
              </button>
            </div>
            <div className="vp-num my-1 text-[clamp(1.65rem,1.25rem+1.15vw,2.35rem)] leading-none font-extrabold tracking-tight text-[var(--vp-abp)]">
              {!state.sensors.abp && !state.sensors.nibp
                ? '—/—'
                : isPulseless
                ? '0/0'
                : `${Math.round(state.sbp)}/${Math.round(state.dbp)}`}
            </div>
            <div className="flex items-center justify-between text-[13px] text-[var(--vp-muted)]">
              <span>MAP (mmHg)</span>
              <span className="vp-num font-bold text-[var(--vp-abp)]">
                {!state.sensors.abp && !state.sensors.nibp ? '(—)' : isPulseless ? '(0)' : `(${mapVal})`}
              </span>
            </div>
          </div>

          {/* EtCO2 / RESP / TEMP / CVP */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 px-3.5 py-2.5">
            <div>
              <div className="text-[13px] font-bold text-[var(--vp-etco2)]">EtCO₂</div>
              <div className="vp-num text-2xl leading-tight font-bold text-[var(--vp-etco2)]">
                {!state.sensors.etco2 ? '—' : state.capnoVariant === 'apnea' ? '0' : Math.round(state.etco2)}
              </div>
              <div className="text-[13px] text-[var(--vp-muted)]">mmHg</div>
            </div>
            <div>
              <div className="text-[13px] font-bold text-[var(--vp-resp)]">RESP</div>
              <div className="vp-num text-2xl leading-tight font-bold text-[var(--vp-resp)]">
                {!state.sensors.resp ? '—' : state.capnoVariant === 'apnea' ? '0' : Math.round(state.rr)}
              </div>
              <div className="text-[13px] text-[var(--vp-muted)]">/min</div>
            </div>
            <div className="border-t border-[var(--vp-border)] pt-1.5">
              <div className="text-[13px] font-bold text-[var(--vp-temp)]">TEMP</div>
              <div className="vp-num text-lg font-bold text-[var(--vp-temp)]">
                {!state.sensors.temp ? '—' : `${state.temp.toFixed(1)}°C`}
              </div>
            </div>
            <div className="border-t border-[var(--vp-border)] pt-1.5">
              <div className="text-[13px] font-bold text-[var(--vp-cvp)]">CVP</div>
              <div className="vp-num text-lg font-bold text-[var(--vp-cvp)]">
                {!state.sensors.cvp ? '—' : `${Math.round(state.cvp)}`}
              </div>
            </div>
          </div>

          {(state.morphology.artifact !== 'none' || state.morphology.ectopy !== 'none') && (
            <div className="col-span-2 flex items-center gap-1.5 bg-[var(--vp-warn-bg)] px-3.5 py-2 text-[13px] font-semibold text-[var(--alnas-warm)] sm:col-span-4 lg:col-span-1">
              <Activity className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {state.morphology.artifact !== 'none' ? `Artifact: ${state.morphology.artifact}` : ''}
                {state.morphology.ectopy !== 'none' ? ` · Ectopy: ${state.morphology.ectopy}` : ''}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* INTEGRATED DEFIBRILLATOR, PACER & CPR DOCK (Collapsible in Compact Dual ICU view for tall waveforms) */}
      {compact ? (
        <div className="shrink-0 border-t border-[var(--vp-monitor-border)] bg-[var(--vp-surface-alt)]">
          <button
            type="button"
            onClick={() => setShowCompactDefib((v) => !v)}
            aria-expanded={showCompactDefib}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-[12.5px] font-bold text-[var(--vp-text)] transition hover:bg-[var(--vp-surface)]"
          >
            <span className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-[var(--alnas-heart)]" />
              <span>Defibrillator · Pacer · CPR Dock</span>
              {state.cprActive && (
                <span className="rounded bg-[var(--vp-warn-bg)] px-1.5 py-0.5 text-[11px] font-extrabold text-[var(--alnas-warm)]">
                  CPR ON
                </span>
              )}
              {state.defib.pacerActive && (
                <span className="rounded bg-[var(--vp-active-bg)] px-1.5 py-0.5 text-[11px] font-extrabold text-[var(--alnas-cyan-strong)]">
                  PACER {state.defib.pacerRate}
                </span>
              )}
            </span>
            {showCompactDefib ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
          {showCompactDefib && (
            <DefibPanel
              state={state}
              onUpdateDefib={onUpdateDefib}
              onCharge={onCharge}
              onDeliverShock={onDeliverShock}
              onToggleCpr={onToggleCpr}
            />
          )}
        </div>
      ) : (
        <DefibPanel
          state={state}
          onUpdateDefib={onUpdateDefib}
          onCharge={onCharge}
          onDeliverShock={onDeliverShock}
          onToggleCpr={onToggleCpr}
        />
      )}
    </section>
  );
};
