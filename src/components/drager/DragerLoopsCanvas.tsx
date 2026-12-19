/**
 * Dräger Real-Time Pulmonary Mechanics Loops (Pressure-Volume & Flow-Volume)
 * with Reference Loop Save/Compare Overlay, ARDS Bird-Beak, Auto-PEEP Gap & ETT Leak highlights.
 * Matches Dräger Blue-on-White (#2B508E on #FFFFFF) and Classic Blue dark modes cleanly.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Trash2 } from 'lucide-react';
import type { DragerSkin, PatientProfileId, VentilatorState } from '../../types/monitor';
import { generateVentLoops, type VentLoopData } from '../../engine/ventilator';

interface DragerLoopsCanvasProps {
  vent: VentilatorState;
  profile: PatientProfileId;
  weightKg?: number;
  skin: DragerSkin;
  isDarkTheme: boolean;
  compact?: boolean;
}

export const DragerLoopsCanvas: React.FC<DragerLoopsCanvasProps> = ({
  vent,
  profile,
  weightKg,
  skin,
  isDarkTheme,
  compact = false,
}) => {
  const pvWrapRef = useRef<HTMLDivElement | null>(null);
  const fvWrapRef = useRef<HTMLDivElement | null>(null);
  const pvRef = useRef<HTMLCanvasElement | null>(null);
  const fvRef = useRef<HTMLCanvasElement | null>(null);
  const [refLoop, setRefLoop] = useState<VentLoopData | null>(null);
  const [boxSizes, setBoxSizes] = useState({ pvW: 230, pvH: 190, fvW: 230, fvH: 190 });

  const liveLoop = useMemo(() => generateVentLoops(vent, profile, weightKg), [vent, profile, weightKg]);
  const useDark = skin === 'classic_blue' || (skin === 'v800_white_blue' && isDarkTheme);

  useEffect(() => {
    const update = () => {
      const pr = pvWrapRef.current?.getBoundingClientRect();
      const fr = fvWrapRef.current?.getBoundingClientRect();
      setBoxSizes((prev) => {
        const pvW = pr && pr.width > 30 ? Math.round(pr.width) : prev.pvW;
        const pvH = pr && pr.height > 30 ? Math.round(pr.height) : prev.pvH;
        const fvW = fr && fr.width > 30 ? Math.round(fr.width) : prev.fvW;
        const fvH = fr && fr.height > 30 ? Math.round(fr.height) : prev.fvH;
        if (pvW === prev.pvW && pvH === prev.pvH && fvW === prev.fvW && fvH === prev.fvH) return prev;
        return { pvW, pvH, fvW, fvH };
      });
    };
    update();
    const ro = new ResizeObserver(update);
    if (pvWrapRef.current) ro.observe(pvWrapRef.current);
    if (fvWrapRef.current) ro.observe(fvWrapRef.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const drawLoop = (
      canvas: HTMLCanvasElement | null,
      type: 'pv' | 'fv'
    ) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const W = type === 'pv' ? boxSizes.pvW : boxSizes.fvW;
      const H = type === 'pv' ? boxSizes.pvH : boxSizes.fvH;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(W * dpr);
      const targetH = Math.round(H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = useDark ? '#08192B' : '#FFFFFF';
      ctx.fillRect(0, 0, W, H);

      const padL = 30;
      const padR = 12;
      const padT = 14;
      const padB = 22;
      const pw = W - padL - padR;
      const ph = H - padT - padB;

      // Grid
      ctx.strokeStyle = useDark ? 'rgba(95, 145, 200, 0.16)' : 'rgba(43, 80, 142, 0.1)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const gx = padL + (i / 4) * pw;
        const gy = padT + (i / 4) * ph;
        ctx.beginPath();
        ctx.moveTo(gx, padT);
        ctx.lineTo(gx, padT + ph);
        ctx.moveTo(padL, gy);
        ctx.lineTo(padL + pw, gy);
        ctx.stroke();
      }

      const maxP = profile === 'infant' ? 35 : 55;
      const maxV = profile === 'infant' ? Math.max(60, vent.vtMl * 1.45) : Math.max(250, vent.vtMl * 1.38);
      const maxF = profile === 'infant' ? 16 : profile === 'pediatric' ? 36 : 65;

      // Axes & Zero Lines
      ctx.strokeStyle = useDark ? 'rgba(180, 210, 240, 0.4)' : 'rgba(36, 59, 85, 0.35)';
      ctx.lineWidth = 1.2;
      if (type === 'pv') {
        ctx.beginPath();
        ctx.moveTo(padL, padT);
        ctx.lineTo(padL, padT + ph);
        ctx.lineTo(padL + pw, padT + ph);
        ctx.stroke();
      } else {
        const midY = padT + ph / 2;
        ctx.beginPath();
        ctx.moveTo(padL, padT);
        ctx.lineTo(padL, padT + ph);
        ctx.moveTo(padL, midY);
        ctx.lineTo(padL + pw, midY);
        ctx.stroke();
      }

      const mapPV = (pt: { p: number; v: number }) => ({
        x: padL + (Math.max(0, Math.min(maxP, pt.p)) / maxP) * pw,
        y: padT + ph * (1 - Math.max(0, Math.min(maxV, pt.v)) / maxV),
      });
      const mapFV = (pt: { v: number; f: number }) => ({
        x: padL + (Math.max(0, Math.min(maxV, pt.v)) / maxV) * pw,
        y: padT + ph * (0.5 - (Math.max(-maxF, Math.min(maxF, pt.f)) / maxF) * 0.48),
      });

      const plotSeries = (
        data: VentLoopData,
        stroke: string,
        fill: string | null,
        dashed: boolean
      ) => {
        const pts = type === 'pv' ? data.pvPoints.map(mapPV) : data.fvPoints.map(mapFV);
        if (pts.length < 2) return;
        ctx.save();
        if (dashed) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        ctx.strokeStyle = stroke;
        ctx.lineWidth = dashed ? 1.5 : 2.3;
        ctx.stroke();
        ctx.restore();
      };

      // 1. Saved Reference Loop (dashed teal/gray comparison overlay)
      if (refLoop) {
        plotSeries(refLoop, useDark ? '#94A3B8' : '#64748B', null, true);
      }

      // 2. Live Dräger Royal Blue Loop
      plotSeries(
        liveLoop,
        useDark ? '#58A6FF' : '#214482',
        useDark ? 'rgba(56, 152, 236, 0.16)' : 'rgba(43, 80, 142, 0.14)',
        false
      );

      // 3. Clinical Pathology Callouts directly on loops
      if (type === 'pv' && liveLoop.overdistensionBeak && liveLoop.pvPoints.length > 32) {
        const beakPts = liveLoop.pvPoints.slice(24, 33).map(mapPV);
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        beakPts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.stroke();
      }
      if (type === 'fv' && liveLoop.airTrappingGap && liveLoop.fvPoints.length > 10) {
        const endPt = mapFV(liveLoop.fvPoints[liveLoop.fvPoints.length - 1]);
        ctx.fillStyle = '#E97600';
        ctx.beginPath();
        ctx.arc(endPt.x, endPt.y, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Axis labels + calibrated numeric end ticks
      ctx.fillStyle = useDark ? '#93B4D4' : '#4C647E';
      ctx.font = '600 10px "Public Sans", sans-serif';
      if (type === 'pv') {
        ctx.fillText(`V ${Math.round(maxV)}`, 2, 11);
        ctx.fillText('0', padL - 10, padT + ph + 3);
        ctx.textAlign = 'right';
        ctx.fillText(`Paw ${maxP} mbar`, W - 6, H - 5);
      } else {
        ctx.fillText(`+${maxF}`, 2, 11);
        ctx.fillText(`-${maxF}`, 2, H - 6);
        ctx.textAlign = 'right';
        ctx.fillText(`Vol ${Math.round(maxV)} mL`, W - 6, H - 5);
      }
      ctx.textAlign = 'left';
    };

    drawLoop(pvRef.current, 'pv');
    drawLoop(fvRef.current, 'fv');
  }, [boxSizes, compact, liveLoop, profile, refLoop, useDark, vent.vtMl]);

  const cardCls = useDark
    ? 'rounded-md border border-[#204266] bg-[#0B2036] p-2.5 text-[#EAF3FC]'
    : 'rounded-md border border-[#D4E2EE] bg-white p-2.5 text-[#17304A]';

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between gap-1.5">
        <span className={`text-[13px] font-bold ${useDark ? 'text-[#CFE3F7]' : 'text-[#1E3B5A]'}`}>
          Spirometry Loops
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setRefLoop(liveLoop)}
            className={`flex cursor-pointer items-center gap-1 rounded border px-2 py-1 text-[12px] font-bold transition ${
              useDark
                ? 'border-[#336494] bg-[#12304F] text-[#93C5FD] hover:bg-[#194066]'
                : 'border-[#BDD3E6] bg-[#EEF5FB] text-[#0B6A9B] hover:bg-[#DFEEF9]'
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" />
            <span>{refLoop ? 'Update Ref' : 'Save Ref'}</span>
          </button>
          {refLoop && (
            <button
              type="button"
              onClick={() => setRefLoop(null)}
              aria-label="Clear reference loop"
              className={`cursor-pointer rounded border p-1 ${
                useDark
                  ? 'border-[#336494] text-[#93B4D4] hover:text-white'
                  : 'border-[#BDD3E6] text-[#4C647E] hover:text-[#0C2640]'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-1">
        {/* P-V Loop Card */}
        <div className={`${cardCls} flex min-h-0 flex-col`}>
          <div className="mb-1 flex shrink-0 items-center justify-between text-[13px] font-bold">
            <span>P–V Loop</span>
            {liveLoop.overdistensionBeak ? (
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] font-extrabold ${
                  useDark ? 'bg-[#DC2626]/25 text-[#FCA5A5]' : 'bg-[#DC2626]/15 text-[#B91C1C]'
                }`}
              >
                Beaking
              </span>
            ) : liveLoop.leakGap ? (
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] font-extrabold ${
                  useDark ? 'bg-[#FA9E00]/22 text-[#FCD34D]' : 'bg-[#FA9E00]/15 text-[#9A5300]'
                }`}
              >
                Open Leak
              </span>
            ) : (
              <span className="text-[12px] font-semibold opacity-75">Compliance</span>
            )}
          </div>
          <div ref={pvWrapRef} className="h-[145px] w-full overflow-hidden rounded border border-black/5 lg:h-auto lg:min-h-[140px] lg:flex-1">
            <canvas ref={pvRef} className="block h-full w-full" />
          </div>
        </div>

        {/* F-V Loop Card */}
        <div className={`${cardCls} flex min-h-0 flex-col`}>
          <div className="mb-1 flex shrink-0 items-center justify-between text-[13px] font-bold">
            <span>F–V Loop</span>
            {liveLoop.airTrappingGap ? (
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] font-extrabold ${
                  useDark ? 'bg-[#FA9E00]/22 text-[#FCD34D]' : 'bg-[#FA9E00]/15 text-[#9A5300]'
                }`}
              >
                Auto-PEEP
              </span>
            ) : (
              <span className="text-[12px] font-semibold opacity-75">Resistance</span>
            )}
          </div>
          <div ref={fvWrapRef} className="h-[145px] w-full overflow-hidden rounded border border-black/5 lg:h-auto lg:min-h-[140px] lg:flex-1">
            <canvas ref={fvRef} className="block h-full w-full" />
          </div>
        </div>
      </div>
    </div>
  );
};
