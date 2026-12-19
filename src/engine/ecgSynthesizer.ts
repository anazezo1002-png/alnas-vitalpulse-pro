/**
 * Continuous-time Physiologically Exact ECG Waveform Synthesizer (0–450 BPM unrestricted).
 * Uses true-millisecond wave durations (preventing slow-HR stretching & AFib/Sinus-Pause distortion),
 * authentic 32-arrhythmia electrophysiology (true Wenckebach constant P-P, Mobitz II, CHB/JET AV
 * dissociation, WPW delta wave, smooth 300 bpm AFlutter sawtooth, Torsades 3D ribbon spindle,
 * J-point tombstone STEMI, un-inverted V1 Brugada Type-1, Wellens, Long QT, HyperK+ tented T/sine,
 * razor VVI/DDD pacing spikes), plus 12-Lead projection and artifacts.
 */
import type { PatientState, RhythmId, StemiTerritory } from '../types/monitor';
import { isTcpCapturing } from './clinicalHelpers';

export interface EcgStepResult {
  voltageMv: number;
  /** Simultaneous real-time lead voltages for Multi-Lead Monitor modes (II, V1, V5). */
  leads: {
    II: number;
    V1: number;
    V5: number;
  };
  rPeak: boolean;
  mechanicalBeat: boolean;
  syncMarker: boolean;
  pacerSpike: boolean;
  /** Beat-locked diagnostic metadata for accurate 12-Lead projection at any HR. */
  dtMs?: number;
  fastCompress?: number;
  beatDropped?: boolean;
  tcpCapturing?: boolean;
}

export interface Lead12Sample {
  I: number;
  II: number;
  III: number;
  aVR: number;
  aVL: number;
  aVF: number;
  V1: number;
  V2: number;
  V3: number;
  V4: number;
  V5: number;
  V6: number;
}

const LEAD_PROJECTION: Record<
  keyof Lead12Sample,
  { p: number; q: number; r: number; s: number; t: number }
> = {
  I: { p: 0.75, q: 0.6, r: 0.8, s: 0.5, t: 0.75 },
  II: { p: 1.0, q: 1.0, r: 1.0, s: 1.0, t: 1.0 },
  III: { p: 0.35, q: 0.8, r: 0.45, s: 0.8, t: 0.4 },
  aVR: { p: -0.9, q: -0.5, r: -0.95, s: -0.4, t: -0.85 },
  aVL: { p: 0.25, q: 0.7, r: 0.5, s: 0.7, t: 0.3 },
  aVF: { p: 0.7, q: 0.9, r: 0.8, s: 0.8, t: 0.7 },
  V1: { p: 0.3, q: 0.1, r: 0.28, s: 3.1, t: -0.25 },
  V2: { p: 0.35, q: 0.15, r: 0.55, s: 2.6, t: 0.55 },
  V3: { p: 0.45, q: 0.3, r: 0.95, s: 1.5, t: 0.85 },
  V4: { p: 0.6, q: 0.5, r: 1.25, s: 0.8, t: 0.95 },
  V5: { p: 0.75, q: 0.65, r: 1.15, s: 0.45, t: 0.9 },
  V6: { p: 0.75, q: 0.6, r: 1.0, s: 0.3, t: 0.8 },
};

const STEMI_TERRITORY_WEIGHTS: Record<StemiTerritory, Partial<Record<keyof Lead12Sample, number>>> = {
  none: {},
  anterior: { V1: 0.65, V2: 1.1, V3: 1.25, V4: 1.05, II: -0.3, III: -0.45, aVF: -0.35 },
  inferior: { II: 1.05, III: 1.25, aVF: 1.15, I: -0.55, aVL: -0.75 },
  lateral: { I: 0.95, aVL: 1.1, V5: 1.0, V6: 1.0, III: -0.45, aVF: -0.35 },
  septal: { V1: 1.0, V2: 1.15, V3: 0.45, II: -0.25 },
  posterior: { V1: -0.85, V2: -1.1, V3: -0.75, V5: 0.4, V6: 0.45 },
};

function gauss(x: number, mu: number, sigma: number): number {
  const z = (x - mu) / Math.max(0.0005, sigma);
  return Math.exp(-0.5 * z * z);
}

/** Deterministic fast pseudo-noise for organic rhythm variability without GC pressure. */
function hashNoise(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** Smooth continuous negative sawtooth flutter wave (~300 bpm, zero vertical discontinuity). */
function smoothFlutterSawtooth(phase: number): number {
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.72) {
    // Bold gradual concave downward slope characteristic of typical CCW atrial flutter in II/III/aVF
    const u = p / 0.72;
    return 0.17 - 0.41 * Math.pow(u, 0.85);
  }
  // Smooth sharp sinusoidal recovery upstroke
  const u = (p - 0.72) / 0.28;
  return -0.24 + 0.41 * (0.5 - 0.5 * Math.cos(Math.PI * u));
}

export class EcgSynthesizer {
  private timeSec = 0;
  private beatElapsedSec = 0;
  private currentBeatDurationSec = 0.8;
  private atrialElapsedSec = 0;
  private asyncPacerElapsedSec = 0;
  private pacerPhase = 0;
  private beatIndex = 0;
  private lastRhythm: RhythmId | null = null;
  private lastRPeakBeat = -1;
  private lastPacerBeat = -1;
  private prevAtrialSpikeOn = false;
  private prevVentSpikeOn = false;
  private prevAsyncSpikeOn = false;
  private prevTcpNonCapSpikeOn = false;
  private currentBeatIsPvc = false;
  private currentBeatDropped = false;
  private currentPrMs = 160;
  private shockArtifactRemaining = 0;

  public reset(): void {
    this.timeSec = 0;
    this.beatElapsedSec = 0;
    this.currentBeatDurationSec = 0.8;
    this.atrialElapsedSec = 0;
    this.asyncPacerElapsedSec = 0;
    this.pacerPhase = 0;
    this.beatIndex = 0;
    this.lastRhythm = null;
    this.lastRPeakBeat = -1;
    this.lastPacerBeat = -1;
    this.prevAtrialSpikeOn = false;
    this.prevVentSpikeOn = false;
    this.prevAsyncSpikeOn = false;
    this.prevTcpNonCapSpikeOn = false;
    this.currentBeatIsPvc = false;
    this.currentBeatDropped = false;
    this.currentPrMs = 160;
    this.shockArtifactRemaining = 0;
  }

  public triggerShockArtifact(): void {
    this.shockArtifactRemaining = 0.28;
  }

  /** Advance synthesizer by dt seconds and compute Lead-view voltage + R-peak trigger. */
  public step(state: PatientState, dt: number, opts?: { skipBuiltInSt?: boolean }): EcgStepResult {
    this.timeSec += dt;
    const t = this.timeSec;
    const { rhythm, morphology, defib } = state;

    // Reset beat cycle cleanly on rhythm change so new rhythm starts crisp on beat 0
    if (this.lastRhythm !== rhythm) {
      this.lastRhythm = rhythm;
      this.beatIndex = 0;
      this.beatElapsedSec = 0;
      this.lastRPeakBeat = -1;
      this.prevAtrialSpikeOn = false;
      this.prevVentSpikeOn = false;
      this.prevAsyncSpikeOn = false;
      this.prevTcpNonCapSpikeOn = false;
      this.prepareBeat(state, isTcpCapturing(state));
    }

    // Lead-off artifact overrides trace with realistic flat/buzz line
    if (morphology.artifact === 'lead_off') {
      const flat = 0.015 * Math.sin(2 * Math.PI * 60 * t);
      return {
        voltageMv: flat,
        leads: { II: flat, V1: flat, V5: flat },
        rPeak: false,
        mechanicalBeat: false,
        syncMarker: false,
        pacerSpike: false,
        dtMs: 0,
        fastCompress: 1,
        beatDropped: true,
        tcpCapturing: false,
      };
    }

    // Demand Transcutaneous Pacing capture (captures asystole or whenever pacerRate > intrinsic HR)
    const tcpCapturing = isTcpCapturing(state);

    const effectiveHr = tcpCapturing
      ? defib.pacerRate
      : Math.max(0, Math.min(450, state.hr));

    // Keep beat duration synced smoothly when user drags HR slider on regular rhythms
    const nominalDur = this.computeNominalBeatDuration(state, effectiveHr, tcpCapturing);
    if (
      rhythm !== 'afib' &&
      rhythm !== 'mat' &&
      rhythm !== 'vtach_poly' &&
      rhythm !== 'sinus_pause' &&
      rhythm !== 'sinus_arrhythmia' &&
      rhythm !== 'paced_oversensing' &&
      rhythm !== 'paced_runaway'
    ) {
      this.currentBeatDurationSec = nominalDur;
    }

    let rPeak = false;
    let pacerSpike = false;

    const hasOrganizedBeats =
      effectiveHr > 0.5 &&
      (rhythm !== 'asystole' || tcpCapturing) &&
      rhythm !== 'vfib_coarse' &&
      rhythm !== 'vfib_fine';

    if (hasOrganizedBeats) {
      this.beatElapsedSec += dt;
      if (this.beatElapsedSec >= this.currentBeatDurationSec) {
        this.beatElapsedSec = this.beatElapsedSec % Math.max(0.08, this.currentBeatDurationSec);
        this.beatIndex += 1;
        this.prepareBeat(state, tcpCapturing);
      }
    }

    // Independent atrial phase for Complete Heart Block (3rd degree), JET (AV dissociation), & AFlutter
    const flutterRatio = Math.max(2, Math.min(4, Math.round(morphology.avRatio || 2)));
    const atrialBpm =
      rhythm === 'aflutter'
        ? Math.max(240, Math.min(340, effectiveHr * flutterRatio))
        : rhythm === 'jet'
        ? 112
        : 76;
    const atrialPeriodSec = 60 / atrialBpm;
    this.atrialElapsedSec = (this.atrialElapsedSec + dt) % atrialPeriodSec;

    // Non-capturing demand TCP pacer phase (fires only when pacerActive, NOT capturing, and demand rate > intrinsic HR)
    let tcpSpikeVoltage = 0;
    const tcpNonCapActive =
      defib.pacerActive &&
      !tcpCapturing &&
      defib.pacerRate > 0 &&
      (rhythm === 'asystole' || rhythm === 'vfib_coarse' || rhythm === 'vfib_fine' || defib.pacerRate > state.hr);
    if (tcpNonCapActive) {
      this.pacerPhase += dt * (defib.pacerRate / 60);
      if (this.pacerPhase >= 1.0) {
        this.pacerPhase -= Math.floor(this.pacerPhase);
        this.lastPacerBeat += 1;
      }
      const tcpNow = this.pacerPhase < 0.008;
      if (tcpNow) {
        tcpSpikeVoltage = 1.75;
        if (!this.prevTcpNonCapSpikeOn) pacerSpike = true;
      }
      this.prevTcpNonCapSpikeOn = tcpNow;
    } else {
      this.prevTcpNonCapSpikeOn = false;
    }

    // Independent asynchronous pacer clock for Pacemaker Undersensing (marches blindly at 72/min -> R-on-T risk!)
    let undersenseSpikeMv = 0;
    if (!tcpCapturing && rhythm === 'paced_undersensing') {
      const asyncPeriod = 60 / 72;
      this.asyncPacerElapsedSec = (this.asyncPacerElapsedSec + dt) % asyncPeriod;
      const asyncMs = this.asyncPacerElapsedSec * 1000;
      const asyncNow = asyncMs >= 140 && asyncMs <= 146;
      if (asyncNow) {
        undersenseSpikeMv = 1.85;
        if (!this.prevAsyncSpikeOn) pacerSpike = true;
      } else if (asyncMs > 146 && asyncMs <= 153) {
        undersenseSpikeMv = -0.36;
      }
      this.prevAsyncSpikeOn = asyncNow;
    } else {
      this.prevAsyncSpikeOn = false;
    }

    // Compute QRS anchor time inside current beat (in seconds)
    const qrsTimeSec = this.getQrsAnchorSec(state, tcpCapturing);
    const dtMs = (this.beatElapsedSec - qrsTimeSec) * 1000;
    const fc = this.getFastCompress();

    // Edge-triggered pacer spike markers (strictly 1 pulse per spike -> zero multi-oscillator buzz!)
    let atrialSpikeNow = false;
    let ventSpikeNow = false;
    if (tcpCapturing) {
      ventSpikeNow = dtMs >= -46 * fc && dtMs <= -39 * fc;
    } else if (rhythm === 'paced_a') {
      atrialSpikeNow = dtMs >= -188 * fc && dtMs <= -181 * fc;
    } else if (
      rhythm === 'paced_v' ||
      rhythm === 'paced_av' ||
      rhythm === 'paced_vat' ||
      rhythm === 'paced_biv' ||
      rhythm === 'paced_fail_capture' ||
      rhythm === 'paced_oversensing' ||
      rhythm === 'paced_pmt' ||
      rhythm === 'paced_runaway'
    ) {
      const vSpikeStart = rhythm === 'paced_biv' ? -36 * fc : -46 * fc;
      const vSpikeEnd = rhythm === 'paced_biv' ? -29 * fc : -39 * fc;
      ventSpikeNow = dtMs >= vSpikeStart && dtMs <= vSpikeEnd;
      if (rhythm === 'paced_av') {
        atrialSpikeNow = dtMs >= -184 * fc && dtMs <= -177 * fc;
      }
    }
    if (atrialSpikeNow && !this.prevAtrialSpikeOn) pacerSpike = true;
    if (ventSpikeNow && !this.prevVentSpikeOn) pacerSpike = true;
    this.prevAtrialSpikeOn = atrialSpikeNow;
    this.prevVentSpikeOn = ventSpikeNow;

    // Compute pure Lead II cardiac voltage
    const skipBuiltInSt = Boolean(opts?.skipBuiltInSt);
    let baseII = this.computeBaseLeadII(state, effectiveHr, tcpCapturing, qrsTimeSec, atrialPeriodSec, skipBuiltInSt);

    // Superimpose blind asynchronous pacemaker spike in Undersensing
    if (undersenseSpikeMv !== 0) {
      baseII += undersenseSpikeMv;
    }

    // Add non-capturing TCP spike if TCP is on but below capture threshold
    if (tcpSpikeVoltage > 0) {
      baseII += tcpSpikeVoltage;
    }

    // Detect R-peak crossing cleanly once per conducted beat
    if (
      (!this.currentBeatDropped || tcpCapturing) &&
      hasOrganizedBeats &&
      this.beatElapsedSec >= qrsTimeSec &&
      this.lastRPeakBeat !== this.beatIndex
    ) {
      this.lastRPeakBeat = this.beatIndex;
      rPeak = true;
    }

    // Shared mechanical, shock & noise overlays
    let sharedOverlay = 0;
    if (state.cprActive) {
      sharedOverlay +=
        0.44 * Math.sin(2 * Math.PI * (110 / 60) * t) +
        0.15 * Math.sin(2 * Math.PI * (220 / 60) * t);
    }
    if (this.shockArtifactRemaining > 0) {
      this.shockArtifactRemaining = Math.max(0, this.shockArtifactRemaining - dt);
      const decay = this.shockArtifactRemaining / 0.28;
      sharedOverlay += (decay > 0.72 ? 3.4 : -1.8 * decay) * Math.sin(decay * 18);
    }
    sharedOverlay += this.computeArtifact(morphology.artifact, t);

    // Project simultaneous multi-lead voltages (II, V1, V5 + selected lead)
    const gainScale = morphology.gainMmMv / 10;
    const fastCompress = fc;
    const effectiveK =
      rhythm === 'hyperkalemia'
        ? Math.max(6.4, morphology.potassium)
        : morphology.potassium;
    const beatDroppedEff = this.currentBeatDropped && !tcpCapturing;

    const projectSingleLead = (leadKey: keyof Lead12Sample): number => {
      const proj = LEAD_PROJECTION[leadKey] || LEAD_PROJECTION.II;
      let val = leadKey === 'II' ? baseII : baseII * proj.r;

      if (
        leadKey === 'V1' &&
        rhythm !== 'vfib_coarse' &&
        rhythm !== 'vfib_fine' &&
        (rhythm !== 'asystole' || tcpCapturing)
      ) {
        if (rhythm === 'brugada' && !tcpCapturing) {
          val = this.computeBrugadaV1(dtMs, fastCompress, this.currentPrMs);
        } else if (rhythm === 'paced_biv' && !tcpCapturing) {
          let bivV1 = 0.11 * gauss(dtMs, -155 * fastCompress, 20 * fastCompress);
          if (dtMs >= -36 * fastCompress && dtMs <= -30 * fastCompress) bivV1 += 1.65;
          else if (dtMs > -30 * fastCompress && dtMs <= -24 * fastCompress) bivV1 -= 0.30;
          bivV1 += 0.96 * gauss(dtMs, 4 * fastCompress, 18 * fastCompress);
          bivV1 += -0.24 * gauss(dtMs, 36 * fastCompress, 16 * fastCompress);
          bivV1 += -0.26 * gauss(dtMs, 168 * fastCompress, 46 * fastCompress);
          val = bivV1;
        } else if (rhythm === 'aflutter' && !tcpCapturing) {
          const fPhase = this.atrialElapsedSec / atrialPeriodSec;
          const v1Flutter = 0.16 * gauss(fPhase, 0.5, 0.14);
          const v1Qrs =
            0.26 * gauss(dtMs, -6 * fastCompress, 7 * fastCompress) -
            0.95 * gauss(dtMs, 14 * fastCompress, 11 * fastCompress);
          val = v1Flutter + v1Qrs;
        } else if (!beatDroppedEff && effectiveK < 8.4) {
          val = -0.62 * baseII + 0.26 * gauss(dtMs, -10 * fastCompress, 8 * fastCompress);
        } else {
          val = -0.62 * baseII;
        }
      }

      // Territory-specific STEMI elevation / reciprocal depression on live monitor leads
      if (!skipBuiltInSt && !beatDroppedEff) {
        const territory =
          rhythm === 'stemi' && morphology.stemiTerritory === 'none'
            ? 'anterior'
            : morphology.stemiTerritory;
        if (territory !== 'none' && leadKey !== 'II') {
          const baseStMm = rhythm === 'stemi' ? Math.max(3.5, morphology.stElevationMm) : morphology.stElevationMm;
          const w = STEMI_TERRITORY_WEIGHTS[territory]?.[leadKey] ?? 0;
          if (Math.abs(baseStMm * w) > 0.05) {
            const stShape =
              0.9 * gauss(dtMs, 65 * fastCompress, 36 * fastCompress) +
              0.75 * gauss(dtMs, 125 * fastCompress, 48 * fastCompress);
            val += baseStMm * 0.1 * w * stShape;
          }
        }
      }

      return (val + sharedOverlay) * gainScale;
    };

    const leadII = projectSingleLead('II');
    const leadV1 = projectSingleLead('V1');
    const leadV5 = projectSingleLead('V5');
    const selectedMv =
      morphology.leadView === 'II'
        ? leadII
        : morphology.leadView === 'V1'
        ? leadV1
        : morphology.leadView === 'V5'
        ? leadV5
        : projectSingleLead(morphology.leadView);

    const mechanicalBeat = rPeak && (!state.pulseless || (tcpCapturing && rhythm === 'asystole')) && rhythm !== 'pea';
    const syncMarker = rPeak && defib.syncMode;

    return {
      voltageMv: selectedMv,
      leads: {
        II: leadII,
        V1: leadV1,
        V5: leadV5,
      },
      rPeak,
      mechanicalBeat,
      syncMarker,
      pacerSpike,
      dtMs,
      fastCompress,
      beatDropped: beatDroppedEff,
      tcpCapturing,
    };
  }

  private getFastCompress(): number {
    // Preserve exact clinical milliseconds down to ~145 bpm; gently compress only for 150–450 bpm!
    return this.currentBeatDurationSec < 0.42
      ? Math.max(0.32, this.currentBeatDurationSec / 0.42)
      : 1.0;
  }

  private computeNominalBeatDuration(state: PatientState, effectiveHr: number, tcpCapturing: boolean): number {
    if (effectiveHr <= 0.5) return 1.0;
    const basePeriod = 60 / effectiveHr;
    if (tcpCapturing) return basePeriod;

    if (state.rhythm === 'sinus_arrhythmia') {
      const respHz = Math.max(6, state.rr) / 60;
      return basePeriod * (1 - 0.21 * Math.sin(2 * Math.PI * respHz * this.timeSec));
    }
    if (state.rhythm === 'avb_2_m1') {
      // 4:3 Wenckebach: P-P stays strictly constant so 3 conducted QRS occur every 4 P-waves -> matches ventricular HR!
      return basePeriod * (3 / 4);
    }
    if (state.rhythm === 'avb_2_m2') {
      // N:(N-1) Mobitz II: constant P-P interval matching ventricular HR
      const ratio = Math.max(2, Math.min(5, Math.round(state.morphology.avRatio || 3)));
      return basePeriod * ((ratio - 1) / ratio);
    }
    if (state.rhythm === 'paced_fail_capture') {
      // Pacing spikes fire at 2x ventricular HR (e.g. 72/min for 36 bpm actual capture) -> 1:1 capture/loss alternation
      return Math.max(0.45, basePeriod * 0.5);
    }
    return basePeriod;
  }

  private prepareBeat(state: PatientState, tcpCapturing: boolean): void {
    const { rhythm, morphology } = state;
    const idx = this.beatIndex;
    const effectiveHr = tcpCapturing
      ? state.defib.pacerRate
      : Math.max(1, Math.min(450, state.hr));
    const basePeriod = 60 / effectiveHr;

    // 1. Beat-to-beat R-R interval in true seconds (QRS width NEVER stretches!)
    if (!tcpCapturing && rhythm === 'afib') {
      const r01 = (hashNoise(idx * 3.17 + 1.1) + 1) * 0.5;
      this.currentBeatDurationSec = Math.max(0.24, basePeriod * (0.54 + r01 * 0.96));
    } else if (!tcpCapturing && rhythm === 'mat') {
      const r01 = (hashNoise(idx * 5.41 + 0.7) + 1) * 0.5;
      this.currentBeatDurationSec = Math.max(0.28, basePeriod * (0.68 + r01 * 0.66));
    } else if (!tcpCapturing && rhythm === 'vtach_poly') {
      const r01 = (hashNoise(idx * 7.13 + 0.3) + 1) * 0.5;
      this.currentBeatDurationSec = Math.max(0.19, basePeriod * (0.76 + r01 * 0.52));
    } else if (!tcpCapturing && rhythm === 'sinus_pause') {
      this.currentBeatDurationSec = idx % 4 === 3 ? Math.max(2.35, basePeriod * 2.35) : basePeriod;
    } else if (!tcpCapturing && rhythm === 'paced_oversensing') {
      // Scales cleanly with HR slider while preserving ~2.45s inhibited pause at default HR 38
      const normalBeatSec = Math.max(0.45, Math.min(1.2, basePeriod * 0.56));
      this.currentBeatDurationSec = idx % 3 === 2 ? Math.max(2.2, normalBeatSec * 2.8) : normalBeatSec;
    } else if (!tcpCapturing && rhythm === 'paced_runaway') {
      // Erratic rapid generator malfunction (~165-195 bpm)
      const r01 = (hashNoise(idx * 4.37 + 0.9) + 1) * 0.5;
      this.currentBeatDurationSec = Math.max(0.24, basePeriod * (0.88 + r01 * 0.24));
    } else {
      this.currentBeatDurationSec = this.computeNominalBeatDuration(state, effectiveHr, tcpCapturing);
    }

    // 2. Ectopy (PVC) injection pattern
    const ectopy = morphology.ectopy;
    if (ectopy === 'bigeminy') {
      this.currentBeatIsPvc = idx % 2 === 1;
    } else if (ectopy === 'trigeminy') {
      this.currentBeatIsPvc = idx % 3 === 2;
    } else if (ectopy === 'couplets') {
      this.currentBeatIsPvc = idx % 6 === 4 || idx % 6 === 5;
    } else if (ectopy === 'occasional') {
      this.currentBeatIsPvc = idx % 7 === 5;
    } else {
      this.currentBeatIsPvc = false;
    }

    // 3. Dropped beats & exact PR interval per beat (Mobitz I, Mobitz II, MAT, WPW, 1° AVB)
    if (!tcpCapturing && rhythm === 'avb_2_m1') {
      const stepInCycle = idx % 4;
      this.currentBeatDropped = stepInCycle === 3;
      this.currentPrMs = 155 + stepInCycle * 78; // 155 -> 233 -> 311 ms -> DROP!
    } else if (!tcpCapturing && rhythm === 'avb_2_m2') {
      const ratio = Math.max(2, Math.min(5, Math.round(morphology.avRatio || 3)));
      this.currentBeatDropped = idx % ratio === ratio - 1;
      this.currentPrMs = Math.max(140, Math.min(200, morphology.prIntervalMs)); // Strictly constant PR!
    } else if (!tcpCapturing && rhythm === 'avb_1') {
      this.currentBeatDropped = false;
      this.currentPrMs = Math.max(265, morphology.prIntervalMs);
    } else if (!tcpCapturing && rhythm === 'wpw') {
      this.currentBeatDropped = false;
      this.currentPrMs = 88; // Short PR < 120 ms directly into Delta wave!
    } else if (!tcpCapturing && rhythm === 'mat') {
      this.currentBeatDropped = false;
      const focus = idx % 3;
      this.currentPrMs = focus === 0 ? 120 : focus === 1 ? 168 : 215; // Varying PR per ectopic atrial focus
    } else if (!tcpCapturing && rhythm === 'paced_fail_capture') {
      // Every 2nd pacing spike fails to capture myocardium (spike visible, ZERO QRS & ZERO pulse!)
      this.currentBeatDropped = idx % 2 === 1;
      this.currentPrMs = morphology.prIntervalMs;
    } else if (!tcpCapturing && rhythm === 'paced_runaway') {
      // At ~180+ bpm, every 5th erratic spike hits myocardial refractory period (non-capture)
      this.currentBeatDropped = idx % 5 === 4;
      this.currentPrMs = morphology.prIntervalMs;
    } else {
      this.currentBeatDropped = false;
      this.currentPrMs = morphology.prIntervalMs;
    }
  }

  private getQrsAnchorSec(state: PatientState, tcpCapturing: boolean): number {
    const dur = this.currentBeatDurationSec;
    const fc = this.getFastCompress();
    if (tcpCapturing) return Math.min(0.20, dur * 0.28);

    // Mobitz I (Wenckebach): P-wave stays FIXED at 0.10s -> QRS shifts progressively RIGHT as PR lengthens!
    if (state.rhythm === 'avb_2_m1') {
      const pAnchor = Math.min(0.11, dur * 0.15);
      return Math.min(dur * 0.72, pAnchor + this.currentPrMs / 1000);
    }
    // Mobitz II: P-wave fixed at 0.10s, QRS at constant fixed PR
    if (state.rhythm === 'avb_2_m2') {
      const pAnchor = Math.min(0.11, dur * 0.15);
      return Math.min(dur * 0.65, pAnchor + this.currentPrMs / 1000);
    }
    // Sinus pause & Pacemaker Oversensing: anchor beat early so pause tail is cleanly >1.8s flat!
    if (state.rhythm === 'sinus_pause' || state.rhythm === 'paced_oversensing') {
      return 0.25;
    }
    // 1st-degree AVB needs space before QRS for 280ms+ PR interval
    if (state.rhythm === 'avb_1') {
      return Math.min(0.38, Math.max(0.28, dur * 0.38));
    }
    // Atrial-paced & dual-chamber modes need >=210 ms*fc before QRS so atrial spikes never clip at HR 105-150 BPM!
    if (
      state.rhythm === 'paced_a' ||
      state.rhythm === 'paced_av' ||
      state.rhythm === 'paced_vat' ||
      state.rhythm === 'paced_biv'
    ) {
      return Math.min(0.256, Math.max(dur * 0.32, Math.min(dur * 0.48, 0.215 * fc)));
    }
    // Default anchor: 0.256s at 75 bpm, ensuring sinus P-waves stay unclipped in sinus_tachy (105-150 BPM)
    const minPAnchor = Math.min(dur * 0.42, ((this.currentPrMs + 32) / 1000) * fc);
    return Math.min(0.256, Math.max(dur * 0.32, minPAnchor));
  }

  private computeBrugadaV1(dtMs: number, fastCompress: number, prMs: number): number {
    const fc = fastCompress;
    let v = 0;
    // Normal P wave in V1
    v += 0.10 * gauss(dtMs, -prMs * fc, 22 * fc);
    // Classic Type-1 Brugada rSr' + High Coved ST Takeoff (+0.38 mV) descending smoothly into deep symmetric negative T
    v += 0.38 * gauss(dtMs, -12 * fc, 9 * fc); // Initial r
    v += -0.45 * gauss(dtMs, 4 * fc, 8 * fc); // S notch
    v += 0.56 * gauss(dtMs, 24 * fc, 14 * fc); // Prominent J-point / r' peak
    v += 0.34 * gauss(dtMs, 66 * fc, 30 * fc); // Convex coved ST downslope
    v += -0.32 * gauss(dtMs, 152 * fc, 36 * fc); // Deep symmetric inverted T-wave
    return v;
  }

  private computeBaseLeadII(
    state: PatientState,
    effectiveHr: number,
    tcpCapturing: boolean,
    qrsTimeSec: number,
    atrialPeriodSec: number,
    skipBuiltInSt = false
  ): number {
    const t = this.timeSec;
    const dtMs = (this.beatElapsedSec - qrsTimeSec) * 1000;
    const fc = this.getFastCompress();
    const { rhythm, morphology } = state;

    // 1. Asystole
    if (rhythm === 'asystole' && !tcpCapturing) {
      return 0.008 * Math.sin(2 * Math.PI * 0.6 * t);
    }

    // 2. Ventricular Fibrillation (Coarse & Fine)
    if (rhythm === 'vfib_coarse' || rhythm === 'vfib_fine') {
      const amp = rhythm === 'vfib_coarse' ? 0.78 : 0.15;
      const wave =
        0.46 * Math.sin(2 * Math.PI * 4.2 * t + 0.85 * Math.sin(1.7 * t)) +
        0.34 * Math.sin(2 * Math.PI * 6.5 * t + 1.4 * Math.cos(2.5 * t)) +
        0.24 * Math.sin(2 * Math.PI * 9.1 * t + 0.6 * Math.sin(3.9 * t)) +
        0.16 * Math.sin(2 * Math.PI * 2.3 * t + 0.4 * Math.cos(1.1 * t));
      return amp * wave;
    }

    if (effectiveHr < 0.5) return 0;

    const qrsScale = Math.max(0.7, Math.min(2.4, morphology.qrsWidthMs / 90));

    // 3. Transcutaneous Pacing Capture OR All Normal & Malfunction Ventricular/Dual Pacemaker Rhythms
    if (
      tcpCapturing ||
      rhythm === 'paced_v' ||
      rhythm === 'paced_av' ||
      rhythm === 'paced_vat' ||
      rhythm === 'paced_biv' ||
      rhythm === 'paced_fail_capture' ||
      rhythm === 'paced_oversensing' ||
      rhythm === 'paced_pmt' ||
      rhythm === 'paced_runaway'
    ) {
      let v = 0;

      // 3a. Atrial activity before ventricular spike
      if (!tcpCapturing && rhythm === 'paced_av') {
        // DDD (Ap-Vp): Atrial spike + biphasic tail + paced P wave
        if (dtMs >= -184 * fc && dtMs <= -178 * fc) v += 1.55;
        else if (dtMs > -178 * fc && dtMs <= -171 * fc) v -= 0.32;
        v += 0.14 * gauss(dtMs, -138 * fc, 22 * fc);
      } else if (!tcpCapturing && (rhythm === 'paced_vat' || rhythm === 'paced_biv')) {
        // DDD (As-Vp) & BiV/CRT: Native upright sinus P wave (NO atrial spike!)
        v += 0.16 * gauss(dtMs, -158 * fc, 22 * fc);
      }

      // 3b. Ventricular pacing spike (fires on schedule even during Loss of Capture & Runaway refractory!)
      const spStart = rhythm === 'paced_biv' ? -36 * fc : -46 * fc;
      const spMid = rhythm === 'paced_biv' ? -30 * fc : -40 * fc;
      const spEnd = rhythm === 'paced_biv' ? -24 * fc : -33 * fc;
      if (dtMs >= spStart && dtMs <= spMid) {
        v += 1.88;
      } else if (dtMs > spMid && dtMs <= spEnd) {
        v -= 0.38;
      }

      // Failure to Capture / Runaway refractory non-capture -> spike fired, ZERO myocardial depolarization!
      if (!tcpCapturing && this.currentBeatDropped) {
        return v;
      }

      // 3c. Paced QRS + T morphology
      if (!tcpCapturing && rhythm === 'paced_biv') {
        // BiV / CRT: narrower resynchronized QRS (~115 ms) + concordant/flat T
        v += -0.18 * gauss(dtMs, -16 * fc, 10 * fc);
        v += 1.15 * gauss(dtMs, 2 * fc, 17 * fc);
        v += -0.34 * gauss(dtMs, 26 * fc, 14 * fc);
        v += 0.16 * gauss(dtMs, 175 * fc, 44 * fc);
        return v;
      }

      // Standard wide LBBB-like RV paced QRS (~155 ms) + discordant inverted T wave
      v += -0.22 * gauss(dtMs, -24 * fc, 14 * fc);
      v += 1.08 * gauss(dtMs, 4 * fc, 26 * fc);
      v += -0.68 * gauss(dtMs, 42 * fc, 24 * fc);
      v += -0.36 * gauss(dtMs, 175 * fc, 52 * fc);

      // Pacemaker-Mediated Tachycardia (PMT): subtle retrograde inverted P wave tucked after QRS!
      if (!tcpCapturing && rhythm === 'paced_pmt') {
        v += -0.14 * gauss(dtMs, 130 * fc, 18 * fc);
      }

      // Pacemaker Oversensing: subtle skeletal myopotential noise during prolonged inhibited pause
      if (!tcpCapturing && rhythm === 'paced_oversensing' && this.beatIndex % 3 === 2 && dtMs > 450 && dtMs < 1500) {
        v +=
          0.025 * Math.sin(2 * Math.PI * 38 * t) +
          0.020 * Math.sin(2 * Math.PI * 63 * t + 0.7);
      }

      return v;
    }

    // 3d. Normal Atrial Pacing (AAI): Atrial spike -> paced P -> normal PR -> NARROW intrinsic QRS -> upright T!
    if (rhythm === 'paced_a') {
      let v = 0;
      if (dtMs >= -188 * fc && dtMs <= -182 * fc) v += 1.65;
      else if (dtMs > -182 * fc && dtMs <= -175 * fc) v -= 0.30;
      v += 0.16 * gauss(dtMs, -150 * fc, 21 * fc);
      v += -0.14 * gauss(dtMs, -19 * fc, 6.2 * fc);
      v += 1.26 * gauss(dtMs, 0, 9.5 * fc);
      v += -0.28 * gauss(dtMs, 20 * fc, 7.6 * fc);
      v += 0.30 * gauss(dtMs, 225 * fc, 42 * fc);
      return v;
    }

    // 4. Torsades de Pointes (smooth continuous 3D twisting ribbon spindle around baseline)
    if (rhythm === 'torsades') {
      const twist = Math.PI * 0.45 * t;
      const cosT = Math.cos(twist);
      const sinT = Math.sin(twist);
      const env = 0.26 + 0.88 * Math.abs(cosT);
      const pNorm = this.beatElapsedSec / Math.max(0.14, this.currentBeatDurationSec);
      const primary =
        1.12 * gauss(pNorm, 0.34, 0.095) - 0.68 * gauss(pNorm, 0.64, 0.115);
      const quad = 0.48 * Math.sin(2 * Math.PI * pNorm);
      return env * (cosT * primary + 0.32 * sinT * quad);
    }

    // 5. Monomorphic VTach (broad uniform ventricular complexes + discordant ST-T at ANY HR 20–450 BPM)
    if (rhythm === 'vtach_mono') {
      const pNorm = this.beatElapsedSec / Math.max(0.13, this.currentBeatDurationSec);
      const w = Math.min(1.25, Math.max(0.85, qrsScale * 0.65));
      return (
        -0.26 * gauss(pNorm, 0.16, 0.055) +
        1.32 * gauss(pNorm, 0.33, 0.082 * w) -
        0.64 * gauss(pNorm, 0.54, 0.085 * w) -
        0.46 * gauss(pNorm, 0.74, 0.105)
      );
    }

    // 6. Polymorphic VTach (irregular beat-to-beat axis, width & amplitude)
    if (rhythm === 'vtach_poly') {
      const pol = hashNoise(this.beatIndex * 2.3 + 0.4) >= 0 ? 1 : -1;
      const amp = 0.72 + 0.58 * Math.abs(hashNoise(this.beatIndex * 4.7));
      const notch = 0.32 * hashNoise(this.beatIndex * 9.1);
      const pNorm = this.beatElapsedSec / Math.max(0.16, this.currentBeatDurationSec);
      return (
        amp *
        pol *
        (1.16 * gauss(pNorm, 0.33, 0.088) +
          notch * gauss(pNorm, 0.48, 0.055) -
          0.58 * gauss(pNorm, 0.63, 0.098))
      );
    }

    // 7. Idioventricular Escape (32 bpm, 160 ms wide) / Agonal Dying Heart (16 bpm, 290 ms ultra-wide)
    if (rhythm === 'idioventricular' || rhythm === 'agonal') {
      const w = rhythm === 'agonal' ? 1.85 : 1.0;
      return (
        0.95 * gauss(dtMs, 0, 38 * w) -
        0.48 * gauss(dtMs, 66 * w, 40 * w) -
        0.30 * gauss(dtMs, 175 * w, 58 * w)
      );
    }

    // 8. Ectopic PVC Beat Override on Sinus/Atrial rhythms (wide bizarre QRS + discordant T)
    if (this.currentBeatIsPvc && !this.currentBeatDropped) {
      return (
        -0.24 * gauss(dtMs, -42 * fc, 15 * fc) +
        1.42 * gauss(dtMs, 0, 28 * fc) -
        0.74 * gauss(dtMs, 46 * fc, 26 * fc) -
        0.44 * gauss(dtMs, 165 * fc, 48 * fc)
      );
    }

    // ── STANDARD & PATHOLOGY-MODULATED TRUE-MS P-QRS-T SYNTHESIS ─────────────
    let mv = 0;

    // Hyperkalemia dynamic effect from potassium slider (2.5..9.0 mEq/L)
    const effectiveK =
      rhythm === 'hyperkalemia'
        ? Math.max(6.4, morphology.potassium)
        : morphology.potassium;

    // Extreme HyperK >= 8.4 -> classic sinusoidal Sine Wave!
    if (effectiveK >= 8.4) {
      const pNorm = this.beatElapsedSec / Math.max(0.2, this.currentBeatDurationSec);
      return 0.90 * Math.sin(2 * Math.PI * pNorm) - 0.12 * Math.cos(4 * Math.PI * pNorm);
    }

    const prMsEff =
      this.currentPrMs + (effectiveK >= 6.5 ? (effectiveK - 6.5) * 45 : 0);

    // P-WAVE LOGIC
    if (rhythm === 'afib') {
      // Chaotic fibrillatory f-waves (350-600/min = 5.8-10 Hz, NO distinct P waves)
      mv +=
        0.062 * Math.sin(2 * Math.PI * 6.3 * t) +
        0.044 * Math.sin(2 * Math.PI * 8.7 * t + 1.3) +
        0.032 * Math.cos(2 * Math.PI * 11.1 * t + 0.6);
    } else if (rhythm === 'aflutter') {
      // Continuous smooth ~300 bpm negative sawtooth F-waves
      const fPhase = this.atrialElapsedSec / atrialPeriodSec;
      mv += smoothFlutterSawtooth(fPhase);
    } else if (rhythm === 'avb_3' || rhythm === 'jet') {
      // Independent regular marching sinus P-waves (true AV dissociation in CHB & PICU JET!)
      const atrialDtMs = (this.atrialElapsedSec - atrialPeriodSec * 0.25) * 1000;
      mv += 0.18 * gauss(atrialDtMs, 0, 22);
    } else if (rhythm === 'svt') {
      // Buried/absent P wave (clean rapid narrow QRS)
      mv += 0;
    } else if (rhythm === 'junctional') {
      // Inverted retrograde P-wave directly before narrow QRS (short PR ~95 ms)
      mv += -0.14 * gauss(dtMs, -92 * fc, 19 * fc);
    } else if (rhythm === 'mat') {
      // >=3 distinct ectopic P-wave shapes AND varying PR intervals
      const focus = this.beatIndex % 3;
      const pPos = -prMsEff * fc;
      if (focus === 0) {
        mv += 0.21 * gauss(dtMs, pPos, 17 * fc); // Tall peaked P
      } else if (focus === 1) {
        mv += 0.12 * gauss(dtMs, pPos - 10 * fc, 16 * fc) + 0.09 * gauss(dtMs, pPos + 14 * fc, 16 * fc); // Notched broad P
      } else {
        mv += -0.10 * gauss(dtMs, pPos, 20 * fc); // Inverted ectopic P
      }
    } else if (rhythm === 'avb_2_m1' || rhythm === 'avb_2_m2') {
      // P-wave ALWAYS fires at fixed constant P-P anchor (0.10s) — never drifts!
      const pAnchorSec = Math.min(0.11, this.currentBeatDurationSec * 0.15);
      const pDtMs = (this.beatElapsedSec - pAnchorSec) * 1000;
      mv += 0.16 * gauss(pDtMs, 0, 22 * fc);
    } else {
      // Normal upright rounded Sinus P wave (progressively flattens as K+ > 6.3)
      const pFlatten = effectiveK > 6.3 ? Math.max(0.06, 1 - (effectiveK - 6.3) * 0.72) : 1.0;
      mv += 0.16 * pFlatten * gauss(dtMs, -prMsEff * fc, 22 * fc);
    }

    // Non-conducted P wave in Mobitz I / Mobitz II -> stop right after P wave (dropped QRS!)
    if (this.currentBeatDropped) {
      return mv;
    }

    // QRS COMPLEX (Exact Clinical Milliseconds!)
    const kQrsWide = effectiveK > 6.6 ? 1 + (effectiveK - 6.6) * 0.65 : 1;
    const chbWide = rhythm === 'avb_3' ? 1.85 : 1;
    const mobitz2Wide = rhythm === 'avb_2_m2' ? 1.32 : 1;
    const wpwWide = rhythm === 'wpw' ? 1.35 : 1;
    const svtTight = rhythm === 'svt' || rhythm === 'jet' ? 0.84 : 1;
    const rSigmaMs = 9.5 * qrsScale * kQrsWide * chbWide * mobitz2Wide * wpwWide * svtTight * fc;

    const territoryForII =
      rhythm === 'stemi' && morphology.stemiTerritory === 'none'
        ? 'anterior'
        : morphology.stemiTerritory;
    const rawStMm =
      skipBuiltInSt
        ? 0
        : rhythm === 'stemi'
        ? Math.max(3.8, morphology.stElevationMm)
        : morphology.stElevationMm;
    const leadIIStWeight =
      territoryForII !== 'none' ? (STEMI_TERRITORY_WEIGHTS[territoryForII]?.II ?? 0) : 1.0;
    const stMv = rawStMm * 0.1 * leadIIStWeight;

    if (rhythm === 'wpw') {
      // WPW: NO Q-wave! Slurred asymmetric Delta wave directly from P-end into wide R-wave upstroke
      mv += 0.42 * gauss(dtMs, -26 * fc, 18 * fc);
      mv += 1.24 * gauss(dtMs, 2 * fc, rSigmaMs);
      mv += -0.26 * gauss(dtMs, 26 * fc, rSigmaMs * 0.9);
    } else {
      // Normal Q - R - S triad (S-wave lifts upward during J-point STEMI elevation!)
      mv += -0.14 * gauss(dtMs, -rSigmaMs * 2.0, rSigmaMs * 0.65);
      mv += 1.26 * gauss(dtMs, 0, rSigmaMs);
      const sLift = stMv > 0.15 ? Math.max(0.15, 1 - stMv * 1.4) : 1;
      mv += -0.28 * sLift * gauss(dtMs, rSigmaMs * 2.1, rSigmaMs * 0.8);
    }

    // ST-SEGMENT ELEVATION / DEPRESSION + STEMI J-POINT TOMBSTONE
    if (Math.abs(stMv) > 0.01) {
      // Lifts J-point smoothly (+38 ms) across convex ST dome (+105 ms)
      const stDome =
        0.92 * gauss(dtMs, 58 * fc, 34 * fc) + 0.82 * gauss(dtMs, 118 * fc, 48 * fc);
      mv += stMv * stDome;
    }

    if (rhythm === 'brugada') {
      // Lead II stays clean with a subtle terminal coved hint (true textbook Type-1 coved ST renders on V1!)
      mv += 0.24 * gauss(dtMs, 210 * fc, 44 * fc);
      return mv;
    }

    // T-WAVE (True Milliseconds: QT factor, Long QT > 550ms, Wellens biphasic/deep negative T, HyperK+ tented T, HypoK+ U-wave)
    if (rhythm === 'wellens') {
      // Classic Wellens Type A/B: isoelectric ST -> subtle positive inflection -> deep symmetric inverted T
      mv += 0.11 * gauss(dtMs, 138 * fc, 26 * fc);
      mv += -0.46 * gauss(dtMs, 232 * fc, 42 * fc);
      return mv;
    }

    const qt =
      rhythm === 'long_qt'
        ? Math.max(1.68, morphology.qtFactor)
        : Math.max(0.7, Math.min(1.8, morphology.qtFactor));
    const maxTMs = Math.max(110, (this.currentBeatDurationSec - qrsTimeSec) * 1000 - 65);
    const tCenterMs = Math.min(maxTMs, (rhythm === 'long_qt' ? 425 : 225 * qt) * fc);

    // Hyperkalemia tall sharp narrow tented T-wave
    const kPeakAmp = effectiveK > 5.3 ? 1 + (effectiveK - 5.3) * 0.92 : 1;
    const kPeakWidth = effectiveK > 5.3 ? Math.max(0.45, 1 - (effectiveK - 5.3) * 0.22) : 1;
    // Hypokalemia (<3.4 mEq/L) flattens T and creates prominent U-wave
    const hypoT = effectiveK < 3.4 ? Math.max(0.22, 1 - (3.4 - effectiveK) * 0.65) : 1;
    const longQtWidth = rhythm === 'long_qt' ? 1.45 : 1;
    const flutterTScale = rhythm === 'aflutter' ? 0.25 : 1; // Let sawtooth F-waves stand out unmistakably
    const tPolarity = rhythm === 'avb_3' ? -0.85 : rhythm === 'wpw' ? -0.38 : 1;
    const tAmp = 0.30 * kPeakAmp * hypoT * flutterTScale * tPolarity;
    const tSigmaMs = 42 * kPeakWidth * longQtWidth * fc;

    mv += tAmp * gauss(dtMs, tCenterMs, tSigmaMs);

    // Hypokalemia prominent U-wave following flattened T
    if (effectiveK < 3.4) {
      const uAmp = Math.min(0.28, (3.4 - effectiveK) * 0.24);
      mv += uAmp * gauss(dtMs, Math.min(maxTMs + 30, tCenterMs + 115 * fc), 34 * fc);
    }

    return mv;
  }

  private computeArtifact(artifact: PatientState['morphology']['artifact'], t: number): number {
    switch (artifact) {
      case 'ac_60hz':
        return 0.09 * Math.sin(2 * Math.PI * 60 * t);
      case 'emg_tremor':
        return (
          0.07 * Math.sin(2 * Math.PI * 28 * t) +
          0.06 * Math.sin(2 * Math.PI * 43 * t + 0.8) +
          0.04 * hashNoise(Math.floor(t * 240))
        );
      case 'baseline_wander':
        return 0.34 * Math.sin(2 * Math.PI * 0.28 * t) + 0.16 * Math.cos(2 * Math.PI * 0.11 * t);
      case 'motion_fake_vt':
        // Classic toothbrushing / tremor artifact mimicking VTach at ~210 bpm!
        return 0.95 * Math.sin(2 * Math.PI * 3.55 * t) * (0.65 + 0.35 * Math.sin(2 * Math.PI * 0.7 * t));
      default:
        return 0;
    }
  }
}

/**
 * Generates an instantaneous diagnostic 12-Lead ECG snapshot array (e.g., 2.5 seconds @ 200Hz)
 * with accurate Einthoven/precordial lead projection and STEMI territory elevation/reciprocal depression.
 */
export function generate12LeadSnapshot(
  state: PatientState,
  durationSec = 2.5,
  sampleRateHz = 200
): Record<keyof Lead12Sample, number[]> {
  const synth = new EcgSynthesizer();
  const count = Math.floor(durationSec * sampleRateHz);
  const dt = 1 / sampleRateHz;

  const leads: Record<keyof Lead12Sample, number[]> = {
    I: [],
    II: [],
    III: [],
    aVR: [],
    aVL: [],
    aVF: [],
    V1: [],
    V2: [],
    V3: [],
    V4: [],
    V5: [],
    V6: [],
  };

  // Clone state forced to Lead II base with built-in ST suppressed so per-territory ST applies strictly ONCE!
  const baseState: PatientState = {
    ...state,
    morphology: {
      ...state.morphology,
      leadView: 'II',
      gainMmMv: 10,
      stElevationMm: 0,
    },
  };

  const territory =
    state.rhythm === 'stemi' && state.morphology.stemiTerritory === 'none'
      ? 'anterior'
      : state.morphology.stemiTerritory;
  const territoryWeights = STEMI_TERRITORY_WEIGHTS[territory] || {};
  const baseStMm =
    state.rhythm === 'stemi'
      ? Math.max(4.0, state.morphology.stElevationMm)
      : state.morphology.stElevationMm;
  const effectiveK =
    state.rhythm === 'hyperkalemia'
      ? Math.max(6.4, state.morphology.potassium)
      : state.morphology.potassium;

  for (let i = 0; i < count; i++) {
    const res = synth.step(baseState, dt, { skipBuiltInSt: true });
    const rawII = res.leads.II;
    const rawV1 = res.leads.V1;
    const dtMs = res.dtMs ?? 0;
    const fc = res.fastCompress ?? 1;
    const beatDropped = Boolean(res.beatDropped);
    const tcpCap = Boolean(res.tcpCapturing);
    const stDome =
      0.92 * gauss(dtMs, 58 * fc, 34 * fc) +
      0.82 * gauss(dtMs, 118 * fc, 48 * fc);

    (Object.keys(leads) as (keyof Lead12Sample)[]).forEach((lead) => {
      const proj = LEAD_PROJECTION[lead];
      let val = lead === 'V1' ? rawV1 : rawII * proj.r;

      // Beat-locked continuous precordial V2 progression (zero fixed-phase discontinuity or phantom dropped-beat R!)
      if (
        lead === 'V2' &&
        state.rhythm !== 'vfib_coarse' &&
        state.rhythm !== 'vfib_fine' &&
        (state.rhythm !== 'asystole' || tcpCap)
      ) {
        if (state.rhythm === 'brugada' && !tcpCap) {
          val = rawV1 * 0.92;
        } else if (state.rhythm === 'paced_biv' && !tcpCap) {
          val = rawV1 * 0.85;
        } else if (!beatDropped && effectiveK < 8.4) {
          // Smooth C∞ precordial V2 progression: rS QRS morphology with preserved upright/Wellens T polarity
          const qrsBlend = gauss(dtMs, 0, 38 * fc);
          val = rawII * (proj.r * (1 - qrsBlend) - 0.35 * qrsBlend) + 0.48 * gauss(dtMs, -6 * fc, 11 * fc);
        } else {
          val = -0.35 * rawII;
        }
      }

      // Wellens deeply inverted symmetric T-waves classically localize to V2–V3 (beat-locked to actual QRS!)
      if (state.rhythm === 'wellens' && !beatDropped && (lead === 'V2' || lead === 'V3')) {
        val += -0.45 * gauss(dtMs, 232 * fc, 42 * fc);
      }

      // Territory-specific STEMI elevation + reciprocal depression applied strictly ONCE per lead
      if (Math.abs(baseStMm) > 0.1 && !beatDropped) {
        const w = territory !== 'none' ? territoryWeights[lead] ?? 0 : lead === 'II' ? 1 : 0.35;
        if (Math.abs(w) > 0.01) {
          val += baseStMm * 0.1 * w * stDome;
        }
      }

      leads[lead].push(val);
    });
  }

  return leads;
}
