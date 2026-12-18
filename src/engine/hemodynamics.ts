/**
 * Coupled Hemodynamic & Respiratory Waveform Synthesizer:
 * - SpO2 Plethysmograph (phase-locked to ECG R-peak with Pulse Transit Time delay)
 * - Arterial Blood Pressure (ABP) with 5 SimMon morphologies (Normal, Poor, Under/Over-damped, Pulseless)
 * - Capnography (EtCO2) with 7 clinical morphologies (Normal, Shark-Fin Bronchospasm, Hypo/Hypervent, Rebreathing, CPR, Apnea)
 * - Thoracic Impedance Respiration
 */
import type { PatientState } from '../types/monitor';

export interface HemodynamicSample {
  pleth: number;    // 0..1 normalized
  abpMmHg: number;  // real mmHg value
  etco2MmHg: number; // real mmHg value
  resp: number;     // -1..+1 normalized
}

export class HemodynamicSynthesizer {
  private timeSec = 0;
  private pulseQueueSec: number[] = [];
  private activePulseAge = 99;
  private respPhase = 0;

  public reset(): void {
    this.timeSec = 0;
    this.pulseQueueSec = [];
    this.activePulseAge = 99;
    this.respPhase = 0;
  }

  /** Called by ECG synthesizer whenever a mechanical cardiac contraction occurs. */
  public notifyMechanicalBeat(): void {
    // Queue pulse arrival after physiological Pulse Transit Time (~180 ms)
    this.pulseQueueSec.push(this.timeSec + 0.18);
    if (this.pulseQueueSec.length > 8) {
      this.pulseQueueSec.shift();
    }
  }

  public step(state: PatientState, dt: number): HemodynamicSample {
    this.timeSec += dt;

    // Dequeue mechanical pulse wave once PTT elapses
    while (this.pulseQueueSec.length > 0 && this.pulseQueueSec[0] <= this.timeSec) {
      this.pulseQueueSec.shift();
      this.activePulseAge = 0;
    }
    this.activePulseAge += dt;

    const effectiveHr = Math.max(1, state.hr);
    const beatPeriod = Math.max(0.14, 60 / effectiveHr);
    const pulseNorm = this.activePulseAge / beatPeriod; // 0..1 within beat

    const isPulseless =
      state.pulseless ||
      state.abpVariant === 'pulseless' ||
      state.rhythm === 'asystole' ||
      state.rhythm === 'vfib_coarse' ||
      state.rhythm === 'vfib_fine' ||
      state.rhythm === 'pea' ||
      state.sbp <= 5;

    // 1. SpO2 PLETHYSMOGRAM
    let pleth = 0.08;
    if (isPulseless) {
      if (state.cprActive) {
        // Mechanical CPR compressions produce artificial pulsatile waves at 110/min
        const cprPhase = (this.timeSec * (110 / 60)) % 1;
        pleth = 0.12 + 0.42 * Math.exp(-Math.pow((cprPhase - 0.3) / 0.18, 2));
      } else {
        pleth = 0.08 + 0.008 * Math.sin(this.timeSec * 2.4);
      }
    } else if (pulseNorm < 1.15) {
      const perfusionScale =
        state.abpVariant === 'poor'
          ? 0.38
          : Math.max(0.25, Math.min(1.0, (state.sbp - state.dbp) / 42));
      const systolic = Math.exp(-Math.pow((pulseNorm - 0.22) / 0.14, 2));
      const dicrotic = 0.36 * Math.exp(-Math.pow((pulseNorm - 0.52) / 0.17, 2));
      const respMod = 1 + 0.05 * Math.sin(2 * Math.PI * this.respPhase);
      pleth = 0.1 + 0.82 * perfusionScale * respMod * Math.min(1, systolic + dicrotic);
    }

    // 2. ARTERIAL BLOOD PRESSURE (ABP)
    let abpMmHg = state.dbp;
    if (isPulseless) {
      if (state.cprActive) {
        const cprPhase = (this.timeSec * (110 / 60)) % 1;
        abpMmHg = 18 + 52 * Math.exp(-Math.pow((cprPhase - 0.28) / 0.16, 2));
      } else {
        abpMmHg = 6 + 0.8 * Math.sin(this.timeSec * 1.9);
      }
    } else {
      const pp = Math.max(0, state.sbp - state.dbp);
      let shape = 0;
      if (pulseNorm < 1.15) {
        const upstroke = Math.exp(-Math.pow((pulseNorm - 0.17) / 0.1, 2));
        const dicroticNotch = 0.34 * Math.exp(-Math.pow((pulseNorm - 0.45) / 0.15, 2));
        const runoff = Math.max(0, (1 - pulseNorm) * 0.22);

        if (state.abpVariant === 'underdamped') {
          // Sharp overshoot ring (catheter whip)
          const ring = 0.24 * Math.exp(-pulseNorm * 6) * Math.sin(pulseNorm * 26);
          shape = Math.max(0, Math.min(1.22, upstroke * 1.12 + dicroticNotch + ring));
        } else if (state.abpVariant === 'overdamped') {
          // Blunted slurred peak, absent dicrotic notch
          shape = 0.72 * Math.exp(-Math.pow((pulseNorm - 0.32) / 0.24, 2));
        } else if (state.abpVariant === 'poor') {
          shape = 0.55 * (upstroke + 0.18 * dicroticNotch);
        } else {
          shape = Math.min(1.0, upstroke + dicroticNotch + runoff);
        }
      }
      abpMmHg = state.dbp + pp * shape;
    }

    // 3. RESPIRATION & CAPNOGRAPHY (EtCO2)
    const effectiveRr =
      state.capnoVariant === 'apnea' ? 0 : Math.max(0, Math.min(80, state.rr));

    if (effectiveRr > 0.5) {
      this.respPhase = (this.respPhase + dt * (effectiveRr / 60)) % 1.0;
    }

    const resp =
      effectiveRr < 0.5 ? 0 : Math.sin(2 * Math.PI * this.respPhase);

    const etco2MmHg = this.computeCapnography(state, effectiveRr);

    return {
      pleth,
      abpMmHg,
      etco2MmHg,
      resp,
    };
  }

  private computeCapnography(state: PatientState, effectiveRr: number): number {
    const target = Math.max(0, state.etco2);
    if (effectiveRr < 0.5 || state.capnoVariant === 'apnea' || target <= 0.5) {
      return 0;
    }

    const p = this.respPhase; // 0..0.38 inspiration (baseline 0), 0.38..0.95 expiration plateau
    const variant = state.capnoVariant;
    const baseline = variant === 'rebreathing' ? Math.min(12, target * 0.26) : 0;

    if (p < 0.36) {
      return baseline;
    }

    if (variant === 'bronchospasm') {
      // Classic Asthma / COPD "Shark-Fin" upsloping Phase III!
      if (p < 0.90) {
        const expFrac = (p - 0.36) / 0.54;
        return baseline + (target - baseline) * Math.pow(expFrac, 0.55);
      }
      const dropFrac = (p - 0.90) / 0.10;
      return baseline + (target - baseline) * Math.max(0, 1 - dropFrac * 1.4);
    }

    if (variant === 'cpr_low') {
      // Low perfusion plateau during CPR (typically 10–18 mmHg)
      const cap = Math.min(target, 18);
      if (p < 0.44) return cap * ((p - 0.36) / 0.08);
      if (p < 0.88) return cap * (0.94 + 0.06 * ((p - 0.44) / 0.44));
      return cap * Math.max(0, 1 - (p - 0.88) / 0.10);
    }

    // Standard rectangular capnogram (Phase II upstroke -> Phase III gentle alveolar upslope -> Phase 0 downstroke)
    if (p < 0.42) {
      const rise = (p - 0.36) / 0.06;
      return baseline + (target - baseline) * (rise * rise * (3 - 2 * rise));
    }
    if (p < 0.89) {
      const plateauFrac = (p - 0.42) / 0.47;
      return baseline + (target - baseline) * (0.92 + 0.08 * plateauFrac);
    }
    const fall = Math.min(1, (p - 0.89) / 0.08);
    return baseline + (target - baseline) * (1 - fall);
  }
}
