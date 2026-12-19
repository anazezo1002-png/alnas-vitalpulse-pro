/**
 * Clinical Web Audio Synthesizer & Independent Per-Channel Audio Mixer (Zero External Assets):
 * - Race-free async AudioContext unlock (single in-flight resume guard, zero resume storms!)
 * - Non-creating peekSharedContext() so muted renderers never trigger autoplay violations
 * - Zero-volume safe envelopes (never passes 0 into exponentialRampToValueAtTime)
 * - Independent per-channel mute controls + idempotent alarm/CPR loops
 * - Authentic Philips IntelliVue SpO2-pitched QRS beep, IEC 60601-1-8 Cardiovascular alarms,
 *   Defibrillator charge/ready/shock, AHA 110 BPM CPR metronome, and Pink-noise Auscultation
 */
import type { HeartSoundId, LungSoundId } from '../types/monitor';

export interface AudioMixerSettings {
  masterVolume: number;          // 0..1
  qrsBeep: boolean;              // HR / SpO2 pulse beep
  autoMuteQrsDuringCpr: boolean; // Automatically mute HR beep when CPR metronome is active
  cardiacAlarms: boolean;        // Cardiac Monitor IEC alarms
  cprMetronome: boolean;         // AHA 110 BPM CPR compression metronome
  defibAndNibp: boolean;         // Defib Charge/Ready/Shock, Pacer tick, NIBP cuff
  ventBreath: boolean;           // Dräger M.V. pneumatic airflow, HFO hum, leak/disconnect hiss
  ventAlarms: boolean;           // Dräger M.V. IEC 60601-1-8 Ventilation alarms
  ventClicks: boolean;           // Dräger rotary knob detent & confirm chime
  auscultation: boolean;         // Heart & Lung stethoscope auscultation
}

export const DEFAULT_AUDIO_MIXER: AudioMixerSettings = {
  masterVolume: 0.65,
  qrsBeep: true,
  autoMuteQrsDuringCpr: true,
  cardiacAlarms: true,
  cprMetronome: true,
  defibAndNibp: true,
  ventBreath: true,
  ventAlarms: true,
  ventClicks: true,
  auscultation: true,
};

// IEC 60601-1-8 Annex F Cardiovascular alarm melody frequencies (distinct ascending triad vs Ventilation descending!)
export const IEC_CARDIAC_FREQS = {
  C5: 523.25,
  E5: 659.25,
  G5: 783.99,
  C6: 1046.5,
} as const;

const MIN_EXP_GAIN = 0.0002;

/** Generate smooth 1/f Pink Noise (Voss-McCartney approximation) for natural breathing & murmurs. */
export function createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const len = Math.max(256, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const out = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  return buf;
}

class ClinicalAudioEngine {
  private ctx: AudioContext | null = null;
  private resumePending = false;
  private enabled = false;
  private mixer: AudioMixerSettings = { ...DEFAULT_AUDIO_MIXER };
  private mixerListeners = new Set<(m: AudioMixerSettings) => void>();
  private readyListeners = new Set<() => void>();

  private alarmTimer: number | null = null;
  private activeAlarmSeverity: 'none' | 'medium' | 'high' = 'none';
  private activeAlarmMuted = false;

  private metronomeTimer: number | null = null;
  private cprWanted = false;
  private cprBeatCount = 0;

  private defibReadyTimer: number | null = null;
  private activeAuscultationStop: (() => void) | null = null;
  private auscultationToken = 0;

  /** Returns existing AudioContext WITHOUT instantiating or resuming (safe when muted). */
  public peekSharedContext(): AudioContext | null {
    return this.ctx;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended' && !this.resumePending) {
      this.resumePending = true;
      void this.ctx
        .resume()
        .then(() => {
          this.onContextResumed();
        })
        .catch(() => {
          // Ignore browser autoplay block until user gesture
        })
        .finally(() => {
          this.resumePending = false;
        });
    }
    return this.ctx;
  }

  /** Run a short explicit UI test sound once AudioContext finishes resuming (within 1.5s). */
  public runWhenUnlocked(fn: (ctx: AudioContext) => void): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'running') {
      fn(ctx);
      return;
    }
    const startedAt = performance.now();
    void ctx
      .resume()
      .then(() => {
        if (performance.now() - startedAt <= 1500 && ctx.state === 'running') {
          fn(ctx);
        }
      })
      .catch(() => {});
  }

  private onContextResumed(): void {
    if (this.enabled) {
      if (
        this.activeAlarmSeverity !== 'none' &&
        !this.activeAlarmMuted &&
        this.mixer.cardiacAlarms &&
        this.alarmTimer === null
      ) {
        this.restartAlarmLoopInternal();
      }
      if (this.cprWanted && this.mixer.cprMetronome && this.metronomeTimer === null) {
        this.startCprMetronomeInternal();
      }
    }
    this.readyListeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber error
      }
    });
  }

  public onContextReady(listener: () => void): () => void {
    this.readyListeners.add(listener);
    return () => this.readyListeners.delete(listener);
  }

  public getSharedContext(): AudioContext | null {
    return this.ensureContext();
  }

  public getMasterVolume(): number {
    return this.mixer.masterVolume;
  }

  public getMixer(): AudioMixerSettings {
    return { ...this.mixer };
  }

  public subscribeMixer(listener: (m: AudioMixerSettings) => void): () => void {
    this.mixerListeners.add(listener);
    return () => this.mixerListeners.delete(listener);
  }

  public updateMixer(patch: Partial<AudioMixerSettings>): void {
    const prev = this.mixer;
    const next: AudioMixerSettings = {
      ...prev,
      ...patch,
      masterVolume:
        patch.masterVolume !== undefined
          ? Math.max(0, Math.min(1, patch.masterVolume))
          : prev.masterVolume,
    };
    this.mixer = next;

    // Only start/stop loops on actual channel transitions (never restart alarms on volume slider drag!)
    if (!next.cardiacAlarms) {
      this.stopAlarmLoop(false);
    } else if (
      (!prev.cardiacAlarms || this.alarmTimer === null) &&
      this.enabled &&
      this.activeAlarmSeverity !== 'none' &&
      !this.activeAlarmMuted
    ) {
      this.restartAlarmLoopInternal();
    }

    if (!next.cprMetronome) {
      this.stopCprMetronome(false);
    } else if ((!prev.cprMetronome || this.metronomeTimer === null) && this.enabled && this.cprWanted) {
      this.startCprMetronomeInternal();
    }

    if (!next.defibAndNibp) {
      this.stopDefibReadyTone();
    }

    if (!next.auscultation) {
      this.stopAuscultation();
    }

    const snap = { ...this.mixer };
    this.mixerListeners.forEach((fn) => fn(snap));
  }

  public activate(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    this.enabled = true;
    return true;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isRunning(): boolean {
    return this.enabled && this.ctx !== null && this.ctx.state === 'running';
  }

  public setEnabled(on: boolean): void {
    if (on) {
      this.activate();
      if (
        this.activeAlarmSeverity !== 'none' &&
        !this.activeAlarmMuted &&
        this.mixer.cardiacAlarms &&
        this.alarmTimer === null
      ) {
        this.restartAlarmLoopInternal();
      }
      if (this.cprWanted && this.mixer.cprMetronome && this.metronomeTimer === null) {
        this.startCprMetronomeInternal();
      }
    } else {
      this.enabled = false;
      this.stopAlarmLoop(false);
      this.stopCprMetronome(false);
      this.stopDefibReadyTone();
      this.stopAuscultation();
    }
  }

  public setVolume(v: number): void {
    this.updateMixer({ masterVolume: v });
  }

  /** SpO2-pitched QRS pulse tone (Philips IntelliVue acoustic curve). */
  public playQrsBeep(spo2: number, hasPulsatileSpo2: boolean, cprActive = false): void {
    if (!this.enabled || !this.mixer.qrsBeep || this.mixer.masterVolume <= 0.001) return;
    if (cprActive && this.mixer.autoMuteQrsDuringCpr) return;

    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const freqHz = hasPulsatileSpo2
      ? 662 * Math.pow(0.985, 100 - Math.max(55, Math.min(100, spo2)))
      : 520;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, now);

    const vol = Math.max(MIN_EXP_GAIN, 0.20 * this.mixer.masterVolume);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.006);
    gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, vol * 0.92), now + 0.048);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  /** Explicit Speaker Test QRS beep (awaits resume so first click always sounds!). */
  public playTestQrsBeep(spo2 = 98): void {
    if (this.mixer.masterVolume <= 0.001) return;
    this.activate();
    this.runWhenUnlocked(() => {
      const prev = this.mixer.qrsBeep;
      if (!prev) this.updateMixer({ qrsBeep: true });
      this.playQrsBeep(spo2, true, false);
    });
  }

  /** Subtle crisp electrical tick when Transcutaneous Pacer emits a spike. */
  public playPacerTick(): void {
    if (!this.enabled || !this.mixer.defibAndNibp || this.mixer.masterVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1750, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.012);
    gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.055 * this.mixer.masterVolume), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.015);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.02);
  }

  /** Play IEC 60601-1-8 Cardiovascular alarm melody (idempotent when severity & mute unchanged). */
  public syncAlarmLoop(severity: 'none' | 'medium' | 'high', muted: boolean): void {
    const unchanged =
      this.activeAlarmSeverity === severity &&
      this.activeAlarmMuted === muted &&
      this.alarmTimer !== null;

    this.activeAlarmSeverity = severity;
    this.activeAlarmMuted = muted;

    if (!this.enabled || muted || severity === 'none' || !this.mixer.cardiacAlarms) {
      this.stopAlarmLoop(false);
      return;
    }
    if (unchanged) return;
    this.restartAlarmLoopInternal();
  }

  private restartAlarmLoopInternal(): void {
    this.stopAlarmLoop(false);
    const severity = this.activeAlarmSeverity;
    if (!this.enabled || this.activeAlarmMuted || severity === 'none' || !this.mixer.cardiacAlarms) return;

    const trigger = () => {
      if (!this.enabled || this.activeAlarmMuted || !this.mixer.cardiacAlarms) return;
      if (this.mixer.masterVolume <= 0.001) return;
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;

      const notes =
        severity === 'high'
          ? [
              { t: 0.0, f: IEC_CARDIAC_FREQS.C5, d: 0.11 },
              { t: 0.15, f: IEC_CARDIAC_FREQS.E5, d: 0.11 },
              { t: 0.30, f: IEC_CARDIAC_FREQS.G5, d: 0.11 },
              { t: 0.54, f: IEC_CARDIAC_FREQS.G5, d: 0.11 },
              { t: 0.69, f: IEC_CARDIAC_FREQS.C6, d: 0.14 },
            ]
          : [
              { t: 0.0, f: IEC_CARDIAC_FREQS.C5, d: 0.16 },
              { t: 0.24, f: IEC_CARDIAC_FREQS.E5, d: 0.16 },
              { t: 0.48, f: IEC_CARDIAC_FREQS.G5, d: 0.20 },
            ];

      const basePeak = (severity === 'high' ? 0.17 : 0.12) * this.mixer.masterVolume;

      for (const n of notes) {
        [1.0, 2.0].forEach((mult, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(n.f * mult, now + n.t);
          const peak = Math.max(MIN_EXP_GAIN, basePeak * (idx === 0 ? 1.0 : 0.32));
          const sustainEnd = Math.max(n.t + 0.02, n.t + n.d - 0.018);

          gain.gain.setValueAtTime(0.0001, now + n.t);
          gain.gain.linearRampToValueAtTime(peak, now + n.t + 0.010);
          gain.gain.setValueAtTime(peak, now + sustainEnd);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);

          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + n.t);
          osc.stop(now + n.t + n.d + 0.02);
        });
      }
    };

    trigger();
    this.alarmTimer = window.setInterval(trigger, severity === 'high' ? 2300 : 3800);
  }

  public stopAlarmLoop(resetState = true): void {
    if (this.alarmTimer !== null) {
      window.clearInterval(this.alarmTimer);
      this.alarmTimer = null;
    }
    if (resetState) {
      this.activeAlarmSeverity = 'none';
    }
  }

  /** Realistic Defibrillator capacitor rising whine (1.65s). */
  public playDefibCharge(): void {
    this.stopDefibReadyTone();
    if (!this.enabled || !this.mixer.defibAndNibp || this.mixer.masterVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const queuedAt = performance.now();

    const run = () => {
      if (!this.enabled || !this.mixer.defibAndNibp || this.mixer.masterVolume <= 0.001) return;
      if (performance.now() - queuedAt > 450) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(2350, now + 1.6);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3200, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(Math.max(MIN_EXP_GAIN, 0.12 * this.mixer.masterVolume), now + 0.08);
      gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.14 * this.mixer.masterVolume), now + 1.56);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.68);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1.72);
    };

    if (ctx.state === 'running') run();
    else void ctx.resume().then(run).catch(() => {});
  }

  /** Distinctive pulsing hospital "CHARGED / CLEAR PATIENT" ready tone until Shock or disarm. */
  public startDefibReadyTone(): void {
    if (this.defibReadyTimer !== null) return;
    if (!this.enabled || !this.mixer.defibAndNibp) return;
    const pulse = () => {
      if (!this.enabled || !this.mixer.defibAndNibp) {
        this.stopDefibReadyTone();
        return;
      }
      if (this.mixer.masterVolume <= 0.001) return;
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2150, now);
      const peak = Math.max(MIN_EXP_GAIN, 0.11 * this.mixer.masterVolume);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.008);
      gain.gain.setValueAtTime(peak, now + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    };
    pulse();
    this.defibReadyTimer = window.setInterval(pulse, 480);
  }

  public stopDefibReadyTone(): void {
    if (this.defibReadyTimer !== null) {
      window.clearInterval(this.defibReadyTimer);
      this.defibReadyTimer = null;
    }
  }

  /** Crisp Defib Shock discharge relay snap + low-end biphasic thump. */
  public playDefibShock(): void {
    this.stopDefibReadyTone();
    if (!this.enabled || !this.mixer.defibAndNibp || this.mixer.masterVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const queuedAt = performance.now();

    const run = () => {
      if (!this.enabled || !this.mixer.defibAndNibp || this.mixer.masterVolume <= 0.001) return;
      if (performance.now() - queuedAt > 450) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(195, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.16);
      gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.42 * this.mixer.masterVolume), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);

      const snap = ctx.createOscillator();
      const sGain = ctx.createGain();
      snap.type = 'square';
      snap.frequency.setValueAtTime(1400, now);
      sGain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.14 * this.mixer.masterVolume), now);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);
      snap.connect(sGain);
      sGain.connect(ctx.destination);
      snap.start(now);
      snap.stop(now + 0.025);
    };

    if (ctx.state === 'running') run();
    else void ctx.resume().then(run).catch(() => {});
  }

  /** NIBP pneumatic cuff inflation pump + end deflation release hiss. */
  public playNibpCycle(): void {
    if (!this.enabled || !this.mixer.defibAndNibp || this.mixer.masterVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const queuedAt = performance.now();

    const run = () => {
      if (!this.enabled || !this.mixer.defibAndNibp || this.mixer.masterVolume <= 0.001) return;
      if (performance.now() - queuedAt > 450) return;
      const now = ctx.currentTime;
      const buf = createPinkNoiseBuffer(ctx, 1.15);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const sec = i / ctx.sampleRate;
        const pumpEnv = sec < 0.85 ? 0.45 + 0.55 * Math.sin(sec * 2 * Math.PI * 7.5) : 0.7;
        data[i] *= pumpEnv;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(240, now);
      filter.frequency.setValueAtTime(920, now + 0.85);
      filter.Q.setValueAtTime(1.5, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.32 * this.mixer.masterVolume), now);
      gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.24 * this.mixer.masterVolume), now + 0.85);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.14);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
    };

    if (ctx.state === 'running') run();
    else void ctx.resume().then(run).catch(() => {});
  }

  /** AHA 110 BPM CPR compression metronome (idempotent). */
  public setCprMetronome(active: boolean): void {
    const unchanged = this.cprWanted === active && (!active || this.metronomeTimer !== null);
    this.cprWanted = active;
    if (!active || !this.enabled || !this.mixer.cprMetronome) {
      this.stopCprMetronome(false);
      return;
    }
    if (unchanged) return;
    this.ensureContext();
    this.startCprMetronomeInternal();
  }

  private startCprMetronomeInternal(): void {
    this.stopCprMetronome(false);
    if (!this.cprWanted || !this.enabled || !this.mixer.cprMetronome) return;
    this.cprBeatCount = 0;
    const intervalMs = Math.round(60000 / 110);

    const tick = () => {
      if (!this.enabled || !this.mixer.cprMetronome || !this.cprWanted) return;
      if (this.mixer.masterVolume <= 0.001) return;
      const ctx = this.ensureContext();
      if (!ctx || ctx.state !== 'running') return;

      const now = ctx.currentTime;
      const accent = this.cprBeatCount % 4 === 0;
      this.cprBeatCount += 1;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const fStart = accent ? 1120 : 880;
      osc.frequency.setValueAtTime(fStart, now);
      osc.frequency.exponentialRampToValueAtTime(fStart * 0.55, now + 0.032);

      const peak = Math.max(MIN_EXP_GAIN, (accent ? 0.24 : 0.17) * this.mixer.masterVolume);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.045);
    };

    tick();
    this.metronomeTimer = window.setInterval(tick, intervalMs);
  }

  public stopCprMetronome(clearWanted = true): void {
    if (this.metronomeTimer !== null) {
      window.clearInterval(this.metronomeTimer);
      this.metronomeTimer = null;
    }
    if (clearWanted) {
      this.cprWanted = false;
    }
  }

  /** Synthesize realistic stethoscope Heart & Lung auscultation previews (~5.5s, race-safe token). */
  public playAuscultation(
    mode: 'heart' | 'lung',
    heartSound: HeartSoundId,
    lungSound: LungSoundId,
    hr: number,
    rr: number,
    onDone?: () => void
  ): void {
    this.stopAuscultation();
    if (!this.mixer.auscultation || this.mixer.masterVolume <= 0.001) {
      onDone?.();
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      onDone?.();
      return;
    }
    const token = ++this.auscultationToken;

    const startPlayback = () => {
      if (token !== this.auscultationToken || !this.mixer.auscultation || this.mixer.masterVolume <= 0.001) {
        onDone?.();
        return;
      }
      const volScale = Math.max(0.15, this.mixer.masterVolume);

      if (mode === 'heart') {
        const bpm = Math.max(40, Math.min(180, hr || 75));
        const periodMs = Math.round(60000 / bpm);
        let count = 0;

        const beat = () => {
          if (token !== this.auscultationToken || count++ >= 7) {
            this.stopAuscultation();
            onDone?.();
            return;
          }
          const now = ctx.currentTime;
          const isMuffled = heartSound === 'muffled';
          const vol = (isMuffled ? 0.22 : 0.56) * volScale;

          this.playHeartThump(ctx, now, isMuffled ? 46 : 64, 0.095, vol);
          this.playHeartThump(ctx, now + 0.022, isMuffled ? 52 : 76, 0.065, vol * 0.55);

          if (heartSound === 'systolic_murmur') {
            this.playPinkFilteredNoise(ctx, now + 0.065, 0.19, 440, 1.35, 0.34 * volScale);
          }

          const s2Delay = Math.min(0.30, (periodMs / 1000) * 0.35);
          this.playHeartThump(ctx, now + s2Delay, isMuffled ? 62 : 96, 0.072, vol * 0.88);

          if (heartSound === 's3_gallop') {
            this.playHeartThump(ctx, now + s2Delay + 0.135, 48, 0.085, vol * 0.62);
          }
        };

        beat();
        const id = window.setInterval(beat, periodMs);
        this.activeAuscultationStop = () => {
          window.clearInterval(id);
          onDone?.();
        };
        return;
      }

      const breaths = Math.max(10, Math.min(32, rr || 16));
      const breathMs = Math.round(60000 / breaths);
      let count = 0;

      const breathe = () => {
        if (token !== this.auscultationToken || count++ >= 3) {
          this.stopAuscultation();
          onDone?.();
          return;
        }
        const now = ctx.currentTime;
        const inspDur = (breathMs / 1000) * 0.40;
        const expDur = (breathMs / 1000) * 0.50;

        if (lungSound === 'absent_right') {
          this.playPinkFilteredNoise(ctx, now, inspDur, 210, 0.9, 0.09 * volScale);
          return;
        }

        this.playPinkFilteredNoise(ctx, now, inspDur, 380, 0.85, 0.34 * volScale);
        this.playPinkFilteredNoise(ctx, now + inspDur, expDur, 260, 0.95, 0.21 * volScale);

        if (lungSound === 'wheezes') {
          [460, 595, 740].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            const t0 = now + inspDur + idx * 0.03;
            const dur = Math.max(0.25, expDur * 0.85);
            osc.frequency.setValueAtTime(freq, t0);
            osc.frequency.linearRampToValueAtTime(freq * 0.91, t0 + dur);
            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.linearRampToValueAtTime(Math.max(MIN_EXP_GAIN, 0.085 * volScale), t0 + dur * 0.25);
            gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, 0.075 * volScale), t0 + dur * 0.72);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t0);
            osc.stop(t0 + dur + 0.04);
          });
        } else if (lungSound === 'stridor') {
          const osc = ctx.createOscillator();
          const flt = ctx.createBiquadFilter();
          const gain = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(520, now);
          osc.frequency.linearRampToValueAtTime(590, now + inspDur * 0.7);
          flt.type = 'bandpass';
          flt.frequency.setValueAtTime(950, now);
          flt.Q.setValueAtTime(2.5, now);
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(Math.max(MIN_EXP_GAIN, 0.16 * volScale), now + inspDur * 0.18);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + inspDur);
          osc.connect(flt);
          flt.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + inspDur + 0.04);
        } else if (lungSound === 'crackles') {
          for (let k = 0; k < 14; k++) {
            const offset = inspDur * (0.28 + (k / 14) * 0.65) + (k % 3) * 0.012;
            this.playCracklePop(ctx, now + offset, 1600 + (k % 5) * 320, 0.28 * volScale);
          }
        }
      };

      breathe();
      const id = window.setInterval(breathe, breathMs);
      this.activeAuscultationStop = () => {
        window.clearInterval(id);
        onDone?.();
      };
    };

    if (ctx.state === 'running') {
      startPlayback();
    } else {
      void ctx
        .resume()
        .then(startPlayback)
        .catch(() => onDone?.());
    }
  }

  public stopAuscultation(): void {
    this.auscultationToken += 1;
    if (this.activeAuscultationStop) {
      const stop = this.activeAuscultationStop;
      this.activeAuscultationStop = null;
      stop();
    }
  }

  private playHeartThump(ctx: AudioContext, start: number, freq: number, dur: number, vol: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, freq * 0.52), start + dur);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(Math.max(MIN_EXP_GAIN, vol), start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  private playCracklePop(ctx: AudioContext, start: number, freq: number, vol: number): void {
    const len = Math.max(48, Math.floor(ctx.sampleRate * 0.006));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (len * 0.28));
      ch[i] = (Math.random() * 2 - 1) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'highpass';
    flt.frequency.setValueAtTime(freq, start);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, vol), start);
    src.connect(flt);
    flt.connect(gain);
    gain.connect(ctx.destination);
    src.start(start);
  }

  private playPinkFilteredNoise(
    ctx: AudioContext,
    start: number,
    dur: number,
    freq: number,
    q: number,
    vol: number
  ): void {
    const buf = createPinkNoiseBuffer(ctx, Math.max(0.08, dur));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(freq, start);
    flt.Q.setValueAtTime(q, start);
    const gain = ctx.createGain();
    const safeVol = Math.max(MIN_EXP_GAIN, vol);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(safeVol, start + dur * 0.28);
    gain.gain.setValueAtTime(Math.max(MIN_EXP_GAIN, safeVol * 0.85), start + dur * 0.65);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(flt);
    flt.connect(gain);
    gain.connect(ctx.destination);
    src.start(start);
  }
}

export const clinicalAudio = new ClinicalAudioEngine();
