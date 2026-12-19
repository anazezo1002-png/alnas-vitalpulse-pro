/**
 * Diagnostic 12-Lead ECG Modal (Hospital 4x3 Calibrated Pink Grid + Rhythm Strip)
 * Built on native <dialog> ClinicalDialog primitive with Landscape Print & PNG Export.
 */
import React, { useEffect, useRef } from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import type { PatientState, StemiTerritory } from '../types/monitor';
import { generate12LeadSnapshot, type Lead12Sample } from '../engine/ecgSynthesizer';
import { RHYTHM_MAP } from '../engine/rhythms';
import { getEffectiveHr } from '../engine/clinicalHelpers';
import { BRANDING } from '../config/branding';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface TwelveLeadModalProps {
  open: boolean;
  state: PatientState;
  onClose: () => void;
  onChangeTerritory: (territory: StemiTerritory) => void;
}

const LAYOUT_ROWS: (keyof Lead12Sample)[][] = [
  ['I', 'aVR', 'V1', 'V4'],
  ['II', 'aVL', 'V2', 'V5'],
  ['III', 'aVF', 'V3', 'V6'],
];

export const TwelveLeadModal: React.FC<TwelveLeadModalProps> = ({
  open,
  state,
  onClose,
  onChangeTerritory,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const effHr = getEffectiveHr(state);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const render12Lead = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const W = 1120;
      const H = 684;
      const headerH = 46;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';

      // Calibrated pink diagnostic ECG paper
      ctx.fillStyle = '#fff5f6';
      ctx.fillRect(0, 0, W, H);

      // Official Hospital 12-Lead Chart Header Band
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, headerH);
      ctx.strokeStyle = 'rgba(159, 18, 57, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, headerH);
      ctx.lineTo(W, headerH);
      ctx.stroke();

      const tiles: { x: number; y: number; color: string; ch?: string; isHeart?: boolean }[] = [
        { x: 14, y: 8, color: '#E91C2D', ch: 'A' },
        { x: 30, y: 8, color: '#FA9E00', ch: 'L' },
        { x: 46, y: 8, color: '#8DC63F', isHeart: true },
        { x: 14, y: 24, color: '#8DC63F', ch: 'N' },
        { x: 30, y: 24, color: '#008FC1', ch: 'A' },
        { x: 46, y: 24, color: '#582D83', ch: 'S' },
      ];
      for (const tile of tiles) {
        ctx.fillStyle = tile.color;
        ctx.beginPath();
        ctx.roundRect(tile.x, tile.y, 14.5, 14.5, 3);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        if (tile.isHeart) {
          const cx = tile.x + 7.25;
          const cy = tile.y + 8;
          ctx.beginPath();
          ctx.moveTo(cx, cy + 3.4);
          ctx.bezierCurveTo(cx - 4.4, cy + 0.5, cx - 4.4, cy - 3.6, cx - 1.9, cy - 3.6);
          ctx.bezierCurveTo(cx - 0.6, cy - 3.6, cx, cy - 2.3, cx, cy - 1.6);
          ctx.bezierCurveTo(cx, cy - 2.3, cx + 0.6, cy - 3.6, cx + 1.9, cy - 3.6);
          ctx.bezierCurveTo(cx + 4.4, cy - 3.6, cx + 4.4, cy + 0.5, cx, cy + 3.4);
          ctx.closePath();
          ctx.fill();
        } else if (tile.ch) {
          ctx.font = '700 10px "Public Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(tile.ch, tile.x + 7.25, tile.y + 10.8);
        }
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = '#020D19';
      ctx.font = '800 13px "Public Sans", sans-serif';
      ctx.fillText(
        `${BRANDING.hospitalName.toUpperCase()} · CARDIAC ICU & PICU (${BRANDING.hotline})`,
        70,
        21
      );
      ctx.fillStyle = '#3f576f';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText(
        `${state.patientLabel}  |  HR ${effHr} bpm  ·  PR ${state.morphology.prIntervalMs}ms  ·  QRS ${state.morphology.qrsWidthMs}ms  ·  K+ ${state.morphology.potassium.toFixed(1)}  ·  25 mm/s  10 mm/mV`,
        70,
        37
      );

      ctx.strokeStyle = 'rgba(225, 29, 72, 0.14)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 6) {
        ctx.moveTo(x, headerH);
        ctx.lineTo(x, H);
      }
      for (let y = headerH; y <= H; y += 6) {
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(190, 18, 60, 0.34)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 30) {
        ctx.moveTo(x, headerH);
        ctx.lineTo(x, H);
      }
      for (let y = headerH; y <= H; y += 30) {
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
      }
      ctx.stroke();

      const leads = generate12LeadSnapshot(state, 2.5, 200);
      const strip = generate12LeadSnapshot(state, 10.0, 140).II;

      const colW = W / 4;
      const rowH = 148;

      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.65;
      ctx.lineJoin = 'round';

      LAYOUT_ROWS.forEach((row, rIdx) => {
        row.forEach((leadName, cIdx) => {
          const samples = leads[leadName];
          const x0 = cIdx * colW + 14;
          const usableW = colW - 24;
          const baseY = headerH + rIdx * rowH + rowH * 0.58;

          ctx.fillStyle = '#9f1239';
          ctx.font = '700 13px "JetBrains Mono", monospace';
          ctx.fillText(leadName, x0, headerH + rIdx * rowH + 22);

          ctx.beginPath();
          for (let i = 0; i < samples.length; i++) {
            const px = x0 + (i / (samples.length - 1)) * usableW;
            const py = baseY - samples[i] * 36;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        });
      });

      const stripTop = headerH + 3 * rowH + 14;
      const stripBaseY = stripTop + 88;
      ctx.fillStyle = '#9f1239';
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillText('RHYTHM STRIP: LEAD II (25 mm/s · 10 mm/mV)', 14, stripTop + 18);

      ctx.beginPath();
      for (let i = 0; i < strip.length; i++) {
        const px = 14 + (i / (strip.length - 1)) * (W - 28);
        const py = stripBaseY - strip[i] * 38;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    };

    render12Lead();
    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(render12Lead);
    }

    return () => {
      cancelled = true;
    };
  }, [open, state, effHr]);

  const handleSavePng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${BRANDING.exportFilenamePrefix}-12lead-${state.rhythm}-${Date.now()}.png`;
    a.click();
  };

  const rhythmInfo = RHYTHM_MAP[state.rhythm];

  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="w-[min(1160px,96dvw)]"
      icon={<FileSpreadsheet className="h-5 w-5 text-[var(--alnas-cyan)]" />}
      title={`Diagnostic 12-Lead ECG — ${state.hideRhythmBanner ? 'Blind OSCE Strip' : rhythmInfo.name}`}
      subtitle={`HR ${effHr} bpm · PR ${state.morphology.prIntervalMs} ms · QRS ${state.morphology.qrsWidthMs} ms · K⁺ ${state.morphology.potassium.toFixed(1)} mEq/L · ST ${state.morphology.stElevationMm > 0 ? '+' : ''}${state.morphology.stElevationMm.toFixed(1)} mm`}
      headerActions={
        <>
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-1 text-[13px]">
            <span className="px-1.5 font-semibold text-[var(--vp-muted)]">STEMI:</span>
            {(['none', 'anterior', 'inferior', 'lateral', 'septal', 'posterior'] as StemiTerritory[]).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={state.morphology.stemiTerritory === t}
                onClick={() => onChangeTerritory(t)}
                className={`cursor-pointer border-b-2 px-2 py-0.5 font-semibold capitalize transition ${
                  state.morphology.stemiTerritory === t
                    ? 'border-[var(--alnas-heart)] text-[var(--vp-text)]'
                    : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleSavePng}
            className="flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md bg-[#0076a3] px-3 text-[13px] font-bold text-white hover:bg-[#005d82]"
          >
            <Download className="h-4 w-4" aria-hidden="true" /> Save PNG
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-3 text-[13px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            <Printer className="h-4 w-4" aria-hidden="true" /> Print
          </button>
        </>
      }
    >
      <div className="bg-[var(--vp-ground)] p-3">
        <canvas
          ref={canvasRef}
          className="mx-auto block w-full max-w-[1120px] rounded-md border border-rose-900/40"
          style={{ aspectRatio: '1120 / 684' }}
        />
      </div>
    </ClinicalDialog>
  );
};
