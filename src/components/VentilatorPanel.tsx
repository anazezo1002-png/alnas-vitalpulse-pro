/**
 * ICU / PICU Mechanical Ventilator Simulator Modal (Native <dialog> ClinicalDialog).
 * Live 60fps Pressure, Flow, and Volume waveforms + AC-VC / AC-PC / PSV + Lung Mechanics.
 */
import React, { useEffect, useRef } from 'react';
import { AlertTriangle, Wind } from 'lucide-react';
import type { PatientState, VentMode, VentPathology } from '../types/monitor';
import { computeVentTelemetry, VentilatorSynthesizer } from '../engine/ventilator';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface VentilatorPanelProps {
  open: boolean;
  vent: PatientState['vent'];
  onChangeVent: (patch: Partial<PatientState['vent']>) => void;
  onClose: () => void;
}

export const VentilatorPanel: React.FC<VentilatorPanelProps> = ({
  open,
  vent,
  onChangeVent,
  onClose,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ventRef = useRef(vent);
  ventRef.current = vent;

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const synth = new VentilatorSynthesizer();
    const W = 820;
    const H = 370;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;

    const cols = 420;
    const pBuf = new Float32Array(cols).fill(NaN);
    const fBuf = new Float32Array(cols).fill(NaN);
    const vBuf = new Float32Array(cols).fill(NaN);
    let cursor = 0;
    let lastTs = performance.now();
    let animId = 0;

    const loop = (now: number) => {
      const dt = Math.min(0.06, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;
      const sample = synth.step(ventRef.current, dt);

      const steps = Math.max(1, Math.round(dt * 55));
      for (let s = 0; s < steps; s++) {
        cursor = (cursor + 1) % cols;
        pBuf[cursor] = sample.pressureCmH2O;
        fBuf[cursor] = sample.flowLpm;
        vBuf[cursor] = sample.volumeMl;
      }
      for (let g = 1; g <= 10; g++) {
        const idx = (cursor + g) % cols;
        pBuf[idx] = NaN;
        fBuf[idx] = NaN;
        vBuf[idx] = NaN;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#060a11';
      ctx.fillRect(0, 0, W, H);

      const maxVol = Math.max(120, Math.ceil((ventRef.current.vtMl * 1.35) / 50) * 50);
      const channels = [
        { label: 'Paw (cmH₂O)', buf: pBuf, min: 0, max: 60, color: '#facc15', zeroLine: 0 },
        { label: 'Flow (L/min)', buf: fBuf, min: -75, max: 75, color: '#1ad8ff', zeroLine: 0 },
        { label: `Volume (mL · max ${maxVol})`, buf: vBuf, min: 0, max: maxVol, color: '#00f07a', zeroLine: 0 },
      ];

      const bandH = H / 3;
      channels.forEach((ch, idx) => {
        const top = idx * bandH;
        const pad = 20;
        const usable = bandH - pad - 8;

        ctx.strokeStyle = 'rgba(30, 42, 61, 0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, top + bandH);
        ctx.lineTo(W, top + bandH);
        ctx.stroke();

        const zNorm = (ch.zeroLine - ch.min) / (ch.max - ch.min);
        const zy = top + pad + usable * (1 - zNorm);
        ctx.strokeStyle = 'rgba(155, 168, 188, 0.22)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, zy);
        ctx.lineTo(W, zy);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = ch.color;
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.fillText(ch.label, 10, top + 15);

        ctx.strokeStyle = ch.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        let drawing = false;
        for (let i = 0; i < cols; i++) {
          const val = ch.buf[i];
          if (Number.isNaN(val)) {
            if (drawing) {
              ctx.stroke();
              ctx.beginPath();
              drawing = false;
            }
            continue;
          }
          const clamped = Math.max(ch.min, Math.min(ch.max, val));
          const norm = (clamped - ch.min) / (ch.max - ch.min);
          const x = (i / cols) * W;
          const y = top + pad + usable * (1 - norm);
          if (!drawing) {
            ctx.moveTo(x, y);
            drawing = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        if (drawing) ctx.stroke();
      });

      animId = window.requestAnimationFrame(loop);
    };

    animId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(animId);
  }, [open]);

  const tel = computeVentTelemetry(vent);

  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="w-[min(1060px,96dvw)]"
      icon={<Wind className="h-5 w-5 text-[var(--alnas-cyan)]" />}
      title="ICU & PICU Mechanical Ventilator Simulator"
      subtitle="Live Pressure / Flow / Volume Scalars · Compliance & Resistance Lung Mechanics"
      headerActions={
        tel.alarmText ? (
          <span className="alarm-banner-high flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-bold">
            <AlertTriangle className="h-3.5 w-3.5" /> {tel.alarmText}
          </span>
        ) : undefined
      }
    >
      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <canvas
            ref={canvasRef}
            className="block w-full rounded-md border border-[var(--vp-border)] bg-[#060a11]"
            style={{ aspectRatio: '820 / 370' }}
          />

          <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
            <div className="mb-2 text-xs font-bold text-[var(--alnas-cyan-strong)]">Inject Lung Mechanics Pathology</div>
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
                  className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
                    vent.pathology === p.id
                      ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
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
          {/* Hairline-divided KPI readout strip */}
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--vp-border)] overflow-hidden rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)]">
            <div className="p-3">
              <div className="text-xs font-semibold text-[var(--vp-etco2)]">Peak (PIP)</div>
              <div className="font-mono-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.pip}</div>
              <div className="text-xs text-[var(--vp-muted)]">cmH₂O</div>
            </div>
            <div className="p-3">
              <div className="text-xs font-semibold text-[var(--alnas-warm)]">Plateau (Pplat)</div>
              <div className="font-mono-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.pplat}</div>
              <div className="text-xs text-[var(--vp-muted)]">Goal &lt; 30 cmH₂O</div>
            </div>
            <div className="p-3">
              <div className="text-xs font-semibold text-[var(--vp-spo2)]">Total PEEP</div>
              <div className="font-mono-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.peepTotal}</div>
              <div className="text-xs text-[var(--vp-muted)]">Auto-PEEP +{tel.autoPeep}</div>
            </div>
            <div className="p-3">
              <div className="text-xs font-semibold text-[var(--vp-ecg)]">Minute Vent</div>
              <div className="font-mono-num mt-0.5 text-2xl font-bold text-[var(--vp-text)]">{tel.minuteVentL}</div>
              <div className="text-xs text-[var(--vp-muted)]">
                L/min · C={tel.compliance} R={tel.resistance}
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
            <div className="mb-2 text-xs font-semibold text-[var(--vp-muted)]">Ventilator Mode</div>
            <div className="grid grid-cols-3 border-b border-[var(--vp-border)]">
              {(['AC-VC', 'AC-PC', 'PSV'] as VentMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeVent({ mode: m, enabled: true })}
                  className={`cursor-pointer border-b-2 py-2 text-xs font-bold transition ${
                    vent.mode === m
                      ? 'border-[var(--alnas-cyan)] text-[var(--alnas-cyan-strong)]'
                      : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="mt-3 space-y-3 text-xs">
              <div>
                <div className="flex justify-between">
                  <span className="text-[var(--vp-muted)]">Tidal Volume (Vt)</span>
                  <strong className="font-mono-num text-[var(--vp-ecg)]">{vent.vtMl} mL</strong>
                </div>
                <input
                  type="range"
                  min={40}
                  max={850}
                  step={5}
                  value={vent.vtMl}
                  onChange={(e) => onChangeVent({ vtMl: Number(e.target.value), enabled: true })}
                  className="vp-slider mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[var(--vp-muted)]">Set Rate (RR)</span>
                  <strong className="font-mono-num text-[var(--vp-spo2)]">{vent.rrSet} /min</strong>
                </div>
                <input
                  type="range"
                  min={6}
                  max={50}
                  step={1}
                  value={vent.rrSet}
                  onChange={(e) => onChangeVent({ rrSet: Number(e.target.value), enabled: true })}
                  className="vp-slider mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[var(--vp-muted)]">PEEP</span>
                  <strong className="font-mono-num text-[var(--vp-etco2)]">{vent.peep} cmH₂O</strong>
                </div>
                <input
                  type="range"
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
                  <strong className="font-mono-num text-[var(--vp-text)]">{vent.fio2}%</strong>
                </div>
                <input
                  type="range"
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
