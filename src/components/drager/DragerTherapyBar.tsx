/**
 * Authentic Dräger Therapy Control Bar with Signature "Touch – Turn – Confirm" Rotary Wheel.
 * - Matches real Dräger V800 Teal-Green circular/pill dials on light ice-gray bar (turning bright
 *   Dräger Orange #E97600 when selected) and Classic Blue dark bar (turning Yellow when selected).
 * - Draft changes stay strictly local until Push-to-Confirm (0 sync floods while scrubbing),
 *   with optional QuickSet toggle (120ms debounce) for fast lecture demonstrations.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, Minus, Plus, RotateCw, Zap } from 'lucide-react';
import type { DragerSkin, PatientProfileId, VentilatorState } from '../../types/monitor';
import { dragerAudio } from '../../engine/dragerAudioEngine';

interface TherapyParamSpec {
  key: keyof VentilatorState;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  decimals?: number;
}

interface DragerTherapyBarProps {
  vent: VentilatorState;
  profile: PatientProfileId;
  skin: DragerSkin;
  isDarkTheme: boolean;
  compact?: boolean;
  onUpdateVent: (patch: Partial<VentilatorState>, reason?: string) => void;
}

function getTherapyParamsForMode(vent: VentilatorState, profile: PatientProfileId): TherapyParamSpec[] {
  if (vent.interfaceType === 'o2_therapy') {
    return [
      { key: 'fio2', label: 'O₂', unit: '%', min: 21, max: 100, step: 5 },
      { key: 'o2FlowLpm', label: 'Flow', unit: 'L/min', min: 4, max: profile === 'infant' ? 25 : 80, step: 1 },
    ];
  }

  if (vent.mode === 'PC-HFO') {
    return [
      { key: 'fio2', label: 'O₂', unit: '%', min: 21, max: 100, step: 5 },
      { key: 'hfoMap', label: 'MAPhf', unit: 'mbar', min: 6, max: 24, step: 1 },
      { key: 'hfoFreqHz', label: 'fhf', unit: 'Hz', min: 5, max: 15, step: 1 },
      { key: 'hfoAmp', label: 'ΔPhf', unit: 'mbar', min: 8, max: 50, step: 2 },
    ];
  }

  if (vent.mode === 'PC-APRV') {
    return [
      { key: 'fio2', label: 'O₂', unit: '%', min: 21, max: 100, step: 5 },
      { key: 'aprvPHigh', label: 'Phigh', unit: 'mbar', min: 12, max: 36, step: 1 },
      { key: 'aprvPLow', label: 'Plow', unit: 'mbar', min: 0, max: 10, step: 1 },
      { key: 'aprvTHighSec', label: 'Thigh', unit: 's', min: 2.5, max: 8.0, step: 0.5, decimals: 1 },
      { key: 'aprvTLowSec', label: 'Tlow', unit: 's', min: 0.3, max: 1.2, step: 0.1, decimals: 1 },
      { key: 'slopeSec', label: 'Slope', unit: 's', min: 0.05, max: 0.5, step: 0.05, decimals: 2 },
    ];
  }

  const vtStep = profile === 'infant' ? 1 : profile === 'pediatric' ? 5 : 10;
  const vtMin = profile === 'infant' ? 15 : profile === 'pediatric' ? 60 : 220;
  const vtMax = profile === 'infant' ? 95 : profile === 'pediatric' ? 320 : 850;

  if (vent.mode === 'SPN-CPAP/PS') {
    return [
      { key: 'fio2', label: 'O₂', unit: '%', min: 21, max: 100, step: 5 },
      { key: 'peep', label: 'PEEP', unit: 'mbar', min: 0, max: 22, step: 1 },
      { key: 'pressureSupport', label: 'ΔPsupp', unit: 'mbar', min: 0, max: 30, step: 1 },
      { key: 'slopeSec', label: 'Slope', unit: 's', min: 0.05, max: 0.5, step: 0.05, decimals: 2 },
      { key: 'triggerFlowLpm', label: 'Trigger', unit: 'L/m', min: 0.3, max: 5.0, step: 0.2, decimals: 1 },
      { key: 'spontaneousRate', label: 'Pat RR', unit: '/min', min: 0, max: 40, step: 1 },
    ];
  }

  if (vent.mode === 'PC-CMV' || vent.mode === 'PC-BIPAP') {
    return [
      { key: 'fio2', label: 'O₂', unit: '%', min: 21, max: 100, step: 5 },
      { key: 'pinsp', label: 'Pinsp', unit: 'mbar', min: 8, max: 45, step: 1 },
      { key: 'tiSec', label: 'Ti', unit: 's', min: 0.3, max: 2.5, step: 0.05, decimals: 2 },
      { key: 'rrSet', label: 'RR', unit: '/min', min: 6, max: 60, step: 1 },
      { key: 'peep', label: 'PEEP', unit: 'mbar', min: 0, max: 22, step: 1 },
      { key: 'pressureSupport', label: 'ΔPsupp', unit: 'mbar', min: 0, max: 28, step: 1 },
      { key: 'slopeSec', label: 'Slope', unit: 's', min: 0.05, max: 0.5, step: 0.05, decimals: 2 },
    ];
  }

  // VC-CMV, VC-SIMV, PC-AC+VG
  return [
    { key: 'fio2', label: 'O₂', unit: '%', min: 21, max: 100, step: 5 },
    { key: 'vtMl', label: vent.mode === 'PC-AC+VG' ? 'VT (VG)' : 'VT', unit: 'mL', min: vtMin, max: vtMax, step: vtStep },
    { key: 'tiSec', label: 'Ti', unit: 's', min: 0.3, max: 2.5, step: 0.05, decimals: 2 },
    { key: 'rrSet', label: 'RR', unit: '/min', min: 6, max: 60, step: 1 },
    { key: 'peep', label: 'PEEP', unit: 'mbar', min: 0, max: 22, step: 1 },
    { key: 'pmax', label: 'Pmax', unit: 'mbar', min: 15, max: 60, step: 1 },
    { key: 'slopeSec', label: 'Slope', unit: 's', min: 0.05, max: 0.5, step: 0.05, decimals: 2 },
  ];
}

export const DragerTherapyBar: React.FC<DragerTherapyBarProps> = ({
  vent,
  profile,
  skin,
  isDarkTheme,
  compact = false,
  onUpdateVent,
}) => {
  const params = getTherapyParamsForMode(vent, profile);
  const [selectedKey, setSelectedKey] = useState<keyof VentilatorState | null>(null);
  const [draftValue, setDraftValue] = useState<number>(0);
  const [quickSet, setQuickSet] = useState(false);

  const timeoutRef = useRef<number | null>(null);
  const throttleRef = useRef<number | null>(null);
  const dragRef = useRef<{ y: number; startVal: number; moved: boolean } | null>(null);
  const justDraggedRef = useRef(false);

  const activeSpec = params.find((p) => p.key === selectedKey) || null;
  const useDark = skin === 'classic_blue' || (skin === 'v800_white_blue' && isDarkTheme);

  const clampSpec = (spec: TherapyParamSpec, raw: number): number => {
    const safe = Math.max(spec.min, Math.min(spec.max, raw));
    return spec.decimals ? Number(safe.toFixed(spec.decimals)) : Math.round(safe);
  };

  // Reset inactivity 15s auto-cancel whenever user adjusts a selected parameter
  const bumpInactivityCancel = () => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => {
      setSelectedKey(null);
    }, 15_000);
  };

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
      if (throttleRef.current !== null) window.clearTimeout(throttleRef.current);
    };
  }, []);

  const adjustDraft = (spec: TherapyParamSpec, rawNext: number) => {
    const next = clampSpec(spec, rawNext);
    if (next === draftValue) return;
    setDraftValue(next);
    dragerAudio.playRotaryDetent();
    bumpInactivityCancel();

    if (quickSet) {
      if (throttleRef.current !== null) window.clearTimeout(throttleRef.current);
      throttleRef.current = window.setTimeout(() => {
        throttleRef.current = null;
        onUpdateVent({ [spec.key]: next } as Partial<VentilatorState>, `${spec.label} → ${next} ${spec.unit}`);
      }, 120);
    }
  };

  const commitDraft = (spec: TherapyParamSpec, val: number) => {
    const clean = clampSpec(spec, val);
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (throttleRef.current !== null) {
      window.clearTimeout(throttleRef.current);
      throttleRef.current = null;
    }
    onUpdateVent({ [spec.key]: clean } as Partial<VentilatorState>, `${spec.label} → ${clean} ${spec.unit}`);
    dragerAudio.playConfirmChime();
    setSelectedKey(null);
  };

  const cancelDraft = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (throttleRef.current !== null) {
      window.clearTimeout(throttleRef.current);
      throttleRef.current = null;
    }
    setSelectedKey(null);
  };

  const actionsRef = useRef({ activeSpec, draftValue, adjustDraft, commitDraft, cancelDraft });
  actionsRef.current = { activeSpec, draftValue, adjustDraft, commitDraft, cancelDraft };

  // Scoped keyboard shortcuts when a parameter is selected (ignores open <dialog> or form fields!)
  useEffect(() => {
    if (!selectedKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.hasAttribute('data-rotary-step'))
      ) {
        return;
      }
      const { activeSpec: spec, draftValue: val, adjustDraft: adj, commitDraft: commit, cancelDraft: cancel } =
        actionsRef.current;
      if (!spec) return;
      if (e.key === 'Escape') {
        cancel();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        commit(spec, val);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        adj(spec, val + spec.step);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        adj(spec, val - spec.step);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedKey]);

  const selectParam = (spec: TherapyParamSpec) => {
    if (selectedKey === spec.key) {
      commitDraft(spec, draftValue);
      return;
    }
    const curVal = Number(vent[spec.key] ?? spec.min);
    setSelectedKey(spec.key);
    setDraftValue(curVal);
    dragerAudio.playRotaryDetent();
    bumpInactivityCancel();
  };

  const handleWheelDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!activeSpec) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    justDraggedRef.current = false;
    dragRef.current = { y: e.clientY, startVal: draftValue, moved: false };
  };

  const handleWheelMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current || !activeSpec) return;
    const dy = dragRef.current.y - e.clientY;
    if (Math.abs(dy) >= 5) {
      dragRef.current.moved = true;
    }
    const steps = Math.round(dy / 12);
    if (steps !== 0) {
      adjustDraft(activeSpec, dragRef.current.startVal + steps * activeSpec.step);
    }
  };

  const handleWheelUp = () => {
    if (dragRef.current?.moved) {
      justDraggedRef.current = true;
    }
    dragRef.current = null;
  };

  const handleWheelCancel = () => {
    dragRef.current = null;
    justDraggedRef.current = false;
  };

  const barBg =
    skin === 'classic_blue'
      ? 'border-[#2D5A88] bg-[#143352] text-[#EAF3FC]'
      : useDark
      ? 'border-[#1E3B5A] bg-[#0B1C2E] text-[#EAF3FC]'
      : 'border-[#C9DAE9] bg-[#E6EFF7] text-[#102A43]';

  const formatVal = (spec: TherapyParamSpec, v: number) =>
    spec.decimals ? v.toFixed(spec.decimals) : String(Math.round(v));

  return (
    <div className={`shrink-0 border-t ${compact ? 'px-2 py-1.5' : 'px-2.5 py-2'} ${barBg}`}>
      <div className={`flex flex-col sm:flex-row sm:flex-wrap sm:items-center ${compact ? 'gap-1.5' : 'gap-2'}`}>
        {/* Left: AutoFlow / VG & QuickSet Mode Chips */}
        <div className="flex w-full shrink-0 items-center gap-1.5 sm:w-auto sm:flex-col sm:items-stretch">
          {(vent.mode === 'VC-CMV' || vent.mode === 'VC-SIMV') && (
            <button
              type="button"
              onClick={() =>
                onUpdateVent({ autoFlow: !vent.autoFlow }, `AutoFlow ${!vent.autoFlow ? 'ON' : 'OFF'}`)
              }
              aria-pressed={vent.autoFlow}
              className={`min-h-[28px] flex-1 cursor-pointer rounded border sm:flex-initial ${compact ? 'px-1.5 text-[11px]' : 'px-2.5 text-[12px]'} font-extrabold transition ${
                vent.autoFlow
                  ? 'border-[#0074A8] bg-[#0074A8] text-white'
                  : useDark
                  ? 'border-[#335E8A] bg-[#102944] text-[#9CC0E2]'
                  : 'border-[#BDD2E4] bg-white text-[#2B4C6F]'
              }`}
            >
              {compact ? `AF ${vent.autoFlow ? 'ON' : 'OFF'}` : `AutoFlow ${vent.autoFlow ? 'ON' : 'OFF'}`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setQuickSet((q) => !q)}
            aria-pressed={quickSet}
            title="QuickSet applies changes immediately without waiting for Rotary Confirm"
            className={`flex min-h-[28px] flex-1 cursor-pointer items-center justify-center gap-1 rounded border sm:flex-initial ${compact ? 'px-1.5 text-[11px]' : 'px-2.5 text-[12px]'} font-bold transition ${
              quickSet
                ? 'border-[#0E7C6B] bg-[#0E7C6B] text-white'
                : useDark
                ? 'border-[#335E8A] bg-[#102944] text-[#9CC0E2]'
                : 'border-[#BDD2E4] bg-white text-[#2B4C6F]'
            }`}
          >
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span>{compact ? (quickSet ? 'Quick' : 'Confirm') : quickSet ? 'QuickSet ON' : 'Confirm Mode'}</span>
          </button>
        </div>

        {/* Center: Authentic Dräger Teal-Green / Classic Blue Therapy Parameter Dials (4-col wrap on mobile -> 0 clipping; 1-row on sm+) */}
        <div className="grid w-full min-w-0 grid-cols-4 gap-1.5 py-0.5 sm:flex sm:w-auto sm:flex-1 sm:items-center sm:overflow-x-auto">
          {params.map((spec) => {
            const isSelected = selectedKey === spec.key;
            const liveVal = Number(vent[spec.key] ?? spec.min);
            const shownVal = isSelected ? draftValue : liveVal;

            // Signature Dräger V800 Teal-Green dial (#0E7C6B, >=5.0:1 AA) turning WCAG AA Dräger Burnt Orange (#B04E00, 5.33:1)!
            const tileCls = isSelected
              ? skin === 'classic_blue'
                ? 'border-[#FA9E00] bg-[#FEF08A] text-[#1C1917] ring-2 ring-[#FA9E00]/45'
                : 'border-[#8C3D00] bg-[#B04E00] text-white ring-2 ring-[#B04E00]/40'
              : skin === 'classic_blue'
              ? 'border-[#4878A8] bg-[#214A74] text-white hover:border-[#7DD3FC]'
              : useDark
              ? 'border-[#166E63] bg-[#0D594F] text-white hover:border-[#2DD4BF]'
              : 'border-[#0A6658] bg-[#0E7C6B] text-white hover:bg-[#0B6B5C]';

            return (
              <button
                key={spec.key}
                type="button"
                onClick={() => selectParam(spec)}
                aria-pressed={isSelected}
                aria-label={`${spec.label} ${formatVal(spec, shownVal)} ${spec.unit}`}
                className={`flex ${compact ? 'min-h-[52px] sm:min-w-[58px] rounded-lg px-1.5 py-0.5' : 'min-h-[58px] sm:min-h-[60px] sm:min-w-[82px] rounded-xl px-1.5 sm:px-2.5 py-1'} sm:flex-1 cursor-pointer flex-col items-center justify-center border-2 text-center transition ${tileCls}`}
              >
                <span className={`${compact ? 'text-[11px]' : 'text-[13px]'} font-bold`}>{spec.label}</span>
                <span className={`vp-num mt-0.5 ${compact ? 'text-[16px]' : 'text-[19px]'} leading-none font-extrabold`}>
                  {formatVal(spec, shownVal)}
                </span>
                <span className={`mt-0.5 ${compact ? 'text-[11px]' : 'text-[12px]'} font-semibold`}>{spec.unit}</span>
              </button>
            );
          })}
        </div>

        {/* Right: Dräger Interactive Turn-and-Press Rotary Confirmation Wheel (Dark & Light WCAG AA) */}
        {activeSpec ? (
          <div
            className={`flex shrink-0 items-center gap-1.5 rounded-xl border-2 px-2.5 py-1.5 ${
              useDark
                ? 'border-[#FA9E00] bg-[#0B2035] text-[#FEF08A]'
                : 'border-[#B04E00] bg-[#FFF7ED] text-[#7C2D12]'
            }`}
          >
            <button
              type="button"
              data-rotary-step="true"
              onClick={() => adjustDraft(activeSpec, draftValue - activeSpec.step)}
              aria-label={`Decrease ${activeSpec.label}`}
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-current/35 transition ${
                useDark ? 'bg-white/10 hover:bg-white/20' : 'bg-black/5 hover:bg-black/10'
              }`}
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onPointerDown={handleWheelDown}
              onPointerMove={handleWheelMove}
              onPointerUp={handleWheelUp}
              onPointerCancel={handleWheelCancel}
              onWheel={(e) => {
                e.preventDefault();
                adjustDraft(activeSpec, draftValue + (e.deltaY < 0 ? activeSpec.step : -activeSpec.step));
              }}
              onClick={() => {
                if (justDraggedRef.current) {
                  justDraggedRef.current = false;
                  return;
                }
                commitDraft(activeSpec, draftValue);
              }}
              title="Drag vertically or scroll to adjust, click to CONFIRM"
              className="flex h-12 w-12 cursor-ns-resize flex-col items-center justify-center rounded-full border-2 border-[#944000] bg-[#B04E00] text-white touch-none hover:bg-[#944000]"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              <span className="text-[11px] leading-none font-extrabold">OK</span>
            </button>

            <button
              type="button"
              data-rotary-step="true"
              onClick={() => adjustDraft(activeSpec, draftValue + activeSpec.step)}
              aria-label={`Increase ${activeSpec.label}`}
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-current/35 transition ${
                useDark ? 'bg-white/10 hover:bg-white/20' : 'bg-black/5 hover:bg-black/10'
              }`}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : !compact ? (
          <div
            className={`hidden shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-bold xl:flex ${
              useDark
                ? 'border-[#2B537B] bg-[#0E243C] text-[#9CC0E2]'
                : 'border-[#C5D8EA] bg-white text-[#4A6785]'
            }`}
          >
            <RotateCw className="h-4 w-4 text-[#0B88C3]" />
            <span>Tap dial to turn &amp; confirm</span>
          </div>
        ) : null}
      </div>
    </div>
  );
};
