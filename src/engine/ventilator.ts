/**
 * ICU Mechanical Ventilator Physics & Waveform Engine (Pressure, Flow, Volume).
 * Simulates AC-VC, AC-PC, and PSV modes with real respiratory mechanics (Resistance & Compliance)
 * for Normal, Bronchospasm/Mucus Plug, ARDS, Pneumothorax, and Auto-PEEP.
 */
import type { VentilatorState } from '../types/monitor';

export interface VentSample {
  pressureCmH2O: number; // 0..60
  flowLpm: number;       // -80..+80
  volumeMl: number;      // 0..900
}

export interface VentTelemetry {
  pip: number;       // Peak Inspiratory Pressure (cmH2O)
  pplat: number;     // Plateau Pressure (cmH2O)
  peepTotal: number; // Set PEEP + Auto-PEEP (cmH2O)
  autoPeep: number;
  minuteVentL: number;
  compliance: number; // mL/cmH2O
  resistance: number; // cmH2O/L/s
  alarmText: string | null;
}

export function getVentMechanics(vent: VentilatorState): {
  compliance: number;
  resistance: number;
  autoPeep: number;
} {
  switch (vent.pathology) {
    case 'bronchospasm':
      // Severe airway resistance (mucus plug / status asthmaticus), normal compliance -> High PIP, Normal Pplat!
      return { compliance: 58, resistance: 28, autoPeep: 3 };
    case 'ards':
      // Stiff lungs -> High PIP AND High Pplat!
      return { compliance: 24, resistance: 11, autoPeep: 1 };
    case 'pneumothorax':
      // Critical compliance collapse + high pressure
      return { compliance: 18, resistance: 18, autoPeep: 2 };
    case 'auto_peep':
      // Air trapping: expiratory flow fails to return to zero
      return { compliance: 65, resistance: 22, autoPeep: 7 };
    default:
      return { compliance: 60, resistance: 7, autoPeep: 0 };
  }
}

export function computeVentTelemetry(vent: VentilatorState): VentTelemetry {
  const { compliance, resistance, autoPeep } = getVentMechanics(vent);
  const cycleSec = 60 / Math.max(6, vent.rrSet);
  // Active inspiratory delivery typically runs ~0.6–0.9s (45–60 L/min in adult AC-VC) plus inspiratory hold
  const rawInspSec = cycleSec / (1 + Math.max(1, vent.ieRatio));
  const activeDeliverySec = Math.min(0.8, Math.max(0.35, rawInspSec * 0.72));
  const flowLs = Math.max(0.75, (vent.vtMl / 1000) / activeDeliverySec);

  const peepTotal = vent.peep + autoPeep;
  const pplat = Math.round(peepTotal + vent.vtMl / compliance);
  const resistiveDrop = Math.round(flowLs * resistance);
  const pip =
    vent.mode === 'AC-PC'
      ? Math.round(peepTotal + vent.pressureSupport + 8)
      : vent.mode === 'PSV'
      ? Math.round(peepTotal + vent.pressureSupport)
      : pplat + resistiveDrop;

  const minuteVentL = Number(((vent.vtMl * vent.rrSet) / 1000).toFixed(1));

  let alarmText: string | null = null;
  if (pip >= 40) alarmText = `HIGH PEAK PRESSURE (${pip} cmH₂O)`;
  else if (pplat >= 30) alarmText = `HIGH PLATEAU PRESSURE (${pplat} cmH₂O) — LUNG PROTECTIVE LIMIT`;
  else if (autoPeep >= 5) alarmText = `AUTO-PEEP / AIR TRAPPING (+${autoPeep} cmH₂O)`;

  return {
    pip,
    pplat,
    peepTotal,
    autoPeep,
    minuteVentL,
    compliance,
    resistance,
    alarmText,
  };
}

export class VentilatorSynthesizer {
  private phase = 0;

  public reset(): void {
    this.phase = 0;
  }

  public step(vent: VentilatorState, dt: number): VentSample {
    const rr = Math.max(6, Math.min(45, vent.rrSet));
    this.phase = (this.phase + dt * (rr / 60)) % 1.0;

    const inspFrac = 1 / (1 + Math.max(1, vent.ieRatio));
    const tel = computeVentTelemetry(vent);
    const p = this.phase;

    if (p < inspFrac) {
      const f = p / inspFrac; // 0..1 during inspiration
      if (vent.mode === 'AC-VC') {
        // Square flow, linearly rising pressure with slight end-inspiratory pause to show Pplat
        const isPause = f > 0.85;
        const flowLpm = isPause ? 0 : (vent.vtMl / 1000) / (inspFrac * (60 / rr) * 0.85) * 60;
        const volFrac = isPause ? 1 : f / 0.85;
        const pressure = isPause
          ? tel.pplat
          : tel.peepTotal + (tel.pip - tel.peepTotal) * (0.38 + 0.62 * volFrac);
        return {
          pressureCmH2O: pressure,
          flowLpm,
          volumeMl: vent.vtMl * volFrac,
        };
      }
      // AC-PC / PSV: Square pressure, decelerating exponential flow
      const peakFlow = (vent.vtMl / 1000) * 145;
      const flowLpm = peakFlow * Math.exp(-2.4 * f);
      const volFrac = 1 - Math.exp(-3.1 * f);
      const pressure = tel.peepTotal + (tel.pip - tel.peepTotal) * Math.min(1, f * 8);
      return {
        pressureCmH2O: pressure,
        flowLpm,
        volumeMl: vent.vtMl * Math.min(1, volFrac / (1 - Math.exp(-3.1))),
      };
    }

    // Expiration phase
    const ef = (p - inspFrac) / (1 - inspFrac); // 0..1 during expiration
    const tau = vent.pathology === 'bronchospasm' || vent.pathology === 'auto_peep' ? 1.55 : 4.2;
    const peakExpFlow = vent.pathology === 'bronchospasm' ? -36 : -56;
    const expFlow = peakExpFlow * Math.exp(-tau * ef);
    const remainingVol = vent.vtMl * Math.exp(-tau * ef);
    const pressure = tel.peepTotal + (tel.pplat - tel.peepTotal) * Math.exp(-8 * ef);

    return {
      pressureCmH2O: Math.max(vent.peep, pressure),
      flowLpm: expFlow,
      volumeMl: Math.max(0, remainingVol),
    };
  }
}
