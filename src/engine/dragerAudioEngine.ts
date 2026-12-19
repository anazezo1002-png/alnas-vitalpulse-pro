/**
 * Authentic Dräger Evita V800 / Babylog VN800 / Savina 300 Web Audio Synthesizer:
 * - Single shared AudioContext via clinicalAudio (with async resume wakeup so NO alarm ever drops!)
 * - Warm Pink-Filtered Dual-Stage Pneumatic Airflow Graph normalized to patient profile peak flow
 *   (Adult / Pediatric / Infant Babylog all clearly audible and natural, zero harsh TV static!):
 *   * Soft mechanical inspiratory proportional-valve click on breath onset
 *   * Warm low-mid inspiratory airflow column + gentle lower-pitched expiratory PEEP-valve sigh
 *   * Pressurized inspiratory cuff-leak whistle/hiss (circuit_leak)
 *   * Continuous open-hose free-flow rush on Circuit Disconnect
 *   * True Web Audio hardware LFO Babylog PC-HFO piston hum (5-15 Hz, zero JS-throttle aliasing!)
 * - Authentic IEC 60601-1-8 Annex F 4-Harmonic Ventilation Alarms with true sustain plateaus
 *   (High: C5-A4-F4 — A4-F4, Medium: C5-A4-F4, Low: E4-C4)
 * - Tactile Dräger Rotary Wheel detent click & push-to-confirm chime
 * - Respects independent AudioMixer channels (ventBreath, ventAlarms, ventClicks)
 */
import type { PatientProfileId, VentPathology } from '../types/monitor';
import { clinicalAudio, createPinkNoiseBuffer } from './audioEngine';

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

  // Persistent zero-allocation pink pneumatic airflow graph
  private pneumaticRunning = false;
  private pinkSource: AudioBufferSourceNode | null = null;
  private bodyFilter: BiquadFilterNode | null = null;
  private bodyGain: GainNode | null = null;
  private hissFilter: BiquadFilterNode | null = null;
  private hissGain: GainNode | null = null;

  // Dedicated true hardware LFO Babylog PC-HFO piston oscillator (zero JS aliasing!)
  private hfoCarrier: OscillatorNode | null = null;
  private hfoLfo: OscillatorNode | null = null;
  private hfoLfoDepth: GainNode | null = null;
  private hfoGain: GainNode | null = null;

  private lastModTs = 0;
  private wasInspiring = false;

  constructor() {
    // Automatically wake any pending Dräger alarms once AudioContext finishes async resume()!
    clinicalAudio.onContextReady(() => {
      if (
        this.activeSeverity !== 'none' &&
        !this.activePausedOrMuted &&
        clinicalAudio.isEnabled() &&
        clinicalAudio.getMixer().ventAlarms
      ) {
        this.restartVentAlarmLoopInternal();
      }
    });

    // React live when user toggles Dräger channels in the Audio Mixer!
    clinicalAudio.subscribeMixer((m) => {
      if (!m.ventBreath) {
        this.silencePneumatic();
      }
      if (!m.ventAlarms) {
        this.stopVentAlarmLoop(false);
      } else if (
        this.activeSeverity !== 'none' &&
        !this.activePausedOrMuted &&
        clinicalAudio.isEnabled()
      ) {
        this.restartVentAlarmLoopInternal();
      }
    });
  }

  /** Initializes one persistent pink-noise dual-band pneumatic + HFO diaphragm graph (0 GC at 60fps). */
  private ensurePneumaticGraph(ctx: AudioContext): boolean {
    if (this.pneumaticRunning && this.bodyFilter && this.bodyGain && this.hissFilter && this.hissGain) {
      return true;
    }
    try {
      const pinkBuf = createPinkNoiseBuffer(ctx, 2.5);
      const src = ctx.createBufferSource();
      src.buffer = pinkBuf;
      src.loop = true;

      // Band 1: Warm pneumatic turbine & expiratory PEEP-valve air body
      const bodyFilter = ctx.createBiquadFilter();
      bodyFilter.type = 'bandpass';
      bodyFilter.frequency.setValueAtTime(360, ctx.currentTime);
      bodyFilter.Q.setValueAtTime(1.15, ctx.currentTime);

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.0001, ctx.currentTime);

      // Band 2: Pressurized high-frequency valve shimmer / cuff leak whistle / disconnect rush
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

      // Dedicated hardware LFO Babylog PC-HFO pneumatic membrane hum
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
      this.hfoGain = hfoGain;
      this.pneumaticRunning = true;
      return true;
    } catch {
      return false;
    }
  }

  /** Soft Dräger inspiratory proportional-valve click at breath initiation. */
  private playValveOnsetClick(ctx: AudioContext, master: number): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(150, now + 0.016);
    gain.gain.setValueAtTime(0.045 * master, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  /** Modulates authentic Dräger Evita / Babylog pneumatic acoustics (~28 Hz, 0 GC allocations). */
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
    if (!opts.active || !clinicalAudio.isEnabled() || !mixer.ventBreath) {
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

    // 1. Babylog VN800 High-Frequency Oscillation (PC-HFO) — smooth true hardware LFO thrum!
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

    // 2. Circuit Disconnection -> unmistakable continuous open-hose free-flow rushing air!
    if (opts.pathology === 'disconnect') {
      this.bodyFilter.frequency.setTargetAtTime(520, now, 0.05);
      this.bodyGain.gain.setTargetAtTime(0.095 * master, now, 0.05);
      this.hissFilter.frequency.setTargetAtTime(1450, now, 0.05);
      this.hissFilter.Q.setTargetAtTime(1.4, now, 0.05);
      this.hissGain.gain.setTargetAtTime(0.08 * master, now, 0.05);
      this.wasInspiring = false;
      return;
    }

    // 3. Profile-normalized pneumatic breath (Adult 55 L/m, Pediatric 26 L/m, Infant Babylog 10 L/m)
    const refPeakFlow = opts.profile === 'infant' ? 10 : opts.profile === 'pediatric' ? 26 : 55;
    const absFlow = Math.abs(flowLpm);
    const norm = Math.min(1, absFlow / refPeakFlow);
    const isInsp = flowLpm > refPeakFlow * 0.05;
    const isExp = flowLpm < -refPeakFlow * 0.04;

    // Trigger subtle inspiratory valve onset click when starting each new breath
    if (isInsp && !this.wasInspiring) {
      this.playValveOnsetClick(ctx, master);
    }
    this.wasInspiring = isInsp;

    if (!isInsp && !isExp) {
      // End-expiratory / Insp-Hold quiet pause (total pneumatic silence!)
      this.bodyGain.gain.setTargetAtTime(0.0001, now, 0.055);
      this.hissGain.gain.setTargetAtTime(0.0001, now, 0.055);
      return;
    }

    const hasLeak = (opts.leakPercent || 0) >= 20 || opts.pathology === 'circuit_leak';
    const hasSecretions = opts.pathology === 'secretions';
    const rattleMod = hasSecretions && isExp ? 0.72 + 0.38 * Math.sin(now * 2 * Math.PI * 14) : 1.0;

    if (isInsp) {
      // Warm pressurized inspiratory turbine/valve whoosh
      const bodyFreq = opts.profile === 'infant' ? 420 + norm * 240 : 280 + norm * 260;
      this.bodyFilter.frequency.setTargetAtTime(bodyFreq, now, 0.04);
      this.bodyFilter.Q.setTargetAtTime(1.2, now, 0.04);
      this.bodyGain.gain.setTargetAtTime((0.032 + norm * 0.145) * master, now, 0.04);

      // Subtle high air rush (or distinct pressurized cuff-leak hiss during positive pressure!)
      this.hissFilter.frequency.setTargetAtTime(hasLeak ? 2350 : 1050 + norm * 350, now, 0.04);
      this.hissFilter.Q.setTargetAtTime(hasLeak ? 3.4 : 1.8, now, 0.04);
      this.hissGain.gain.setTargetAtTime(
        (hasLeak ? 0.04 + norm * 0.11 : 0.008 + norm * 0.028) * master,
        now,
        0.04
      );
    } else {
      // Gentle lower-pitched passive expiratory PEEP-valve sigh tapering smoothly with flow
      const expFreq = opts.profile === 'infant' ? 240 + norm * 140 : 175 + norm * 135;
      this.bodyFilter.frequency.setTargetAtTime(expFreq, now, 0.045);
      this.bodyFilter.Q.setTargetAtTime(0.95, now, 0.045);
      this.bodyGain.gain.setTargetAtTime((0.018 + norm * 0.095) * rattleMod * master, now, 0.045);
      this.hissGain.gain.setTargetAtTime(0.0001, now, 0.05);
    }
  }

  public silencePneumatic(): void {
    const ctx = clinicalAudio.getSharedContext();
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
    [this.bodyFilter, this.bodyGain, this.hissFilter, this.hissGain, this.hfoLfoDepth, this.hfoGain].forEach(
      (node) => {
        if (node) {
          try {
            node.disconnect();
          } catch {
            // Ignore
          }
        }
      }
    );
    this.pinkSource = null;
    this.bodyFilter = null;
    this.bodyGain = null;
    this.hissFilter = null;
    this.hissGain = null;
    this.hfoCarrier = null;
    this.hfoLfo = null;
    this.hfoLfoDepth = null;
    this.hfoGain = null;
    this.pneumaticRunning = false;
    this.wasInspiring = false;
  }

  /** Plays IEC 60601-1-8 Annex F 4-harmonic Dräger Ventilation alarm loop with proper sustain plateaus. */
  public syncVentAlarmLoop(severity: VentAlarmSeverity, pausedOrMuted: boolean): void {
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
        !clinicalAudio.getMixer().ventAlarms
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

      // 4 prominent harmonic peaks (1x, 2x, 3x, 4x) per IEC 60601-1-8 Annex F with flat sustain plateau
      const harmonicWeights = [1.0, 0.48, 0.24, 0.12];
      const bursts = severity === 'high' ? [0, 0.92] : [0]; // IEC High Priority = 5+5 pulse double burst!

      for (const burstOffset of bursts) {
        for (const note of melody) {
          const t0 = now + burstOffset + note.t;
          const sustainEnd = Math.max(t0 + 0.018, t0 + note.d - 0.016);

          harmonicWeights.forEach((weight, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(note.f * (idx + 1), t0);
            const peak = Math.max(0.0002, baseVol * weight * 0.48);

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
    if (!clinicalAudio.isEnabled() || !clinicalAudio.getMixer().ventClicks) return;
    const ctx = clinicalAudio.getSharedContext();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(820, now + 0.014);
    gain.gain.setValueAtTime(0.065 * clinicalAudio.getMasterVolume(), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.02);
  }

  /** Clean Dräger push-to-confirm tone when locking a therapy parameter. */
  public playConfirmChime(): void {
    if (!clinicalAudio.isEnabled() || !clinicalAudio.getMixer().ventClicks) return;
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
      gain.gain.linearRampToValueAtTime(0.105 * clinicalAudio.getMasterVolume(), t + 0.008);
      gain.gain.setValueAtTime(0.095 * clinicalAudio.getMasterVolume(), t + 0.048);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.078);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.09);
    });
  }

  /** Stop all Dräger sounds cleanly on unmount or audio toggle off. */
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

  // Dual ICU Station OR Ventilator Modal open: arbitrate cleanly so only highest priority alarm plays!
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
