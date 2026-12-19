/**
 * Al Nas VitalPulse Pro — Omnipotent Instructor Remote Controller.
 * Features:
 * - Always-on All-Vitals Scrub Deck (HR, SBP, DBP, SpO2, EtCO2, RR, Temp, CVP)
 * - Live Silent Oscilloscope Mini-Preview (auto-expanded in standalone mobile remote mode)
 * - Remote Resuscitation & Pacer Controls (Defib Charge/Disarm/Shock/SYNC, CPR, NIBP, TCP mA & Capture Threshold, Magnet)
 * - Remote Screen Push (12-Lead ECG, Ventilator, ABG Labs, Trends, Multi-Lead ECG & Clinical Cue Banner)
 * - 40 Arrhythmias & Pacemaker Suite with search + "Keep Vitals" lock toggle
 * - Weight-calculated PALS/ACLS Drugs, Al Nas PICU & Adult Cases, Sanitized Preset Import/Export, and Bedside Sensors.
 */
import React, { useRef, useState } from 'react';
import {
  Activity,
  BellOff,
  BookmarkPlus,
  Cast,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  HeartPulse,
  Magnet,
  MessageSquare,
  Monitor,
  Pill,
  Play,
  Radio,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import type {
  AbpVariant,
  CapnoVariant,
  DefibState,
  EcgArtifact,
  EcgDisplayMode,
  EctopyPattern,
  MonitorSkin,
  PatientState,
  RemoteOverlayId,
  RhythmCategory,
  RhythmId,
  StemiTerritory,
  VentilatorState,
  VentManeuver,
} from '../types/monitor';
import { createDefaultPatientState, RHYTHM_CATEGORIES, RHYTHM_MAP, RHYTHMS } from '../engine/rhythms';
import { CLINICAL_SCENARIOS, DRUGS, getDynamicDrugDose } from '../engine/pharmacology';
import { PATIENT_PROFILES } from '../engine/patientProfiles';
import { normalizePatientState } from '../engine/normalizeState';
import {
  ABP_LABELS,
  CAPNO_LABELS,
  getEffectiveHr,
  isPatientPulseless,
} from '../engine/clinicalHelpers';
import type { PatientPatch } from '../hooks/useClinicalSession';
import { AllVitalsBar } from './AllVitalsBar';
import { WaveformCanvas } from './WaveformCanvas';
import { VentRemoteControls } from './drager/VentRemoteControls';

interface CustomPreset {
  id: string;
  name: string;
  state: PatientState;
}

interface ControllerViewProps {
  state: PatientState;
  stateRef: React.MutableRefObject<PatientState>;
  shockSignalRef: React.MutableRefObject<number>;
  /** Standalone mobile remote mode shows live mini-oscilloscope preview expanded by default. */
  isStandaloneRemote?: boolean;
  onPatch: (patch: PatientPatch, transitionSec?: number, reason?: string) => void;
  onSelectRhythm: (rhythm: RhythmId, keepCurrentVitals: boolean, transitionSec: number) => void;
  onGiveDrug: (drugId: string) => void;
  onApplyScenario: (scenarioId: string, transitionSec: number) => void;
  onResetDefault: () => void;
  onUpdateDefib?: (patch: Partial<DefibState>, reason?: string) => void;
  onCharge?: () => void;
  onDisarm?: () => void;
  onDeliverShock?: () => void;
  onApplyMagnet?: () => void;
  onToggleCpr?: () => void;
  onNibpMeasure?: () => void;
  onUpdateVent?: (patch: Partial<VentilatorState>, reason?: string) => void;
  onTriggerManeuver?: (kind: VentManeuver, durationSec?: number) => void;
  onPauseVentAudio?: () => void;
  onApplyCoupledCase?: (caseId: string) => void;
  onApplyCoupledRescue?: (caseId: string) => void;
  activeManeuver?: VentManeuver;
  isDarkTheme?: boolean;
  syncStatus: string;
  connectedDevices?: number;
  lastToast: string | null;
}

type ControllerTab = 'rhythms' | 'vitals' | 'drager' | 'drugs' | 'cases' | 'screen';

const TRANSITION_OPTIONS = [0, 5, 15, 30, 60] as const;
const STORAGE_KEY = 'alnas-vitalpulse-presets-v2';

const QUICK_CLINICAL_CUES = [
  'Patient complains of crushing substernal chest pain & diaphoresis',
  'No palpable carotid pulse — unresponsive',
  'Patient dizzy, BP dropping — prepare Synchronized Cardioversion',
  'ROSC achieved — palpable pulse & spontaneous respirations',
];

function sanitizePresetList(raw: unknown): CustomPreset[] | null {
  if (!Array.isArray(raw) || raw.length > 100) return null;
  const fallback = createDefaultPatientState();
  const out: CustomPreset[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.name !== 'string') return null;
    if (!rec.state || typeof rec.state !== 'object') return null;
    const cleanId = rec.id.trim().slice(0, 64);
    const cleanName = rec.name.trim().slice(0, 80);
    if (!cleanId || !cleanName) return null;
    const normalized = normalizePatientState(rec.state, fallback);
    if (!normalized) return null;
    out.push({
      id: cleanId,
      name: cleanName,
      state: normalized,
    });
  }
  return out;
}

interface ScrubVitalProps {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  bigStep?: number;
  colorStyle: string;
  quickValues?: number[];
  onChange: (val: number) => void;
}

const ScrubVitalControl: React.FC<ScrubVitalProps> = ({
  label,
  unit,
  value,
  min,
  max,
  step = 1,
  bigStep = 10,
  colorStyle,
  quickValues,
  onChange,
}) => {
  const dragStartRef = useRef<{ y: number; startVal: number } | null>(null);

  const clamp = (v: number) => {
    const safe = Number.isFinite(v) ? v : value;
    const rounded = step < 1 ? Number(safe.toFixed(1)) : Math.round(safe);
    return Math.max(min, Math.min(max, rounded));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Preserve native vertical page scrolling on touch screens
    if (e.pointerType === 'touch') return;
    if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'BUTTON') {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { y: e.clientY, startVal: value };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dy = dragStartRef.current.y - e.clientY;
    const delta = Math.round(dy / 4) * step;
    onChange(clamp(dragStartRef.current.startVal + delta));
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="select-none rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5 transition hover:border-[var(--alnas-cyan)]/60"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
          <span className="text-xs font-bold" style={{ color: colorStyle }}>
            {label}
          </span>
          <span className="text-xs text-[var(--vp-muted)]">
            ({min}–{max} {unit})
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(clamp(value - bigStep))}
            aria-label={`Decrease ${label} by ${bigStep}`}
            className="min-h-[30px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-1.5 text-xs font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            −{bigStep}
          </button>
          <button
            type="button"
            onClick={() => onChange(clamp(value - step))}
            aria-label={`Decrease ${label} by ${step}`}
            className="min-h-[30px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-xs font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            −
          </button>
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            aria-label={label}
            value={value}
            onChange={(e) => onChange(clamp(Number(e.target.value)))}
            style={{ color: colorStyle }}
            className="vp-num min-h-[32px] w-16 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-1.5 text-center text-sm font-bold"
          />
          <button
            type="button"
            onClick={() => onChange(clamp(value + step))}
            aria-label={`Increase ${label} by ${step}`}
            className="min-h-[30px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-xs font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => onChange(clamp(value + bigStep))}
            aria-label={`Increase ${label} by ${bigStep}`}
            className="min-h-[30px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-1.5 text-xs font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            +{bigStep}
          </button>
        </div>
      </div>

      <input
        type="range"
        min={min}
        max={max}
        step={step}
        aria-label={`${label} slider`}
        value={value}
        onChange={(e) => onChange(clamp(Number(e.target.value)))}
        className="vp-slider w-full"
      />

      {quickValues && quickValues.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {quickValues.map((qv) => (
            <button
              key={qv}
              type="button"
              onClick={() => onChange(qv)}
              className={`vp-num min-h-[28px] cursor-pointer rounded border px-2 text-[13px] font-semibold transition ${
                Math.round(value) === qv
                  ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
              }`}
            >
              {qv}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const ControllerView: React.FC<ControllerViewProps> = ({
  state,
  stateRef,
  shockSignalRef,
  isStandaloneRemote = false,
  onPatch,
  onSelectRhythm,
  onGiveDrug,
  onApplyScenario,
  onResetDefault,
  onUpdateDefib,
  onCharge,
  onDisarm,
  onDeliverShock,
  onApplyMagnet,
  onToggleCpr,
  onNibpMeasure,
  onUpdateVent,
  onTriggerManeuver,
  onPauseVentAudio,
  onApplyCoupledCase,
  onApplyCoupledRescue,
  activeManeuver = 'none',
  isDarkTheme = false,
  syncStatus,
  connectedDevices = 1,
  lastToast,
}) => {
  const [tab, setTab] = useState<ControllerTab>('rhythms');
  const [rhythmCat, setRhythmCat] = useState<RhythmCategory | 'all'>('all');
  const [rhythmQuery, setRhythmQuery] = useState('');
  const [keepVitalsOnRhythmChange, setKeepVitalsOnRhythmChange] = useState(false);
  const [transitionSec, setTransitionSec] = useState<number>(0);
  const [showLivePreview, setShowLivePreview] = useState(isStandaloneRemote);
  const [cueDraft, setCueDraft] = useState('');
  const [presetName, setPresetName] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : [];
      return sanitizePresetList(parsed) ?? [];
    } catch {
      return [];
    }
  });

  const savePreset = () => {
    const label =
      presetName.trim().slice(0, 80) ||
      `${RHYTHM_MAP[state.rhythm].shortName} · HR ${Math.round(state.hr)} · ${Math.round(state.sbp)}/${Math.round(state.dbp)}`;
    const next: CustomPreset[] = [
      { id: `${Date.now()}`, name: label, state: structuredClone(state) },
      ...customPresets,
    ].slice(0, 50);
    setCustomPresets(next);
    setPresetName('');
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const deletePreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const exportPresets = () => {
    const blob = new Blob([JSON.stringify(customPresets, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'alnas-vitalpulse-scenarios.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const importPresets = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      setImportError('File too large (max 512 KB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed: unknown = JSON.parse(String(reader.result));
        const clean = sanitizePresetList(parsed);
        if (!clean || clean.length === 0) {
          setImportError('Invalid scenario JSON format.');
          return;
        }
        setImportError(null);
        // Merge imported presets with existing library (deduplicate by id, keep newest 50)
        setCustomPresets((prev) => {
          const seen = new Set(clean.map((p) => p.id));
          const merged = [...clean, ...prev.filter((p) => !seen.has(p.id))].slice(0, 50);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
          } catch {
            // Ignore storage quota errors
          }
          return merged;
        });
      } catch {
        setImportError('Could not parse JSON file.');
      }
    };
    reader.readAsText(file);
  };

  const normalizedQuery = rhythmQuery.trim().toLowerCase();
  const filteredRhythms = RHYTHMS.filter((r) => {
    const catMatch = rhythmCat === 'all' || r.category === rhythmCat;
    const textMatch =
      !normalizedQuery ||
      r.name.toLowerCase().includes(normalizedQuery) ||
      r.shortName.toLowerCase().includes(normalizedQuery) ||
      r.id.toLowerCase().includes(normalizedQuery);
    return catMatch && textMatch;
  });

  const patchMorph = (morphPatch: Partial<PatientState['morphology']>, reason?: string) => {
    onPatch({ morphology: morphPatch }, 0, reason);
  };

  const pushRemoteOverlay = (overlay: RemoteOverlayId) => {
    const labels: Record<RemoteOverlayId, string> = {
      none: 'Bedside Monitor',
      '12lead': '12-Lead ECG',
      ventilator: 'ICU Ventilator',
      labs: 'ABG & Labs',
    };
    onPatch({ remoteOverlay: overlay }, 0, `Screen Push → ${labels[overlay]}`);
  };

  const sendClinicalCue = (cue: string) => {
    const cleaned = cue.trim().slice(0, 160);
    onPatch({ remoteCue: cleaned }, 0, cleaned ? `Cue sent: ${cleaned}` : 'Clinical cue cleared');
    if (cleaned === cueDraft.trim()) setCueDraft('');
  };

  const profSpec = PATIENT_PROFILES[state.profile || 'adult'];
  const picuCases = CLINICAL_SCENARIOS.filter((s) => s.category === 'PALS / PICU');
  const adultCases = CLINICAL_SCENARIOS.filter((s) => s.category !== 'PALS / PICU');

  const previewHr = getEffectiveHr(state);
  const previewPulseless = isPatientPulseless(state);
  const previewSbp = previewPulseless ? 0 : Math.round(state.sbp || 92);
  const previewDbp = previewPulseless ? 0 : Math.round(state.dbp || 58);

  const energySteps =
    state.profile === 'adult' ? [50, 70, 100, 120, 150, 200, 300, 360] : [5, 10, 15, 20, 30, 50, 70, 100, 150];
  const stepEnergy = (dir: -1 | 1) => {
    const idx = energySteps.findIndex((e) => e >= state.defib.energyJoules);
    const curIdx = idx === -1 ? energySteps.length - 1 : idx;
    const nextIdx = Math.max(0, Math.min(energySteps.length - 1, curIdx + dir));
    const nextJ = energySteps[nextIdx];
    const patch: Partial<DefibState> = { energyJoules: nextJ };
    if (state.defib.charged || state.defib.charging) {
      patch.charged = false;
      patch.charging = false;
    }
    if (onUpdateDefib) onUpdateDefib(patch, `Defib Energy → ${nextJ} J`);
    else onPatch({ defib: patch }, 0, `Defib Energy → ${nextJ} J`);
  };

  return (
    <section
      aria-label="Instructor Remote Controller"
      className="flex flex-col overflow-hidden rounded-lg border border-[var(--vp-border)] bg-[var(--vp-surface)] xl:h-full xl:min-h-0"
    >
      {/* SINGLE CLEAN CONTROL BAR: TITLE + TRANSITION SPEED + PREVIEW TOGGLE + NSR RESET */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--vp-border)] bg-[var(--vp-surface-alt)] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2 sm:flex-initial sm:justify-start">
          <div className="flex items-center gap-2">
            <HeartPulse className="h-4 w-4 text-[var(--alnas-heart)]" />
            <h2 className="text-[13px] font-bold text-[var(--vp-text)]">Instructor Remote</h2>
            <span className="vp-num text-[13px] text-[var(--vp-muted)]">
              ·{' '}
              <strong
                className={
                  syncStatus === 'connected' ? 'text-[var(--alnas-emerald)]' : 'text-[var(--alnas-warm)]'
                }
              >
                {syncStatus}
              </strong>
              {connectedDevices > 1 ? ` (${connectedDevices})` : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={onResetDefault}
            title="Reset to Normal Sinus Rhythm"
            className="flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-[13px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)] sm:hidden"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>NSR</span>
          </button>
        </div>

        <div className="flex w-full items-center justify-between gap-1.5 sm:w-auto sm:justify-end">
          <div
            role="group"
            aria-label="Transition speed"
            className="flex items-center gap-0.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] px-1.5 py-0.5"
          >
            <Clock className="mr-1 h-3.5 w-3.5 text-[var(--alnas-cyan)]" aria-hidden="true" />
            {TRANSITION_OPTIONS.map((sec) => (
              <button
                key={sec}
                type="button"
                aria-pressed={transitionSec === sec}
                onClick={() => setTransitionSec(sec)}
                className={`vp-num cursor-pointer border-b-2 px-1.5 py-0.5 text-[13px] font-bold transition ${
                  transitionSec === sec
                    ? 'border-[var(--alnas-cyan)] text-[var(--vp-text)]'
                    : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                {sec === 0 ? 'Instant' : `${sec}s`}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowLivePreview((p) => !p)}
              aria-expanded={showLivePreview}
              title="Toggle Live Monitor Oscilloscope Preview"
              className={`flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[13px] font-semibold transition ${
                showLivePreview
                  ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                  : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
              }`}
            >
              <Monitor className="h-4 w-4" />
              <span className="hidden sm:inline">Preview</span>
              {showLivePreview ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onResetDefault}
              title="Reset to Normal Sinus Rhythm"
              className="hidden min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-[13px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)] sm:flex"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>NSR</span>
            </button>
          </div>
        </div>
      </div>

      {/* LIVE OSCILLOSCOPE MINI-PREVIEW (Auto-hidden on Dräger tab since Dräger has its own live waveform preview) */}
      {showLivePreview && tab !== 'drager' && (
        <div className="border-b border-[var(--vp-border)] bg-[#020a13]">
          <div className="flex items-center justify-between gap-2 whitespace-nowrap border-b border-slate-800/80 px-3 py-1 text-[13px]">
            <span className="vp-num truncate font-bold text-[#00f07a]">
              LIVE · {RHYTHM_MAP[state.rhythm].shortName}
            </span>
            <span className="vp-num shrink-0 text-slate-300">
              HR {previewHr} · {previewPulseless ? '0/0' : `${previewSbp}/${previewDbp}`} · SpO₂{' '}
              {previewPulseless ? 0 : Math.round(state.spo2)}%
            </span>
          </div>
          <div className="vp-oscilloscope h-[108px] w-full">
            <WaveformCanvas
              stateRef={stateRef}
              shockSignalRef={shockSignalRef}
              previewMode
              silent
            />
          </div>
        </div>
      )}

      {/* LIVE FEEDBACK / PROTOCOL NOTE STRIP */}
      <div
        role="status"
        className="flex items-center justify-between gap-2 border-b border-[var(--vp-border)] bg-[var(--vp-active-bg)] px-3 py-1.5 text-[13px]"
      >
        <span className="truncate font-semibold text-[var(--vp-text)]">
          {lastToast || profSpec.palsNote}
        </span>
        {state.remoteOverlay !== 'none' && (
          <button
            type="button"
            onClick={() => pushRemoteOverlay('none')}
            className="shrink-0 cursor-pointer rounded border border-[var(--alnas-cyan)] bg-[var(--vp-surface)] px-2 py-0.5 text-[12px] font-bold text-[var(--alnas-cyan-strong)]"
          >
            Screen: {state.remoteOverlay.toUpperCase()} ×
          </button>
        )}
      </div>

      {/* ALL-VITALS ALWAYS-ON INTERACTIVE SCRUB DECK */}
      {tab !== 'drager' && <AllVitalsBar state={state} transitionSec={transitionSec} onPatch={onPatch} />}

      {/* 6 CLEAN UNDERLINE SECTION TABS */}
      <div
        role="tablist"
        aria-label="Controller sections"
        className="flex flex-nowrap overflow-x-auto border-b border-[var(--vp-border)] bg-[var(--vp-surface-alt)] text-[12.5px] font-bold sm:grid sm:grid-cols-6"
      >
        {[
          { id: 'rhythms', label: 'Rhythms', icon: Activity },
          { id: 'vitals', label: 'Wave/ECG', icon: Sliders },
          { id: 'drager', label: 'Dräger', icon: Wind },
          { id: 'drugs', label: 'Drugs', icon: Pill },
          { id: 'cases', label: 'Cases', icon: Sparkles },
          { id: 'screen', label: 'Screen', icon: Cast },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            id={`vp-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="vp-controller-panel"
            onClick={() => setTab(id as ControllerTab)}
            className={`flex min-h-[44px] min-w-[74px] flex-1 shrink-0 cursor-pointer flex-col items-center justify-center gap-0.5 border-b-2 px-1.5 py-1.5 transition sm:min-w-0 sm:flex-row sm:gap-1 ${
              tab === id
                ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {/* SCROLLABLE TAB BODY */}
      <div
        id="vp-controller-panel"
        role="tabpanel"
        aria-labelledby={`vp-tab-${tab}`}
        className="min-h-0 flex-1 overflow-y-auto p-3"
      >
        {/* ── TAB 1: RHYTHMS (INSTANT SEARCH + CATEGORIES + 40 RHYTHMS) ────── */}
        {tab === 'rhythms' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[160px] flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-[var(--vp-muted)]" />
                <input
                  type="search"
                  value={rhythmQuery}
                  onChange={(e) => setRhythmQuery(e.target.value)}
                  aria-label="Search arrhythmias"
                  placeholder="Search 40 rhythms (SVT, JET, DDD, Wellens, VF...)"
                  className="min-h-[38px] w-full rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] py-1 pr-2.5 pl-8 text-[13px] text-[var(--vp-text)] placeholder:text-[var(--vp-muted)]"
                />
              </div>

              <label
                title="Preserve your custom HR, BP, SpO2, EtCO2 & RR when changing rhythms"
                className="flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] px-3 text-[13px] font-semibold text-[var(--vp-text)]"
              >
                <input
                  type="checkbox"
                  checked={keepVitalsOnRhythmChange}
                  onChange={(e) => setKeepVitalsOnRhythmChange(e.target.checked)}
                />
                Keep Vitals
              </label>
            </div>

            <div
              role="group"
              aria-label="Rhythm categories"
              className="flex flex-nowrap gap-1 overflow-x-auto whitespace-nowrap border-b border-[var(--vp-border)] pb-1"
            >
              <button
                type="button"
                aria-pressed={rhythmCat === 'all'}
                onClick={() => setRhythmCat('all')}
                className={`shrink-0 cursor-pointer border-b-2 px-2 py-1 text-[13px] font-bold ${
                  rhythmCat === 'all'
                    ? 'border-[var(--alnas-cyan)] text-[var(--alnas-cyan-strong)]'
                    : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                All ({RHYTHMS.length})
              </button>
              {RHYTHM_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={rhythmCat === c.id}
                  onClick={() => setRhythmCat(c.id)}
                  className={`shrink-0 cursor-pointer border-b-2 px-2 py-1 text-[13px] font-bold ${
                    rhythmCat === c.id
                      ? 'border-[var(--alnas-cyan)] text-[var(--alnas-cyan-strong)]'
                      : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {filteredRhythms.length === 0 ? (
              <div className="rounded-md border border-dashed border-[var(--vp-border)] p-5 text-center text-[13px] text-[var(--vp-muted)]">
                No rhythms match &ldquo;{rhythmQuery}&rdquo;. Clear search to view all {RHYTHMS.length} rhythms.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {filteredRhythms.map((r) => {
                  const active = state.rhythm === r.id;
                  const isPacerFault =
                    r.id === 'paced_fail_capture' ||
                    r.id === 'paced_undersensing' ||
                    r.id === 'paced_oversensing' ||
                    r.id === 'paced_pmt' ||
                    r.id === 'paced_runaway';
                  const isPacerNormal = r.category === 'paced' && !isPacerFault;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectRhythm(r.id, keepVitalsOnRhythmChange, transitionSec)}
                      className={`flex min-h-[58px] cursor-pointer flex-col items-start justify-between rounded-md border p-2.5 text-left transition ${
                        active
                          ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--vp-text)]'
                          : r.shockable || isPacerFault
                          ? 'border-[var(--vp-danger-border)] bg-[var(--vp-danger-bg)] text-[var(--vp-text)] hover:border-[var(--alnas-heart)]'
                          : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]/60'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="text-[13px] font-bold leading-tight">{r.shortName}</span>
                        {r.shockable && (
                          <span className="rounded bg-[#E91C2D]/20 px-1.5 py-0.5 text-[11px] font-bold text-[var(--vp-danger-text)]">
                            SHOCK
                          </span>
                        )}
                        {isPacerFault && (
                          <span className="rounded bg-[#E91C2D]/20 px-1.5 py-0.5 text-[11px] font-bold text-[var(--vp-danger-text)]">
                            FAULT
                          </span>
                        )}
                        {isPacerNormal && (
                          <span className="rounded bg-[var(--vp-ok-bg)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--alnas-emerald)]">
                            NORM
                          </span>
                        )}
                      </div>
                      <span className="line-clamp-1 text-[13px] text-[var(--vp-muted)]">{r.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3 text-[13px]">
              <div className="font-bold text-[var(--alnas-cyan-strong)]">{RHYTHM_MAP[state.rhythm].name}</div>
              <p className="mt-1 leading-relaxed text-[var(--vp-muted)]">{RHYTHM_MAP[state.rhythm].description}</p>
              <div className="mt-2 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5 text-[13px] text-[var(--vp-text)]">
                <strong className="text-[var(--alnas-warm)]">First-Line Action:</strong>{' '}
                {RHYTHM_MAP[state.rhythm].firstLineAction}
              </div>
            </div>
          </div>
        )}

        {/* ── TAB 2: WAVEFORM MORPHOLOGY, ELECTROLYTES, ARTIFACTS & FINE VITALS ─ */}
        {tab === 'vitals' && (
          <div className="space-y-4">
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-[var(--vp-text-secondary)]">
                ECG Morphology, Electrolytes &amp; Clinical Traps
              </h3>
              <div className="space-y-3 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs">
                    <div className="flex justify-between text-[var(--vp-muted)]">
                      <span>ST-Segment Shift</span>
                      <strong className="vp-num text-[var(--vp-ecg)]">
                        {state.morphology.stElevationMm > 0 ? '+' : ''}
                        {state.morphology.stElevationMm.toFixed(1)} mm
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={-5}
                      max={10}
                      step={0.5}
                      value={state.morphology.stElevationMm}
                      onChange={(e) => patchMorph({ stElevationMm: Number(e.target.value) })}
                      className="vp-slider mt-1.5 w-full"
                    />
                  </label>

                  <label className="block text-xs">
                    <div className="flex justify-between text-[var(--vp-muted)]">
                      <span>Serum Potassium (K⁺)</span>
                      <strong className="vp-num text-[var(--alnas-warm)]">
                        {state.morphology.potassium.toFixed(1)} mEq/L
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={2.5}
                      max={9.0}
                      step={0.1}
                      value={state.morphology.potassium}
                      onChange={(e) => {
                        const kVal = Number(e.target.value);
                        onPatch({
                          morphology: { potassium: kVal },
                          labs: { k: kVal },
                        });
                      }}
                      className="vp-slider mt-1.5 w-full"
                    />
                  </label>

                  <label className="block text-xs">
                    <div className="flex justify-between text-[var(--vp-muted)]">
                      <span>PR Interval</span>
                      <strong className="vp-num text-[var(--vp-text)]">{state.morphology.prIntervalMs} ms</strong>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={400}
                      step={10}
                      value={state.morphology.prIntervalMs}
                      onChange={(e) => patchMorph({ prIntervalMs: Number(e.target.value) })}
                      className="vp-slider mt-1.5 w-full"
                    />
                  </label>

                  <label className="block text-xs">
                    <div className="flex justify-between text-[var(--vp-muted)]">
                      <span>QRS Duration</span>
                      <strong className="vp-num text-[var(--vp-text)]">{state.morphology.qrsWidthMs} ms</strong>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={240}
                      step={5}
                      value={state.morphology.qrsWidthMs}
                      onChange={(e) => patchMorph({ qrsWidthMs: Number(e.target.value) })}
                      className="vp-slider mt-1.5 w-full"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="block text-xs">
                    <span className="mb-1 block font-semibold text-[var(--vp-muted)]">STEMI Territory</span>
                    <select
                      value={state.morphology.stemiTerritory}
                      onChange={(e) =>
                        patchMorph(
                          {
                            stemiTerritory: e.target.value as StemiTerritory,
                            stElevationMm:
                              e.target.value === 'none' ? 0 : Math.max(3.5, state.morphology.stElevationMm),
                          },
                          `STEMI Territory → ${e.target.value}`
                        )
                      }
                      className="w-full rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 py-1.5 text-xs text-[var(--vp-text)]"
                    >
                      <option value="none">None</option>
                      <option value="anterior">Anterior (V1–V4)</option>
                      <option value="inferior">Inferior (II, III, aVF)</option>
                      <option value="lateral">Lateral (I, aVL, V5–V6)</option>
                      <option value="septal">Septal (V1–V2)</option>
                      <option value="posterior">Posterior (V1–V3)</option>
                    </select>
                  </label>

                  <label className="block text-xs">
                    <span className="mb-1 block font-semibold text-[var(--vp-muted)]">PVC Ectopy</span>
                    <select
                      value={state.morphology.ectopy}
                      onChange={(e) =>
                        patchMorph({ ectopy: e.target.value as EctopyPattern }, `Ectopy → ${e.target.value}`)
                      }
                      className="w-full rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 py-1.5 text-xs text-[var(--vp-text)]"
                    >
                      <option value="none">None</option>
                      <option value="occasional">Occasional PVCs</option>
                      <option value="bigeminy">Ventricular Bigeminy</option>
                      <option value="trigeminy">Ventricular Trigeminy</option>
                      <option value="couplets">PVC Couplets</option>
                    </select>
                  </label>

                  <label className="block text-xs">
                    <span className="mb-1 block font-semibold text-[var(--vp-muted)]">ECG Artifacts</span>
                    <select
                      value={state.morphology.artifact}
                      onChange={(e) =>
                        patchMorph({ artifact: e.target.value as EcgArtifact }, `Artifact → ${e.target.value}`)
                      }
                      className="w-full rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 py-1.5 text-xs text-[var(--vp-text)]"
                    >
                      <option value="none">Clean Signal</option>
                      <option value="ac_60hz">60Hz AC Interference</option>
                      <option value="emg_tremor">Muscle Tremor (EMG)</option>
                      <option value="baseline_wander">Baseline Wander</option>
                      <option value="motion_fake_vt">Motion Artifact (Fake VT)</option>
                      <option value="lead_off">Lead Disconnected</option>
                    </select>
                  </label>
                </div>
              </div>
            </div>

            {/* Group B: ABP & Capnography Waveform Shapes */}
            <div className="grid grid-cols-1 gap-2 border-t border-[var(--vp-border)] pt-3 sm:grid-cols-2">
              <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5">
                <div className="mb-1.5 text-xs font-bold text-[var(--vp-abp)]">ABP Trace &amp; Pulse State</div>
                <div className="flex flex-wrap gap-1">
                  {(['normal', 'poor', 'underdamped', 'overdamped', 'pulseless'] as AbpVariant[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={state.abpVariant === v}
                      onClick={() =>
                        onPatch({ abpVariant: v, pulseless: v === 'pulseless' }, 0, `ABP → ${ABP_LABELS[v]}`)
                      }
                      className={`cursor-pointer rounded border px-2 py-1 text-xs font-semibold ${
                        state.abpVariant === v
                          ? 'border-[var(--alnas-heart)] bg-[var(--vp-danger-bg)] text-[var(--vp-abp)]'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                      }`}
                    >
                      {ABP_LABELS[v]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-2.5">
                <div className="mb-1.5 text-xs font-bold text-[var(--vp-etco2)]">Capnography Shape</div>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      'normal',
                      'bronchospasm',
                      'hypoventilation',
                      'hyperventilation',
                      'rebreathing',
                      'cpr_low',
                      'apnea',
                    ] as CapnoVariant[]
                  ).map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={state.capnoVariant === v}
                      onClick={() => onPatch({ capnoVariant: v }, 0, `Capnogram → ${CAPNO_LABELS[v]}`)}
                      className={`cursor-pointer rounded border px-2 py-1 text-xs font-semibold ${
                        state.capnoVariant === v
                          ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--vp-etco2)]'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                      }`}
                    >
                      {CAPNO_LABELS[v]}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Group C: Expanded Fine Sliders */}
            <div className="space-y-2 border-t border-[var(--vp-border)] pt-3">
              <h3 className="text-xs font-bold text-[var(--vp-text-secondary)]">Expanded Parameter Sliders</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <ScrubVitalControl
                  label="Systolic BP"
                  unit="mmHg"
                  value={state.sbp}
                  min={0}
                  max={300}
                  bigStep={10}
                  colorStyle="var(--vp-abp)"
                  onChange={(val) => {
                    const nextPulseless = val === 0;
                    const nextDbp = nextPulseless
                      ? 0
                      : state.dbp === 0
                      ? Math.max(20, Math.round(val * 0.62))
                      : Math.min(state.dbp, Math.max(0, val - 5));
                    onPatch(
                      {
                        sbp: val,
                        dbp: nextDbp,
                        pulseless: nextPulseless,
                        abpVariant: nextPulseless
                          ? 'pulseless'
                          : state.abpVariant === 'pulseless'
                          ? 'normal'
                          : state.abpVariant,
                      },
                      transitionSec,
                      `SBP → ${val}/${nextDbp}`
                    );
                  }}
                />
                <ScrubVitalControl
                  label="Diastolic BP"
                  unit="mmHg"
                  value={state.dbp}
                  min={0}
                  max={200}
                  bigStep={10}
                  colorStyle="var(--vp-abp)"
                  onChange={(val) => {
                    const nextSbp = val > state.sbp ? Math.min(300, val + 10) : state.sbp;
                    onPatch({ dbp: val, sbp: nextSbp }, transitionSec, `DBP → ${nextSbp}/${val}`);
                  }}
                />
                <ScrubVitalControl
                  label="SpO₂"
                  unit="%"
                  value={state.spo2}
                  min={0}
                  max={100}
                  bigStep={5}
                  colorStyle="var(--vp-spo2)"
                  onChange={(val) => onPatch({ spo2: val }, transitionSec, `SpO₂ → ${val}%`)}
                />
                <ScrubVitalControl
                  label="CVP"
                  unit="mmHg"
                  value={state.cvp}
                  min={0}
                  max={35}
                  bigStep={3}
                  colorStyle="var(--vp-cvp)"
                  onChange={(val) => onPatch({ cvp: val }, transitionSec, `CVP → ${val} mmHg`)}
                />
              </div>
            </div>
          </div>
        )}

        {/* ── TAB 3: WEIGHT-CALCULATED ACLS / PALS PHARMACOLOGY ───────────── */}
        {tab === 'drugs' && (
          <div className="space-y-2.5">
            {state.profile !== 'adult' && (
              <div className="rounded-md border border-[var(--alnas-cyan)]/40 bg-[var(--vp-active-bg)] px-3 py-2 text-xs text-[var(--vp-text)]">
                <strong>PALS Weight-Based Dosing ({state.weightKg} kg):</strong> Doses automatically calculated per
                kg.
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DRUGS.map((drug) => {
                const activeDose = getDynamicDrugDose(drug.id, state.weightKg, state.profile !== 'adult');
                return (
                  <button
                    key={drug.id}
                    type="button"
                    onClick={() => onGiveDrug(drug.id)}
                    className="flex cursor-pointer flex-col justify-between rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3 text-left transition hover:border-[var(--alnas-cyan)]"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-[13px] font-bold text-[var(--vp-text)]">{drug.name}</span>
                      <span className="vp-num rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-1.5 py-0.5 text-[12px] font-semibold text-[var(--alnas-cyan-strong)]">
                        {activeDose}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-snug text-[var(--vp-muted)]">{drug.summary}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ── TAB 4: ORGANIZED CASES (AL NAS PICU + ADULT ACLS + CUSTOM) ──── */}
        {tab === 'cases' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-[13px] font-bold text-[var(--alnas-purple)]">
                Al Nas Pediatric Cardiac PICU Cases ({picuCases.length})
              </h3>
              {picuCases.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onApplyScenario(sc.id, transitionSec || sc.transitionSec)}
                  className="w-full cursor-pointer rounded-md border border-[var(--alnas-purple)]/40 bg-[var(--vp-picu-bg)] p-3 text-left transition hover:border-[var(--alnas-purple)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-[var(--vp-text)]">{sc.name}</span>
                    <span className="shrink-0 rounded bg-[var(--vp-surface)] px-2 py-0.5 text-[12px] font-bold text-[var(--alnas-purple)]">
                      {sc.category}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-[var(--vp-muted)]">{sc.brief}</p>
                </button>
              ))}
            </div>

            <div className="space-y-1.5 border-t border-[var(--vp-border)] pt-3">
              <h3 className="text-xs font-bold text-[var(--vp-text-secondary)]">
                Adult ACLS &amp; Critical Care Cases ({adultCases.length})
              </h3>
              {adultCases.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onApplyScenario(sc.id, transitionSec || sc.transitionSec)}
                  className="w-full cursor-pointer rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3 text-left transition hover:border-[var(--alnas-cyan)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--vp-text)]">{sc.name}</span>
                    <span className="shrink-0 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 py-0.5 text-xs font-semibold text-[var(--vp-muted)]">
                      {sc.category}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-snug text-[var(--vp-muted)]">{sc.brief}</p>
                </button>
              ))}
            </div>

            <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-bold text-[var(--vp-text)]">Saved Custom Presets &amp; Scripts</h3>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={exportPresets}
                    disabled={customPresets.length === 0}
                    className="flex min-h-[28px] cursor-pointer items-center gap-1 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-xs font-semibold text-[var(--vp-text)] disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" /> Export
                  </button>
                  <label className="relative flex min-h-[28px] cursor-pointer items-center gap-1 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 text-xs font-semibold text-[var(--vp-text)] focus-within:ring-2 focus-within:ring-[var(--alnas-cyan)]">
                    <Upload className="h-3 w-3" /> Import
                    <input type="file" accept=".json" onChange={importPresets} className="sr-only" />
                  </label>
                </div>
              </div>

              {importError && (
                <p role="alert" className="mb-2 text-xs font-semibold text-[var(--alnas-heart)]">
                  {importError}
                </p>
              )}

              <div className="flex gap-1.5">
                <input
                  type="text"
                  aria-label="Custom preset name"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Save snapshot (e.g. Step 2: SVT 400 BPM)..."
                  className="flex-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5 text-xs text-[var(--vp-text)] placeholder:text-[var(--vp-muted)]"
                />
                <button
                  type="button"
                  onClick={savePreset}
                  className="flex cursor-pointer items-center gap-1 rounded-md bg-[#0076a3] px-3 py-1.5 text-[13px] font-bold text-white hover:bg-[#005d82]"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" /> Save
                </button>
              </div>

              {customPresets.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  {customPresets.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate font-semibold text-[var(--vp-text)]">{p.name}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onPatch(p.state, transitionSec, `Preset: ${p.name}`)}
                          className="flex cursor-pointer items-center gap-1 rounded border border-[var(--alnas-cyan)]/50 bg-[var(--vp-active-bg)] px-2 py-0.5 text-xs font-bold text-[var(--alnas-cyan-strong)]"
                        >
                          <Play className="h-3 w-3" /> Load
                        </button>
                        <button
                          type="button"
                          onClick={() => deletePreset(p.id)}
                          aria-label={`Delete preset ${p.name}`}
                          className="cursor-pointer rounded p-1 text-[var(--vp-muted)] hover:text-[var(--alnas-heart)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── TAB 3: DRÄGER MECHANICAL VENTILATOR & COUPLED ICU REMOTE ────── */}
        {tab === 'drager' && (
          <VentRemoteControls
            state={state}
            activeManeuver={activeManeuver}
            isDarkTheme={isDarkTheme}
            onUpdateVent={(vp, reason) =>
              onUpdateVent ? onUpdateVent(vp, reason) : onPatch({ vent: vp }, 0, reason)
            }
            onTriggerManeuver={(k, d) => onTriggerManeuver?.(k, d)}
            onPauseVentAudio={() => onPauseVentAudio?.()}
            onApplyCoupledCase={(id) => onApplyCoupledCase?.(id)}
            onApplyCoupledRescue={(id) => onApplyCoupledRescue?.(id)}
          />
        )}

        {/* ── TAB 5: REMOTE SCREEN, RESUSCITATION, MULTI-LEAD & SENSORS ─────── */}
        {tab === 'screen' && (
          <div className="space-y-4">
            {/* 1. Remote Push to Student Monitor Screen */}
            <div className="rounded-md border border-[var(--alnas-cyan)]/40 bg-[var(--vp-active-bg)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--alnas-cyan-strong)]">
                  <Cast className="h-3.5 w-3.5" /> Push View to Connected Monitor Screen
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onPatch(
                      { remoteTrendsOpen: !state.remoteTrendsOpen },
                      0,
                      `Monitor Trends ${!state.remoteTrendsOpen ? 'Shown' : 'Hidden'}`
                    )
                  }
                  aria-pressed={state.remoteTrendsOpen}
                  className={`flex min-h-[28px] cursor-pointer items-center gap-1 rounded border px-2 text-xs font-bold ${
                    state.remoteTrendsOpen
                      ? 'border-[var(--alnas-cyan)] bg-[var(--vp-surface)] text-[var(--alnas-cyan-strong)]'
                      : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)]'
                  }`}
                >
                  <TrendingUp className="h-3 w-3" /> Trends {state.remoteTrendsOpen ? 'ON' : 'OFF'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {(
                  [
                    { id: 'none', label: 'Bedside Monitor', icon: Monitor },
                    { id: '12lead', label: '12-Lead ECG', icon: FileSpreadsheet },
                    { id: 'ventilator', label: 'ICU Ventilator', icon: Wind },
                    { id: 'labs', label: 'ABG & Labs', icon: FlaskConical },
                  ] as { id: RemoteOverlayId; label: string; icon: React.ComponentType<{ className?: string }> }[]
                ).map(({ id, label, icon: Icon }) => {
                  const active = (state.remoteOverlay || 'none') === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => pushRemoteOverlay(id)}
                      aria-pressed={active}
                      className={`flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 text-[13px] font-bold transition ${
                        active
                          ? 'border-[var(--alnas-cyan)] bg-[#0076a3] text-white'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Remote Resuscitation, Defib, TCP Pacer & Capture Threshold */}
            {(onCharge || onToggleCpr || onUpdateDefib) && (
              <div className="space-y-2.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--vp-text)]">
                    <Zap className="h-3.5 w-3.5 text-[var(--alnas-warm)]" /> Remote Resuscitation &amp; Pacing
                  </h3>
                  <span className="vp-num text-xs font-semibold text-[var(--vp-muted)]">
                    Shocks: {state.defib.shockCount} · Cap Thr {state.defib.pacerThresholdMa} mA
                  </span>
                </div>

                {/* Defib & Resuscitation Row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-1">
                    <button
                      type="button"
                      onClick={() => stepEnergy(-1)}
                      aria-label="Decrease remote defibrillator energy"
                      className="min-h-[34px] min-w-[26px] cursor-pointer text-xs font-bold text-[var(--vp-text)]"
                    >
                      −
                    </button>
                    <span className="vp-num px-1.5 text-xs font-bold text-[var(--vp-text)]">
                      {state.defib.energyJoules} J
                    </span>
                    <button
                      type="button"
                      onClick={() => stepEnergy(1)}
                      aria-label="Increase remote defibrillator energy"
                      className="min-h-[34px] min-w-[26px] cursor-pointer text-xs font-bold text-[var(--vp-text)]"
                    >
                      +
                    </button>
                  </div>

                  <button
                    type="button"
                    aria-pressed={state.defib.syncMode}
                    onClick={() => {
                      const patch = { syncMode: !state.defib.syncMode };
                      if (onUpdateDefib) onUpdateDefib(patch, `SYNC ${!state.defib.syncMode ? 'ON' : 'OFF'}`);
                      else onPatch({ defib: patch }, 0, `SYNC ${!state.defib.syncMode ? 'ON' : 'OFF'}`);
                    }}
                    className={`min-h-[34px] cursor-pointer rounded border px-2.5 text-xs font-bold ${
                      state.defib.syncMode
                        ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                        : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)]'
                    }`}
                  >
                    SYNC {state.defib.syncMode ? 'ON' : 'OFF'}
                  </button>

                  {onCharge && (
                    <button
                      type="button"
                      onClick={onCharge}
                      disabled={state.defib.charging}
                      className="min-h-[34px] cursor-pointer rounded bg-[#b86f00] px-2.5 text-xs font-bold text-white hover:bg-[#995c00] disabled:opacity-50"
                    >
                      {state.defib.charging ? 'Charging…' : state.defib.charged ? 'Ready' : 'Charge'}
                    </button>
                  )}

                  {onDisarm && (state.defib.charged || state.defib.charging) && (
                    <button
                      type="button"
                      onClick={onDisarm}
                      className="min-h-[34px] cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-xs font-bold text-[var(--vp-text)]"
                    >
                      Disarm
                    </button>
                  )}

                  {onDeliverShock && (
                    <button
                      type="button"
                      onClick={onDeliverShock}
                      disabled={!state.defib.charged}
                      className="min-h-[34px] cursor-pointer rounded bg-[#c91423] px-3 text-xs font-bold text-white hover:bg-[#a6101d] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      SHOCK
                    </button>
                  )}

                  {onToggleCpr && (
                    <button
                      type="button"
                      aria-pressed={state.cprActive}
                      onClick={onToggleCpr}
                      className={`min-h-[34px] cursor-pointer rounded border px-2.5 text-xs font-bold ${
                        state.cprActive
                          ? 'border-[#c91423] bg-[#c91423] text-white'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]'
                      }`}
                    >
                      {state.cprActive ? 'Stop CPR' : 'Start CPR'}
                    </button>
                  )}

                  {onNibpMeasure && (
                    <button
                      type="button"
                      onClick={onNibpMeasure}
                      className="flex min-h-[34px] cursor-pointer items-center gap-1 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-xs font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
                    >
                      <Gauge className="h-3.5 w-3.5" /> NIBP
                    </button>
                  )}

                  {onApplyMagnet && (
                    <button
                      type="button"
                      onClick={onApplyMagnet}
                      title="Apply Pacemaker Magnet (DOO/VOO asynchronous mode)"
                      className="flex min-h-[34px] cursor-pointer items-center gap-1 rounded border border-[var(--alnas-purple)]/60 bg-[var(--vp-picu-bg)] px-2.5 text-xs font-bold text-[var(--alnas-purple)]"
                    >
                      <Magnet className="h-3.5 w-3.5" /> Magnet
                    </button>
                  )}
                </div>

                {/* TCP Pacer + Editable Capture Threshold */}
                <div className="grid grid-cols-1 gap-2 border-t border-[var(--vp-border)] pt-2 sm:grid-cols-3">
                  <div className="flex items-center justify-between gap-2 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5">
                    <button
                      type="button"
                      aria-pressed={state.defib.pacerActive}
                      onClick={() => {
                        const patch = { pacerActive: !state.defib.pacerActive };
                        if (onUpdateDefib)
                          onUpdateDefib(patch, `TCP Pacer ${!state.defib.pacerActive ? 'ON' : 'OFF'}`);
                        else onPatch({ defib: patch }, 0, `TCP Pacer ${!state.defib.pacerActive ? 'ON' : 'OFF'}`);
                      }}
                      className={`flex min-h-[30px] cursor-pointer items-center gap-1 rounded px-2 text-xs font-bold ${
                        state.defib.pacerActive
                          ? 'bg-[#0076a3] text-white'
                          : 'border border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)]'
                      }`}
                    >
                      <Radio className="h-3.5 w-3.5" /> TCP {state.defib.pacerActive ? 'ON' : 'OFF'}
                    </button>
                    <label className="flex items-center gap-1 text-xs">
                      <span className="text-[var(--vp-muted)]">ppm</span>
                      <input
                        type="number"
                        min={30}
                        max={180}
                        step={5}
                        aria-label="Remote pacer rate"
                        value={state.defib.pacerRate}
                        onChange={(e) => {
                          const v = Math.max(30, Math.min(180, Number(e.target.value) || 70));
                          if (onUpdateDefib) onUpdateDefib({ pacerRate: v });
                          else onPatch({ defib: { pacerRate: v } });
                        }}
                        className="vp-num w-14 rounded border border-[var(--vp-border)] bg-[var(--vp-ground)] px-1 py-0.5 text-center font-bold text-[var(--vp-text)]"
                      />
                    </label>
                  </div>

                  <label className="block rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5 text-xs">
                    <div className="flex justify-between text-[var(--vp-muted)]">
                      <span>Output (mA)</span>
                      <strong className="vp-num text-[var(--vp-text)]">{state.defib.pacerMa} mA</strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={5}
                      aria-label="Remote pacer current mA"
                      value={state.defib.pacerMa}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (onUpdateDefib) onUpdateDefib({ pacerMa: v });
                        else onPatch({ defib: { pacerMa: v } });
                      }}
                      className="vp-slider mt-1 w-full"
                    />
                  </label>

                  <label className="block rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5 text-xs">
                    <div className="flex justify-between text-[var(--vp-muted)]">
                      <span>Capture Threshold</span>
                      <strong className="vp-num text-[var(--alnas-cyan-strong)]">
                        {state.defib.pacerThresholdMa} mA
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={140}
                      step={5}
                      aria-label="Pacer capture threshold mA"
                      value={state.defib.pacerThresholdMa}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (onUpdateDefib) onUpdateDefib({ pacerThresholdMa: v }, `Pacer Capture Threshold → ${v} mA`);
                        else onPatch({ defib: { pacerThresholdMa: v } }, 0, `Pacer Capture Threshold → ${v} mA`);
                      }}
                      className="vp-slider mt-1 w-full"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* 3. Broadcast Live Clinical Cue Banner to Student Monitor */}
            <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--vp-text)]">
                  <MessageSquare className="h-3.5 w-3.5 text-[var(--alnas-cyan)]" /> Project Clinical Cue on Monitor
                </h3>
                {state.remoteCue && (
                  <button
                    type="button"
                    onClick={() => sendClinicalCue('')}
                    className="flex cursor-pointer items-center gap-0.5 text-xs font-bold text-[var(--alnas-heart)]"
                  >
                    <X className="h-3.5 w-3.5" /> Clear Banner
                  </button>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  aria-label="Clinical scenario cue message"
                  value={cueDraft}
                  onChange={(e) => setCueDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && cueDraft.trim()) sendClinicalCue(cueDraft);
                  }}
                  placeholder="Type scenario prompt to display on screen..."
                  className="flex-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5 text-xs text-[var(--vp-text)] placeholder:text-[var(--vp-muted)]"
                />
                <button
                  type="button"
                  onClick={() => sendClinicalCue(cueDraft)}
                  disabled={!cueDraft.trim()}
                  className="cursor-pointer rounded-md bg-[#0076a3] px-3 py-1.5 text-[13px] font-bold text-white hover:bg-[#005d82] disabled:opacity-40"
                >
                  Send
                </button>
              </div>

              <div className="mt-2 flex flex-wrap gap-1">
                {QUICK_CLINICAL_CUES.map((cue) => (
                  <button
                    key={cue}
                    type="button"
                    onClick={() => sendClinicalCue(cue)}
                    className="cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 py-1 text-left text-xs text-[var(--vp-muted)] hover:border-[var(--alnas-cyan)] hover:text-[var(--vp-text)]"
                  >
                    {cue}
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Multi-Lead ECG Display Mode + Lead / Sweep / Gain */}
            <div className="space-y-3 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
              <div>
                <h3 className="mb-1.5 text-xs font-bold text-[var(--vp-text)]">Simultaneous Multi-Lead ECG Display</h3>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'single', label: '1-Lead (5-Wave)' },
                      { id: 'dual_ii_v1', label: '2-Lead (II + V1)' },
                      { id: 'triple_ii_v1_v5', label: '3-Lead (II + V1 + V5)' },
                    ] as { id: EcgDisplayMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={(state.morphology.displayMode || 'single') === m.id}
                      onClick={() => patchMorph({ displayMode: m.id }, `ECG Display → ${m.label}`)}
                      className={`min-h-[38px] cursor-pointer rounded-md border px-2 text-xs font-bold transition ${
                        (state.morphology.displayMode || 'single') === m.id
                          ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-[var(--vp-muted)]">Single-Lead / Sweep / Gain</div>
                  <div className="flex flex-wrap gap-1">
                    {(['II', 'I', 'III', 'V1', 'V5', 'aVR'] as const).map((ld) => (
                      <button
                        key={ld}
                        type="button"
                        aria-pressed={
                          state.morphology.leadView === ld && (state.morphology.displayMode || 'single') === 'single'
                        }
                        onClick={() => patchMorph({ leadView: ld, displayMode: 'single' }, `Lead → ${ld}`)}
                        className={`cursor-pointer rounded border px-2 py-1 text-xs font-bold ${
                          state.morphology.leadView === ld && (state.morphology.displayMode || 'single') === 'single'
                            ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                            : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)]'
                        }`}
                      >
                        {ld}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => patchMorph({ sweepSpeedMmS: state.morphology.sweepSpeedMmS === 25 ? 50 : 25 })}
                      className="cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2 py-1 text-xs font-bold text-[var(--alnas-cyan-strong)]"
                    >
                      {state.morphology.sweepSpeedMmS} mm/s
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patchMorph({
                          gainMmMv: state.morphology.gainMmMv === 5 ? 10 : state.morphology.gainMmMv === 10 ? 20 : 5,
                        })
                      }
                      className="cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2 py-1 text-xs font-bold text-[var(--alnas-warm)]"
                    >
                      {state.morphology.gainMmMv} mm/mV
                    </button>
                  </div>
                </div>

                <div className="flex flex-col justify-between gap-2">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      aria-pressed={state.hideRhythmBanner}
                      onClick={() => onPatch({ hideRhythmBanner: !state.hideRhythmBanner }, 0, 'Toggled Blind OSCE')}
                      className={`flex min-h-[36px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-md border px-2 text-xs font-bold ${
                        state.hideRhythmBanner
                          ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]'
                      }`}
                    >
                      {state.hideRhythmBanner ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      {state.hideRhythmBanner ? 'OSCE Blind ON' : 'Blind OSCE'}
                    </button>

                    <button
                      type="button"
                      aria-pressed={state.alarmsMuted}
                      onClick={() => onPatch({ alarmsMuted: !state.alarmsMuted }, 0, 'Toggled Monitor Alarm Silence')}
                      className={`flex min-h-[36px] cursor-pointer items-center justify-center gap-1 rounded-md border px-2.5 text-xs font-bold ${
                        state.alarmsMuted
                          ? 'border-[var(--alnas-warm)] bg-[var(--vp-warn-bg)] text-[var(--alnas-warm)]'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]'
                      }`}
                    >
                      <BellOff className="h-3.5 w-3.5" />
                      {state.alarmsMuted ? 'Muted' : 'Mute'}
                    </button>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--vp-text)]">
                    <input
                      type="checkbox"
                      checked={state.defib.autoConvertOnShock}
                      onChange={(e) => onPatch({ defib: { autoConvertOnShock: e.target.checked } })}
                    />
                    Auto-convert shockable rhythms on Defib
                  </label>
                </div>
              </div>
            </div>

            {/* 5. Bedside Sensors & Leads */}
            <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-bold text-[var(--vp-text)]">Bedside Sensors &amp; Leads</h3>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onPatch({
                        sensors: {
                          ecg: true,
                          spo2: true,
                          abp: true,
                          nibp: true,
                          etco2: true,
                          resp: true,
                          temp: true,
                          cvp: true,
                        },
                      })
                    }
                    className="cursor-pointer rounded border border-[var(--alnas-emerald)]/50 bg-[var(--vp-ok-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--alnas-emerald)]"
                  >
                    Attach All
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onPatch({
                        sensors: {
                          ecg: false,
                          spo2: false,
                          abp: false,
                          nibp: false,
                          etco2: false,
                          resp: false,
                          temp: false,
                          cvp: false,
                        },
                      })
                    }
                    className="cursor-pointer rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 py-0.5 text-xs font-semibold text-[var(--vp-muted)]"
                  >
                    Detach All
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {(Object.keys(state.sensors) as (keyof PatientState['sensors'])[]).map((key) => {
                  const on = state.sensors[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        onPatch(
                          { sensors: { [key]: !on } },
                          0,
                          `Sensor ${key.toUpperCase()} ${!on ? 'Attached' : 'Detached'}`
                        )
                      }
                      className={`min-h-[38px] cursor-pointer rounded-md border text-xs font-bold uppercase transition ${
                        on
                          ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                          : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)]'
                      }`}
                    >
                      {key} {on ? '●' : '○'}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 6. Monitor Hardware Skins */}
            <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
              <h3 className="mb-2 text-xs font-bold text-[var(--vp-text)]">Monitor Hardware Skin</h3>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {(
                  [
                    { id: 'alnas', label: 'Al Nas Cardiac' },
                    { id: 'philips', label: 'Philips' },
                    { id: 'mindray', label: 'Mindray' },
                    { id: 'zoll', label: 'Zoll Defib' },
                  ] as { id: MonitorSkin; label: string }[]
                ).map((sk) => (
                  <button
                    key={sk.id}
                    type="button"
                    aria-pressed={state.skin === sk.id}
                    onClick={() => onPatch({ skin: sk.id }, 0, `Skin → ${sk.label}`)}
                    className={`min-h-[40px] cursor-pointer rounded-md border px-2 text-xs font-bold transition ${
                      state.skin === sk.id
                        ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                        : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                    }`}
                  >
                    {sk.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
