/**
 * Authentic Dräger Evita V800 / Babylog VN800 / Savina 300 Web Audio Synthesizer:
 * - Zero autoplay violations (uses peekSharedContext() when silencing)
 * - Warm Pink-Filtered Dual-Stage Pneumatic Airflow Graph normalized to patient profile peak flow
 * - True Web Audio hardware LFO Babylog PC-HFO piston hum (all nodes cleanly disconnected on stop)
 * - Authentic IEC 60601-1-8 Annex F 4-Harmonic Ventilation Alarms (idempotent, zero volume-drag stutter)
 * - Tactile Dräger Rotary Wheel detent click & push-to-confirm chime
 */
import type { PatientProfileId, VentPathology } from '../types/monitor';
import { clinicalAudio, createPinkNoiseBuffer } from './audioEngine';

export type VentAlarmSeverity = 'none' | 'low' | 'medium' | 'high';

const MIN_EXP_GAIN = 0.0002;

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
      { t: 0.0, f: IEC_VENT_FREQS.C5, d: 0.095 },
      { t: 0.13, f: IEC_VENT_FREQS.A4, d: 0.095 },
      { t: 0.26, f: IEC_VENT_FREQS.F4, d: 0.095 },
      { t: 0.49, f: IEC_VENT_FREQS.A4, d: 0.095 },
      { t: 0.62, f: IEC_VENT_FREQS.F4, d: 0.115 },
    ];
  }
  if (severity === 'medium') {
    return [
      { t: 0.0, f: IEC_VENT_FREQS.C5, d: 0.16 },
      { t: 0.22, f: IEC_VENT_FREQS.A4, d: 0.16 },
      { t: 0.44, f: IEC_VENT_FREQS.F4, d: 0.20 },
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
  private activePausedOrMuted = false;

  private pneumaticRunning = false;
  private pinkSource: AudioBufferSourceNode | null = null;
  private bodyFilter: BiquadFilterNode | null = null;
  private bodyGain: GainNode | null = null;
  private hissFilter: BiquadFilterNode | null = null;
  private hissGain: GainNode | null = null;

  private hfoCarrier: OscillatorNode | null = null;
  private hfoLfo: OscillatorNode | null = null;
  private hfoLfoDepth: GainNode | null = null;
  private hfoFilter: BiquadFilterNode | null = null;
  private hfoGain: GainNode | null = null;

  private lastModTs = 0;
  private wasInspiring = false;

  constructor() {
    clinicalAudio.onContextReady(() => {
      if (
        this.alarmTimer === null &&
        this.activeSeverity !== 'none' &&
        !this.activePausedOrMuted &&
        clinicalAudio.isEnabled() &&
        clinicalAudio.getMixer().ventAlarms
      ) {
        this.restartVentAlarmLoopInternal();
      }
    });

    clinicalAudio.subscribeMixer((m) => {
      if (!m.ventBreath || m.masterVolume <= 0.001) {
        this.silencePneumatic();
      }
      if (!m.ventAlarms) {
        this.stopVentAlarmLoop(false);
      } else if (
        this.alarmTimer === null &&
        this.activeSeverity !== 'none' &&
        !this.activePausedOrMuted &&
        clinicalAudio.isEnabled()
      ) {
        this.restartVentAlarmLoopInternal();
      }
    });
  }

  private ensurePneumaticGraph(ctx: AudioContext): boolean {
    if (this.pneumaticRunning && this.bodyFilter && this.bodyGain && this.hissFilter && this.hissGain) {
      return true;
    }
    try {
      const pinkBuf = createPinkNoiseBuffer(ctx, 2.5);
      const src = ctx.createBufferSource();
      src.buffer = pinkBuf;
      src.loop = true;

      const bodyFilter = ctx.createBiquadFilter();
      bodyFilter.type = 'bandpass';
      bodyFilter.frequency.setValueAtTime(360, ctx.currentTime);
      bodyFilter.Q.setValueAtTime(1.15, ctx.currentTime);

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.0001, ctx.currentTime);

      const hissFilter = ctx.createBiquadFilter();
      hissFilter.type = 'bandpass';
      hissFilter.frequency.setValueAtTime(1600, ctx.currentTime);
      hissFilter.Q.setValueAtTime(2.4, ctx.currentTime);

      const hissGain = ctx.createGain();
      hissGain.gain.setValueAtTime(0.0001, ctx.currentTime);

      src.connect(bodyFilter);
      bodyFilter.connect(bodyGain);
      bodyGain.connect(ctx.destination);

      src.connect(hissFilter);
      hissFilter.connect(hissGain);
      hissGain.connect(ctx.destination);
      src.start();

      const hfoCarrier = ctx.createOscillator();
      hfoCarrier.type = 'triangle';
      hfoCarrier.frequency.setValueAtTime(74, ctx.currentTime);

      const hfoLfo = ctx.createOscillator();
      hfoLfo.type = 'sine';
      hfoLfo.frequency.setValueAtTime(10, ctx.currentTime);

      const hfoLfoDepth = ctx.createGain();
      hfoLfoDepth.gain.setValueAtTime(22, ctx.currentTime);

      const hfoFilter = ctx.createBiquadFilter();
      hfoFilter.type = 'lowpass';
      hfoFilter.frequency.setValueAtTime(210, ctx.currentTime);

      const hfoGain = ctx.createGain();
      hfoGain.gain.setValueAtTime(0.0001, ctx.currentTime);

      hfoLfo.connect(hfoLfoDepth);
      hfoLfoDepth.connect(hfoCarrier.frequency);
      hfoCarrier.connect(hfoFilter);
      hfoFilter.connect(hfoGain);
      hfoGain.connect(ctx.destination);

      hfoCarrier.start();
      hfoLfo.start();

      this.pinkSource = src;
      this.bodyFilter = bodyFilter;
      this.bodyGain = bodyGain;
      this.hissFilter = hissFilter;
      this.hissGain = hissGain;
      this.hfoCarrier = hfoCarrier;
      this.hfoLfo = hfoLfo;
      this.hfoLfoDepth = hfoLfoDepth;
      this.hfoFilter = hfoFilter;
      this.hfoGain = hfoGain;
      this.pneumaticRunning = true;
      return true;
    } catch {
      return false;
    }
  }

  private playValveOnsetClick(ctx: AudioContext, master: number): void {
    if (master <= 0.001) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(150, now + 0.016);
    gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.045 * master), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  public updatePneumaticFlow(
    flowLpm: number,
    opts: {
      active: boolean;
      profile?: PatientProfileId;
      pathology?: VentPathology;
      isHfo?: boolean;
      hfoFreqHz?: number;
      leakPercent?: number;
    }
  ): void {
    const mixer = clinicalAudio.getMixer();
    if (!opts.active || !clinicalAudio.isEnabled() || !mixer.ventBreath || mixer.masterVolume <= 0.001) {
      this.silencePneumatic();
      this.wasInspiring = false;
      return;
    }
    const nowMs = performance.now();
    if (nowMs - this.lastModTs < 34) return;
    this.lastModTs = nowMs;

    const ctx = clinicalAudio.getSharedContext();
    if (!ctx || ctx.state !== 'running') return;
    if (!this.ensurePneumaticGraph(ctx) || !this.bodyFilter || !this.bodyGain || !this.hissFilter || !this.hissGain) {
      return;
    }

    const now = ctx.currentTime;
    const master = mixer.masterVolume;

    if (opts.isHfo && opts.pathology !== 'disconnect') {
      const freqHz = Math.max(5, Math.min(15, opts.hfoFreqHz || 10));
      if (this.hfoLfo && this.hfoGain) {
        this.hfoLfo.frequency.setTargetAtTime(freqHz, now, 0.03);
        this.hfoGain.gain.setTargetAtTime(0.085 * master, now, 0.05);
      }
      this.bodyFilter.frequency.setTargetAtTime(290, now, 0.04);
      this.bodyGain.gain.setTargetAtTime(0.042 * master, now, 0.05);
      this.hissGain.gain.setTargetAtTime(0.0001, now, 0.04);
      this.wasInspiring = false;
      return;
    } else if (this.hfoGain) {
      this.hfoGain.gain.setTargetAtTime(0.0001, now, 0.04);
    }

    if (opts.pathology === 'disconnect') {
      this.bodyFilter.frequency.setTargetAtTime(520, now, 0.05);
      this.bodyGain.gain.setTargetAtTime(0.095 * master, now, 0.05);
      this.hissFilter.frequency.setTargetAtTime(1450, now, 0.05);
      this.hissFilter.Q.setTargetAtTime(1.4, now, 0.05);
      this.hissGain.gain.setTargetAtTime(0.08 * master, now, 0.05);
      this.wasInspiring = false;
      return;
    }

    const refPeakFlow = opts.profile === 'infant' ? 10 : opts.profile === 'pediatric' ? 26 : 55;
    const absFlow = Math.abs(flowLpm);
    const norm = Math.min(1, absFlow / refPeakFlow);
    const isInsp = flowLpm > refPeakFlow * 0.05;
    const isExp = flowLpm < -refPeakFlow * 0.04;

    if (isInsp && !this.wasInspiring) {
      this.playValveOnsetClick(ctx, master);
    }
    this.wasInspiring = isInsp;

    if (!isInsp && !isExp) {
      this.bodyGain.gain.setTargetAtTime(0.0001, now, 0.055);
      this.hissGain.gain.setTargetAtTime(0.0001, now, 0.055);
      return;
    }

    const hasLeak = (opts.leakPercent || 0) >= 20 || opts.pathology === 'circuit_leak';
    const hasSecretions = opts.pathology === 'secretions';
    const rattleMod = hasSecretions && isExp ? 0.72 + 0.38 * Math.sin(now * 2 * Math.PI * 14) : 1.0;

    if (isInsp) {
      const bodyFreq = opts.profile === 'infant' ? 420 + norm * 240 : 280 + norm * 260;
      this.bodyFilter.frequency.setTargetAtTime(bodyFreq, now, 0.04);
      this.bodyFilter.Q.setTargetAtTime(1.2, now, 0.04);
      this.bodyGain.gain.setTargetAtTime((0.032 + norm * 0.145) * master, now, 0.04);

      this.hissFilter.frequency.setTargetAtTime(hasLeak ? 2350 : 1050 + norm * 350, now, 0.04);
      this.hissFilter.Q.setTargetAtTime(hasLeak ? 3.4 : 1.8, now, 0.04);
      this.hissGain.gain.setTargetAtTime(
        (hasLeak ? 0.04 + norm * 0.11 : 0.008 + norm * 0.028) * master,
        now,
        0.04
      );
    } else {
      const expFreq = opts.profile === 'infant' ? 240 + norm * 140 : 175 + norm * 135;
      this.bodyFilter.frequency.setTargetAtTime(expFreq, now, 0.045);
      this.bodyFilter.Q.setTargetAtTime(0.95, now, 0.045);
      this.bodyGain.gain.setTargetAtTime((0.018 + norm * 0.095) * rattleMod * master, now, 0.045);
      this.hissGain.gain.setTargetAtTime(0.0001, now, 0.05);
    }
  }

  /** Silences pneumatic gains WITHOUT creating/resuming AudioContext (prevents autoplay storms!). */
  public silencePneumatic(): void {
    if (!this.pneumaticRunning) return;
    const ctx = clinicalAudio.peekSharedContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    try {
      this.bodyGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      this.hissGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      this.hfoGain?.gain.setTargetAtTime(0.0001, now, 0.04);
    } catch {
      // Ignore teardown
    }
  }

  public stopPneumatic(): void {
    [this.pinkSource, this.hfoCarrier, this.hfoLfo].forEach((node) => {
      if (node) {
        try {
          node.stop();
          node.disconnect();
        } catch {
          // Ignore
        }
      }
    });
    [
      this.bodyFilter,
      this.bodyGain,
      this.hissFilter,
      this.hissGain,
      this.hfoLfoDepth,
      this.hfoFilter,
      this.hfoGain,
    ].forEach((node) => {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // Ignore
        }
      }
    });
    this.pinkSource = null;
    this.bodyFilter = null;
    this.bodyGain = null;
    this.hissFilter = null;
    this.hissGain = null;
    this.hfoCarrier = null;
    this.hfoLfo = null;
    this.hfoLfoDepth = null;
    this.hfoFilter = null;
    this.hfoGain = null;
    this.pneumaticRunning = false;
    this.wasInspiring = false;
  }

  /** Plays IEC 60601-1-8 Annex F 4-harmonic Dräger Ventilation alarm loop (idempotent). */
  public syncVentAlarmLoop(severity: VentAlarmSeverity, pausedOrMuted: boolean): void {
    const unchanged =
      this.activeSeverity === severity &&
      this.activePausedOrMuted === pausedOrMuted &&
      this.alarmTimer !== null;

    this.activeSeverity = severity;
    this.activePausedOrMuted = pausedOrMuted;

    if (
      pausedOrMuted ||
      severity === 'none' ||
      !clinicalAudio.isEnabled() ||
      !clinicalAudio.getMixer().ventAlarms
    ) {
      this.stopVentAlarmLoop(false);
      return;
    }
    if (unchanged) return;
    this.restartVentAlarmLoopInternal();
  }

  private restartVentAlarmLoopInternal(): void {
    const severity = this.activeSeverity;
    if (
      this.activePausedOrMuted ||
      severity === 'none' ||
      !clinicalAudio.isEnabled() ||
      !clinicalAudio.getMixer().ventAlarms
    ) {
      this.stopVentAlarmLoop(false);
      return;
    }
    if (this.alarmTimer !== null) {
      window.clearInterval(this.alarmTimer);
      this.alarmTimer = null;
    }

    const trigger = () => {
      if (
        this.activePausedOrMuted ||
        !clinicalAudio.isEnabled() ||
        !clinicalAudio.getMixer().ventAlarms ||
        clinicalAudio.getMasterVolume() <= 0.001
      ) {
        return;
      }
      const ctx = clinicalAudio.getSharedContext();
      if (!ctx || ctx.state !== 'running') return;

      const now = ctx.currentTime;
      const melody = getIecVentMelody(severity);
      const baseVol =
        (severity === 'high' ? 0.19 : severity === 'medium' ? 0.13 : 0.085) *
        clinicalAudio.getMasterVolume();

      const harmonicWeights = [1.0, 0.48, 0.24, 0.12];
      const bursts = severity === 'high' ? [0, 0.92] : [0];

      for (const burstOffset of bursts) {
        for (const note of melody) {
          const t0 = now + burstOffset + note.t;
          const sustainEnd = Math.max(t0 + 0.018, t0 + note.d - 0.016);

          harmonicWeights.forEach((weight, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(note.f * (idx + 1), t0);
            const peak = Math.max(MIN_EXP_GAIN, baseVol * weight * 0.48);

            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.linearRampToValueAtTime(peak, t0 + 0.010);
            gain.gain.setValueAtTime(peak, sustainEnd);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + note.d);

            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t0);
            osc.stop(t0 + note.d + 0.02);
          });
        }
      }
    };

    trigger();
    const intervalMs = severity === 'high' ? 3800 : severity === 'medium' ? 4600 : 7200;
    this.alarmTimer = window.setInterval(trigger, intervalMs);
  }

  public stopVentAlarmLoop(resetState = true): void {
    if (this.alarmTimer !== null) {
      window.clearInterval(this.alarmTimer);
      this.alarmTimer = null;
    }
    if (resetState) {
      this.activeSeverity = 'none';
    }
  }

  /** Subtle mechanical detent tick when turning Dräger rotary wheel. */
  public playRotaryDetent(): void {
    const master = clinicalAudio.getMasterVolume();
    if (!clinicalAudio.isEnabled() || !clinicalAudio.getMixer().ventClicks || master <= 0.001) return;
    const ctx = clinicalAudio.getSharedContext();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(820, now + 0.014);
    gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.065 * master), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.02);
  }

  /** Clean Dräger push-to-confirm tone when locking a therapy parameter. */
  public playConfirmChime(): void {
    const master = clinicalAudio.getMasterVolume();
    if (!clinicalAudio.isEnabled() || !clinicalAudio.getMixer().ventClicks || master <= 0.001) return;
    const ctx = clinicalAudio.getSharedContext();
    if (!ctx || ctx.state !== 'running') return;
    this.playConfirmChimeOnCtx(ctx, master);
  }

  /** Explicit Speaker Test chime (awaits AudioContext unlock so first click always sounds). */
  public playTestConfirmChime(): void {
    const master = clinicalAudio.getMasterVolume();
    if (master <= 0.001) return;
    clinicalAudio.activate();
    if (!clinicalAudio.getMixer().ventClicks) {
      clinicalAudio.updateMixer({ ventClicks: true });
    }
    clinicalAudio.runWhenUnlocked((ctx) => {
      this.playConfirmChimeOnCtx(ctx, clinicalAudio.getMasterVolume());
    });
  }

  private playConfirmChimeOnCtx(ctx: AudioContext, master: number): void {
    const now = ctx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(Math.max(MIN_EXP_GAIN, 0.105 * master), t + 0.008);
      gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.095 * master), t + 0.048);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.078);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.09);
    });
  }

  public stopAll(): void {
    this.stopVentAlarmLoop(false);
    this.stopPneumatic();
  }
}

export const dragerAudio = new DragerAudioEngine();

/**
 * Unified Alarm Audio Arbiter — prevents Cardiac Monitor & Dräger Ventilator alarms from
 * cacophonously overlapping, supports Dräger modal audio when open, mutes cardiac alarms in
 * standalone ventilator mode, and mutes all alarms in mobile controller mode.
 */
export function arbitrateAlarmAudio(params: {
  viewMode: 'studio' | 'monitor' | 'ventilator' | 'dual_icu' | 'controller';
  cardiacSeverity: 'none' | 'medium' | 'high';
  ventSeverity: VentAlarmSeverity;
  cardiacMuted: boolean;
  ventAudioPaused: boolean;
  ventEnabled: boolean;
  ventModalOpen?: boolean;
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
  if ((params.viewMode === 'monitor' || params.viewMode === 'studio') && !params.ventModalOpen) {
    return {
      playCardiac: params.cardiacMuted ? 'none' : params.cardiacSeverity,
      playVent: 'none',
    };
  }

  const effCardiac = params.cardiacMuted ? 'none' : params.cardiacSeverity;
  const effVent = params.ventAudioPaused || (!params.ventEnabled && !params.ventModalOpen) ? 'none' : params.ventSeverity;
  const rank: Record<VentAlarmSeverity, number> = { none: 0, low: 1, medium: 2, high: 3 };

  if (rank[effVent] > rank[effCardiac]) {
    return { playCardiac: 'none', playVent: effVent };
  }
  if (rank[effCardiac] > 0) {
    return { playCardiac: effCardiac, playVent: 'none' };
  }
  return { playCardiac: 'none', playVent: effVent };
}
