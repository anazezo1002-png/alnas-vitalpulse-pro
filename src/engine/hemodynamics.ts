/**
 * Coupled Hemodynamic & Respiratory Waveform Synthesizer:
 * - SpO2 Plethysmograph (phase-locked to ECG R-peak with Pulse Transit Time delay & TCP capture support)
 * - Arterial Blood Pressure (ABP) with C0-smooth beat onset, physiological systolic duration, and 5 morphologies
 * - Capnography (EtCO2) with 7 distinct clinical morphologies + BVM CPR rescue ventilation
 * - Thoracic Impedance Respiration
 */
import type { PatientState } from '../types/monitor';
import { getEffectiveHr, isPatientPulseless, isTcpCapturing } from './clinicalHelpers';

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
    this.pulseQueueSec.push(this.timeSec + 0.18);
    if (this.pulseQueueSec.length > 8) {
      this.pulseQueueSec.shift();
    }
  }

  public step(state: PatientState, dt: number): HemodynamicSample {
    this.timeSec += dt;

    while (this.pulseQueueSec.length > 0 && this.pulseQueueSec[0] <= this.timeSec) {
      this.pulseQueueSec.shift();
      this.activePulseAge = 0;
    }
    this.activePulseAge += dt;

    const tcpCapturing = isTcpCapturing(state);
    const effectiveHr = Math.max(1, getEffectiveHr(state));
    const beatPeriod = Math.max(0.14, 60 / effectiveHr);
    // Physiological systolic reference prevents severe bradycardia from stretching systole to >700 ms
    const sysRefPeriod = Math.min(beatPeriod, 0.85);
    const pulseNorm = this.activePulseAge / sysRefPeriod;

    const isPulseless = isPatientPulseless(state) || (state.sbp <= 5 && !tcpCapturing);
    const effSbp = tcpCapturing && state.sbp <= 5 ? 92 : state.sbp;
    const effDbp = tcpCapturing && state.sbp <= 5 ? 58 : state.dbp;

    // 1. SpO2 PLETHYSMOGRAM
    let pleth = 0.08;
    if (isPulseless) {
      if (state.cprActive) {
        const cprPhase = (this.timeSec * (110 / 60)) % 1;
        pleth = 0.12 + 0.42 * Math.exp(-Math.pow((cprPhase - 0.3) / 0.18, 2));
      } else {
        pleth = 0.08 + 0.008 * Math.sin(this.timeSec * 2.4);
      }
    } else if (pulseNorm < 1.15) {
      const perfusionScale =
        state.abpVariant === 'poor'
          ? 0.38
          : Math.max(0.25, Math.min(1.0, (effSbp - effDbp) / 42));
      const systolic = Math.exp(-Math.pow((pulseNorm - 0.22) / 0.14, 2));
      const dicrotic = 0.36 * Math.exp(-Math.pow((pulseNorm - 0.52) / 0.17, 2));
      const onsetWindow = Math.min(1, pulseNorm / 0.08);
      const respMod = 1 + 0.05 * Math.sin(2 * Math.PI * this.respPhase);
      pleth = 0.1 + 0.82 * perfusionScale * respMod * onsetWindow * Math.min(1, systolic + dicrotic);
    }

    // 2. ARTERIAL BLOOD PRESSURE (ABP)
    let abpMmHg = effDbp;
    if (isPulseless) {
      if (state.cprActive) {
        const cprPhase = (this.timeSec * (110 / 60)) % 1;
        abpMmHg = 18 + 52 * Math.exp(-Math.pow((cprPhase - 0.28) / 0.16, 2));
      } else {
        abpMmHg = 6 + 0.8 * Math.sin(this.timeSec * 1.9);
      }
    } else {
      const pp = Math.max(0, effSbp - effDbp);
      let shape = 0;
      if (pulseNorm < 1.25) {
        const onsetBlend = Math.min(1, pulseNorm / 0.10);
        const upstroke = Math.exp(-Math.pow((pulseNorm - 0.17) / 0.10, 2));
        const dicroticNotch = 0.34 * Math.exp(-Math.pow((pulseNorm - 0.45) / 0.15, 2));
        // Diastolic runoff smoothly fades in after systolic upstroke (zero vertical cliff at beat onset!)
        const diastolicGate = pulseNorm <= 0.16 ? 0 : Math.min(1, (pulseNorm - 0.16) / 0.14);
        const runoff = diastolicGate * Math.max(0, (1 - pulseNorm / 1.25) * 0.22);

        if (state.abpVariant === 'underdamped') {
          const ring = 0.24 * onsetBlend * Math.exp(-pulseNorm * 6) * Math.sin(pulseNorm * 26);
          shape = Math.max(0, Math.min(1.22, onsetBlend * (upstroke * 1.12 + dicroticNotch) + ring));
        } else if (state.abpVariant === 'overdamped') {
          shape = 0.72 * onsetBlend * Math.exp(-Math.pow((pulseNorm - 0.32) / 0.24, 2));
        } else if (state.abpVariant === 'poor') {
          shape = 0.55 * onsetBlend * (upstroke + 0.18 * dicroticNotch);
        } else {
          shape = Math.min(1.0, onsetBlend * (upstroke + dicroticNotch) + runoff);
        }
      }
      abpMmHg = effDbp + pp * shape;
    }

    // 3. RESPIRATION & CAPNOGRAPHY (EtCO2)
    // During active CPR on an arrest rhythm (rr === 0), simulate AHA BVM rescue breaths at 10/min
    const effectiveRr =
      state.capnoVariant === 'apnea'
        ? 0
        : state.cprActive && state.rr === 0
        ? 10
        : Math.max(0, Math.min(80, state.rr));

    if (effectiveRr > 0.5) {
      this.respPhase = (this.respPhase + dt * (effectiveRr / 60)) % 1.0;
    }

    const resp = effectiveRr < 0.5 ? 0 : Math.sin(2 * Math.PI * this.respPhase);
    const etco2MmHg = this.computeCapnography(state, effectiveRr, isPulseless);

    return {
      pleth,
      abpMmHg,
      etco2MmHg,
      resp,
    };
  }

  private computeCapnography(state: PatientState, effectiveRr: number, isPulseless: boolean): number {
    const target = Math.max(0, state.etco2);
    if (effectiveRr < 0.5 || state.capnoVariant === 'apnea' || target <= 0.5) {
      return 0;
    }

    const p = this.respPhase;
    const variant = state.capnoVariant;
    const baseline = variant === 'rebreathing' ? Math.min(12, target * 0.26) : 0;

    if (p < 0.36) {
      return baseline;
    }

    if (variant === 'bronchospasm') {
      if (p < 0.90) {
        const expFrac = (p - 0.36) / 0.54;
        return baseline + (target - baseline) * Math.pow(expFrac, 0.55);
      }
      const dropFrac = (p - 0.90) / 0.10;
      return baseline + (target - baseline) * Math.max(0, 1 - dropFrac * 1.4);
    }

    if (variant === 'cpr_low') {
      const cap = isPulseless ? Math.min(target, 18) : target;
      if (p < 0.44) return cap * ((p - 0.36) / 0.08);
      if (p < 0.88) return cap * (0.94 + 0.06 * ((p - 0.44) / 0.44));
      return cap * Math.max(0, 1 - (p - 0.88) / 0.10);
    }

    if (variant === 'hypoventilation') {
      // Prolonged broad elevated alveolar plateau
      const plateauPeak = Math.max(target, 48);
      if (p < 0.41) {
        const rise = (p - 0.36) / 0.05;
        return baseline + (plateauPeak - baseline) * (rise * rise * (3 - 2 * rise));
      }
      if (p < 0.94) {
        const frac = (p - 0.41) / 0.53;
        return baseline + (plateauPeak - baseline) * (0.93 + 0.07 * frac);
      }
      return baseline + (plateauPeak - baseline) * Math.max(0, 1 - (p - 0.94) / 0.06);
    }

    if (variant === 'hyperventilation') {
      // Short narrow rapid-washout capnogram plateau
      const plateauPeak = Math.min(target, 28);
      if (p < 0.43) {
        const rise = (p - 0.36) / 0.07;
        return baseline + (plateauPeak - baseline) * (rise * rise * (3 - 2 * rise));
      }
      if (p < 0.78) {
        const frac = (p - 0.43) / 0.35;
        return baseline + (plateauPeak - baseline) * (0.95 + 0.05 * frac);
      }
      return baseline + (plateauPeak - baseline) * Math.max(0, 1 - (p - 0.78) / 0.08);
    }

    // Standard rectangular capnogram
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
