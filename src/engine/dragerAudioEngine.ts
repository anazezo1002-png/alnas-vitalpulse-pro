/**
 * Dräger Mechanical Ventilator Web Audio Synthesizer (Zero External Audio Assets):
 * - Single shared AudioContext via clinicalAudio (Safari/iOS safe, no autoplay lock).
 * - Zero-allocation persistent pneumatic airflow graph modulated smoothly by live Flow (L/min),
 *   cuff leak hiss, and Babylog PC-HFO high-frequency oscillator hum.
 * - Authentic IEC 60601-1-8 Annex F Ventilation Alarm Melodies (4 harmonics per note:
 *   High = C5-A4-F4 — A4-F4, Medium = C5-A4-F4, Low = E4-C4).
 * - Tactile Dräger Rotary Wheel detent click & confirmation chime.
 */
import { clinicalAudio } from './audioEngine';

export type VentAlarmSeverity = 'none' | 'low' | 'medium' | 'high';

// IEC 60601-1-8 Annex F Ventilation musical notes (C5, A4, F4, E4, C4)
export const IEC_VENT_FREQS = {
  C5: 523.25,
  A4: 440.0,
  F4: 349.23,
  E4: 329.63,
  C4: 261.63,
} as const;

export function getIecVentMelody(severity: Exclude<VentAlarmSeverity, 'none'>): { t: number; f: number; d: number }[] {
  if (severity === 'high') {
    return [
      { t: 0.0, f: IEC_VENT_FREQS.C5, d: 0.075 },
      { t: 0.11, f: IEC_VENT_FREQS.A4, d: 0.075 },
      { t: 0.22, f: IEC_VENT_FREQS.F4, d: 0.075 },
      { t: 0.44, f: IEC_VENT_FREQS.A4, d: 0.075 },
      { t: 0.55, f: IEC_VENT_FREQS.F4, d: 0.09 },
    ];
  }
  if (severity === 'medium') {
    return [
      { t: 0.0, f: IEC_VENT_FREQS.C5, d: 0.14 },
      { t: 0.2, f: IEC_VENT_FREQS.A4, d: 0.14 },
      { t: 0.4, f: IEC_VENT_FREQS.F4, d: 0.18 },
    ];
  }
  return [
    { t: 0.0, f: IEC_VENT_FREQS.E4, d: 0.24 },
    { t: 0.34, f: IEC_VENT_FREQS.C4, d: 0.28 },
  ];
}

class DragerAudioEngine {
  private alarmTimer: number | null = null;
  private activeSeverity: VentAlarmSeverity = 'none';
  private pneumaticRunning = false;
  private noiseSource: AudioBufferSourceNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private gainNode: GainNode | null = null;
  private lastModTs = 0;

  /** Initializes one persistent looping noise -> bandpass -> gain graph (zero 60fps allocations). */
  private ensurePneumaticGraph(ctx: AudioContext): boolean {
    if (this.pneumaticRunning && this.filterNode && this.gainNode) return true;
    try {
      const len = Math.max(1024, Math.floor(ctx.sampleRate * 2.0));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.65;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(600, ctx.currentTime);
      filter.Q.setValueAtTime(1.4, ctx.currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start();

      this.noiseSource = src;
      this.filterNode = filter;
      this.gainNode = gain;
      this.pneumaticRunning = true;
      return true;
    } catch {
      return false;
    }
  }

  /** Modulates live pneumatic valve breath sound (~28 Hz throttle, 0 GC allocations). */
  public updatePneumaticFlow(
    flowLpm: number,
    opts: { active: boolean; isHfo?: boolean; hfoFreqHz?: number; leakPercent?: number }
  ): void {
    if (!opts.active || !clinicalAudio.isEnabled()) {
      this.silencePneumatic();
      return;
    }
    const nowMs = performance.now();
    if (nowMs - this.lastModTs < 34) return;
    this.lastModTs = nowMs;

    const ctx = clinicalAudio.getSharedContext();
    if (!ctx || ctx.state !== 'running') return;
    if (!this.ensurePneumaticGraph(ctx) || !this.filterNode || !this.gainNode) return;

    const now = ctx.currentTime;
    const master = clinicalAudio.getMasterVolume();
    const absFlow = Math.abs(flowLpm);

    if (opts.isHfo) {
      const pulse = 0.5 + 0.5 * Math.sin(now * 2 * Math.PI * (opts.hfoFreqHz || 10));
      this.filterNode.frequency.setTargetAtTime(260 + pulse * 140, now, 0.02);
      this.filterNode.Q.setTargetAtTime(2.6, now, 0.02);
      this.gainNode.gain.setTargetAtTime((0.025 + pulse * 0.03) * master, now, 0.02);
      return;
    }

    if (absFlow < 1.5 && (opts.leakPercent || 0) < 20) {
      this.gainNode.gain.setTargetAtTime(0.0001, now, 0.05);
      return;
    }

    const norm = Math.min(1, absFlow / 60);
    const isInsp = flowLpm > 0;
    const hasHighLeak = (opts.leakPercent || 0) >= 22;
    const targetFreq = hasHighLeak ? 1750 : isInsp ? 680 + norm * 480 : 340 + norm * 220;
    const targetGain = (isInsp ? 0.015 + norm * 0.075 : 0.008 + norm * 0.042) * master;

    this.filterNode.frequency.setTargetAtTime(targetFreq, now, 0.04);
    this.filterNode.Q.setTargetAtTime(hasHighLeak ? 3.2 : isInsp ? 1.5 : 1.1, now, 0.04);
    this.gainNode.gain.setTargetAtTime(targetGain, now, 0.04);
  }

  public silencePneumatic(): void {
    const ctx = clinicalAudio.getSharedContext();
    if (this.gainNode && ctx) {
      try {
        this.gainNode.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
      } catch {
        // Ignore teardown
      }
    }
  }

  public stopPneumatic(): void {
    if (this.noiseSource) {
      try {
        this.noiseSource.stop();
        this.noiseSource.disconnect();
      } catch {
        // Ignore
      }
      this.noiseSource = null;
    }
    if (this.filterNode) {
      try {
        this.filterNode.disconnect();
      } catch {
        // Ignore
      }
      this.filterNode = null;
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Ignore
      }
      this.gainNode = null;
    }
    this.pneumaticRunning = false;
  }

  /** Plays IEC 60601-1-8 Annex F 4-harmonic Ventilation alarm loop. */
  public syncVentAlarmLoop(severity: VentAlarmSeverity, pausedOrMuted: boolean): void {
    if (pausedOrMuted || severity === 'none' || !clinicalAudio.isEnabled()) {
      this.stopVentAlarmLoop();
      return;
    }
    if (this.activeSeverity === severity && this.alarmTimer !== null) return;
    this.stopVentAlarmLoop();
    this.activeSeverity = severity;

    const trigger = () => {
      if (!clinicalAudio.isEnabled()) return;
      const ctx = clinicalAudio.getSharedContext();
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const melody = getIecVentMelody(severity);
      const baseVol = (severity === 'high' ? 0.16 : severity === 'medium' ? 0.11 : 0.075) * clinicalAudio.getMasterVolume();

      // 4 prominent harmonic peaks (1x, 2x, 3x, 4x) per IEC 60601-1-8 psychoacoustic standard
      const harmonicWeights = [1.0, 0.45, 0.22, 0.12];
      for (const note of melody) {
        harmonicWeights.forEach((weight, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(note.f * (idx + 1), now + note.t);
          const peak = Math.max(0.0002, baseVol * weight * 0.55);
          gain.gain.setValueAtTime(0.0001, now + note.t);
          gain.gain.linearRampToValueAtTime(peak, now + note.t + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + note.t + note.d);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + note.t);
          osc.stop(now + note.t + note.d + 0.02);
        });
      }
    };

    trigger();
    const intervalMs = severity === 'high' ? 2400 : severity === 'medium' ? 4200 : 7000;
    this.alarmTimer = window.setInterval(trigger, intervalMs);
  }

  public stopVentAlarmLoop(): void {
    if (this.alarmTimer !== null) {
      window.clearInterval(this.alarmTimer);
      this.alarmTimer = null;
    }
    this.activeSeverity = 'none';
  }

  /** Subtle mechanical detent tick when turning Dräger rotary wheel. */
  public playRotaryDetent(): void {
    if (!clinicalAudio.isEnabled()) return;
    const ctx = clinicalAudio.getSharedContext();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(820, now + 0.014);
    gain.gain.setValueAtTime(0.06 * clinicalAudio.getMasterVolume(), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.02);
  }

  /** Clean Dräger push-to-confirm tone when locking a therapy parameter. */
  public playConfirmChime(): void {
    if (!clinicalAudio.isEnabled()) return;
    const ctx = clinicalAudio.getSharedContext();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.1 * clinicalAudio.getMasterVolume(), t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.085);
    });
  }

  /** Stop all Dräger sounds cleanly on unmount or audio toggle off. */
  public stopAll(): void {
    this.stopVentAlarmLoop();
    this.stopPneumatic();
  }
}

export const dragerAudio = new DragerAudioEngine();

/**
 * Unified Alarm Audio Arbiter — prevents Cardiac Monitor & Dräger Ventilator alarms from
 * cacophonously overlapping, mutes cardiac alarms in standalone ventilator mode, and
 * mutes all alarms in mobile controller mode.
 */
export function arbitrateAlarmAudio(params: {
  viewMode: 'studio' | 'monitor' | 'ventilator' | 'dual_icu' | 'controller';
  cardiacSeverity: 'none' | 'medium' | 'high';
  ventSeverity: VentAlarmSeverity;
  cardiacMuted: boolean;
  ventAudioPaused: boolean;
  ventEnabled: boolean;
}): {
  playCardiac: 'none' | 'medium' | 'high';
  playVent: VentAlarmSeverity;
} {
  if (params.viewMode === 'controller') {
    return { playCardiac: 'none', playVent: 'none' };
  }
  if (params.viewMode === 'ventilator') {
    return {
      playCardiac: 'none',
      playVent: params.ventAudioPaused ? 'none' : params.ventSeverity,
    };
  }
  if (params.viewMode === 'monitor' || params.viewMode === 'studio') {
    return {
      playCardiac: params.cardiacMuted ? 'none' : params.cardiacSeverity,
      playVent: 'none',
    };
  }

  // Dual ICU Station: arbitrate cleanly so only the highest priority alarm plays at once
  const effCardiac = params.cardiacMuted ? 'none' : params.cardiacSeverity;
  const effVent = params.ventAudioPaused || !params.ventEnabled ? 'none' : params.ventSeverity;
  const rank: Record<VentAlarmSeverity, number> = { none: 0, low: 1, medium: 2, high: 3 };

  if (rank[effVent] > rank[effCardiac]) {
    return { playCardiac: 'none', playVent: effVent };
  }
  if (rank[effCardiac] > 0) {
    return { playCardiac: effCardiac, playVent: 'none' };
  }
  return { playCardiac: 'none', playVent: effVent };
}
