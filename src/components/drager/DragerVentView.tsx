/**
 * Full Hardware-Authentic Dräger Mechanical Ventilator Workstation.
 * - Default Skin: Authentic Dräger Evita V800 / Babylog VN800 Blue-on-White (#0B88C3 header,
 *   crisp #F4F7FA white canvas, solid #2B508E Royal Blue traces, ice-blue KPI column, Teal-Green dials).
 * - Classic Blue Skin: Authentic Dräger Savina 300 / Evita V500 dark steel-blue cockpit.
 * - Auto-switches to Babylog VN800 PICU labeling & pediatric scales on Infant PICU profile.
 * - Full 360° Alarm Light Bar, Audio Paused 2:00, Insp Hold, Exp Hold, O2 Suction, Freeze Caliper,
 *   P-V / F-V Loops (+ Reference Save), Smart Pulmonary View, Mode/Pathology/Alarm Drawers.
 */
import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  VolumeX,
  Wind,
} from 'lucide-react';
import type {
  PatientState,
  VentAsynchrony,
  VentInterfaceType,
  VentManeuver,
  VentMode,
  VentPathology,
  VentilatorState,
} from '../../types/monitor';
import type { VentTelemetry } from '../../engine/ventilator';
import { DragerScalarsCanvas } from './DragerScalarsCanvas';
import { DragerLoopsCanvas } from './DragerLoopsCanvas';
import { SmartPulmonaryView } from './SmartPulmonaryView';
import { DragerTherapyBar } from './DragerTherapyBar';
import { ClinicalDialog } from '../ui/ClinicalDialog';

type DragerScreenPreset = 'scalars' | 'loops' | 'pulmonary';

interface DragerVentViewProps {
  state: PatientState;
  tel: VentTelemetry;
  activeManeuver: VentManeuver;
  maneuverRemainingSec: number;
  ventAudioPausedSec: number;
  isDarkTheme: boolean;
  audioActive: boolean;
  compact?: boolean;
  onUpdateVent: (patch: Partial<VentilatorState>, reason?: string) => void;
  onTriggerManeuver: (kind: VentManeuver, durationSec?: number) => void;
  onPauseAudio: () => void;
}

const DRAGER_MODES: { id: VentMode; label: string; desc: string }[] = [
  { id: 'VC-CMV', label: 'VC-CMV', desc: 'Volume Control Continuous Mandatory (+ AutoFlow option)' },
  { id: 'PC-CMV', label: 'PC-CMV', desc: 'Pressure Control Mandatory — Square Paw, Decelerating Flow' },
  { id: 'VC-SIMV', label: 'VC-SIMV', desc: 'Synchronized Intermittent Mandatory + Spontaneous PS' },
  { id: 'PC-BIPAP', label: 'PC-BIPAP', desc: 'Dräger Biphasic Positive Airway Pressure' },
  { id: 'PC-APRV', label: 'PC-APRV', desc: 'Airway Pressure Release Ventilation (Phigh / Thigh / Tlow)' },
  { id: 'SPN-CPAP/PS', label: 'SPN-CPAP/PS', desc: 'Spontaneous Weaning Support + Apnea Backup' },
  { id: 'PC-AC+VG', label: 'PC-AC + VG', desc: 'Babylog Volume Guarantee (Auto-weaning Pinsp)' },
  { id: 'PC-HFO', label: 'PC-HFO', desc: 'Babylog High-Frequency Oscillation (5–15 Hz)' },
];

const DRAGER_PATHOLOGIES: { id: VentPathology; label: string }[] = [
  { id: 'normal', label: 'Normal Lungs' },
  { id: 'bronchospasm', label: 'Mucus Plug / Asthma' },
  { id: 'ards', label: 'ARDS Stiff Lung' },
  { id: 'pneumothorax', label: 'Tension Pneumothorax' },
  { id: 'auto_peep', label: 'Severe Auto-PEEP' },
  { id: 'secretions', label: 'ETT Secretions (Sawtooth)' },
  { id: 'circuit_leak', label: 'Cuff / Circuit Leak' },
  { id: 'disconnect', label: 'Circuit Disconnection' },
  { id: 'postop_fontan_picu', label: 'PICU Post-Op Fontan' },
];

const DRAGER_ASYNCHRONIES: { id: VentAsynchrony; label: string }[] = [
  { id: 'none', label: 'Synchronous (None)' },
  { id: 'double_trigger', label: 'Double Triggering' },
  { id: 'ineffective_effort', label: 'Ineffective Effort' },
  { id: 'auto_trigger', label: 'Auto-Triggering' },
  { id: 'flow_starvation', label: 'Flow Starvation' },
  { id: 'delayed_cycling', label: 'Delayed Cycling' },
];

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`; // taste-skill-ignore
}

export const DragerVentView: React.FC<DragerVentViewProps> = ({
  state,
  tel,
  activeManeuver,
  maneuverRemainingSec,
  ventAudioPausedSec,
  isDarkTheme,
  audioActive,
  compact = false,
  onUpdateVent,
  onTriggerManeuver,
  onPauseAudio,
}) => {
  const [viewPreset, setViewPreset] = useState<DragerScreenPreset>(compact ? 'scalars' : 'loops');
  const [frozen, setFrozen] = useState(false);
  const [showModesDrawer, setShowModesDrawer] = useState(false);
  const [showAlarmsDrawer, setShowAlarmsDrawer] = useState(false);

  const vent = state.vent;
  const skin = vent.skin || 'v800_white_blue';
  const useDark = skin === 'classic_blue' || (skin === 'v800_white_blue' && isDarkTheme);
  const isInfant = state.profile === 'infant';
  const topAlarm = tel.alarms[0] || null;

  const deviceTitle =
    skin === 'classic_blue'
      ? isInfant
        ? 'Dräger Babylog Classic Blue'
        : 'Dräger Savina 300 / Evita Classic'
      : isInfant
      ? 'Dräger Babylog VN800 · PICU'
      : 'Dräger Evita V800';

  const cycleViewPreset = () => {
    setViewPreset((prev) =>
      prev === 'scalars' ? 'loops' : prev === 'loops' ? 'pulmonary' : 'scalars'
    );
  };

  // 360° Top Surround Alarm Light Bar Color
  const alarmBarColor =
    topAlarm?.severity === 'high'
      ? 'bg-[#D91E2A]'
      : topAlarm?.severity === 'medium'
      ? 'bg-[#EAB308]'
      : topAlarm?.severity === 'low'
      ? 'bg-[#0891B2]'
      : 'bg-[#0B88C3]';

  const shellBg =
    skin === 'classic_blue'
      ? 'bg-[#0F2944] text-[#EAF3FC] border-[#2C5885]'
      : useDark
      ? 'bg-[#081523] text-[#EAF3FC] border-[#1B3550]'
      : 'bg-[#F0F5FA] text-[#102A43] border-[#C5D8EA]';

  const kpiColBg =
    skin === 'classic_blue'
      ? 'bg-[#143352] border-[#2C5885]'
      : useDark
      ? 'bg-[#0B1C2E] border-[#1B3550]'
      : 'bg-[#E3EFF8] border-[#C7DAEA]';

  const kpiCardCls = (breached: boolean, severity: 'high' | 'medium' = 'high') => {
    if (breached) {
      return severity === 'high'
        ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
        : 'border-[#B04E00] bg-[#FEF3C7] text-[#78350F]';
    }
    if (skin === 'classic_blue') return 'border-[#336290] bg-[#1A3F63] text-white';
    if (useDark) return 'border-[#1E3B5A] bg-[#0F243A] text-[#EAF3FC]';
    return 'border-[#C6DAEB] bg-[#F7FBFE] text-[#0E2F54]';
  };

  const softKeyCls = (active = false) => {
    if (active) return 'border-[#0074A8] bg-[#0074A8] text-white';
    if (skin === 'classic_blue') return 'border-[#4576A6] bg-[#1F466E] text-[#EAF3FC] hover:bg-[#275483]';
    if (useDark) return 'border-[#1E3B5A] bg-[#0F243A] text-[#CFE3F7] hover:bg-[#173350]';
    return 'border-[#C6DAEB] bg-white text-[#1A3A5C] hover:bg-[#EAF3FA]';
  };

  const kpiItems = [
    {
      label: 'Ppeak',
      unit: 'mbar',
      val: String(tel.pip),
      hi: String(vent.alarmLimits.ppeakHigh),
      lo: '5',
      sub: `Pmean ${tel.pmean}`,
      breached: tel.pip >= vent.alarmLimits.ppeakHigh || vent.pathology === 'disconnect',
      sev: 'high' as const,
    },
    {
      label: 'Pplat',
      unit: 'mbar',
      val: String(tel.pplat),
      hi: '30',
      lo: '—',
      sub: `ΔP ${tel.drivingPressure} mbar`,
      breached: tel.pplat >= 30,
      sev: 'medium' as const,
    },
    {
      label: 'PEEP',
      unit: 'mbar',
      val: String(tel.peepTotal),
      hi: '20',
      lo: '2',
      sub: tel.autoPeep > 0 ? `Auto +${tel.autoPeep}` : `Set ${vent.peep}`,
      breached: tel.autoPeep >= 5,
      sev: 'medium' as const,
    },
    {
      label: 'VTe',
      unit: 'mL',
      val: String(tel.vteMl),
      hi: String(Math.round(vent.vtMl * 1.4)),
      lo: String(vent.alarmLimits.vteLow),
      sub: `${tel.vtPerKg} mL/kg`,
      breached:
        vent.interfaceType !== 'niv' &&
        vent.interfaceType !== 'o2_therapy' &&
        tel.vteMl < vent.alarmLimits.vteLow &&
        vent.mode !== 'PC-HFO',
      sev: 'medium' as const,
    },
    {
      label: 'MVe',
      unit: 'L/min',
      val: String(tel.minuteVentL),
      hi: String(vent.alarmLimits.mveHigh),
      lo: String(vent.alarmLimits.mveLow),
      sub: `Leak ${Math.round(tel.leakPercent)}%`,
      breached:
        vent.interfaceType !== 'o2_therapy' &&
        (tel.minuteVentL < vent.alarmLimits.mveLow || tel.minuteVentL > vent.alarmLimits.mveHigh) &&
        vent.mode !== 'PC-HFO',
      sev: tel.minuteVentL < vent.alarmLimits.mveLow ? ('high' as const) : ('medium' as const),
    },
    {
      label: 'RR',
      unit: '/min',
      val: String(tel.rrTotal),
      hi: String(vent.alarmLimits.rrHigh),
      lo: '6',
      sub: tel.rrSpontaneous > 0 ? `Spon ${tel.rrSpontaneous}` : tel.ieDisplay,
      breached: tel.rrTotal > vent.alarmLimits.rrHigh && vent.mode !== 'PC-HFO',
      sev: 'medium' as const,
    },
  ];

  return (
    <section
      aria-label="Dräger Mechanical Ventilator Workstation"
      className={`flex flex-col overflow-hidden rounded-lg border lg:h-full lg:min-h-0 ${shellBg}`}
    >
      {/* 1. AUTHENTIC DRÄGER 360° ALARM LIGHT BAR */}
      <div className={`h-[5px] w-full shrink-0 transition-colors ${alarmBarColor}`} aria-hidden="true" />

      {/* 2. AUTHENTIC DRÄGER CYAN-BLUE HEADER BAR (WCAG AA pills + crisp white keyboard focus rings) */}
      <div
        className={`flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-white [--alnas-cyan:#ffffff] ${
          skin === 'classic_blue'
            ? 'border-b border-[#2E5B88] bg-[#183A5E]'
            : 'border-b border-[#005B85] bg-[#0074A8]'
        }`}
      >
        {/* Left: Hardware Name + Mode Button + Tube/NIV/O2 Switch */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 font-extrabold text-[13px]">
            <Wind className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{deviceTitle}</span>
          </div>

          <button
            type="button"
            onClick={() => setShowModesDrawer(true)}
            className="flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded bg-black/25 px-2.5 text-[13px] font-extrabold text-white ring-1 ring-white/40 transition hover:bg-black/35"
          >
            <span>{vent.mode}</span>
            {vent.autoFlow && (vent.mode === 'VC-CMV' || vent.mode === 'VC-SIMV') && (
              <span className="rounded bg-black/30 px-1 text-[11px]">AF</span>
            )}
            {vent.volumeGuarantee && (
              <span className="rounded bg-[#582D83] px-1 text-[11px]">VG</span>
            )}
          </button>

          {!compact && (
            <div
              role="group"
              aria-label="Patient airway interface"
              className="hidden items-center overflow-hidden rounded bg-black/25 p-0.5 text-[12px] font-bold sm:flex"
            >
              {(
                [
                  { id: 'tube', label: 'Tube' },
                  { id: 'niv', label: 'NIV' },
                  { id: 'o2_therapy', label: 'O₂' },
                ] as { id: VentInterfaceType; label: string }[]
              ).map((it) => (
                <button
                  key={it.id}
                  type="button"
                  aria-pressed={vent.interfaceType === it.id}
                  onClick={() => onUpdateVent({ interfaceType: it.id }, `Interface → ${it.label}`)}
                  className={`cursor-pointer rounded px-2 py-0.5 transition ${
                    vent.interfaceType === it.id ? 'bg-white text-[#005B85]' : 'text-white/95 hover:bg-white/15'
                  }`}
                >
                  {it.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Center: Live Dräger Priority Alarm Banner */}
        <div
          role={topAlarm?.severity === 'high' ? 'alert' : 'status'}
          aria-live={topAlarm?.severity === 'high' ? 'assertive' : 'polite'}
          className={`flex min-h-[30px] items-center gap-1.5 rounded px-2.5 text-[12.5px] font-extrabold ${
            topAlarm?.severity === 'high'
              ? 'bg-[#C91423] text-white ring-1 ring-white/60'
              : topAlarm?.severity === 'medium'
              ? 'bg-[#FACC15] text-[#1C1917]'
              : topAlarm?.severity === 'low'
              ? 'bg-[#E0F2FE] text-[#075985]'
              : 'bg-black/25 text-white'
          }`}
        >
          {topAlarm ? (
            <>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{topAlarm.code}</span>
              {tel.alarms.length > 1 && (
                <span className="shrink-0 rounded bg-black/30 px-1.5 text-[11px] text-white">
                  +{tel.alarms.length - 1}
                </span>
              )}
            </>
          ) : (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>NORMAL · {tel.ieDisplay}</span>
            </>
          )}
        </div>

        {/* Right: Audio Paused 2:00 + Skin Switcher */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onPauseAudio}
            aria-label="Audio Paused 2 minutes"
            aria-pressed={ventAudioPausedSec > 0}
            className={`flex min-h-[30px] cursor-pointer items-center gap-1 rounded px-2 text-[12px] font-bold transition ${
              ventAudioPausedSec > 0
                ? 'bg-[#FACC15] text-[#1C1917]'
                : 'bg-black/25 text-white hover:bg-black/35'
            }`}
          >
            <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="vp-num">
              {ventAudioPausedSec > 0 ? formatCountdown(ventAudioPausedSec) : 'Pause 2m'}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateVent(
                { skin: skin === 'v800_white_blue' ? 'classic_blue' : 'v800_white_blue' },
                `Dräger Skin → ${skin === 'v800_white_blue' ? 'Classic Blue' : 'Evita V800 White/Blue'}`
              )
            }
            className="min-h-[30px] cursor-pointer rounded bg-black/25 px-2 text-[12px] font-bold text-white transition hover:bg-black/35"
          >
            {skin === 'v800_white_blue' ? 'Classic Blue' : 'V800 White/Blue'}
          </button>
        </div>
      </div>

      {/* LIVE MANEUVER MEASUREMENT BANNER (Adaptive Dark & Light WCAG AA) */}
      {activeManeuver !== 'none' && (
        <div
          className={`flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[12.5px] font-bold ${
            useDark
              ? 'border-[#FA9E00]/50 bg-[#2C1804] text-[#FDE68A]'
              : 'border-[#B04E00]/40 bg-[#FFF7ED] text-[#7C2D12]'
          }`}
        >
          <span className="vp-num">
            {activeManeuver === 'insp_hold'
              ? `INSP HOLD (${maneuverRemainingSec}s) — Static Pplat = ${tel.pplat} mbar · PIP = ${tel.pip} · ΔP = ${tel.drivingPressure} · Cstat = ${tel.compliance}`
              : activeManeuver === 'exp_hold'
              ? `EXP HOLD (${maneuverRemainingSec}s) — Total PEEP = ${tel.peepTotal} mbar (Intrinsic Auto-PEEP = +${tel.autoPeep} mbar)`
              : activeManeuver === 'o2_suction'
              ? `O₂ SUCTION BOOST ACTIVE (${formatCountdown(maneuverRemainingSec)}) — FiO₂ ${vent.fio2}%`
              : `MANUAL INSPIRATION (${maneuverRemainingSec}s)`}
          </span>
          <button
            type="button"
            onClick={() => onTriggerManeuver('none', 0)}
            className="cursor-pointer rounded bg-[#B04E00] px-2.5 py-0.5 text-[11.5px] font-extrabold text-white hover:bg-[#944000]"
          >
            End
          </button>
        </div>
      )}

      {/* 3. MAIN MONITORING AREA: WAVEFORMS + OPTIONAL LOOPS/SPV + PARAMETER COLUMN + RIGHT MENU */}
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row lg:overflow-hidden">
        {/* Left/Center: Dräger Blue-on-White Waveforms */}
        <div className="h-[290px] shrink-0 sm:h-[320px] lg:h-auto lg:min-h-0 lg:flex-1">
          <DragerScalarsCanvas
            vent={vent}
            profile={state.profile}
            weightKg={state.weightKg}
            etco2Baseline={state.etco2}
            activeManeuver={activeManeuver}
            skin={skin}
            isDarkTheme={isDarkTheme}
            showCo2={!compact}
            frozen={frozen}
            audioActive={audioActive}
            compact={compact}
          />
        </div>

        {/* Optional Middle Diagnostic Column: Loops OR Smart Pulmonary View */}
        {!compact && viewPreset !== 'scalars' && vent.interfaceType !== 'o2_therapy' && (
          <div
            className={`w-full shrink-0 border-t p-2 lg:w-[255px] lg:border-t-0 lg:border-l xl:w-[280px] ${kpiColBg}`}
          >
            {viewPreset === 'loops' ? (
              <DragerLoopsCanvas
                vent={vent}
                profile={state.profile}
                weightKg={state.weightKg}
                skin={skin}
                isDarkTheme={isDarkTheme}
              />
            ) : (
              <SmartPulmonaryView
                tel={tel}
                profile={state.profile}
                skin={skin}
                isDarkTheme={isDarkTheme}
              />
            )}
          </div>
        )}

        {/* Right Numerical Parameter Column */}
        <div
          className={`grid shrink-0 grid-cols-3 gap-1.5 border-t px-3 py-2 lg:w-[172px] lg:grid-cols-1 lg:overflow-y-auto lg:border-t-0 lg:border-l lg:px-2 ${kpiColBg}`}
        >
          {kpiItems.map((k) => (
            <div
              key={k.label}
              className={`flex items-center justify-between gap-1.5 rounded-md border px-2.5 py-1.5 lg:px-2 ${kpiCardCls(
                k.breached,
                k.sev
              )}`}
            >
              <div
                className={`hidden flex-col justify-between self-stretch border-r border-current/25 pr-1.5 text-[11px] font-bold sm:flex ${
                  k.breached ? '' : 'opacity-80'
                }`}
              >
                <span className="vp-num">▲{k.hi}</span>
                <span className="vp-num">▼{k.lo}</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-1">
                  <span className="text-[13px] font-extrabold">{k.label}</span>
                  <span className={`text-[12px] font-semibold ${k.breached ? '' : 'opacity-80'}`}>{k.unit}</span>
                </div>
                <div className="vp-num text-[22px] leading-tight font-extrabold lg:text-[26px]">
                  {k.val}
                </div>
                <div className={`truncate text-[12px] font-semibold ${k.breached ? '' : 'opacity-85'}`}>{k.sub}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Far-Right Vertical Dräger Soft-Key Menu Bar */}
        <div
          className={`grid shrink-0 ${compact ? 'grid-cols-3 sm:grid-cols-5' : 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-1'} gap-1.5 border-t px-3 py-2 lg:w-[98px] lg:overflow-y-auto lg:border-t-0 lg:border-l lg:px-2 ${kpiColBg}`}
        >
          {!compact && (
            <button
              type="button"
              onClick={cycleViewPreset}
              className={`flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1 text-[12.5px] font-bold transition ${softKeyCls(
                viewPreset !== 'scalars'
              )}`}
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              <span>{viewPreset === 'loops' ? 'Loops' : viewPreset === 'pulmonary' ? 'Lung View' : 'Views'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onTriggerManeuver('insp_hold', 4)}
            className={`flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1 text-[13px] font-bold transition ${softKeyCls(
              activeManeuver === 'insp_hold'
            )}`}
          >
            <Activity className="h-4 w-4" />
            <span>Insp Hold</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerManeuver('exp_hold', 4)}
            className={`flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1 text-[13px] font-bold transition ${softKeyCls(
              activeManeuver === 'exp_hold'
            )}`}
          >
            <RotateCcw className="h-4 w-4" />
            <span>Exp Hold</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerManeuver('o2_suction', 120)}
            className={`flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1 text-[13px] font-bold transition ${softKeyCls(
              activeManeuver === 'o2_suction'
            )}`}
          >
            <Wind className="h-4 w-4" />
            <span>O₂ Boost</span>
          </button>

          <button
            type="button"
            onClick={() => setFrozen((f) => !f)}
            aria-pressed={frozen}
            className={`flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1 text-[13px] font-bold transition ${softKeyCls(
              frozen
            )}`}
          >
            {frozen ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            <span>{frozen ? 'Resume' : 'Freeze'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowModesDrawer(true)}
            className={`flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1 text-[13px] font-bold transition ${softKeyCls()}`}
          >
            <Sliders className="h-4 w-4" />
            <span>Modes</span>
          </button>

          {!compact && (
            <button
              type="button"
              onClick={() => setShowAlarmsDrawer(true)}
              className={`flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1 text-[13px] font-bold transition ${softKeyCls()}`}
            >
              <AlertTriangle className="h-4 w-4" />
              <span>Alarms</span>
            </button>
          )}
        </div>
      </div>

      {/* 4. BOTTOM DRÄGER THERAPY CONTROL BAR (Teal-Green Dials + Orange Touch-Turn-Confirm Wheel) */}
      <DragerTherapyBar
        vent={vent}
        profile={state.profile}
        skin={skin}
        isDarkTheme={isDarkTheme}
        compact={compact}
        onUpdateVent={onUpdateVent}
      />

      {/* DRÄGER MODES, PATHOLOGY & ASYNCHRONY CONFIGURATION DIALOG */}
      <ClinicalDialog
        open={showModesDrawer}
        onClose={() => setShowModesDrawer(false)}
        maxWidthClass="w-[min(860px,95dvw)]"
        icon={<Wind className="h-5 w-5 text-[#0B88C3]" />}
        title="Dräger Ventilation Modes, Lung Pathologies & Asynchronies"
        subtitle="Select mode, inject real bedside pulmonary mechanics, or simulate patient-ventilator dyssynchrony"
      >
        <div className="space-y-4 p-4">
          <div>
            <h3 className="mb-2 text-[13px] font-extrabold text-[var(--alnas-cyan-strong)]">
              Dräger Ventilation Modes (Evita V800 &amp; Babylog VN800)
            </h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {DRAGER_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onUpdateVent(
                      {
                        mode: m.id,
                        volumeGuarantee: m.id === 'PC-AC+VG',
                        spontaneousRate:
                          m.id === 'SPN-CPAP/PS' && vent.spontaneousRate === 0 ? 16 : vent.spontaneousRate,
                      },
                      `Dräger Mode → ${m.label}`
                    );
                    setShowModesDrawer(false);
                  }}
                  className={`flex cursor-pointer flex-col items-start rounded-md border p-2.5 text-left transition ${
                    vent.mode === m.id
                      ? 'border-[#0B88C3] bg-[var(--vp-active-bg)] text-[var(--vp-text)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-text)] hover:border-[#0B88C3]/60'
                  }`}
                >
                  <span className="text-[13px] font-extrabold">{m.label}</span>
                  <span className="mt-0.5 text-[11.5px] leading-snug text-[var(--vp-muted)]">{m.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-[13px] font-extrabold text-[var(--alnas-cyan-strong)]">
              Inject Lung Mechanics Pathology
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {DRAGER_PATHOLOGIES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onUpdateVent(
                      { pathology: p.id, complianceOverride: null, resistanceOverride: null },
                      `Lung Pathology → ${p.label}`
                    )
                  }
                  className={`min-h-[34px] cursor-pointer rounded-md border px-3 text-[13px] font-bold transition ${
                    vent.pathology === p.id
                      ? 'border-[#0B88C3] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-[13px] font-extrabold text-[var(--alnas-cyan-strong)]">
              Inject Patient–Ventilator Asynchrony
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {DRAGER_ASYNCHRONIES.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onUpdateVent({ asynchrony: a.id }, `Asynchrony → ${a.label}`)}
                  className={`min-h-[34px] cursor-pointer rounded-md border px-3 text-[13px] font-bold transition ${
                    vent.asynchrony === a.id
                      ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </ClinicalDialog>

      {/* DRÄGER ALARM LIMITS DIALOG */}
      <ClinicalDialog
        open={showAlarmsDrawer}
        onClose={() => setShowAlarmsDrawer(false)}
        maxWidthClass="w-[min(560px,95dvw)]"
        icon={<AlertTriangle className="h-5 w-5 text-[#E97600]" />}
        title="Dräger Alarm Limits Configuration"
        subtitle="Adjust upper/lower thresholds for High & Medium Priority IEC 60601-1-8 alarms"
      >
        <div className="space-y-3 p-4 text-[13px]">
          {(
            [
              { key: 'ppeakHigh', label: 'Paw High Limit (mbar)', min: 20, max: 65, step: 1 },
              { key: 'mveLow', label: 'MVe Low Limit (L/min)', min: 0.3, max: 12, step: 0.2 },
              { key: 'mveHigh', label: 'MVe High Limit (L/min)', min: 1.5, max: 30, step: 0.5 },
              { key: 'vteLow', label: 'VTe Low Limit (mL)', min: 10, max: 600, step: 10 },
              { key: 'rrHigh', label: 'RR High Limit (/min)', min: 14, max: 75, step: 1 },
            ] as const
          ).map((item) => (
            <div key={item.key} className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5">
              <div className="flex justify-between font-bold">
                <span>{item.label}</span>
                <span className="vp-num text-[var(--alnas-cyan-strong)]">{vent.alarmLimits[item.key]}</span>
              </div>
              <input
                type="range"
                aria-label={item.label}
                min={item.min}
                max={item.max}
                step={item.step}
                value={vent.alarmLimits[item.key]}
                onChange={(e) =>
                  onUpdateVent({
                    alarmLimits: { ...vent.alarmLimits, [item.key]: Number(e.target.value) },
                  })
                }
                className="vp-slider mt-1.5 w-full"
              />
            </div>
          ))}
        </div>
      </ClinicalDialog>
    </section>
  );
};
