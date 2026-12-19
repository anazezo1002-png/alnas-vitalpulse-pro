/**
 * Clinical Web Audio Synthesizer (Zero External Audio Asset Dependencies):
 * - SpO2-pitched QRS pulse beep (Philips IntelliVue acoustic curve)
 * - IEC 60601-1-8 High & Medium priority ICU alarm melodies
 * - Defibrillator capacitor charging whine + biphasic shock thump
 * - NIBP cuff inflation sound + 110 BPM CPR metronome
 * - Real-time Heart & Lung Auscultation sound generator
 */
import type { HeartSoundId, LungSoundId } from '../types/monitor';

class ClinicalAudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = false;
  private masterVolume = 0.55;
  private alarmTimer: number | null = null;
  private metronomeTimer: number | null = null;
  private activeAuscultationStop: (() => void) | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getSharedContext(): AudioContext | null {
    return this.ensureContext();
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public activate(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    this.enabled = true;
    return true;
  }

  public isEnabled(): boolean {
    return this.enabled && this.ctx !== null && this.ctx.state === 'running';
  }

  public setEnabled(on: boolean): void {
    if (on) {
      this.activate();
    } else {
      this.enabled = false;
      this.stopAlarmLoop();
      this.stopCprMetronome();
      this.stopAuscultation();
    }
  }

  public setVolume(v: number): void {
    this.masterVolume = Math.max(0, Math.min(1, v));
  }

  /** SpO2-pitched QRS beep: descends smoothly from ~662 Hz at 100% SpO2 to ~320 Hz at 60%. */
  public playQrsBeep(spo2: number, hasSpo2Sensor: boolean): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clampedSpo2 = hasSpo2Sensor ? Math.max(55, Math.min(100, spo2)) : 99;
    const freqHz = 662 * Math.pow(0.985, 100 - clampedSpo2);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, now);

    const vol = 0.24 * this.masterVolume;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  /** Play IEC 60601-1-8 alarm cadence (High = urgent 3+2 burst; Medium = gentle 3-note chime). */
  public syncAlarmLoop(severity: 'none' | 'medium' | 'high', muted: boolean): void {
    this.stopAlarmLoop();
    if (!this.enabled || muted || severity === 'none') return;

    const trigger = () => {
      if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const notes =
        severity === 'high'
          ? [
              { t: 0.0, f: 960, d: 0.11 },
              { t: 0.14, f: 960, d: 0.11 },
              { t: 0.28, f: 960, d: 0.11 },
              { t: 0.48, f: 960, d: 0.11 },
              { t: 0.62, f: 960, d: 0.11 },
            ]
          : [
              { t: 0.0, f: 660, d: 0.15 },
              { t: 0.22, f: 784, d: 0.15 },
              { t: 0.44, f: 660, d: 0.18 },
            ];

      for (const n of notes) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = severity === 'high' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(n.f, now + n.t);
        const peak = (severity === 'high' ? 0.22 : 0.14) * this.masterVolume;
        gain.gain.setValueAtTime(0.0001, now + n.t);
        gain.gain.linearRampToValueAtTime(peak, now + n.t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + n.t);
        osc.stop(now + n.t + n.d + 0.02);
      }
    };

    trigger();
    this.alarmTimer = window.setInterval(trigger, severity === 'high' ? 1900 : 3400);
  }

  public stopAlarmLoop(): void {
    if (this.alarmTimer !== null) {
      window.clearInterval(this.alarmTimer);
      this.alarmTimer = null;
    }
  }

  /** Realistic Defibrillator capacitor rising whine (1.8 seconds). */
  public playDefibCharge(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(2250, now + 1.65);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14 * this.masterVolume, now + 0.1);
    gain.gain.setValueAtTime(0.16 * this.masterVolume, now + 1.6);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 1.85);
  }

  /** Crisp Defib Shock discharge relay thump. */
  public playDefibShock(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.16);

    gain.gain.setValueAtTime(0.42 * this.masterVolume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  /** NIBP pneumatic cuff inflation subtle pump sound. */
  public playNibpCycle(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bufferSize = ctx.sampleRate * 0.9;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const pulse = 0.5 + 0.5 * Math.sin((i / ctx.sampleRate) * 24);
      data[i] = (Math.random() * 2 - 1) * 0.12 * pulse;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(240, now);
    filter.Q.setValueAtTime(1.8, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28 * this.masterVolume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
  }

  /** AHA 110 BPM CPR compression metronome. */
  public setCprMetronome(active: boolean): void {
    this.stopCprMetronome();
    if (!active || !this.enabled || !this.ensureContext()) return;
    const intervalMs = Math.round(60000 / 110);
    const tick = () => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1250, now);
      gain.gain.setValueAtTime(0.2 * this.masterVolume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    };
    tick();
    this.metronomeTimer = window.setInterval(tick, intervalMs);
  }

  public stopCprMetronome(): void {
    if (this.metronomeTimer !== null) {
      window.clearInterval(this.metronomeTimer);
      this.metronomeTimer = null;
    }
  }

  /** Synthesize realistic stethoscope Heart & Lung auscultation previews (5 seconds). */
  public playAuscultation(
    mode: 'heart' | 'lung',
    heartSound: HeartSoundId,
    lungSound: LungSoundId,
    hr: number,
    rr: number
  ): void {
    this.stopAuscultation();
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (mode === 'heart') {
      const bpm = Math.max(40, Math.min(180, hr || 75));
      const periodMs = Math.round(60000 / bpm);
      let count = 0;

      const beat = () => {
        if (count++ > 7) {
          this.stopAuscultation();
          return;
        }
        const now = ctx.currentTime;
        const vol = heartSound === 'muffled' ? 0.14 : 0.42;

        // S1 "Lub"
        this.playThump(ctx, now, 62, 0.09, vol);
        // Systolic murmur whoosh between S1 and S2
        if (heartSound === 'systolic_murmur') {
          this.playFilteredNoise(ctx, now + 0.06, 0.2, 420, 1.4, 0.22);
        }
        // S2 "Dub"
        this.playThump(ctx, now + 0.28, 88, 0.07, vol * 0.85);
        // S3 Gallop ("Ken-tuc-ky")
        if (heartSound === 's3_gallop') {
          this.playThump(ctx, now + 0.41, 50, 0.08, vol * 0.55);
        }
      };

      beat();
      const id = window.setInterval(beat, periodMs);
      this.activeAuscultationStop = () => window.clearInterval(id);
      return;
    }

    // Lung sounds
    const breaths = Math.max(10, Math.min(32, rr || 16));
    const breathMs = Math.round(60000 / breaths);
    let count = 0;
    const breathe = () => {
      if (count++ > 2) {
        this.stopAuscultation();
        return;
      }
      const now = ctx.currentTime;
      const inspDur = (breathMs / 1000) * 0.38;
      const expDur = (breathMs / 1000) * 0.52;

      if (lungSound === 'absent_right') {
        this.playFilteredNoise(ctx, now, inspDur, 180, 1.0, 0.03);
        return;
      }

      // Base vesicular inspiration & expiration
      this.playFilteredNoise(ctx, now, inspDur, 360, 0.9, 0.18);
      this.playFilteredNoise(ctx, now + inspDur, expDur, 280, 1.1, 0.11);

      if (lungSound === 'wheezes') {
        // High-pitched polyphonic musical expiratory wheezes
        [520, 680, 810].forEach((freq) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + inspDur);
          osc.frequency.linearRampToValueAtTime(freq * 0.92, now + inspDur + expDur);
          gain.gain.setValueAtTime(0.001, now + inspDur);
          gain.gain.linearRampToValueAtTime(0.09 * this.masterVolume, now + inspDur + 0.15);
          gain.gain.exponentialRampToValueAtTime(0.001, now + inspDur + expDur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + inspDur);
          osc.stop(now + inspDur + expDur + 0.05);
        });
      } else if (lungSound === 'stridor') {
        // Harsh high-pitched inspiratory stridor
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(640, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.14 * this.masterVolume, now + 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, now + inspDur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + inspDur + 0.04);
      } else if (lungSound === 'crackles') {
        // Fine/coarse inspiratory Velcro crackle pops
        for (let k = 0; k < 10; k++) {
          const offset = (k / 10) * inspDur * 0.85 + 0.08;
          this.playThump(ctx, now + offset, 950 + k * 70, 0.015, 0.22);
        }
      }
    };

    breathe();
    const id = window.setInterval(breathe, breathMs);
    this.activeAuscultationStop = () => window.clearInterval(id);
  }

  public stopAuscultation(): void {
    if (this.activeAuscultationStop) {
      this.activeAuscultationStop();
      this.activeAuscultationStop = null;
    }
  }

  private playThump(ctx: AudioContext, start: number, freq: number, dur: number, vol: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, freq * 0.55), start + dur);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(vol * this.masterVolume, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  private playFilteredNoise(
    ctx: AudioContext,
    start: number,
    dur: number,
    freq: number,
    q: number,
    vol: number
  ): void {
    const len = Math.max(100, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(freq, start);
    flt.Q.setValueAtTime(q, start);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(vol * this.masterVolume, start + dur * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    src.connect(flt);
    flt.connect(gain);
    gain.connect(ctx.destination);
    src.start(start);
  }
}

export const clinicalAudio = new ClinicalAudioEngine();
