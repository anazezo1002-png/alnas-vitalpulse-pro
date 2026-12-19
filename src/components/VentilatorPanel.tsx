/**
 * ICU / PICU Mechanical Ventilator Simulator Modal (Native <dialog> ClinicalDialog).
 * Powered by the authentic Dräger Blue-on-White engine with an instant "Expand Full Dräger" action
 * to launch the dedicated full-screen Dräger Evita V800 / Babylog VN800 workstation.
 */
import React from 'react';
import { AlertTriangle, Maximize2, Wind } from 'lucide-react';
import type { PatientProfileId, PatientState, VentMode, VentPathology } from '../types/monitor';
import { computeVentTelemetry } from '../engine/ventilator';
import { DragerScalarsCanvas } from './drager/DragerScalarsCanvas';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface VentilatorPanelProps {
  open: boolean;
  vent: PatientState['vent'];
  profile?: PatientProfileId;
  weightKg?: number;
  etco2?: number;
  isDarkTheme?: boolean;
  audioActive?: boolean;
  onChangeVent: (patch: Partial<PatientState['vent']>) => void;
  onExpandFullDrager?: () => void;
  onClose: () => void;
}

export const VentilatorPanel: React.FC<VentilatorPanelProps> = ({
  open,
  vent,
  profile = 'adult',
  weightKg = 70,
  etco2 = 38,
  isDarkTheme = false,
  audioActive = false,
  onChangeVent,
  onExpandFullDrager,
  onClose,
}) => {
  const tel = computeVentTelemetry(vent, profile, weightKg);

  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="w-[min(1080px,96dvw)]"
      icon={<Wind className="h-5 w-5 text-[#0B88C3]" />}
      title="Dräger ICU & PICU Mechanical Ventilator (Evita V800 / Babylog)"
      subtitle="Live Blue-on-White Paw / Flow / Volume Scalars · Compliance & Resistance Lung Mechanics"
      headerActions={
        <div className="flex items-center gap-2">
          {tel.alarmText && (
            <span className="alarm-banner-high flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-bold">
              <AlertTriangle className="h-3.5 w-3.5" /> {tel.alarmText}
            </span>
          )}
          {onExpandFullDrager && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onExpandFullDrager();
              }}
              className="flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-md bg-[#0B88C3] px-3 text-[12.5px] font-bold text-white transition hover:bg-[#096E9E]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Full Dräger Screen</span>
            </button>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <div className="h-[340px] w-full overflow-hidden rounded-md border border-[var(--vp-border)]">
            {open && (
              <DragerScalarsCanvas
                vent={vent}
                profile={profile}
                weightKg={weightKg}
                etco2Baseline={etco2}
                activeManeuver="none"
                skin={vent.skin || 'v800_white_blue'}
                isDarkTheme={isDarkTheme}
                audioActive={audioActive}
                showCo2={false}
                compact
              />
            )}
          </div>

          <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
            <div className="mb-2 text-[13px] font-bold text-[var(--alnas-cyan-strong)]">Inject Lung Mechanics Pathology</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'normal', label: 'Normal Lungs' },
                  { id: 'bronchospasm', label: 'Mucus Plug / Asthma (↑PIP, Normal Pplat)' },
                  { id: 'ards', label: 'ARDS Stiff Lung (↑PIP & ↑Pplat)' },
                  { id: 'pneumothorax', label: 'Tension Pneumothorax' },
                  { id: 'auto_peep', label: 'Severe Auto-PEEP (Air Trapping)' },
                ] as { id: VentPathology; label: string }[]
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onChangeVent({ pathology: p.id, enabled: true })}
                  className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-[12.5px] font-semibold transition ${
                    vent.pathology === p.id
                      ? 'border-[#0B88C3] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-3 lg:col-span-4">
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--vp-border)] overflow-hidden rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)]">
            <div className="p-3">
              <div className="text-[13px] font-semibold text-[var(--alnas-cyan-strong)]">Peak (PIP)</div>
              <div className="vp-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.pip}</div>
              <div className="text-[12px] text-[var(--vp-muted)]">mbar</div>
            </div>
            <div className="p-3">
              <div className="text-[13px] font-semibold text-[var(--alnas-warm)]">Plateau (Pplat)</div>
              <div className="vp-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.pplat}</div>
              <div className="text-[12px] text-[var(--vp-muted)]">ΔP {tel.drivingPressure} mbar</div>
            </div>
            <div className="p-3">
              <div className="text-[13px] font-semibold text-[var(--vp-spo2)]">Total PEEP</div>
              <div className="vp-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.peepTotal}</div>
              <div className="text-[12px] text-[var(--vp-muted)]">Auto-PEEP +{tel.autoPeep}</div>
            </div>
            <div className="p-3">
              <div className="text-[13px] font-semibold text-[var(--vp-ecg)]">Minute Vent</div>
              <div className="vp-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.minuteVentL}</div>
              <div className="text-[12px] text-[var(--vp-muted)]">
                L/min · C={tel.compliance} R={tel.resistance}
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
            <div className="mb-2 text-[13px] font-semibold text-[var(--vp-muted)]">Dräger Mode (All 8 Modes)</div>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-2">
              {(
                ['VC-CMV', 'PC-CMV', 'VC-SIMV', 'PC-BIPAP', 'PC-APRV', 'SPN-CPAP/PS', 'PC-AC+VG', 'PC-HFO'] as VentMode[]
              ).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={vent.mode === m}
                  onClick={() => onChangeVent({ mode: m, enabled: true })}
                  className={`min-h-[30px] cursor-pointer rounded border px-2 text-[11.5px] font-bold transition ${
                    vent.mode === m
                      ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="mt-3 space-y-3 text-[13px]">
              <div>
                <div className="flex justify-between">
                  <span className="text-[var(--vp-muted)]">Tidal Volume (VT)</span>
                  <strong className="vp-num text-[var(--alnas-cyan-strong)]">{vent.vtMl} mL</strong>
                </div>
                <input
                  type="range"
                  aria-label="Tidal Volume in mL"
                  min={profile === 'infant' ? 15 : profile === 'pediatric' ? 60 : 200}
                  max={profile === 'infant' ? 95 : profile === 'pediatric' ? 320 : 850}
                  step={profile === 'infant' ? 1 : profile === 'pediatric' ? 5 : 10}
                  value={vent.vtMl}
                  onChange={(e) => onChangeVent({ vtMl: Number(e.target.value), enabled: true })}
                  className="vp-slider mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[var(--vp-muted)]">Set Rate (RR)</span>
                  <strong className="vp-num text-[var(--vp-spo2)]">{vent.rrSet} /min</strong>
                </div>
                <input
                  type="range"
                  aria-label="Set respiratory rate per minute"
                  min={6}
                  max={55}
                  step={1}
                  value={vent.rrSet}
                  onChange={(e) => onChangeVent({ rrSet: Number(e.target.value), enabled: true })}
                  className="vp-slider mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[var(--vp-muted)]">PEEP</span>
                  <strong className="vp-num text-[var(--vp-etco2)]">{vent.peep} mbar</strong>
                </div>
                <input
                  type="range"
                  aria-label="PEEP in mbar"
                  min={0}
                  max={22}
                  step={1}
                  value={vent.peep}
                  onChange={(e) => onChangeVent({ peep: Number(e.target.value), enabled: true })}
                  className="vp-slider mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[var(--vp-muted)]">FiO₂</span>
                  <strong className="vp-num text-[var(--vp-text)]">{vent.fio2}%</strong>
                </div>
                <input
                  type="range"
                  aria-label="FiO2 oxygen percentage"
                  min={21}
                  max={100}
                  step={5}
                  value={vent.fio2}
                  onChange={(e) => onChangeVent({ fio2: Number(e.target.value), enabled: true })}
                  className="vp-slider mt-1.5 w-full"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </ClinicalDialog>
  );
};
