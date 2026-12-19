/**
 * Mobile-First Phone Instructor Remote Tab for Dräger Mechanical Ventilator & Coupled ICU Cases.
 * Lets doctors wirelessly inject pathologies, asynchronies, mechanics overrides, remote maneuvers
 * (Insp Hold / Exp Hold / O2 Suction), and push Dräger / Dual ICU views to classroom projectors.
 */
import React from 'react';
import { Activity, Link2, RotateCcw, VolumeX, Wind, Zap } from 'lucide-react';
import type {
  PatientState,
  VentAsynchrony,
  VentManeuver,
  VentMode,
  VentPathology,
  VentilatorState,
} from '../../types/monitor';
import { computeVentTelemetry } from '../../engine/ventilator';
import { COUPLED_ICU_CASES } from '../../engine/cardiopulmCoupling';
import { DragerScalarsCanvas } from './DragerScalarsCanvas';

interface VentRemoteControlsProps {
  state: PatientState;
  activeManeuver: VentManeuver;
  isDarkTheme: boolean;
  onUpdateVent: (patch: Partial<VentilatorState>, reason?: string) => void;
  onTriggerManeuver: (kind: VentManeuver, durationSec?: number) => void;
  onPauseVentAudio: () => void;
  onApplyCoupledCase: (caseId: string) => void;
  onApplyCoupledRescue: (caseId: string) => void;
}

const MODES: VentMode[] = [
  'VC-CMV',
  'PC-CMV',
  'VC-SIMV',
  'PC-BIPAP',
  'PC-APRV',
  'SPN-CPAP/PS',
  'PC-AC+VG',
  'PC-HFO',
];

const PATHOLOGIES: { id: VentPathology; label: string; sub: string }[] = [
  { id: 'normal', label: 'Normal Lungs', sub: 'Balanced C & R' },
  { id: 'ards', label: 'ARDS Stiff Lung', sub: '↑PIP & ↑Pplat + Beak' },
  { id: 'bronchospasm', label: 'Mucus Plug / Asthma', sub: '↑PIP · Normal Pplat' },
  { id: 'auto_peep', label: 'Severe Auto-PEEP', sub: 'Air Trapping +7' },
  { id: 'pneumothorax', label: 'Tension PTX', sub: 'C Collapse + Shock' },
  { id: 'secretions', label: 'ETT Secretions', sub: 'Sawtooth Flow' },
  { id: 'circuit_leak', label: 'Cuff / Mask Leak', sub: 'Open Vol Loop 28%' },
  { id: 'disconnect', label: 'Circuit Disconnect', sub: 'Paw 1 · Apnea' },
  { id: 'postop_fontan_picu', label: 'PICU Fontan', sub: 'PEEP Preload Drop' },
];

const ASYNCHRONIES: { id: VentAsynchrony; label: string }[] = [
  { id: 'none', label: 'Synchronous' },
  { id: 'double_trigger', label: 'Double Trigger' },
  { id: 'ineffective_effort', label: 'Ineffective Effort' },
  { id: 'auto_trigger', label: 'Auto-Trigger' },
  { id: 'flow_starvation', label: 'Flow Starvation' },
  { id: 'delayed_cycling', label: 'Delayed Cycling' },
];

export const VentRemoteControls: React.FC<VentRemoteControlsProps> = ({
  state,
  activeManeuver,
  isDarkTheme,
  onUpdateVent,
  onTriggerManeuver,
  onPauseVentAudio,
  onApplyCoupledCase,
  onApplyCoupledRescue,
}) => {
  const vent = state.vent;
  const tel = computeVentTelemetry(vent, state.profile, state.weightKg);
  const activeCase = COUPLED_ICU_CASES.find((c) => c.id === vent.activeCoupledCaseId) || null;
  const isInfant = state.profile === 'infant';
  const isPediatric = state.profile === 'pediatric';

  return (
    <div className="space-y-3">
      {/* Live Mini Dräger Preview + KPI Summary */}
      <div className="overflow-hidden rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)]">
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--vp-border)] bg-[#0074A8] px-2.5 py-1.5 text-[12px] font-bold text-white">
          <span className="flex items-center gap-1">
            <Wind className="h-3.5 w-3.5" />
            <span>{isInfant ? 'Babylog VN800' : 'Dräger Evita V800'} · {vent.mode}</span>
          </span>
          <span className="vp-num">
            PIP {tel.pip} · Pplat {tel.pplat} · PEEP {tel.peepTotal} · VTe {tel.vteMl}
          </span>
        </div>
        <div className="h-[192px] w-full">
          <DragerScalarsCanvas
            vent={vent}
            profile={state.profile}
            weightKg={state.weightKg}
            etco2Baseline={state.etco2}
            activeManeuver={activeManeuver}
            skin={vent.skin || 'v800_white_blue'}
            isDarkTheme={isDarkTheme}
            showCo2={false}
            silent
            compact
          />
        </div>
      </div>

      {/* Coupling + Skin + Remote Bedside Maneuvers */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() =>
            onUpdateVent(
              { couplingEnabled: !vent.couplingEnabled },
              `Coupling ${!vent.couplingEnabled ? 'ON' : 'OFF'}`
            )
          }
          className={`flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 text-[12.5px] font-bold ${
            vent.couplingEnabled
              ? 'border-[var(--alnas-emerald)] bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
              : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)]'
          }`}
        >
          <Link2 className="h-3.5 w-3.5" />
          <span>Coupling: {vent.couplingEnabled ? 'ON' : 'OFF'}</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onUpdateVent(
              { skin: vent.skin === 'v800_white_blue' ? 'classic_blue' : 'v800_white_blue' },
              `Skin → ${vent.skin === 'v800_white_blue' ? 'Classic Blue' : 'V800 White/Blue'}`
            )
          }
          className="min-h-[36px] cursor-pointer rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] px-2 text-[12.5px] font-bold text-[var(--vp-text)] hover:border-[#0B88C3]"
        >
          Skin: {vent.skin === 'v800_white_blue' ? 'White/Blue' : 'Classic Blue'}
        </button>
      </div>

      {/* Remote Maneuvers (Synced via clock-drift-free action_event) */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          aria-pressed={activeManeuver === 'insp_hold'}
          onClick={() => onTriggerManeuver('insp_hold', 4)}
          className={`flex min-h-[38px] cursor-pointer flex-col items-center justify-center rounded-md border px-1 text-[11.5px] font-extrabold transition ${
            activeManeuver === 'insp_hold'
              ? 'border-[#0074A8] bg-[#0074A8] text-white'
              : 'border-[#0B88C3]/50 bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
          }`}
        >
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Insp Hold</span>
        </button>
        <button
          type="button"
          aria-pressed={activeManeuver === 'exp_hold'}
          onClick={() => onTriggerManeuver('exp_hold', 4)}
          className={`flex min-h-[38px] cursor-pointer flex-col items-center justify-center rounded-md border px-1 text-[11.5px] font-extrabold transition ${
            activeManeuver === 'exp_hold'
              ? 'border-[#0074A8] bg-[#0074A8] text-white'
              : 'border-[#0B88C3]/50 bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Exp Hold</span>
        </button>
        <button
          type="button"
          aria-pressed={activeManeuver === 'o2_suction'}
          onClick={() => onTriggerManeuver('o2_suction', 120)}
          className={`flex min-h-[38px] cursor-pointer flex-col items-center justify-center rounded-md border px-1 text-[11.5px] font-bold transition ${
            activeManeuver === 'o2_suction'
              ? 'border-[#B04E00] bg-[#B04E00] text-white'
              : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-text)]'
          }`}
        >
          <Wind className="h-3.5 w-3.5" aria-hidden="true" />
          <span>O₂ Boost</span>
        </button>
        <button
          type="button"
          onClick={onPauseVentAudio}
          className="flex min-h-[38px] cursor-pointer flex-col items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] px-1 text-[11.5px] font-bold text-[var(--vp-text)]"
        >
          <VolumeX className="h-3.5 w-3.5 text-[var(--alnas-warm)]" aria-hidden="true" />
          <span>Pause 2m</span>
        </button>
      </div>

      {/* 6 One-Tap Coupled Cardiopulmonary ICU Cases */}
      <div className="space-y-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5">
        <div className="flex items-center justify-between text-[12.5px] font-extrabold text-[var(--alnas-cyan-strong)]">
          <span>Coupled Cardiopulmonary Cases</span>
          {activeCase && (
            <button
              type="button"
              onClick={() => onApplyCoupledRescue(activeCase.id)}
              className="flex cursor-pointer items-center gap-1 rounded bg-[#0076A3] px-2 py-0.5 text-[11px] font-bold text-white"
            >
              <Zap className="h-3 w-3" /> Rescue Now
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {COUPLED_ICU_CASES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onApplyCoupledCase(c.id)}
              className={`min-h-[38px] cursor-pointer rounded-md border px-2 py-1.5 text-left text-[12px] font-bold transition ${
                vent.activeCoupledCaseId === c.id
                  ? 'border-[#0B88C3] bg-[#0B88C3] text-white'
                  : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)] hover:border-[#0B88C3]'
              }`}
            >
              {c.shortName}
            </button>
          ))}
        </div>
      </div>

      {/* Dräger Ventilation Mode Selector */}
      <div className="space-y-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5">
        <div className="text-[12.5px] font-extrabold text-[var(--vp-text-secondary)]">Dräger Mode</div>
        <div className="grid grid-cols-4 gap-1">
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() =>
                onUpdateVent(
                  {
                    mode: m,
                    volumeGuarantee: m === 'PC-AC+VG',
                    spontaneousRate: m === 'SPN-CPAP/PS' && vent.spontaneousRate === 0 ? 16 : vent.spontaneousRate,
                  },
                  `Dräger Mode → ${m}`
                )
              }
              className={`min-h-[34px] cursor-pointer rounded border px-1 text-[11.5px] font-bold transition ${
                vent.mode === m
                  ? 'border-[#0B88C3] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Core Therapy Sliders (VT, RR, PEEP, FiO2, Compliance, Resistance) */}
      <div className="space-y-2.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5 text-[12.5px]">
        {(
          [
            {
              label: 'Tidal Volume (VT)',
              val: vent.vtMl,
              unit: 'mL',
              min: isInfant ? 15 : isPediatric ? 60 : 200,
              max: isInfant ? 95 : isPediatric ? 320 : 850,
              step: isInfant ? 1 : isPediatric ? 5 : 10,
              onChange: (v: number) => onUpdateVent({ vtMl: v }, `VT → ${v} mL`),
            },
            {
              label: 'Set Rate (RR)',
              val: vent.rrSet,
              unit: '/min',
              min: 6,
              max: 60,
              step: 1,
              onChange: (v: number) => onUpdateVent({ rrSet: v }, `RR → ${v}/min`),
            },
            {
              label: 'PEEP',
              val: vent.peep,
              unit: 'mbar',
              min: 0,
              max: 22,
              step: 1,
              onChange: (v: number) => onUpdateVent({ peep: v }, `PEEP → ${v} mbar`),
            },
            {
              label: 'FiO₂',
              val: vent.fio2,
              unit: '%',
              min: 21,
              max: 100,
              step: 5,
              onChange: (v: number) => onUpdateVent({ fio2: v }, `FiO₂ → ${v}%`),
            },
            {
              label: 'Compliance (Cdyn Override)',
              val: tel.compliance,
              unit: 'mL/mbar',
              min: isInfant ? 2 : 12,
              max: isInfant ? 16 : 90,
              step: isInfant ? 0.5 : 2,
              onChange: (v: number) => onUpdateVent({ complianceOverride: v }, `Cdyn → ${v}`),
            },
            {
              label: 'Airway Resistance (Raw)',
              val: tel.resistance,
              unit: 'mbar/L/s',
              min: 4,
              max: 45,
              step: 1,
              onChange: (v: number) => onUpdateVent({ resistanceOverride: v }, `Raw → ${v}`),
            },
          ]
        ).map((sl) => (
          <div key={sl.label}>
            <div className="flex justify-between font-bold">
              <span className="text-[var(--vp-muted)]">{sl.label}</span>
              <span className="vp-num text-[var(--alnas-cyan-strong)]">
                {sl.val} {sl.unit}
              </span>
            </div>
            <input
              type="range"
              aria-label={sl.label}
              min={sl.min}
              max={sl.max}
              step={sl.step}
              value={sl.val}
              onChange={(e) => sl.onChange(Number(e.target.value))}
              className="vp-slider mt-1 w-full"
            />
          </div>
        ))}
      </div>

      {/* Inject Pathologies & Asynchronies */}
      <div className="space-y-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5">
        <div className="text-[12.5px] font-extrabold text-[var(--vp-text-secondary)]">Lung Pathologies</div>
        <div className="grid grid-cols-2 gap-1.5">
          {PATHOLOGIES.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                onUpdateVent(
                  { pathology: p.id, complianceOverride: null, resistanceOverride: null },
                  `Pathology → ${p.label}`
                )
              }
              className={`cursor-pointer rounded-md border p-2 text-left transition ${
                vent.pathology === p.id
                  ? 'border-[#0B88C3] bg-[var(--vp-active-bg)] text-[var(--vp-text)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]'
              }`}
            >
              <div className="text-[12px] font-bold leading-tight">{p.label}</div>
              <div className="text-[11px] text-[var(--vp-muted)]">{p.sub}</div>
            </button>
          ))}
        </div>

        <div className="pt-1 text-[12.5px] font-extrabold text-[var(--vp-text-secondary)]">
          Patient–Ventilator Asynchrony
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {ASYNCHRONIES.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => onUpdateVent({ asynchrony: a.id }, `Asynchrony → ${a.label}`)}
              className={`min-h-[34px] cursor-pointer rounded border px-2 text-[12px] font-bold transition ${
                vent.asynchrony === a.id
                  ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)]'
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
