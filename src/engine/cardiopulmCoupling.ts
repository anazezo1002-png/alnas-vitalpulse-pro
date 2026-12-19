/**
 * Cardiopulmonary Coupling Engine & 6 Integrated ICU/PICU Cause → Effect Clinical Cases.
 * Pure deterministic physiology bridge connecting Dräger Ventilator mechanics (PEEP, Auto-PEEP,
 * FiO2, MVe, Tension PTX, Fontan PVR, Disconnect) to Bedside Cardiac Monitor vitals & ABG.
 * Executed ONLY on originator actions (never inside onRemoteState) to guarantee zero sync loops.
 */
import type { PatientProfileId, PatientState, VentilatorState } from '../types/monitor';
import { PATIENT_PROFILES } from './patientProfiles';
import { isPatientPulseless } from './clinicalHelpers';
import { computeVentTelemetry, createDefaultVentState, type VentTelemetry } from './ventilator';

export interface CoupledIcuCase {
  id: string;
  name: string;
  shortName: string;
  profile: PatientProfileId;
  badge: string;
  causeSummary: string;
  effectSummary: string;
  actionSummary: string;
  interventionLabel: string;
  /** Initial combined cardiac + ventilator state patch when launching the case. */
  initialPatch: Partial<PatientState>;
  /** Recovery state patch when clicking the 1-tap Bedside Rescue Intervention button. */
  interventionPatch: Partial<PatientState>;
  interventionToast: string;
}

export interface LiveReasoningStrip {
  title: string;
  subtitle: string;
  severity: 'normal' | 'warning' | 'critical';
  causeText: string;
  effectText: string;
  actionText: string;
  caseId: string | null;
  interventionLabel: string | null;
}

export const COUPLED_ICU_CASES: CoupledIcuCase[] = [
  {
    id: 'tension_ptx',
    name: 'Tension Pneumothorax → Obstructive Shock',
    shortName: 'Tension PTX',
    profile: 'adult',
    badge: 'CRITICAL',
    causeSummary: '↑Intrathoracic Pressure · PIP 46 / Pplat 38 · Cdyn 18',
    effectSummary: 'IVC Compression → ↓Preload → BP 72/44 · ↑CVP 19 · HR 142 · SpO₂ 84%',
    actionSummary: 'Immediate Needle Decompression (2nd ICS MCL) + 100% FiO₂',
    interventionLabel: 'Simulate Needle Decompression',
    initialPatch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Al Nas CCU 04 · Adult (70 kg)',
      rhythm: 'sinus_tachy',
      hr: 142,
      sbp: 72,
      dbp: 44,
      spo2: 84,
      etco2: 24,
      rr: 22,
      cvp: 19,
      pulseless: false,
      abpVariant: 'poor',
      capnoVariant: 'cpr_low',
      lungSound: 'absent_right',
      heartSound: 'muffled',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: false,
        vtMl: 480,
        rrSet: 16,
        peep: 6,
        fio2: 80,
        pathology: 'pneumothorax',
        couplingEnabled: true,
        activeCoupledCaseId: 'tension_ptx',
      },
    },
    interventionPatch: {
      rhythm: 'nsr',
      hr: 92,
      sbp: 116,
      dbp: 72,
      spo2: 98,
      etco2: 37,
      rr: 16,
      cvp: 8,
      abpVariant: 'normal',
      capnoVariant: 'normal',
      lungSound: 'clear',
      heartSound: 'normal',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: true,
        vtMl: 480,
        rrSet: 16,
        peep: 5,
        fio2: 100,
        pathology: 'normal',
        couplingEnabled: true,
        activeCoupledCaseId: null,
      },
    },
    interventionToast: 'Needle Decompression performed — PIP normalized, venous return & BP recovered!',
  },
  {
    id: 'auto_peep_shock',
    name: 'Severe Auto-PEEP / Dynamic Hyperinflation',
    shortName: 'Auto-PEEP Shock',
    profile: 'adult',
    badge: 'HEMODYNAMIC',
    causeSummary: 'Incomplete Exhalation · Flow ≠ 0 at End-Exp · PEEPi +7 mbar',
    effectSummary: 'Air Trapping → ↓Venous Return → BP 78/48 · ↑CVP 17 · EtCO₂ 56',
    actionSummary: 'Disconnect 15s (Decompress) + Lower RR → 10/min & Lengthen Te',
    interventionLabel: 'Decompress & Lower RR → 10',
    initialPatch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Al Nas CCU 04 · COPD Exacerbation',
      rhythm: 'sinus_tachy',
      hr: 128,
      sbp: 78,
      dbp: 48,
      spo2: 89,
      etco2: 56,
      rr: 26,
      cvp: 17,
      pulseless: false,
      abpVariant: 'poor',
      capnoVariant: 'bronchospasm',
      lungSound: 'wheezes',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: false,
        vtMl: 500,
        rrSet: 26,
        peep: 8,
        tiSec: 1.1,
        fio2: 60,
        pathology: 'auto_peep',
        asynchrony: 'ineffective_effort',
        couplingEnabled: true,
        activeCoupledCaseId: 'auto_peep_shock',
      },
    },
    interventionPatch: {
      rhythm: 'nsr',
      hr: 88,
      sbp: 118,
      dbp: 74,
      spo2: 96,
      etco2: 43,
      rr: 10,
      cvp: 8,
      abpVariant: 'normal',
      capnoVariant: 'normal',
      lungSound: 'clear',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: true,
        vtMl: 440,
        rrSet: 10,
        peep: 5,
        tiSec: 0.9,
        fio2: 50,
        pathology: 'normal',
        asynchrony: 'none',
        couplingEnabled: true,
        activeCoupledCaseId: null,
      },
    },
    interventionToast: 'Auto-PEEP cleared (RR 10, prolonged Te) — Venous return & BP rebounded!',
  },
  {
    id: 'mucus_plug_asthma',
    name: 'Mucus Plug / Severe Bronchospasm (↑PIP vs Normal Pplat)',
    shortName: 'Mucus Plug',
    profile: 'adult',
    badge: 'AIRWAY',
    causeSummary: '↑Airway Resistance (Raw 28) · Insp Hold proves PIP 43 vs Pplat 19',
    effectSummary: 'Shark-Fin EtCO₂ 54 · SpO₂ 87% · HR 126 · Expiratory Wheezes',
    actionSummary: 'In-Line ETT Suctioning + Nebulized Albuterol / Ipratropium',
    interventionLabel: 'Suction ETT + Bronchodilator',
    initialPatch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Al Nas CCU 04 · Status Asthmaticus',
      rhythm: 'sinus_tachy',
      hr: 126,
      sbp: 112,
      dbp: 70,
      spo2: 87,
      etco2: 54,
      rr: 18,
      cvp: 9,
      pulseless: false,
      abpVariant: 'normal',
      capnoVariant: 'bronchospasm',
      lungSound: 'wheezes',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: false,
        vtMl: 480,
        rrSet: 16,
        peep: 5,
        fio2: 65,
        pathology: 'bronchospasm',
        couplingEnabled: true,
        activeCoupledCaseId: 'mucus_plug_asthma',
      },
    },
    interventionPatch: {
      rhythm: 'nsr',
      hr: 86,
      sbp: 120,
      dbp: 76,
      spo2: 98,
      etco2: 39,
      rr: 14,
      capnoVariant: 'normal',
      lungSound: 'clear',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: false,
        vtMl: 480,
        rrSet: 14,
        peep: 5,
        fio2: 40,
        pathology: 'normal',
        couplingEnabled: true,
        activeCoupledCaseId: null,
      },
    },
    interventionToast: 'ETT suctioned & bronchodilator given — Airway resistance & PIP dropped to normal!',
  },
  {
    id: 'severe_ards',
    name: 'Severe ARDS Stiff Lung (P-V Overdistension Beak)',
    shortName: 'ARDS Stiff Lung',
    profile: 'adult',
    badge: 'LUNG PROTECT',
    causeSummary: 'Stiff Lung (Cdyn 24) · High Pplat 32 · ΔP 22 · P-V Loop Bird-Beak',
    effectSummary: 'Refractory Shunt Hypoxemia · SpO₂ 83% · PaO₂ 56 · pH 7.26 · Crackles',
    actionSummary: 'ARDSNet Lung-Protective VT 6 mL/kg (420 mL) + PEEP 12 + FiO₂ 80%',
    interventionLabel: 'Apply ARDSNet (6 mL/kg + PEEP 12)',
    initialPatch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Al Nas ICU 03 · Severe ARDS (70 kg)',
      rhythm: 'sinus_tachy',
      hr: 118,
      sbp: 104,
      dbp: 64,
      spo2: 83,
      etco2: 48,
      rr: 24,
      cvp: 12,
      pulseless: false,
      abpVariant: 'normal',
      capnoVariant: 'hypoventilation',
      lungSound: 'crackles',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'PC-BIPAP',
        autoFlow: true,
        vtMl: 580,
        pinsp: 34,
        rrSet: 18,
        peep: 8,
        fio2: 60,
        pathology: 'ards',
        asynchrony: 'double_trigger',
        couplingEnabled: true,
        activeCoupledCaseId: 'severe_ards',
      },
    },
    interventionPatch: {
      rhythm: 'nsr',
      hr: 94,
      sbp: 110,
      dbp: 68,
      spo2: 94,
      etco2: 42,
      rr: 22,
      capnoVariant: 'normal',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: true,
        vtMl: 420,
        rrSet: 22,
        peep: 12,
        fio2: 80,
        pathology: 'ards',
        asynchrony: 'none',
        couplingEnabled: true,
        activeCoupledCaseId: null,
      },
    },
    interventionToast: 'ARDSNet 6 mL/kg + PEEP 12 applied — Pplat & Driving Pressure back in safe zone!',
  },
  {
    id: 'fontan_picu_peep',
    name: 'Al Nas PICU: Post-Op Fontan / Glenn High-PEEP Collapse',
    shortName: 'PICU Fontan PEEP',
    profile: 'infant',
    badge: 'PICU 16441',
    causeSummary: 'Babylog VN800 High PEEP (12 mbar) → ↑PVR blocks passive pulmonary flow',
    effectSummary: 'Infant (6 kg) Preload Drop → BP 54/32 · ↑CVP 18 · SpO₂ 76% · HR 174',
    actionSummary: 'Lower PEEP → 4 mbar + Low-Mean-Pressure PC-AC+VG (6 mL/kg = 36 mL)',
    interventionLabel: 'Lower PEEP → 4 + Babylog VG',
    initialPatch: {
      profile: 'infant',
      weightKg: 6,
      patientLabel: 'Al Nas Congenital PICU 01 · Post-Op Glenn (6 kg)',
      rhythm: 'sinus_tachy',
      hr: 174,
      sbp: 54,
      dbp: 32,
      spo2: 76,
      etco2: 26,
      rr: 36,
      cvp: 18,
      pulseless: false,
      abpVariant: 'poor',
      capnoVariant: 'cpr_low',
      lungSound: 'clear',
      vent: {
        ...createDefaultVentState('infant'),
        enabled: true,
        mode: 'PC-AC+VG',
        volumeGuarantee: true,
        vtMl: 42,
        rrSet: 34,
        peep: 12,
        fio2: 60,
        pathology: 'postop_fontan_picu',
        couplingEnabled: true,
        activeCoupledCaseId: 'fontan_picu_peep',
      },
    },
    interventionPatch: {
      rhythm: 'nsr',
      hr: 138,
      sbp: 82,
      dbp: 48,
      spo2: 86,
      etco2: 36,
      rr: 30,
      cvp: 11,
      abpVariant: 'normal',
      capnoVariant: 'normal',
      vent: {
        ...createDefaultVentState('infant'),
        enabled: true,
        mode: 'PC-AC+VG',
        volumeGuarantee: true,
        vtMl: 36,
        rrSet: 30,
        peep: 4,
        fio2: 45,
        pathology: 'normal',
        couplingEnabled: true,
        activeCoupledCaseId: null,
      },
    },
    interventionToast: 'PEEP lowered to 4 mbar on Babylog VN800 — Passive pulmonary flow & Infant BP recovered!',
  },
  {
    id: 'circuit_disconnect',
    name: 'ETT Disconnection / Massive Cuff Leak',
    shortName: 'Circuit Disconnect',
    profile: 'adult',
    badge: 'EMERGENCY',
    causeSummary: 'Paw 1 mbar · VTe 0 mL · MVe 0.0 L/min · IEC High-Priority Disconnect',
    effectSummary: 'Apnea Capnogram Flatline · Rapid Desaturation SpO₂ 74% · Hypoxic Brady 52',
    actionSummary: 'Reconnect Ventilator Circuit Immediately + Activate O₂ 100% Boost',
    interventionLabel: 'Reconnect Circuit + O₂ 100%',
    initialPatch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Al Nas CCU 04 · Adult (70 kg)',
      rhythm: 'sinus_brady',
      hr: 52,
      sbp: 92,
      dbp: 58,
      spo2: 74,
      etco2: 0,
      rr: 0,
      cvp: 7,
      pulseless: false,
      abpVariant: 'normal',
      capnoVariant: 'apnea',
      lungSound: 'absent_right',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        vtMl: 480,
        rrSet: 14,
        peep: 5,
        fio2: 40,
        pathology: 'disconnect',
        couplingEnabled: true,
        activeCoupledCaseId: 'circuit_disconnect',
      },
    },
    interventionPatch: {
      rhythm: 'nsr',
      hr: 82,
      sbp: 120,
      dbp: 76,
      spo2: 98,
      etco2: 38,
      rr: 14,
      capnoVariant: 'normal',
      lungSound: 'clear',
      vent: {
        ...createDefaultVentState('adult'),
        enabled: true,
        mode: 'VC-CMV',
        vtMl: 480,
        rrSet: 14,
        peep: 5,
        fio2: 100,
        pathology: 'normal',
        couplingEnabled: true,
        activeCoupledCaseId: null,
      },
    },
    interventionToast: 'Circuit reconnected + 100% O₂ delivered — Ventilation & SpO₂ restored!',
  },
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure steady-state baseline-offset cardiopulmonary response when ventilator settings/pathology change.
 * Returns {} when couplingEnabled is false, ensuring zero unwanted side effects.
 */
export function computeCardiopulmPatch(
  state: PatientState,
  nextVent: VentilatorState
): Partial<PatientState> {
  if (!nextVent.couplingEnabled) return {};

  const profile = state.profile || 'adult';
  const prof = PATIENT_PROFILES[profile];
  const tel = computeVentTelemetry(nextVent, profile, state.weightKg);
  const inArrest =
    isPatientPulseless(state) ||
    state.rhythm === 'asystole' ||
    state.rhythm === 'vfib_coarse' ||
    state.rhythm === 'vfib_fine' ||
    state.rhythm === 'pea';
  const isSinusRhythm =
    state.rhythm === 'nsr' || state.rhythm === 'sinus_tachy' || state.rhythm === 'sinus_brady';

  // Acute emergency pathology overrides (never overwrite arrest rhythm/pulseless state!)
  if (nextVent.pathology === 'disconnect') {
    return {
      etco2: 0,
      rr: 0,
      capnoVariant: 'apnea',
      ...(inArrest
        ? {}
        : {
            spo2: 74,
            ...(isSinusRhythm ? { hr: profile === 'infant' ? 72 : 52, rhythm: 'sinus_brady' as const } : {}),
          }),
      labs: { ...state.labs, pao2: 44, paco2: 68, ph: 7.21 },
    };
  }

  if (nextVent.pathology === 'pneumothorax') {
    return {
      etco2: 24,
      capnoVariant: 'cpr_low',
      lungSound: 'absent_right',
      ...(inArrest
        ? {}
        : {
            sbp: profile === 'infant' ? 52 : 72,
            dbp: profile === 'infant' ? 30 : 44,
            cvp: 19,
            spo2: 84,
            abpVariant: 'poor' as const,
            ...(isSinusRhythm ? { hr: profile === 'infant' ? 178 : 142, rhythm: 'sinus_tachy' as const } : {}),
          }),
      labs: { ...state.labs, pao2: 56, lactate: 4.2 },
    };
  }

  // Oxygenation model from FiO2 + PEEP recruitment − ARDS/Fontan shunt penalty
  const shuntPenalty =
    nextVent.pathology === 'ards'
      ? 14
      : nextVent.pathology === 'postop_fontan_picu'
      ? 11 + Math.max(0, nextVent.peep - 6) * 1.6
      : nextVent.pathology === 'bronchospasm'
      ? 6
      : 0;
  const fio2Boost = (nextVent.fio2 - 21) * 0.28;
  const peepRecruit = nextVent.pathology === 'ards' ? Math.min(8, (nextVent.peep - 5) * 0.9) : 0;
  const targetSpo2 = clamp(Math.round(92 + fio2Boost + peepRecruit - shuntPenalty), 68, 100);

  // Alveolar ventilation model: EtCO2 scales inversely with Minute Ventilation (or HFO DCO2 = f * Vt^2!)
  const refMVe = profile === 'infant' ? 1.15 : profile === 'pediatric' ? 2.8 : 6.7;
  let effVentRatio: number;
  if (nextVent.mode === 'PC-HFO') {
    const refVtPerKg = 2.0;
    const refDco2 = 10 * refVtPerKg * refVtPerKg; // 10 Hz * (2 mL/kg)^2
    const vtPerKg = tel.vteMl / Math.max(1, state.weightKg);
    const actualDco2 = Math.max(4, nextVent.hfoFreqHz * vtPerKg * vtPerKg);
    effVentRatio = actualDco2 / refDco2;
  } else {
    const effMVe = Math.max(refMVe * 0.35, tel.minuteVentL || refMVe);
    effVentRatio = effMVe / refMVe;
  }
  const targetEtco2 = clamp(Math.round(38 / Math.max(0.35, effVentRatio)), 18, 76);
  const targetPaco2 = clamp(targetEtco2 + (nextVent.pathology === 'ards' ? 8 : 3), 20, 86);
  const targetPh = Number(clamp(7.4 - (targetPaco2 - 40) * 0.008, 7.05, 7.62).toFixed(2));
  const targetPao2 = clamp(Math.round(targetSpo2 >= 98 ? 96 + (nextVent.fio2 - 30) * 1.4 : 42 + (targetSpo2 - 70) * 1.8), 40, 380);

  const gasPatch: Partial<PatientState> = {
    etco2: targetEtco2,
    rr: tel.rrTotal > 65 ? prof.defaultRr : tel.rrTotal,
    capnoVariant:
      nextVent.pathology === 'bronchospasm' || nextVent.pathology === 'auto_peep'
        ? 'bronchospasm'
        : targetEtco2 > 48
        ? 'hypoventilation'
        : targetEtco2 < 30
        ? 'hyperventilation'
        : 'normal',
    lungSound:
      nextVent.pathology === 'bronchospasm' || nextVent.pathology === 'auto_peep'
        ? 'wheezes'
        : nextVent.pathology === 'ards'
        ? 'crackles'
        : 'clear',
    labs: {
      ...state.labs,
      ph: targetPh,
      paco2: targetPaco2,
      pao2: targetPao2,
    },
  };

  // In cardiac arrest, never overwrite hemodynamic/rhythm arrest values!
  if (inArrest) {
    return gasPatch;
  }

  // Steady-state hemodynamic preload offset from PEEP + Auto-PEEP (amplified in Fontan PICU!)
  const excessPeep = Math.max(0, tel.peepTotal - 5);
  const peepGain = nextVent.pathology === 'postop_fontan_picu' ? 4.4 : 2.1;
  const sbpDrop = Math.round(excessPeep * peepGain);
  const dbpDrop = Math.round(excessPeep * (peepGain * 0.62));
  // Preserve pre-existing non-ventilator shock (e.g. Septic Shock + AFib) when lungs/PEEP are normal
  const preserveNonVentShock =
    state.sbp < prof.sbpMin &&
    state.vent.pathology === 'normal' &&
    nextVent.pathology === 'normal' &&
    excessPeep <= 2 &&
    nextVent.peep === state.vent.peep;

  const targetSbp = preserveNonVentShock
    ? state.sbp
    : clamp(prof.defaultSbp - sbpDrop, profile === 'infant' ? 48 : 68, prof.sbpMax);
  const targetDbp = preserveNonVentShock
    ? state.dbp
    : clamp(prof.defaultDbp - dbpDrop, profile === 'infant' ? 28 : 40, targetSbp - 16);
  const targetCvp = preserveNonVentShock ? state.cvp : clamp(Math.round(7 + excessPeep * 0.95), 4, 24);
  const targetHr = clamp(Math.round(prof.defaultHr + sbpDrop * 0.65), prof.hrLimits[0], prof.hrExtremeLimits[1]);

  return {
    ...gasPatch,
    sbp: targetSbp,
    dbp: targetDbp,
    cvp: targetCvp,
    ...(isSinusRhythm ? { hr: targetHr } : {}),
    spo2: targetSpo2,
    abpVariant: targetSbp < prof.sbpMin ? 'poor' : 'normal',
  };
}

/** Builds live Cause → Effect → Bedside Action explanation for the Dual Cardiopulmonary ICU Station. */
export function buildLiveReasoningStrip(state: PatientState, tel: VentTelemetry): LiveReasoningStrip {
  const matched = COUPLED_ICU_CASES.find((c) => c.id === state.vent.activeCoupledCaseId);
  if (matched) {
    return {
      title: matched.name,
      subtitle: `${matched.badge} · Live Cardiopulmonary Coupling`,
      severity: matched.badge === 'CRITICAL' || matched.badge === 'EMERGENCY' ? 'critical' : 'warning',
      causeText: matched.causeSummary,
      effectText: matched.effectSummary,
      actionText: matched.actionSummary,
      caseId: matched.id,
      interventionLabel: matched.interventionLabel,
    };
  }

  if (state.vent.pathology === 'pneumothorax') {
    return {
      title: 'Tension Pneumothorax Detected',
      subtitle: 'Obstructive Shock Mechanics',
      severity: 'critical',
      causeText: `PIP ${tel.pip} / Pplat ${tel.pplat} mbar · Cdyn ${tel.compliance}`,
      effectText: `Mediastinal shift → BP ${Math.round(state.sbp)}/${Math.round(state.dbp)} · CVP ${Math.round(state.cvp)} · SpO₂ ${Math.round(state.spo2)}%`,
      actionText: 'Perform immediate needle decompression & chest tube placement.',
      caseId: 'tension_ptx',
      interventionLabel: 'Simulate Needle Decompression',
    };
  }

  if (state.vent.pathology === 'disconnect') {
    return {
      title: 'Ventilator Circuit Disconnection',
      subtitle: 'Apnea & Hypoxic Arrest Risk',
      severity: 'critical',
      causeText: 'Paw dropped to 1 mbar · Exhaled VTe = 0 mL · MVe = 0.0 L/min',
      effectText: `Flat EtCO₂ · SpO₂ ${Math.round(state.spo2)}% · Hypoxic Bradycardia`,
      actionText: 'Reconnect ETT circuit & deliver 100% O₂ suction boost.',
      caseId: 'circuit_disconnect',
      interventionLabel: 'Reconnect Circuit + O₂ 100%',
    };
  }

  if (tel.autoPeep >= 5) {
    return {
      title: 'Dynamic Hyperinflation (Auto-PEEP)',
      subtitle: `PEEPi +${tel.autoPeep} mbar Trapping`,
      severity: 'warning',
      causeText: `Expiratory flow fails to return to 0 · Total PEEP ${tel.peepTotal} mbar`,
      effectText: `Reduced venous return → BP ${Math.round(state.sbp)}/${Math.round(state.dbp)} · CVP ${Math.round(state.cvp)}`,
      actionText: 'Lower RR, shorten Ti (prolong Te), treat bronchospasm.',
      caseId: 'auto_peep_shock',
      interventionLabel: 'Decompress & Lower RR → 10',
    };
  }

  if (tel.pip - tel.pplat >= 12) {
    return {
      title: 'Elevated Airway Resistance (PIP − Pplat Gap)',
      subtitle: `PIP ${tel.pip} vs Pplat ${tel.pplat} (Raw ${tel.resistance})`,
      severity: 'warning',
      causeText: 'High Peak Pressure with Normal Plateau indicates airway obstruction (not stiff alveoli).',
      effectText: `Prolonged expiratory flow · EtCO₂ ${Math.round(state.etco2)} mmHg`,
      actionText: 'Check for ETT kink/biting, suction secretions, give bronchodilator.',
      caseId: 'mucus_plug_asthma',
      interventionLabel: 'Suction ETT + Bronchodilator',
    };
  }

  if (tel.pplat >= 30 || tel.drivingPressure >= 15) {
    return {
      title: 'High Driving Pressure / Low Compliance',
      subtitle: `Pplat ${tel.pplat} mbar · ΔP ${tel.drivingPressure} mbar`,
      severity: 'warning',
      causeText: `Stiff alveoli (Cdyn ${tel.compliance}) · Overdistension risk on P-V Loop.`,
      effectText: `Shunt hypoxemia · SpO₂ ${Math.round(state.spo2)}% · pH ${state.labs.ph.toFixed(2)}`,
      actionText: 'Target ARDSNet VT 6 mL/kg, keep Pplat < 30 & ΔP < 15 mbar.',
      caseId: 'severe_ards',
      interventionLabel: 'Apply ARDSNet (6 mL/kg + PEEP 12)',
    };
  }

  return {
    title: 'Cardiopulmonary Mechanics Balanced',
    subtitle: `${state.vent.mode} · ${state.vent.couplingEnabled ? 'Auto-Physiology Coupling ON' : 'Manual Mode'}`,
    severity: 'normal',
    causeText: `PIP ${tel.pip} · Pplat ${tel.pplat} · PEEP ${tel.peepTotal} · ΔP ${tel.drivingPressure} · VT ${tel.vtPerKg} mL/kg`,
    effectText: `Hemodynamics stable · BP ${Math.round(state.sbp)}/${Math.round(state.dbp)} · SpO₂ ${Math.round(state.spo2)}% · EtCO₂ ${Math.round(state.etco2)}`,
    actionText: 'Inject a coupled ICU/PICU case or adjust PEEP / FiO₂ / Pathology to observe live cross-organ interaction.',
    caseId: null,
    interventionLabel: null,
  };
}
