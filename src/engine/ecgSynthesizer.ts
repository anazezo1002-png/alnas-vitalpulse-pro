/**
 * Continuous-time mathematical ECG Waveform Synthesizer (0–450 BPM unrestricted).
 * Uses phase-accumulated composite Gaussian wave modeling + arrhythmia state machine +
 * 12-Lead projection + STEMI territory + K+ toxicity + pacing capture + artifacts.
 */
import type { PatientState, StemiTerritory } from '../types/monitor';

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

export class EcgSynthesizer {
  private timeSec = 0;
  private beatPhase = 0;
  private atrialPhase = 0;
  private pacerPhase = 0;
  private beatIndex = 0;
  private lastRPeakBeat = -1;
  private lastPacerBeat = -1;
  private currentRrJitter = 1.0;
  private currentBeatIsPvc = false;
  private currentBeatDropped = false;
  private shockArtifactRemaining = 0;

  public reset(): void {
    this.timeSec = 0;
    this.beatPhase = 0;
    this.atrialPhase = 0;
    this.pacerPhase = 0;
    this.beatIndex = 0;
    this.lastRPeakBeat = -1;
    this.lastPacerBeat = -1;
    this.currentRrJitter = 1.0;
    this.currentBeatIsPvc = false;
    this.currentBeatDropped = false;
    this.shockArtifactRemaining = 0;
  }

  public triggerShockArtifact(): void {
    this.shockArtifactRemaining = 0.28;
  }

  /** Advance synthesizer by dt seconds and compute Lead-view voltage + R-peak trigger. */
  public step(state: PatientState, dt: number): EcgStepResult {
    this.timeSec += dt;
    const t = this.timeSec;
    const { rhythm, morphology, defib } = state;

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
      };
    }

    // Check active Transcutaneous Pacing capture
    const tcpCapturing =
      defib.pacerActive &&
      defib.pacerMa >= defib.pacerThresholdMa &&
      defib.pacerRate > 0 &&
      rhythm !== 'vfib_coarse' &&
      rhythm !== 'vfib_fine';

    const effectiveHr = tcpCapturing
      ? Math.max(defib.pacerRate, state.hr)
      : Math.max(0, Math.min(450, state.hr));

    // Advance beat phase smoothly (even at 400–450 BPM!)
    const baseFreqHz = effectiveHr / 60;
    const stepFreq =
      rhythm === 'sinus_arrhythmia'
        ? baseFreqHz * (1 + 0.16 * Math.sin(2 * Math.PI * (Math.max(6, state.rr) / 60) * t))
        : baseFreqHz / Math.max(0.45, this.currentRrJitter);

    let rPeak = false;
    let pacerSpike = false;

    if (effectiveHr > 0.5 && rhythm !== 'asystole' && rhythm !== 'vfib_coarse' && rhythm !== 'vfib_fine') {
      this.beatPhase += dt * stepFreq;
      if (this.beatPhase >= 1.0) {
        this.beatPhase -= Math.floor(this.beatPhase);
        this.beatIndex += 1;
        this.prepareNextBeat(state);
      }
    }

    // Independent atrial phase for Complete Heart Block (3rd degree), JET (AV dissociation), & AFlutter
    const atrialBpm = rhythm === 'aflutter' ? 300 : rhythm === 'jet' ? 115 : 78;
    this.atrialPhase = (this.atrialPhase + dt * (atrialBpm / 60)) % 1.0;

    // Independent TCP pacer phase when TCP is enabled
    let tcpSpikeVoltage = 0;
    if (defib.pacerActive && defib.pacerRate > 0) {
      this.pacerPhase += dt * (defib.pacerRate / 60);
      if (this.pacerPhase >= 1.0) {
        this.pacerPhase -= Math.floor(this.pacerPhase);
        this.lastPacerBeat += 1;
      }
      if (this.pacerPhase < 0.014) {
        tcpSpikeVoltage = 1.65;
        pacerSpike = true;
      }
    }

    // Compute pure Lead II cardiac voltage
    let baseII = this.computeBaseLeadII(state, effectiveHr, tcpCapturing);

    // Add non-capturing TCP spike if TCP is on but below threshold
    if (defib.pacerActive && !tcpCapturing && tcpSpikeVoltage > 0) {
      baseII += tcpSpikeVoltage;
    }

    // Detect R-peak crossing cleanly once per beat (used for pulse tone, Pleth coupling, SYNC markers)
    const rPeakWindow = this.getRPeakPhase(state, tcpCapturing);
    if (
      !this.currentBeatDropped &&
      effectiveHr > 0.5 &&
      rhythm !== 'asystole' &&
      rhythm !== 'vfib_coarse' &&
      rhythm !== 'vfib_fine' &&
      this.beatPhase >= rPeakWindow &&
      this.lastRPeakBeat !== this.beatIndex
    ) {
      this.lastRPeakBeat = this.beatIndex;
      rPeak = true;
    }

    // Shared mechanical, shock & noise overlays
    let sharedOverlay = 0;
    if (state.cprActive) {
      sharedOverlay +=
        0.42 * Math.sin(2 * Math.PI * (110 / 60) * t) + 0.14 * Math.sin(2 * Math.PI * (220 / 60) * t);
    }
    if (this.shockArtifactRemaining > 0) {
      this.shockArtifactRemaining = Math.max(0, this.shockArtifactRemaining - dt);
      const decay = this.shockArtifactRemaining / 0.28;
      sharedOverlay += (decay > 0.72 ? 3.4 : -1.8 * decay) * Math.sin(decay * 18);
    }
    sharedOverlay += this.computeArtifact(morphology.artifact, t);

    // Project simultaneous multi-lead voltages (II, V1, V5 + selected lead) with STEMI territory & Brugada localization
    const gainScale = morphology.gainMmMv / 10;
    const projectSingleLead = (leadKey: keyof Lead12Sample): number => {
      const proj = LEAD_PROJECTION[leadKey] || LEAD_PROJECTION.II;
      let val = leadKey === 'II' ? baseII : baseII * proj.r;

      // V1 has characteristically deep S-wave orientation in normal/precordial views
      if (leadKey === 'V1' && rhythm !== 'vfib_coarse' && rhythm !== 'vfib_fine' && rhythm !== 'asystole') {
        val = -0.62 * baseII + 0.24 * gauss(this.beatPhase, 0.30, 0.015);
        if (rhythm === 'brugada') {
          val += 0.42 * gauss(this.beatPhase, 0.37, 0.036) - 0.30 * gauss(this.beatPhase, 0.48, 0.048);
        }
      }

      // Territory-specific STEMI elevation / reciprocal depression on live monitor leads
      const territory =
        rhythm === 'stemi' && morphology.stemiTerritory === 'none'
          ? 'anterior'
          : morphology.stemiTerritory;
      if (territory !== 'none' && leadKey !== 'II') {
        const baseStMm = rhythm === 'stemi' ? Math.max(3.5, morphology.stElevationMm) : morphology.stElevationMm;
        const w = STEMI_TERRITORY_WEIGHTS[territory]?.[leadKey] ?? 0;
        if (Math.abs(baseStMm * w) > 0.05) {
          val += baseStMm * 0.1 * w * gauss(this.beatPhase, 0.43, 0.075);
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

    const mechanicalBeat = rPeak && !state.pulseless && rhythm !== 'pea';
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
    };
  }

  private prepareNextBeat(state: PatientState): void {
    const { rhythm, morphology } = state;
    const idx = this.beatIndex;

    // Beat-to-beat R-R irregularity for AFib, MAT, Poly VT, Sinus Pause
    if (rhythm === 'afib') {
      this.currentRrJitter = 0.62 + ((hashNoise(idx * 3.17) + 1) * 0.5) * 0.85;
    } else if (rhythm === 'mat') {
      this.currentRrJitter = 0.75 + ((hashNoise(idx * 5.41) + 1) * 0.5) * 0.55;
    } else if (rhythm === 'vtach_poly') {
      this.currentRrJitter = 0.78 + ((hashNoise(idx * 7.13) + 1) * 0.5) * 0.48;
    } else if (rhythm === 'sinus_pause') {
      // Every 5th beat exhibits a prolonged 2.4x sinus pause
      this.currentRrJitter = idx % 5 === 4 ? 2.45 : 1.0;
    } else {
      this.currentRrJitter = 1.0;
    }

    // Ectopy (PVC) injection pattern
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

    // Dropped QRS beats for 2nd-degree AV blocks
    if (rhythm === 'avb_2_m1') {
      this.currentBeatDropped = idx % 4 === 3;
    } else if (rhythm === 'avb_2_m2') {
      const ratio = Math.max(2, Math.min(5, Math.round(morphology.avRatio)));
      this.currentBeatDropped = idx % ratio === ratio - 1;
    } else {
      this.currentBeatDropped = false;
    }
  }

  private getRPeakPhase(state: PatientState, tcpCapturing: boolean): number {
    if (tcpCapturing) return 0.25;
    if (state.rhythm === 'vtach_mono' || state.rhythm === 'vtach_poly' || state.rhythm === 'torsades') {
      return 0.34;
    }
    return 0.32;
  }

  private computeBaseLeadII(state: PatientState, effectiveHr: number, tcpCapturing: boolean): number {
    const t = this.timeSec;
    const p = this.beatPhase;
    const { rhythm, morphology } = state;

    // 1. Asystole
    if (rhythm === 'asystole' && !tcpCapturing) {
      return 0.008 * Math.sin(2 * Math.PI * 0.6 * t);
    }

    // 2. Ventricular Fibrillation (Coarse & Fine)
    if (rhythm === 'vfib_coarse' || rhythm === 'vfib_fine') {
      const amp = rhythm === 'vfib_coarse' ? 0.58 : 0.14;
      const wave =
        0.48 * Math.sin(2 * Math.PI * 4.3 * t + 0.7 * Math.sin(1.9 * t)) +
        0.34 * Math.sin(2 * Math.PI * 6.7 * t + 1.3 * Math.cos(2.6 * t)) +
        0.22 * Math.sin(2 * Math.PI * 9.4 * t + 0.5 * Math.sin(4.1 * t)) +
        0.15 * Math.sin(2 * Math.PI * 2.1 * t);
      return amp * wave;
    }

    if (effectiveHr < 0.5) return 0;

    // Dynamic compression factor so 300–450 BPM SVT/VTach stays razor crisp!
    const periodSec = 60 / effectiveHr;
    const widthBoost = Math.max(0.65, Math.min(2.4, morphology.qrsWidthMs / 90));
    // Normalize relative to phase [0..1]
    const wScale = Math.min(1.45, Math.max(0.55, 0.78 / Math.max(0.14, periodSec)));

    // 3. Transcutaneous Pacing Capture OR Ventricular Paced
    if (tcpCapturing || rhythm === 'paced_v' || rhythm === 'paced_av') {
      let v = 0;
      if (rhythm === 'paced_av') {
        // Atrial spike + P wave
        if (p > 0.09 && p < 0.106) v += 1.45;
        v += 0.14 * gauss(p, 0.14, 0.025);
      }
      // Ventricular spike
      if (p > 0.215 && p < 0.232) v += 1.75;
      // Wide LBBB-like paced QRS + discordant T
      v += -0.25 * gauss(p, 0.255, 0.02);
      v += 1.05 * gauss(p, 0.295, 0.036);
      v += -0.68 * gauss(p, 0.345, 0.034);
      v += -0.32 * gauss(p, 0.52, 0.068);
      return v;
    }

    // 4. Torsades de Pointes (sinusoidal twisting spindle around baseline)
    if (rhythm === 'torsades') {
      const envelope = 0.22 + 0.92 * Math.abs(Math.sin(Math.PI * 0.48 * t));
      const signFlip = Math.sin(Math.PI * 0.48 * t) >= 0 ? 1 : -1;
      const base =
        signFlip *
        (1.05 * gauss(p, 0.34, 0.095) - 0.65 * gauss(p, 0.62, 0.11));
      return envelope * base;
    }

    // 5. Monomorphic VTach (works seamlessly at ANY HR 20–450 BPM!)
    if (rhythm === 'vtach_mono') {
      const qrsSigma = 0.072 * Math.min(1.3, widthBoost * 0.75);
      return (
        -0.25 * gauss(p, 0.20, 0.04) +
        1.32 * gauss(p, 0.34, qrsSigma) -
        0.58 * gauss(p, 0.50, 0.07) -
        0.42 * gauss(p, 0.68, 0.095)
      );
    }

    // 6. Polymorphic VTach
    if (rhythm === 'vtach_poly') {
      const pol = hashNoise(this.beatIndex * 2.3) >= 0 ? 1 : -1;
      const amp = 0.7 + 0.55 * Math.abs(hashNoise(this.beatIndex * 4.7));
      return amp * pol * (1.15 * gauss(p, 0.35, 0.085) - 0.55 * gauss(p, 0.60, 0.095));
    }

    // 7. Idioventricular / Agonal
    if (rhythm === 'idioventricular' || rhythm === 'agonal') {
      const agonalFactor = rhythm === 'agonal' ? 1.8 : 1.1;
      return (
        0.92 * gauss(p, 0.32, 0.055 * agonalFactor) -
        0.45 * gauss(p, 0.44, 0.06 * agonalFactor) -
        0.28 * gauss(p, 0.62, 0.08 * agonalFactor)
      );
    }

    // 8. Ectopic PVC Beat Override on Sinus/Atrial rhythms
    if (this.currentBeatIsPvc && !this.currentBeatDropped) {
      return (
        -0.22 * gauss(p, 0.22, 0.028) +
        1.38 * gauss(p, 0.32, 0.048) -
        0.72 * gauss(p, 0.41, 0.045) -
        0.44 * gauss(p, 0.58, 0.072)
      );
    }

    // ── STANDARD & MODULATED P-QRS-T SYNTHESIS ──────────────────────────────
    let mv = 0;

    // Hyperkalemia dynamic effect from potassium slider (2.5..9.0 mEq/L)
    const effectiveK =
      rhythm === 'hyperkalemia'
        ? Math.max(6.4, morphology.potassium)
        : morphology.potassium;

    // Extreme HyperK >= 8.4 -> classic sinusoidal Sine Wave!
    if (effectiveK >= 8.4) {
      return 0.85 * Math.sin(2 * Math.PI * p) - 0.15 * Math.cos(4 * Math.PI * p);
    }

    // PR offset in phase coordinates
    let prMs = morphology.prIntervalMs;
    if (rhythm === 'avb_1') prMs = Math.max(240, prMs);
    if (rhythm === 'avb_2_m1') {
      const stepInCycle = this.beatIndex % 4;
      prMs = 155 + stepInCycle * 65; // Progressive PR lengthening!
    }
    if (rhythm === 'wpw') prMs = 85;
    if (effectiveK >= 6.5) prMs += (effectiveK - 6.5) * 45;

    const prShift = Math.min(0.22, Math.max(0.05, (prMs / 1000) / Math.max(0.15, periodSec)));
    const qrsCenter = 0.32;
    const pCenter = Math.max(0.06, qrsCenter - prShift);

    // P-WAVE LOGIC
    if (rhythm === 'afib') {
      // Chaotic fibrillatory f-waves on baseline (no P wave)
      mv +=
        0.055 * Math.sin(2 * Math.PI * 6.4 * t) +
        0.04 * Math.sin(2 * Math.PI * 8.9 * t + 1.2) +
        0.03 * Math.cos(2 * Math.PI * 11.3 * t);
    } else if (rhythm === 'aflutter') {
      // Crisp 300 bpm negative sawtooth F-waves
      const fPhase = this.atrialPhase;
      const saw = -0.22 * (1 - 2 * fPhase) + 0.06 * Math.sin(2 * Math.PI * fPhase);
      mv += saw;
    } else if (rhythm === 'avb_3' || rhythm === 'jet') {
      // Independent marching atrial P-waves (AV dissociation in CHB & post-op PICU JET!)
      mv += 0.15 * gauss(this.atrialPhase, 0.25, 0.032);
    } else if (rhythm === 'svt') {
      // Buried/absent P wave (clean rapid narrow QRS)
      mv += 0;
    } else if (rhythm === 'junctional') {
      // Subtle inverted retrograde P right before or buried in QRS
      mv += -0.11 * gauss(p, qrsCenter - 0.055, 0.02);
    } else if (rhythm === 'mat') {
      // 3+ alternating P-wave shapes/amplitudes
      const shape = this.beatIndex % 3;
      const pAmp = shape === 0 ? 0.18 : shape === 1 ? 0.09 : -0.07;
      const pSig = shape === 1 ? 0.038 : 0.024;
      mv += pAmp * gauss(p, pCenter, pSig);
    } else {
      // Sinus P wave (flattens as K+ rises > 6.5)
      const pFlatten = effectiveK > 6.3 ? Math.max(0.08, 1 - (effectiveK - 6.3) * 0.42) : 1.0;
      mv += 0.15 * pFlatten * gauss(p, pCenter, 0.026 * wScale);
    }

    // If beat is dropped (Mobitz I / Mobitz II non-conducted P), stop before QRS!
    if (this.currentBeatDropped) {
      return mv;
    }

    // QRS COMPLEX
    const kQrsWide = effectiveK > 6.8 ? 1 + (effectiveK - 6.8) * 0.55 : 1;
    const chbWide = rhythm === 'avb_3' ? 1.75 : 1;
    const wpwWide = rhythm === 'wpw' ? 1.38 : 1;
    const svtTight = rhythm === 'svt' ? 0.85 : 1;
    const qrsSig = 0.014 * widthBoost * kQrsWide * chbWide * wpwWide * svtTight * Math.min(1.25, wScale);

    // WPW Slurred Delta Wave on QRS upstroke
    if (rhythm === 'wpw') {
      mv += 0.34 * gauss(p, qrsCenter - qrsSig * 2.2, qrsSig * 1.4);
    }

    mv += -0.14 * gauss(p, qrsCenter - qrsSig * 1.65, qrsSig * 0.7);
    mv += 1.24 * gauss(p, qrsCenter, qrsSig);
    mv += -0.28 * gauss(p, qrsCenter + qrsSig * 1.7, qrsSig * 0.85);

    // ST-SEGMENT ELEVATION / DEPRESSION + STEMI + BRUGADA
    const baseStMm =
      rhythm === 'stemi' ? Math.max(3.5, morphology.stElevationMm) : morphology.stElevationMm;
    const stMv = baseStMm * 0.1; // 1 mm = 0.1 mV
    const stCenter = qrsCenter + 0.11 * Math.min(1.25, wScale);

    if (Math.abs(stMv) > 0.01) {
      mv += stMv * gauss(p, stCenter, 0.075 * Math.min(1.2, wScale));
    }

    if (rhythm === 'brugada') {
      // Coved Type-1 ST elevation downsloping into negative T
      mv += 0.34 * gauss(p, qrsCenter + 0.055, 0.036);
      mv += -0.26 * gauss(p, qrsCenter + 0.16, 0.048);
      return mv;
    }

    // T-WAVE (Modulated by QT factor, Long QT, Wellens biphasic/inverted T, Potassium, and U-wave)
    const qt =
      rhythm === 'long_qt'
        ? Math.max(1.55, morphology.qtFactor)
        : Math.max(0.7, Math.min(1.8, morphology.qtFactor));
    const tCenter = Math.min(0.86, qrsCenter + 0.24 * qt * Math.min(1.15, wScale));

    if (rhythm === 'wellens') {
      // Classic Wellens biphasic -> deeply symmetric negative T-wave
      mv += 0.14 * gauss(p, qrsCenter + 0.15 * wScale, 0.035 * wScale);
      mv += -0.44 * gauss(p, qrsCenter + 0.25 * wScale, 0.052 * wScale);
      return mv;
    }

    // Hyperkalemia tall narrow tented T wave
    const kPeakAmp = effectiveK > 5.3 ? 1 + (effectiveK - 5.3) * 0.65 : 1;
    const kPeakWidth = effectiveK > 5.3 ? Math.max(0.42, 1 - (effectiveK - 5.3) * 0.18) : 1;
    // Hypokalemia (<3.3 mEq/L) flattens T and creates prominent U-wave
    const hypoT = effectiveK < 3.4 ? Math.max(0.25, 1 - (3.4 - effectiveK) * 0.6) : 1;
    const longQtBoost = rhythm === 'long_qt' ? 1.35 : 1;
    const tAmp = 0.30 * kPeakAmp * hypoT * (rhythm === 'avb_3' ? -0.8 : 1);
    const tSig = 0.055 * kPeakWidth * longQtBoost * Math.min(1.2, wScale);

    mv += tAmp * gauss(p, tCenter, tSig);

    // Hypokalemia U-wave
    if (effectiveK < 3.4) {
      const uAmp = Math.min(0.26, (3.4 - effectiveK) * 0.22);
      mv += uAmp * gauss(p, Math.min(0.92, tCenter + 0.13), 0.042);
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

  // Clone state forced to Lead II base for consistent projection
  const baseState: PatientState = {
    ...state,
    morphology: {
      ...state.morphology,
      leadView: 'II',
      gainMmMv: 10,
      stElevationMm: 0, // Applied per-territory below for true 12-lead localization!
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

  const effectiveHr = Math.max(0, state.hr);
  const periodSec = effectiveHr > 5 ? 60 / effectiveHr : 1;

  for (let i = 0; i < count; i++) {
    const t = i * dt;
    const res = synth.step(baseState, dt);
    const rawII = res.voltageMv;
    const phase = effectiveHr > 5 ? (t / periodSec) % 1 : 0;
    const stPulse = gauss(phase, 0.43, 0.08);

    (Object.keys(leads) as (keyof Lead12Sample)[]).forEach((lead) => {
      const proj = LEAD_PROJECTION[lead];
      let val = rawII * proj.r;

      // Authentic precordial rS progression in V1 & V2 during QRS while preserving repolarization T-wave polarity
      if (
        (lead === 'V1' || lead === 'V2') &&
        state.rhythm !== 'vfib_coarse' &&
        state.rhythm !== 'vfib_fine' &&
        state.rhythm !== 'asystole'
      ) {
        if (phase < 0.42) {
          val =
            lead === 'V1'
              ? -0.62 * rawII + 0.24 * gauss(phase, 0.30, 0.015)
              : -0.35 * rawII + 0.48 * gauss(phase, 0.31, 0.016);
        } else if (lead === 'V1' && state.rhythm !== 'wellens') {
          val = rawII * proj.t;
        }
      }

      // Brugada Type-1 is classically localized to V1 and V2
      if (state.rhythm === 'brugada' && (lead === 'V1' || lead === 'V2')) {
        val += 0.38 * gauss(phase, 0.37, 0.036) - 0.28 * gauss(phase, 0.48, 0.048);
      }

      // Wellens deeply inverted symmetric T-waves classically localize to V2–V3
      if (state.rhythm === 'wellens' && (lead === 'V2' || lead === 'V3')) {
        val += -0.45 * gauss(phase, 0.56, 0.055);
      }

      // Territory-specific STEMI elevation + reciprocal depression
      if (Math.abs(baseStMm) > 0.1) {
        const w = territory !== 'none' ? territoryWeights[lead] ?? 0 : lead === 'II' ? 1 : 0.35;
        val += baseStMm * 0.1 * w * stPulse;
      }

      leads[lead].push(val);
    });
  }

  return leads;
}
