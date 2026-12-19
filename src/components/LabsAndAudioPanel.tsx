/**
 * Dynamic ICU/PICU ABG & Critical Labs Panel + Virtual Heart/Lung Auscultation Stethoscope.
 * Includes 5 clinical 1-click ABG presets, safe bounds clamping, K+ <-> ECG sync, and live Playing status.
 */
import React, { useState } from 'react';
import { FlaskConical, Square, Stethoscope, Volume2 } from 'lucide-react';
import type { HeartSoundId, LungSoundId, PatientState } from '../types/monitor';
import { clinicalAudio } from '../engine/audioEngine';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface LabsAndAudioPanelProps {
  open: boolean;
  state: PatientState;
  onPatch: (patch: Partial<PatientState>, transitionSec?: number, reason?: string) => void;
  onClose: () => void;
}

const LAB_BOUNDS: Record<keyof PatientState['labs'], [number, number]> = {
  ph: [6.7, 7.8],
  paco2: [10, 130],
  pao2: [20, 650],
  hco3: [4, 50],
  lactate: [0.2, 25],
  na: [100, 180],
  k: [2.5, 9.0],
  ca: [4, 16],
  mg: [0.4, 8],
  glucose: [15, 900],
  hb: [2, 24],
  troponin: [0, 100000],
};

const ABG_PRESETS: { id: string; label: string; patch: Partial<PatientState['labs']> }[] = [
  { id: 'normal', label: 'Normal', patch: { ph: 7.4, paco2: 40, pao2: 96, hco3: 24, lactate: 1.1, k: 4.2, glucose: 104 } },
  { id: 'dka', label: 'DKA Acidosis', patch: { ph: 7.12, paco2: 24, pao2: 102, hco3: 9, lactate: 3.4, k: 5.9, glucose: 540 } },
  { id: 'copd', label: 'COPD Hypercapnia', patch: { ph: 7.26, paco2: 68, pao2: 58, hco3: 30, lactate: 1.8, k: 4.4 } },
  { id: 'hyperk', label: 'Severe HyperK⁺', patch: { ph: 7.28, paco2: 34, hco3: 16, k: 7.8, lactate: 2.9 } },
  { id: 'sepsis', label: 'Septic Lactic', patch: { ph: 7.21, paco2: 30, pao2: 68, hco3: 13, lactate: 6.8, k: 4.9 } },
];

function interpretAbg(labs: PatientState['labs']): string {
  const acidemia = labs.ph < 7.35;
  const alkalemia = labs.ph > 7.45;
  const respAcid = labs.paco2 > 45;
  const respAlk = labs.paco2 < 35;
  const metAcid = labs.hco3 < 22;
  const metAlk = labs.hco3 > 26;

  if (!acidemia && !alkalemia) return 'Normal Acid-Base Balance (or Fully Compensated)';
  if (acidemia && respAcid && metAcid) return 'Mixed Respiratory & Metabolic Acidosis';
  if (acidemia && respAcid) return 'Respiratory Acidosis';
  if (acidemia && metAcid) return labs.lactate >= 4 ? 'Severe Lactic Metabolic Acidosis' : 'Metabolic Acidosis';
  if (alkalemia && respAlk) return 'Respiratory Alkalosis';
  if (alkalemia && metAlk) return 'Metabolic Alkalosis';
  return 'Complex Acid-Base Disturbance';
}

export const LabsAndAudioPanel: React.FC<LabsAndAudioPanelProps> = ({
  open,
  state,
  onPatch,
  onClose,
}) => {
  const { labs } = state;
  const [playingMode, setPlayingMode] = useState<'none' | 'heart' | 'lung'>('none');

  const updateLab = (key: keyof PatientState['labs'], rawVal: number) => {
    if (!Number.isFinite(rawVal)) return;
    const [min, max] = LAB_BOUNDS[key];
    const value = Math.max(min, Math.min(max, rawVal));
    const nextLabs = { ...labs, [key]: value };
    const extra: Partial<PatientState> = { labs: nextLabs };
    if (key === 'k') {
      extra.morphology = { ...state.morphology, potassium: value };
    }
    onPatch(extra, 0);
  };

  const applyPreset = (preset: (typeof ABG_PRESETS)[number]) => {
    const nextLabs = { ...labs, ...preset.patch };
    const extra: Partial<PatientState> = { labs: nextLabs };
    if (preset.patch.k !== undefined) {
      extra.morphology = { ...state.morphology, potassium: preset.patch.k };
    }
    onPatch(extra, 0, `ABG Preset → ${preset.label}`);
  };

  const startAuscultation = (mode: 'heart' | 'lung', heart: HeartSoundId, lung: LungSoundId) => {
    setPlayingMode(mode);
    clinicalAudio.playAuscultation(mode, heart, lung, state.hr, state.rr, () => {
      setPlayingMode('none');
    });
  };

  const stopAuscultation = () => {
    clinicalAudio.stopAuscultation();
    setPlayingMode('none');
  };

  return (
    <ClinicalDialog
      open={open}
      onClose={() => {
        stopAuscultation();
        onClose();
      }}
      maxWidthClass="w-[min(920px,96dvw)]"
      icon={<FlaskConical className="h-5 w-5 text-[var(--alnas-cyan)]" />}
      title="ABG, Critical Labs & Auscultation Stethoscope"
      subtitle="Live Acid-Base Interpretation · Potassium Synchronized to ECG · Heart & Lung Audio"
    >
      <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
        <div className="space-y-3">
          <div className="rounded-md border border-[var(--alnas-cyan)]/40 bg-[var(--vp-active-bg)] p-3">
            <div className="text-xs font-semibold text-[var(--alnas-cyan-strong)]">Automated Acid-Base Interpretation</div>
            <div className="mt-0.5 text-sm font-bold text-[var(--vp-text)]">{interpretAbg(labs)}</div>
          </div>

          {/* 1-Click Clinical ABG Presets */}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="ABG clinical presets">
            {ABG_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className="min-h-[30px] cursor-pointer rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] transition hover:border-[var(--alnas-cyan)] hover:text-[var(--alnas-cyan-strong)]"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            {(
              [
                { k: 'ph', label: 'pH', unit: '', step: 0.01, warn: labs.ph < 7.35 || labs.ph > 7.45 },
                { k: 'paco2', label: 'PaCO₂', unit: 'mmHg', step: 1, warn: labs.paco2 > 45 || labs.paco2 < 35 },
                { k: 'pao2', label: 'PaO₂', unit: 'mmHg', step: 1, warn: labs.pao2 < 75 },
                { k: 'hco3', label: 'HCO₃⁻', unit: 'mEq/L', step: 1, warn: labs.hco3 < 22 || labs.hco3 > 26 },
                { k: 'lactate', label: 'Lactate', unit: 'mmol/L', step: 0.1, warn: labs.lactate > 2.2 },
                { k: 'k', label: 'Potassium (K⁺)', unit: 'mEq/L', step: 0.1, warn: labs.k > 5.2 || labs.k < 3.4 },
                { k: 'na', label: 'Sodium (Na⁺)', unit: 'mEq/L', step: 1, warn: labs.na < 135 || labs.na > 145 },
                { k: 'mg', label: 'Magnesium', unit: 'mg/dL', step: 0.1, warn: labs.mg < 1.6 },
                { k: 'glucose', label: 'Glucose', unit: 'mg/dL', step: 5, warn: labs.glucose > 200 || labs.glucose < 70 },
                { k: 'troponin', label: 'hs-Troponin I', unit: 'ng/L', step: 10, warn: labs.troponin > 40 },
              ] as { k: keyof PatientState['labs']; label: string; unit: string; step: number; warn: boolean }[]
            ).map((item) => {
              const [min, max] = LAB_BOUNDS[item.k];
              return (
                <label
                  key={item.k}
                  className={`block rounded-md border p-2.5 ${
                    item.warn
                      ? 'border-[var(--vp-danger-border)] bg-[var(--vp-danger-bg)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-ground)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-[var(--vp-muted)]">
                    <span className="font-semibold text-[var(--vp-text)]">{item.label}</span>
                    <span>{item.unit}</span>
                  </div>
                  <input
                    type="number"
                    min={min}
                    max={max}
                    step={item.step}
                    value={labs[item.k]}
                    onChange={(e) => updateLab(item.k, Number(e.target.value))}
                    className={`vp-num mt-1.5 w-full rounded border border-[var(--vp-control-border)] bg-[var(--vp-surface)] px-2 py-1 text-sm font-bold ${
                      item.warn ? 'text-[var(--vp-abp)]' : 'text-[var(--vp-ecg)]'
                    }`}
                  />
                </label>
              );
            })}
          </div>
        </div>

        <div className="space-y-3">
          <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--vp-abp)]">
                <Stethoscope className="h-4 w-4" aria-hidden="true" /> Cardiac Auscultation
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => startAuscultation('heart', state.heartSound, state.lungSound)}
                  className="flex min-h-[36px] cursor-pointer items-center gap-1 rounded-md bg-[#0076a3] px-3 text-[13px] font-bold text-white hover:bg-[#005d82]"
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {playingMode === 'heart' ? 'Playing…' : 'Listen'}
                </button>
                <button
                  type="button"
                  onClick={stopAuscultation}
                  aria-label="Stop cardiac auscultation"
                  className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-text)] hover:border-[var(--alnas-heart)]"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {(
                [
                  { id: 'normal', label: 'Normal S1 / S2' },
                  { id: 's3_gallop', label: 'S3 Gallop (Heart Failure)' },
                  { id: 'systolic_murmur', label: 'Systolic Ejection Murmur' },
                  { id: 'muffled', label: 'Muffled (Tamponade)' },
                ] as { id: HeartSoundId; label: string }[]
              ).map((hs) => (
                <button
                  key={hs.id}
                  type="button"
                  aria-pressed={state.heartSound === hs.id}
                  onClick={() => {
                    onPatch({ heartSound: hs.id });
                    startAuscultation('heart', hs.id, state.lungSound);
                  }}
                  className={`min-h-[42px] cursor-pointer rounded-md border px-3 py-2 text-left text-xs font-semibold transition ${
                    state.heartSound === hs.id
                      ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {hs.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--vp-spo2)]">
                <Stethoscope className="h-4 w-4" aria-hidden="true" /> Pulmonary Auscultation
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => startAuscultation('lung', state.heartSound, state.lungSound)}
                  className="flex min-h-[36px] cursor-pointer items-center gap-1 rounded-md bg-[#0076a3] px-3 text-[13px] font-bold text-white hover:bg-[#005d82]"
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {playingMode === 'lung' ? 'Playing…' : 'Listen'}
                </button>
                <button
                  type="button"
                  onClick={stopAuscultation}
                  aria-label="Stop lung auscultation"
                  className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-text)] hover:border-[var(--alnas-heart)]"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {(
                [
                  { id: 'clear', label: 'Clear Vesicular' },
                  { id: 'wheezes', label: 'Expiratory Wheezes (Asthma)' },
                  { id: 'crackles', label: 'Bibasilar Crackles (Edema)' },
                  { id: 'stridor', label: 'Inspiratory Stridor (Airway)' },
                  { id: 'absent_right', label: 'Absent Right (Pneumothorax)' },
                ] as { id: LungSoundId; label: string }[]
              ).map((ls) => (
                <button
                  key={ls.id}
                  type="button"
                  aria-pressed={state.lungSound === ls.id}
                  onClick={() => {
                    onPatch({ lungSound: ls.id });
                    startAuscultation('lung', state.heartSound, ls.id);
                  }}
                  className={`min-h-[42px] cursor-pointer rounded-md border px-3 py-2 text-left text-xs font-semibold transition ${
                    state.lungSound === ls.id
                      ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {ls.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </ClinicalDialog>
  );
};
