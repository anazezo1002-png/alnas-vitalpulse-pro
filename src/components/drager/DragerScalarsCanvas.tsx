/**
 * Authentic Dräger Evita V800 / Babylog VN800 / Savina 300 60fps Respiratory Scalars Canvas.
 * Faithfully renders Dräger's iconic Blue-on-White solid-filled waveforms (#2B508E mandatory,
 * #B87318 spontaneous patient-triggered breaths, green PEEP dashed baseline, red Pmax limit),
 * supports Classic Blue dark skin, live pneumatic airflow audio modulation, and Freeze + Drag Caliper.
 */
import React, { useEffect, useRef, useState } from 'react';
import type { DragerSkin, PatientProfileId, VentilatorState, VentManeuver } from '../../types/monitor';
import { VentilatorSynthesizer } from '../../engine/ventilator';
import { dragerAudio } from '../../engine/dragerAudioEngine';

interface DragerScalarsCanvasProps {
  vent: VentilatorState;
  profile: PatientProfileId;
  weightKg: number;
  etco2Baseline: number;
  activeManeuver: VentManeuver;
  skin: DragerSkin;
  isDarkTheme: boolean;
  showCo2?: boolean;
  frozen?: boolean;
  audioActive?: boolean;
  /** Preview instances set silent=true so they never disturb or silence primary workstation breath audio. */
  silent?: boolean;
  compact?: boolean;
}

interface CaliperReadout {
  xPct: number;
  paw: number;
  flow: number;
  vol: number;
  co2: number;
}

export const DragerScalarsCanvas: React.FC<DragerScalarsCanvasProps> = ({
  vent,
  profile,
  weightKg,
  etco2Baseline,
  activeManeuver,
  skin,
  isDarkTheme,
  showCo2 = true,
  frozen = false,
  audioActive = false,
  silent = false,
  compact = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 800, h: 420 });
  const propsRef = useRef({
    vent,
    profile,
    weightKg,
    etco2Baseline,
    activeManeuver,
    skin,
    isDarkTheme,
    showCo2,
    frozen,
    audioActive,
    silent,
    compact,
  });
  propsRef.current = {
    vent,
    profile,
    weightKg,
    etco2Baseline,
    activeManeuver,
    skin,
    isDarkTheme,
    showCo2,
    frozen,
    audioActive,
    silent,
    compact,
  };
  const redrawRef = useRef<() => void>(() => {});

  // Ring buffers stored in refs so Freeze + Caliper reads exact frozen points
  const cols = 480;
  const buffersRef = useRef({
    p: new Float32Array(cols).fill(NaN),
    f: new Float32Array(cols).fill(NaN),
    v: new Float32Array(cols).fill(NaN),
    c: new Float32Array(cols).fill(NaN),
    spon: new Uint8Array(cols),
    cursor: 0,
  });

  const [caliper, setCaliper] = useState<CaliperReadout | null>(null);
  const caliperXPctRef = useRef<number | null>(null);

  useEffect(() => {
    if (!frozen) {
      setCaliper(null);
      caliperXPctRef.current = null;
    }
    redrawRef.current();
  }, [frozen, skin, isDarkTheme, showCo2, compact]);

  // Observe container resize for razor-sharp DPR rendering
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        sizeRef.current = { w: Math.round(rect.width), h: Math.round(rect.height) };
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const synth = new VentilatorSynthesizer();
    const reseedBuffer = (cur: typeof propsRef.current) => {
      synth.reset();
      const targetBuf = buffersRef.current;
      targetBuf.p.fill(NaN);
      targetBuf.f.fill(NaN);
      targetBuf.v.fill(NaN);
      targetBuf.c.fill(NaN);
      targetBuf.spon.fill(0);
      const sweepColsPerSec = cur.profile === 'infant' ? 56 : 34;
      const dtStep = 1 / sweepColsPerSec;
      // Pre-seed 97% of the sweep width so 3-4 unbroken Dräger breaths appear cleanly on frame 1
      const seedCols = cols - 12;
      for (let i = 0; i < seedCols; i++) {
        const s = synth.step(cur.vent, dtStep, {
          profile: cur.profile,
          weightKg: cur.weightKg,
          activeManeuver: 'none',
          etco2Baseline: cur.etco2Baseline,
        });
        targetBuf.p[i] = s.pressureCmH2O;
        targetBuf.f[i] = s.flowLpm;
        targetBuf.v[i] = s.volumeMl;
        targetBuf.c[i] = s.co2MmHg;
        targetBuf.spon[i] = s.isSpontaneous ? 1 : 0;
      }
      targetBuf.cursor = seedCols - 1;
    };

    const getSeedKey = (cur: typeof propsRef.current) =>
      `${cur.profile}:${cur.vent.mode}:${cur.vent.interfaceType}`;

    let lastSeedKey = getSeedKey(propsRef.current);
    let colAcc = 0;
    reseedBuffer(propsRef.current);
    let lastTs = performance.now();
    let animId = 0;

    const draw = (now: number) => {
      const cur = propsRef.current;
      const dt = Math.min(0.06, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;

      // Re-seed buffer cleanly when switching Adult/Pediatric/Infant, Mode, or Tube/NIV/O2
      const nextSeedKey = getSeedKey(cur);
      if (nextSeedKey !== lastSeedKey) {
        lastSeedKey = nextSeedKey;
        colAcc = 0;
        reseedBuffer(cur);
      }

      const buf = buffersRef.current;
      if (!cur.frozen) {
        const sweepColsPerSec = cur.profile === 'infant' ? 56 : 34;
        const dtStep = 1 / sweepColsPerSec;
        colAcc += dt * sweepColsPerSec;
        const steps = Math.min(8, Math.floor(colAcc));
        colAcc -= steps;

        let latestFlow = 0;
        for (let s = 0; s < steps; s++) {
          const sample = synth.step(cur.vent, dtStep, {
            profile: cur.profile,
            weightKg: cur.weightKg,
            activeManeuver: cur.activeManeuver,
            etco2Baseline: cur.etco2Baseline,
          });
          latestFlow = sample.flowLpm;
          buf.cursor = (buf.cursor + 1) % cols;
          buf.p[buf.cursor] = sample.pressureCmH2O;
          buf.f[buf.cursor] = sample.flowLpm;
          buf.v[buf.cursor] = sample.volumeMl;
          buf.c[buf.cursor] = sample.co2MmHg;
          buf.spon[buf.cursor] = sample.isSpontaneous ? 1 : 0;
        }

        if (steps > 0) {
          if (!cur.silent) {
            dragerAudio.updatePneumaticFlow(latestFlow, {
              active: cur.audioActive,
              profile: cur.profile,
              pathology: cur.vent.pathology,
              isHfo: cur.vent.mode === 'PC-HFO',
              hfoFreqHz: cur.vent.hfoFreqHz,
              leakPercent: cur.vent.leakPercent,
            });
          }

          for (let g = 1; g <= 10; g++) {
            const idx = (buf.cursor + g) % cols;
            buf.p[idx] = NaN;
            buf.f[idx] = NaN;
            buf.v[idx] = NaN;
            buf.c[idx] = NaN;
            buf.spon[idx] = 0;
          }
        }
      } else if (!cur.silent) {
        dragerAudio.silencePneumatic();
      }

      const { w: W, h: H } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';

      // Dräger Palette: Authentic White & Royal Blue (exact match to user's Dräger V800 + Al Nas booklet)
      // vs Classic Blue dark hardware bezel OR Night ICU dim blue-slate.
      const useDarkCanvas = cur.skin === 'classic_blue' || (cur.skin === 'v800_white_blue' && cur.isDarkTheme);
      const bgOuter = useDarkCanvas
        ? cur.skin === 'classic_blue'
          ? '#071728'
          : '#0A1624'
        : '#F4F7FA';
      const cardBg = useDarkCanvas
        ? cur.skin === 'classic_blue'
          ? '#0B2036'
          : '#0E1E30'
        : '#FFFFFF';
      const cardBorder = useDarkCanvas ? '#1F3E60' : '#D5E2EE';
      const gridColor = useDarkCanvas ? 'rgba(100, 155, 210, 0.14)' : 'rgba(43, 80, 142, 0.08)';
      const zeroLineColor = useDarkCanvas ? 'rgba(180, 210, 240, 0.35)' : 'rgba(43, 80, 142, 0.32)';
      const labelInk = useDarkCanvas ? '#CFE3F7' : '#243B55';
      const tickInk = useDarkCanvas ? '#8AAACA' : '#58718C';

      // Iconic Dräger Mandatory Blue fill & Spontaneous Ochre/Brown fill!
      const mandStroke = useDarkCanvas ? '#58A6FF' : '#214482';
      const mandFill = useDarkCanvas ? 'rgba(56, 152, 236, 0.42)' : 'rgba(43, 80, 142, 0.86)';
      const sponStroke = useDarkCanvas ? '#FA9E00' : '#B4690E';
      const sponFill = useDarkCanvas ? 'rgba(245, 158, 11, 0.42)' : 'rgba(202, 126, 26, 0.78)';
      const co2Stroke = useDarkCanvas ? '#94A3B8' : '#335274';
      const co2Fill = useDarkCanvas ? 'rgba(148, 163, 184, 0.28)' : 'rgba(51, 82, 116, 0.35)';

      ctx.fillStyle = bgOuter;
      ctx.fillRect(0, 0, W, H);

      const isO2 = cur.vent.interfaceType === 'o2_therapy';
      const maxPaw = cur.profile === 'infant' ? 35 : 55;
      const maxFlow = cur.profile === 'infant' ? 18 : cur.profile === 'pediatric' ? 40 : 75;
      const maxVol =
        cur.profile === 'infant'
          ? Math.max(55, Math.ceil((cur.vent.vtMl * 1.45) / 10) * 10)
          : Math.max(180, Math.ceil((cur.vent.vtMl * 1.38) / 50) * 50);

      interface ChannelDef {
        key: 'paw' | 'flow' | 'vol' | 'co2';
        title: string;
        unit: string;
        buf: Float32Array;
        min: number;
        max: number;
        zero: number;
        peepLine?: number;
        pmaxLine?: number;
        vgTarget?: number;
      }

      const channels: ChannelDef[] = isO2
        ? [
            { key: 'flow', title: 'O₂ Therapy Flow', unit: 'L/min', buf: buf.f, min: 0, max: 90, zero: 0 },
            { key: 'paw', title: 'Estimated Airway Pressure', unit: 'mbar', buf: buf.p, min: 0, max: 15, zero: 0 },
          ]
        : [
            {
              key: 'paw',
              title: 'Paw',
              unit: 'mbar',
              buf: buf.p,
              min: 0,
              max: maxPaw,
              zero: 0,
              peepLine: cur.vent.mode === 'PC-APRV' ? cur.vent.aprvPLow : cur.vent.peep,
              pmaxLine: cur.vent.alarmLimits.ppeakHigh,
            },
            {
              key: 'flow',
              title: 'Flow',
              unit: 'L/min',
              buf: buf.f,
              min: -maxFlow,
              max: maxFlow,
              zero: 0,
            },
            {
              key: 'vol',
              title: 'Volume',
              unit: 'mL',
              buf: buf.v,
              min: 0,
              max: maxVol,
              zero: 0,
              vgTarget: cur.vent.volumeGuarantee || cur.vent.mode === 'PC-AC+VG' ? cur.vent.vtMl : undefined,
            },
          ];

      if (!isO2 && cur.showCo2 && !cur.compact && H >= 330) {
        channels.push({
          key: 'co2',
          title: 'CO₂',
          unit: 'mmHg',
          buf: buf.c,
          min: 0,
          max: 60,
          zero: 0,
        });
      }

      const outerPad = cur.compact ? 5 : 8;
      const gap = cur.compact ? 5 : 8;
      const bandH = (H - outerPad * 2 - gap * (channels.length - 1)) / channels.length;
      const axisLeft = 42;
      const plotW = Math.max(80, W - outerPad * 2 - axisLeft - 10);

      channels.forEach((ch, idx) => {
        const yTop = outerPad + idx * (bandH + gap);
        const xLeft = outerPad;
        const cardW = W - outerPad * 2;

        // Crisp Dräger rounded waveform card (matches user's nursing booklet & V800 screen)
        ctx.fillStyle = cardBg;
        ctx.strokeStyle = cardBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(xLeft, yTop, cardW, bandH, 6);
        ctx.fill();
        ctx.stroke();

        const padT = cur.compact ? 22 : 28;
        const padB = 10;
        const usableH = Math.max(24, bandH - padT - padB);
        const plotX = xLeft + axisLeft;
        const mapY = (val: number) => {
          const clamped = Math.max(ch.min, Math.min(ch.max, val));
          return yTop + padT + usableH * (1 - (clamped - ch.min) / (ch.max - ch.min));
        };
        const zeroY = mapY(ch.zero);

        // Subtle horizontal + vertical calibration grid
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        for (let g = 1; g <= 5; g++) {
          const gx = plotX + (g / 6) * plotW;
          ctx.beginPath();
          ctx.moveTo(gx, yTop + padT);
          ctx.lineTo(gx, yTop + bandH - padB);
          ctx.stroke();
        }
        const yTicks =
          bandH < 64
            ? [ch.max, ch.min]
            : ch.min < 0
            ? [ch.max, 0, ch.min]
            : [ch.max, Math.round(ch.max / 2), 0];
        ctx.fillStyle = tickInk;
        ctx.font = '600 10.5px "Public Sans", sans-serif';
        ctx.textAlign = 'right';
        yTicks.forEach((tk) => {
          const ty = mapY(tk);
          ctx.beginPath();
          ctx.moveTo(plotX, ty);
          ctx.lineTo(plotX + plotW, ty);
          ctx.stroke();
          ctx.fillText(String(tk), plotX - 6, ty + 3.5);
        });
        ctx.textAlign = 'left';

        // Channel Title + Unit (sits cleanly above plot top padding with zero overlap)
        ctx.fillStyle = labelInk;
        ctx.font = `700 ${cur.compact ? 12 : 13}px "Public Sans", sans-serif`;
        ctx.fillText(ch.title, xLeft + 10, yTop + (cur.compact ? 14 : 17));
        const titleW = ctx.measureText(ch.title).width;
        ctx.fillStyle = tickInk;
        ctx.font = `600 ${cur.compact ? 10.5 : 11.5}px "Public Sans", sans-serif`;
        ctx.fillText(ch.unit, xLeft + 15 + titleW, yTop + (cur.compact ? 14 : 17));

        // Zero baseline
        ctx.strokeStyle = zeroLineColor;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(plotX, zeroY);
        ctx.lineTo(plotX + plotW, zeroY);
        ctx.stroke();

        // PEEP green dashed line + "PEEP" badge on Paw channel (just like Image 2!)
        if (ch.peepLine !== undefined && ch.peepLine > 0) {
          const py = mapY(ch.peepLine);
          ctx.strokeStyle = useDarkCanvas ? 'rgba(52, 211, 153, 0.55)' : 'rgba(22, 163, 74, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(plotX, py);
          ctx.lineTo(plotX + plotW, py);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = useDarkCanvas ? '#34D399' : '#15803D';
          ctx.font = '800 10.5px "Public Sans", sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`PEEP ${ch.peepLine}`, plotX + plotW - 4, py - 4);
          ctx.textAlign = 'left';
        }

        // Pmax red dashed ceiling line on Paw channel
        if (ch.pmaxLine !== undefined && ch.pmaxLine <= ch.max) {
          const pmy = mapY(ch.pmaxLine);
          ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(plotX, pmy);
          ctx.lineTo(plotX + plotW, pmy);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Babylog Volume Guarantee target dashed line
        if (ch.vgTarget !== undefined && ch.vgTarget <= ch.max) {
          const vgy = mapY(ch.vgTarget);
          ctx.strokeStyle = useDarkCanvas ? 'rgba(183, 148, 246, 0.7)' : 'rgba(88, 45, 131, 0.65)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([5, 3]);
          ctx.beginPath();
          ctx.moveTo(plotX, vgy);
          ctx.lineTo(plotX + plotW, vgy);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = useDarkCanvas ? '#C4B5FD' : '#582D83';
          ctx.font = '700 10px "Public Sans", sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`VG ${ch.vgTarget} mL`, plotX + plotW - 4, vgy - 4);
          ctx.textAlign = 'left';
        }

        // Render Dräger SOLID-FILLED contiguous segments (splitting cleanly on erase gap & mandatory/spontaneous color!)
        let segStart = -1;
        let segSpon = 0;

        const flushSegment = (endIdx: number) => {
          if (segStart < 0 || endIdx <= segStart) return;
          const isCo2 = ch.key === 'co2';
          const fillCol = isCo2 ? co2Fill : segSpon === 1 ? sponFill : mandFill;
          const strokeCol = isCo2 ? co2Stroke : segSpon === 1 ? sponStroke : mandStroke;

          // 1. Filled Dräger area down to zero baseline
          ctx.beginPath();
          const x0 = plotX + (segStart / (cols - 1)) * plotW;
          ctx.moveTo(x0, zeroY);
          for (let i = segStart; i <= endIdx; i++) {
            const x = plotX + (i / (cols - 1)) * plotW;
            const y = mapY(ch.buf[i]);
            ctx.lineTo(x, y);
          }
          const xEnd = plotX + (endIdx / (cols - 1)) * plotW;
          ctx.lineTo(xEnd, zeroY);
          ctx.closePath();
          ctx.fillStyle = fillCol;
          ctx.fill();

          // 2. Crisp top outline
          ctx.beginPath();
          for (let i = segStart; i <= endIdx; i++) {
            const x = plotX + (i / (cols - 1)) * plotW;
            const y = mapY(ch.buf[i]);
            if (i === segStart) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = strokeCol;
          ctx.lineWidth = cur.compact ? 1.8 : 2.1;
          ctx.lineJoin = 'round';
          ctx.stroke();
        };

        for (let i = 0; i < cols; i++) {
          const val = ch.buf[i];
          if (Number.isNaN(val)) {
            if (segStart >= 0) {
              flushSegment(i - 1);
              segStart = -1;
            }
            continue;
          }
          const isSpon = ch.key === 'co2' ? 0 : buf.spon[i];
          if (segStart < 0) {
            segStart = i;
            segSpon = isSpon;
          } else if (isSpon !== segSpon) {
            flushSegment(i);
            segStart = i;
            segSpon = isSpon;
          }
        }
        if (segStart >= 0) flushSegment(cols - 1);
      });

      // Interactive Freeze + Caliper vertical crosshair
      if (cur.frozen && caliperXPctRef.current !== null) {
        const cx = outerPad + axisLeft + caliperXPctRef.current * plotW;
        ctx.strokeStyle = '#E97600';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, outerPad);
        ctx.lineTo(cx, H - outerPad);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (!cur.frozen) {
        animId = window.requestAnimationFrame(draw);
      } else {
        animId = 0;
      }
    };

    redrawRef.current = () => {
      if (animId === 0) {
        lastTs = performance.now();
        animId = window.requestAnimationFrame(draw);
      }
    };

    animId = window.requestAnimationFrame(draw);
    return () => {
      if (animId !== 0) window.cancelAnimationFrame(animId);
      redrawRef.current = () => {};
      if (!propsRef.current.silent) {
        dragerAudio.silencePneumatic();
      }
    };
  }, []);

  const handlePointerCaliper = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!frozen || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const outerPad = compact ? 5 : 8;
    const axisLeft = 42;
    const plotW = Math.max(80, rect.width - outerPad * 2 - axisLeft - 10);
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left - outerPad - axisLeft) / plotW));
    caliperXPctRef.current = pct;
    const idx = Math.min(cols - 1, Math.max(0, Math.round(pct * (cols - 1))));
    const buf = buffersRef.current;
    if (!Number.isNaN(buf.p[idx])) {
      setCaliper({
        xPct: pct,
        paw: Number(buf.p[idx].toFixed(1)),
        flow: Number(buf.f[idx].toFixed(1)),
        vol: Math.round(buf.v[idx]),
        co2: Math.round(buf.c[idx]),
      });
    }
    redrawRef.current();
  };

  const useDarkBadge = skin === 'classic_blue' || (skin === 'v800_white_blue' && isDarkTheme);

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerCaliper}
      onPointerMove={(e) => {
        if (e.buttons === 1) handlePointerCaliper(e);
      }}
      className={`relative h-full w-full select-none ${frozen ? 'cursor-crosshair' : ''}`}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />

      {/* Freeze Caliper Live Readout Pill */}
      {frozen && (
        <div
          className={`pointer-events-none absolute top-2 right-3 flex items-center gap-2 rounded-md border px-2.5 py-1 text-[12px] font-bold ${
            useDarkBadge
              ? 'border-[#FA9E00] bg-[#0B2035]/95 text-[#FEF08A]'
              : 'border-[#B04E00] bg-[#FFF8EC]/95 text-[#7C3A00]'
          }`}
        >
          <span>FROZEN · Drag Caliper</span>
          {caliper && (
            <span className="vp-num border-l border-current/35 pl-2">
              Paw {caliper.paw} · Flow {caliper.flow} · Vol {caliper.vol} mL
            </span>
          )}
        </div>
      )}
    </div>
  );
};
