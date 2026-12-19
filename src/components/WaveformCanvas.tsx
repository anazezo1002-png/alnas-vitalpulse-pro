/**
 * Authentic 60fps Hospital Patient Monitor Multi-Channel Sweep-Erase-Bar Canvas.
 * Supports:
 * - Single-Lead (5 channels: ECG + Pleth + ABP + EtCO2 + Resp)
 * - Dual-Lead Simultaneous ECG (Lead II + Lead V1 + Pleth + ABP + EtCO2)
 * - Triple-Lead Simultaneous ECG (Lead II + Lead V1 + Lead V5 + Pleth + ABP)
 * - Compact Mini-Preview Mode (ECG + Pleth) for Instructor Mobile Remote.
 */
import React, { useEffect, useRef } from 'react';
import type { EcgDisplayMode, PatientState } from '../types/monitor';
import { EcgSynthesizer } from '../engine/ecgSynthesizer';
import { HemodynamicSynthesizer } from '../engine/hemodynamics';
import { clinicalAudio } from '../engine/audioEngine';
import { ABP_LABELS, CAPNO_LABELS, isPatientPulseless } from '../engine/clinicalHelpers';

interface WaveformCanvasProps {
  stateRef: React.MutableRefObject<PatientState>;
  shockSignalRef: React.MutableRefObject<number>;
  onBeatPulse?: () => void;
  compact?: boolean;
  /** Compact 2-channel (ECG + Pleth) oscilloscope strip for Instructor Remote preview. */
  previewMode?: boolean;
  /** Prevent audio triggers when mounted alongside an active primary Bedside Monitor. */
  silent?: boolean;
}

type ChannelId = 'ecg' | 'ecg_ii' | 'ecg_v1' | 'ecg_v5' | 'spo2' | 'abp' | 'etco2' | 'resp';

interface TraceConfig {
  id: ChannelId;
  label: string;
  color: string;
  glow: string;
  heightWeight: number;
  minVal: number;
  maxVal: number;
  isEcg?: boolean;
}

const CHANNEL_CATALOG: Record<ChannelId, TraceConfig> = {
  ecg: { id: 'ecg', label: 'ECG', color: '#00f07a', glow: 'rgba(0,240,122,0.45)', heightWeight: 1.45, minVal: -1.35, maxVal: 2.15, isEcg: true },
  ecg_ii: { id: 'ecg_ii', label: 'ECG II', color: '#00f07a', glow: 'rgba(0,240,122,0.45)', heightWeight: 1.15, minVal: -1.35, maxVal: 2.15, isEcg: true },
  ecg_v1: { id: 'ecg_v1', label: 'ECG V1', color: '#4ade80', glow: 'rgba(74,222,128,0.38)', heightWeight: 1.05, minVal: -1.35, maxVal: 2.15, isEcg: true },
  ecg_v5: { id: 'ecg_v5', label: 'ECG V5', color: '#86efac', glow: 'rgba(134,239,172,0.35)', heightWeight: 1.05, minVal: -1.35, maxVal: 2.15, isEcg: true },
  spo2: { id: 'spo2', label: 'PLETH', color: '#1ad8ff', glow: 'rgba(26,216,255,0.4)', heightWeight: 0.92, minVal: -0.05, maxVal: 1.15 },
  abp: { id: 'abp', label: 'ABP', color: '#ff4d63', glow: 'rgba(255,77,99,0.4)', heightWeight: 1.0, minVal: 0, maxVal: 210 },
  etco2: { id: 'etco2', label: 'EtCO₂', color: '#facc15', glow: 'rgba(250,204,21,0.38)', heightWeight: 0.88, minVal: -4, maxVal: 68 },
  resp: { id: 'resp', label: 'RESP', color: '#e2e8f0', glow: 'rgba(226,232,240,0.25)', heightWeight: 0.65, minVal: -1.3, maxVal: 1.3 },
};

function getVisibleTraces(mode: EcgDisplayMode, compact: boolean, previewMode: boolean): TraceConfig[] {
  if (previewMode) {
    return [CHANNEL_CATALOG.ecg, CHANNEL_CATALOG.spo2];
  }
  if (mode === 'triple_ii_v1_v5') {
    return [
      CHANNEL_CATALOG.ecg_ii,
      CHANNEL_CATALOG.ecg_v1,
      CHANNEL_CATALOG.ecg_v5,
      CHANNEL_CATALOG.spo2,
      CHANNEL_CATALOG.abp,
    ];
  }
  if (mode === 'dual_ii_v1') {
    return [
      CHANNEL_CATALOG.ecg_ii,
      CHANNEL_CATALOG.ecg_v1,
      CHANNEL_CATALOG.spo2,
      CHANNEL_CATALOG.abp,
      CHANNEL_CATALOG.etco2,
    ];
  }
  return compact
    ? [CHANNEL_CATALOG.ecg, CHANNEL_CATALOG.spo2, CHANNEL_CATALOG.abp, CHANNEL_CATALOG.etco2]
    : [CHANNEL_CATALOG.ecg, CHANNEL_CATALOG.spo2, CHANNEL_CATALOG.abp, CHANNEL_CATALOG.etco2, CHANNEL_CATALOG.resp];
}

const SAMPLE_HZ = 250;

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  stateRef,
  shockSignalRef,
  onBeatPulse,
  compact = false,
  previewMode = false,
  silent = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onBeatPulseRef = useRef(onBeatPulse);
  onBeatPulseRef.current = onBeatPulse;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const ecgSynth = new EcgSynthesizer();
    const hemoSynth = new HemodynamicSynthesizer();

    let width = Math.max(220, container.clientWidth);
    let height = Math.max(previewMode ? 90 : 220, container.clientHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    let cols = Math.max(220, Math.floor(width));
    let ecgBuf = new Float32Array(cols).fill(NaN);
    let ecgIIBuf = new Float32Array(cols).fill(NaN);
    let ecgV1Buf = new Float32Array(cols).fill(NaN);
    let ecgV5Buf = new Float32Array(cols).fill(NaN);
    let plethBuf = new Float32Array(cols).fill(NaN);
    let abpBuf = new Float32Array(cols).fill(NaN);
    let etco2Buf = new Float32Array(cols).fill(NaN);
    let respBuf = new Float32Array(cols).fill(NaN);
    let syncMarkBuf = new Uint8Array(cols);
    let pacerMarkBuf = new Uint8Array(cols);

    let cursorX = 0;
    let lastTs = performance.now();
    let lastShockCounter = shockSignalRef.current;
    let animId = 0;

    // Offscreen cached millimeter oscilloscope grid (rebuilt ONLY on resize — zero per-frame grid stroke overhead!)
    const gridCanvas = document.createElement('canvas');
    const gridCtx = gridCanvas.getContext('2d');

    const rebuildGrid = () => {
      if (!gridCtx) return;
      gridCanvas.width = Math.floor(width * dpr);
      gridCanvas.height = Math.floor(height * dpr);
      gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      gridCtx.clearRect(0, 0, width, height);
      gridCtx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
      gridCtx.lineWidth = 1;
      const gridStep = previewMode ? 18 : 24;
      gridCtx.beginPath();
      for (let gx = 0; gx < width; gx += gridStep) {
        gridCtx.moveTo(gx, 0);
        gridCtx.lineTo(gx, height);
      }
      for (let gy = 0; gy < height; gy += gridStep) {
        gridCtx.moveTo(0, gy);
        gridCtx.lineTo(width, gy);
      }
      gridCtx.stroke();
    };

    const resize = () => {
      if (!container || !canvas) return;
      width = Math.max(220, container.clientWidth);
      height = Math.max(previewMode ? 90 : 220, container.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      rebuildGrid();

      const nextCols = Math.max(220, Math.floor(width));
      if (nextCols !== cols) {
        cols = nextCols;
        ecgBuf = new Float32Array(cols).fill(NaN);
        ecgIIBuf = new Float32Array(cols).fill(NaN);
        ecgV1Buf = new Float32Array(cols).fill(NaN);
        ecgV5Buf = new Float32Array(cols).fill(NaN);
        plethBuf = new Float32Array(cols).fill(NaN);
        abpBuf = new Float32Array(cols).fill(NaN);
        etco2Buf = new Float32Array(cols).fill(NaN);
        respBuf = new Float32Array(cols).fill(NaN);
        syncMarkBuf = new Uint8Array(cols);
        pacerMarkBuf = new Uint8Array(cols);
        cursorX = 0;
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const drawFrame = (now: number) => {
      const rawDt = (now - lastTs) / 1000;
      lastTs = now;
      const dt = Math.min(0.08, Math.max(0.001, rawDt));
      const st = stateRef.current;

      if (shockSignalRef.current !== lastShockCounter) {
        lastShockCounter = shockSignalRef.current;
        ecgSynth.triggerShockArtifact();
      }

      const pxPerSec = st.morphology.sweepSpeedMmS === 50 ? 220 : 112;
      const pxStep = dt * pxPerSec;

      const prevCol = Math.floor(cursorX) % cols;
      cursorX = (cursorX + pxStep) % cols;
      const nextCol = Math.floor(cursorX) % cols;

      // Count exact pixel columns traversed this frame so EVERY column gets its own
      // peak-preserving ECG sub-samples (eliminates R-peak height jitter & missed pacer spikes!)
      const colDelta = (nextCol - prevCol + cols) % cols;
      const colsToWrite = Math.min(36, Math.max(1, colDelta));
      const subSamplesPerCol = Math.max(2, Math.ceil((dt / colsToWrite) * SAMPLE_HZ));
      const subDt = dt / (colsToWrite * subSamplesPerCol);

      const pickPeak = (acc: number, next: number, first: boolean) =>
        first ? next : Math.abs(next) > Math.abs(acc) ? next : acc;

      for (let stepIdx = 0; stepIdx < colsToWrite; stepIdx++) {
        const writeCol = (prevCol + stepIdx) % cols;
        let peakEcg = 0;
        let peakII = 0;
        let peakV1 = 0;
        let peakV5 = 0;
        let latestPleth = 0;
        let latestAbp = 0;
        let latestEtco2 = 0;
        let latestResp = 0;
        let hadSync = false;
        let hadPacer = false;

        for (let k = 0; k < subSamplesPerCol; k++) {
          const ecgRes = ecgSynth.step(st, subDt);
          if (ecgRes.mechanicalBeat) {
            hemoSynth.notifyMechanicalBeat();
          }
          if (ecgRes.rPeak) {
            if (!silent && st.sensors.ecg) {
              clinicalAudio.playQrsBeep(st.spo2, st.sensors.spo2 && !isPatientPulseless(st), st.cprActive);
            }
            onBeatPulseRef.current?.();
          }
          if (ecgRes.syncMarker) hadSync = true;
          if (ecgRes.pacerSpike) {
            hadPacer = true;
            if (!silent && st.defib.pacerActive) {
              clinicalAudio.playPacerTick();
            }
          }

          const hemo = hemoSynth.step(st, subDt);
          const isFirst = k === 0;
          peakEcg = pickPeak(peakEcg, ecgRes.voltageMv, isFirst);
          peakII = pickPeak(peakII, ecgRes.leads.II, isFirst);
          peakV1 = pickPeak(peakV1, ecgRes.leads.V1, isFirst);
          peakV5 = pickPeak(peakV5, ecgRes.leads.V5, isFirst);
          latestPleth = hemo.pleth;
          latestAbp = hemo.abpMmHg;
          latestEtco2 = hemo.etco2MmHg;
          latestResp = hemo.resp;
        }

        ecgBuf[writeCol] = peakEcg;
        ecgIIBuf[writeCol] = peakII;
        ecgV1Buf[writeCol] = peakV1;
        ecgV5Buf[writeCol] = peakV5;
        plethBuf[writeCol] = latestPleth;
        abpBuf[writeCol] = latestAbp;
        etco2Buf[writeCol] = latestEtco2;
        respBuf[writeCol] = latestResp;
        syncMarkBuf[writeCol] = hadSync ? 1 : 0;
        pacerMarkBuf[writeCol] = hadPacer ? 1 : 0;
      }

      const gapWidth = previewMode ? 12 : 18;
      for (let g = 1; g <= gapWidth; g++) {
        const eraseIdx = (nextCol + g) % cols;
        ecgBuf[eraseIdx] = NaN;
        ecgIIBuf[eraseIdx] = NaN;
        ecgV1Buf[eraseIdx] = NaN;
        ecgV5Buf[eraseIdx] = NaN;
        plethBuf[eraseIdx] = NaN;
        abpBuf[eraseIdx] = NaN;
        etco2Buf[eraseIdx] = NaN;
        respBuf[eraseIdx] = NaN;
        syncMarkBuf[eraseIdx] = 0;
        pacerMarkBuf[eraseIdx] = 0;
      }

      // ── RENDER TO CANVAS ────────────────────────────────────────────────────
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (gridCanvas.width > 0 && gridCanvas.height > 0) {
        ctx.drawImage(gridCanvas, 0, 0);
      }
      ctx.scale(dpr, dpr);
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';

      const visibleTraces = getVisibleTraces(st.morphology.displayMode || 'single', compact, previewMode);
      const totalWeight = visibleTraces.reduce((s, t) => s + t.heightWeight, 0);
      let yOffset = 3;

      const buffers: Record<ChannelId, Float32Array> = {
        ecg: ecgBuf,
        ecg_ii: ecgIIBuf,
        ecg_v1: ecgV1Buf,
        ecg_v5: ecgV5Buf,
        spo2: plethBuf,
        abp: abpBuf,
        etco2: etco2Buf,
        resp: respBuf,
      };

      const sensorActive: Record<ChannelId, boolean> = {
        ecg: st.sensors.ecg,
        ecg_ii: st.sensors.ecg,
        ecg_v1: st.sensors.ecg,
        ecg_v5: st.sensors.ecg,
        spo2: st.sensors.spo2,
        abp: st.sensors.abp,
        etco2: st.sensors.etco2,
        resp: st.sensors.resp,
      };

      for (const trace of visibleTraces) {
        const bandH = ((height - 6) * trace.heightWeight) / totalWeight;
        const top = yOffset;
        const bottom = top + bandH;
        yOffset = bottom;

        ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, bottom);
        ctx.lineTo(width, bottom);
        ctx.stroke();

        ctx.font = previewMode
          ? '700 10px "JetBrains Mono", monospace'
          : '700 11px "JetBrains Mono", monospace';
        ctx.fillStyle = trace.color;
        const labelText =
          trace.id === 'ecg'
            ? `LEAD ${st.morphology.leadView} · ${st.morphology.sweepSpeedMmS}mm/s · ${st.morphology.gainMmMv}mm/mV`
            : trace.id === 'ecg_ii'
            ? `LEAD II · ${st.morphology.sweepSpeedMmS}mm/s · ${st.morphology.gainMmMv}mm/mV`
            : trace.id === 'ecg_v1'
            ? 'LEAD V1'
            : trace.id === 'ecg_v5'
            ? 'LEAD V5'
            : trace.id === 'abp'
            ? `ABP (${(ABP_LABELS[st.abpVariant] || st.abpVariant).toUpperCase()})`
            : trace.id === 'etco2'
            ? `EtCO₂ (${(CAPNO_LABELS[st.capnoVariant] || st.capnoVariant).toUpperCase()})`
            : trace.label;
        ctx.fillText(labelText, 10, top + (previewMode ? 12 : 14));

        if (!sensorActive[trace.id]) {
          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
          ctx.fillText('SENSOR DISCONNECTED', 10, top + bandH * 0.58);
          continue;
        }

        const maxVal = trace.id === 'abp' ? Math.max(210, st.sbp + 25) : trace.maxVal;
        const minVal = trace.minVal;
        const range = Math.max(0.001, maxVal - minVal);
        const padTop = previewMode ? 12 : 18;
        const padBottom = previewMode ? 4 : 8;
        const usableH = Math.max(16, bandH - padTop - padBottom);

        if (!previewMode && (trace.id === 'abp' || trace.id === 'etco2')) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.setLineDash([4, 4]);
          const refVal = trace.id === 'abp' ? 100 : 40;
          const refY = top + padTop + usableH * (1 - (refVal - minVal) / range);
          ctx.beginPath();
          ctx.moveTo(0, refY);
          ctx.lineTo(width, refY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
          ctx.fillText(String(refVal), width - 28, refY - 2);
        }

        const buf = buffers[trace.id];
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        const baseWidth = trace.isEcg ? (previewMode ? 1.7 : 2.1) : previewMode ? 1.5 : 1.85;

        // Build trace path once and stroke with cheap translucent halo + crisp core (eliminates GPU shadowBlur cost!)
        let hasSegment = false;
        let drawing = false;
        ctx.beginPath();
        for (let x = 0; x < cols; x++) {
          const v = buf[x];
          if (Number.isNaN(v)) {
            drawing = false;
            continue;
          }
          const clamped = Math.max(minVal, Math.min(maxVal, v));
          const norm = (clamped - minVal) / range;
          const py = top + padTop + usableH * (1 - norm);
          const px = (x / cols) * width;

          if (!drawing) {
            ctx.moveTo(px, py);
            drawing = true;
            hasSegment = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        if (hasSegment) {
          ctx.strokeStyle = trace.glow;
          ctx.lineWidth = baseWidth + 2.2;
          ctx.stroke();
          ctx.strokeStyle = trace.color;
          ctx.lineWidth = baseWidth;
          ctx.stroke();
        }
        ctx.restore();

        // Draw SYNC triangles & Pacing spikes on primary top ECG channel
        if (trace.id === 'ecg' || trace.id === 'ecg_ii') {
          for (let x = 0; x < cols; x++) {
            if (syncMarkBuf[x]) {
              const px = (x / cols) * width;
              ctx.fillStyle = '#facc15';
              ctx.beginPath();
              ctx.moveTo(px, top + 20);
              ctx.lineTo(px - 5, top + 11);
              ctx.lineTo(px + 5, top + 11);
              ctx.closePath();
              ctx.fill();
            }
            if (pacerMarkBuf[x]) {
              const px = (x / cols) * width;
              ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(px, top + 18);
              ctx.lineTo(px, bottom - 8);
              ctx.stroke();
            }
          }
        }

        const headVal = buf[nextCol];
        if (!Number.isNaN(headVal)) {
          const clamped = Math.max(minVal, Math.min(maxVal, headVal));
          const norm = (clamped - minVal) / range;
          const py = top + padTop + usableH * (1 - norm);
          const px = (nextCol / cols) * width;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(px, py, previewMode ? 1.8 : 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
      animId = window.requestAnimationFrame(drawFrame);
    };

    animId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(animId);
      ro.disconnect();
    };
  }, [compact, previewMode, shockSignalRef, silent, stateRef]);

  return (
    <div ref={containerRef} dir="ltr" className="relative h-full w-full overflow-hidden">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
};
