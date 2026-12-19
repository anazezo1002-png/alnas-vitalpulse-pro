/**
 * Interactive Clinical Pharmacology Engine & Prebuilt ACLS/ICU Scenarios.
 * Models physiological drug effects rather than static mocks (e.g., Adenosine transient pause,
 * Atropine failure in infranodal Mobitz II / CHB, MgSO4 terminating Torsades, Calcium reversing HyperK).
 */
import type { ClinicalScenario, PatientState } from '../types/monitor';
import { PATIENT_PROFILES } from './patientProfiles';

export interface DrugDefinition {
  id: string;
  name: string;
  dose: string;
  category: 'Antiarrhythmic' | 'Vasopressor' | 'Autonomic' | 'Electrolyte' | 'Fluid';
  summary: string;
}

export interface DrugEffectResult {
  message: string;
  /** Immediate state patch applied right away (e.g., transient pause during Adenosine). */
  immediatePatch?: Partial<PatientState>;
  /** Delayed follow-up patch after delayMs (e.g., conversion to NSR after Adenosine pause). */
  delayedPatch?: Partial<PatientState>;
  delayMs?: number;
  transitionSec: number;
  effective: boolean;
}

export const DRUGS: DrugDefinition[] = [
  {
    id: 'adenosine',
    name: 'Adenosine',
    dose: '6 mg IV Rapid Push',
    category: 'Antiarrhythmic',
    summary: 'Transient AV block (3.5s pause) → converts SVT to NSR; unmasks AFlutter F-waves.',
  },
  {
    id: 'amiodarone',
    name: 'Amiodarone',
    dose: '150–300 mg IV',
    category: 'Antiarrhythmic',
    summary: 'Slows/converts VTach & refractory VF; modest rate control in AFib.',
  },
  {
    id: 'atropine',
    name: 'Atropine',
    dose: '1 mg IV Push',
    category: 'Autonomic',
    summary: 'Increases HR in Sinus Bradycardia / Mobitz I; INEFFECTIVE in Mobitz II & 3° CHB.',
  },
  {
    id: 'epinephrine',
    name: 'Epinephrine',
    dose: '1 mg IV Push',
    category: 'Vasopressor',
    summary: 'ACLS arrest vasopressor; boosts HR, SBP/MAP, and converts fine VF → coarse VF.',
  },
  {
    id: 'norepinephrine',
    name: 'Norepinephrine',
    dose: '0.1 mcg/kg/min Infusion',
    category: 'Vasopressor',
    summary: 'First-line α1 vasopressor for Septic/Cardiogenic shock; raises SBP/DBP/MAP.',
  },
  {
    id: 'metoprolol',
    name: 'Metoprolol',
    dose: '5 mg IV Slow Push',
    category: 'Autonomic',
    summary: 'β1-blocker: slows HR in AFib RVR, AFlutter, Sinus Tachycardia; lowers BP slightly.',
  },
  {
    id: 'magnesium',
    name: 'Magnesium Sulfate',
    dose: '2 g IV over 5 min',
    category: 'Electrolyte',
    summary: 'First-line stabilization for Torsades de Pointes & hypomagnesemia.',
  },
  {
    id: 'calcium',
    name: 'Calcium Gluconate',
    dose: '1–2 g IV Slow',
    category: 'Electrolyte',
    summary: 'Stabilizes cardiac membrane in severe Hyperkalemia; narrows QRS & reverses sine wave.',
  },
  {
    id: 'lidocaine',
    name: 'Lidocaine',
    dose: '1.5 mg/kg IV',
    category: 'Antiarrhythmic',
    summary: 'Class IB sodium blocker for ischemic VTach & frequent PVCs/bigeminy.',
  },
  {
    id: 'fluid_bolus',
    name: 'Normal Saline Bolus',
    dose: '500 mL IV Rapid',
    category: 'Fluid',
    summary: 'Increases preload/CVP and raises BP in hypovolemic/septic shock while easing reflex tachycardia.',
  },
];

export function computeDrugEffect(drugId: string, state: PatientState): DrugEffectResult {
  const prof = PATIENT_PROFILES[state.profile || 'adult'];
  const doseText = getDynamicDrugDose(drugId, state.weightKg, state.profile !== 'adult');

  switch (drugId) {
    case 'adenosine': {
      if (state.rhythm === 'svt') {
        return {
          effective: true,
          message: `Adenosine ${doseText} IV → Transient 3.2s AV nodal pause followed by conversion to NSR!`,
          immediatePatch: { rhythm: 'asystole', hr: 0 },
          delayedPatch: {
            rhythm: 'nsr',
            hr: prof.defaultHr,
            sbp: Math.max(state.sbp, prof.defaultSbp),
            dbp: Math.max(state.dbp, prof.defaultDbp),
            pulseless: false,
            abpVariant: 'normal',
            morphology: { ...state.morphology, qrsWidthMs: 90 },
          },
          delayMs: 3200,
          transitionSec: 0,
        };
      }
      if (state.rhythm === 'aflutter') {
        return {
          effective: true,
          message: 'Adenosine transiently increases AV block (4:1), unmasking classic 300 bpm sawtooth F-waves!',
          immediatePatch: {
            hr: 75,
            morphology: { ...state.morphology, avRatio: 4 },
          },
          delayedPatch: {
            hr: 150,
            morphology: { ...state.morphology, avRatio: 2 },
          },
          delayMs: 6500,
          transitionSec: 0,
        };
      }
      return {
        effective: false,
        message: `Adenosine caused brief 2s AV slowing without converting ${state.rhythm.toUpperCase()}.`,
        immediatePatch: { hr: Math.max(25, Math.round(state.hr * 0.65)) },
        delayedPatch: { hr: state.hr },
        delayMs: 3000,
        transitionSec: 0,
      };
    }

    case 'atropine': {
      if (state.rhythm === 'avb_2_m2' || state.rhythm === 'avb_3' || state.rhythm === 'idioventricular') {
        return {
          effective: false,
          message: 'Atropine 1 mg INEFFECTIVE (infranodal block/escape)! Start Transcutaneous Pacing (TCP).',
          transitionSec: 0,
        };
      }
      if (state.pulseless || state.rhythm === 'asystole' || state.rhythm === 'vfib_coarse' || state.rhythm === 'vfib_fine') {
        return {
          effective: false,
          message: 'Atropine is NOT indicated in cardiac arrest (removed from AHA ACLS arrest algorithm).',
          transitionSec: 0,
        };
      }
      return {
        effective: true,
        message: 'Atropine 1 mg IV → Vagal blockade increases HR and improves perfusion.',
        immediatePatch: {
          rhythm: state.rhythm === 'sinus_brady' || state.rhythm === 'junctional' ? 'nsr' : state.rhythm,
          hr: Math.min(135, state.hr + 36),
          sbp: Math.min(145, state.sbp + 18),
          dbp: Math.min(90, state.dbp + 10),
        },
        transitionSec: 6,
      };
    }

    case 'amiodarone': {
      if (state.rhythm === 'vtach_mono' || state.rhythm === 'vtach_poly') {
        return {
          effective: true,
          message: `Amiodarone ${doseText} IV → Terminates VTach and restores Sinus Rhythm.`,
          immediatePatch: {
            rhythm: 'nsr',
            hr: prof.defaultHr,
            sbp: Math.max(prof.sbpMin + 12, state.sbp + 14),
            dbp: Math.max(Math.round(prof.defaultDbp * 0.85), state.dbp + 8),
            pulseless: false,
            abpVariant: 'normal',
            morphology: { ...state.morphology, qrsWidthMs: 90 },
          },
          transitionSec: 5,
        };
      }
      if (state.rhythm === 'jet') {
        return {
          effective: true,
          message: `Amiodarone ${doseText} IV → Controls post-op Junctional Ectopic Tachycardia & restores AV synchrony!`,
          immediatePatch: {
            rhythm: 'nsr',
            hr: Math.max(prof.defaultHr, Math.min(130, state.hr - 75)),
            sbp: Math.max(prof.defaultSbp - 6, state.sbp + 18),
            dbp: Math.max(prof.defaultDbp - 4, state.dbp + 10),
            abpVariant: 'normal',
          },
          transitionSec: 6,
        };
      }
      if (state.rhythm === 'afib' || state.rhythm === 'aflutter') {
        return {
          effective: true,
          message: `Amiodarone ${doseText} slows ventricular response rate in AFib/AFlutter.`,
          immediatePatch: { hr: Math.max(76, state.hr - 38) },
          transitionSec: 8,
        };
      }
      return {
        effective: true,
        message: `Amiodarone loaded (${doseText}); ready to enhance defibrillation success on next shock.`,
        transitionSec: 0,
      };
    }

    case 'epinephrine': {
      if (state.rhythm === 'vfib_fine') {
        return {
          effective: true,
          message: 'Epinephrine 1 mg IV → Increases coronary perfusion; Fine VF coarsens into shockable Coarse VF!',
          immediatePatch: { rhythm: 'vfib_coarse', etco2: Math.min(24, state.etco2 + 6) },
          transitionSec: 3,
        };
      }
      if (state.pulseless) {
        return {
          effective: true,
          message: 'Epinephrine 1 mg IV given during arrest — continue CPR and reassess at 2-minute pulse check.',
          immediatePatch: { etco2: Math.min(26, state.etco2 + 5) },
          transitionSec: 4,
        };
      }
      return {
        effective: true,
        message: 'Epinephrine IV → Strong α/β surge: HR and BP rise rapidly.',
        immediatePatch: {
          hr: Math.min(220, state.hr + 32),
          sbp: Math.min(220, state.sbp + 34),
          dbp: Math.min(130, state.dbp + 18),
        },
        transitionSec: 5,
      };
    }

    case 'norepinephrine': {
      if (state.pulseless) {
        return {
          effective: false,
          message: 'Infusion ineffective without cardiac output — achieve ROSC first.',
          transitionSec: 0,
        };
      }
      return {
        effective: true,
        message: 'Norepinephrine infusion titrated → Systemic vascular resistance & MAP steadily rise.',
        immediatePatch: {
          sbp: Math.min(170, state.sbp + 28),
          dbp: Math.min(105, state.dbp + 16),
          abpVariant: 'normal',
        },
        transitionSec: 10,
      };
    }

    case 'metoprolol': {
      if (state.pulseless) {
        return { effective: false, message: 'Contraindicated in pulseless arrest.', transitionSec: 0 };
      }
      return {
        effective: true,
        message: 'Metoprolol 5 mg IV → Slows AV nodal conduction & reduces heart rate.',
        immediatePatch: {
          hr: Math.max(48, state.hr - 36),
          sbp: Math.max(75, state.sbp - 10),
          dbp: Math.max(45, state.dbp - 6),
        },
        transitionSec: 8,
      };
    }

    case 'magnesium': {
      if (state.rhythm === 'torsades') {
        return {
          effective: true,
          message: 'Magnesium Sulfate 2 g IV → Stabilizes myocardium and terminates Torsades de Pointes!',
          immediatePatch: {
            rhythm: 'nsr',
            hr: 86,
            sbp: 112,
            dbp: 70,
            spo2: 96,
            pulseless: false,
            morphology: { ...state.morphology, qtFactor: 1.05 },
            labs: { ...state.labs, mg: 2.4 },
          },
          transitionSec: 4,
        };
      }
      return {
        effective: true,
        message: 'Magnesium Sulfate 2 g IV infused; serum Mg²⁺ increased.',
        immediatePatch: { labs: { ...state.labs, mg: Number((state.labs.mg + 0.8).toFixed(1)) } },
        transitionSec: 4,
      };
    }

    case 'calcium': {
      const nextK = Math.max(4.4, Number((state.morphology.potassium - 2.2).toFixed(1)));
      const wasHyperK = state.rhythm === 'hyperkalemia' || state.morphology.potassium >= 6.0;
      return {
        effective: true,
        message: wasHyperK
          ? 'Calcium Gluconate 2 g IV → Immediate myocardial membrane stabilization! QRS narrows & T-waves normalize.'
          : 'Calcium Gluconate 1 g IV infused; ionized calcium increased.',
        immediatePatch: {
          rhythm: state.rhythm === 'hyperkalemia' ? 'nsr' : state.rhythm,
          hr: wasHyperK ? Math.max(72, state.hr + 18) : state.hr,
          sbp: wasHyperK ? Math.max(110, state.sbp + 16) : state.sbp,
          morphology: {
            ...state.morphology,
            potassium: wasHyperK ? nextK : state.morphology.potassium,
            qrsWidthMs: 92,
          },
          labs: { ...state.labs, ca: Number((state.labs.ca + 1.1).toFixed(1)) },
        },
        transitionSec: 6,
      };
    }

    case 'lidocaine': {
      return {
        effective: true,
        message: 'Lidocaine 1.5 mg/kg IV → Suppresses ventricular ectopy & stabilizes ischemic myocardium.',
        immediatePatch: {
          rhythm: state.rhythm === 'vtach_mono' ? 'nsr' : state.rhythm,
          hr: state.rhythm === 'vtach_mono' ? 84 : state.hr,
          pulseless: state.rhythm === 'vtach_mono' ? false : state.pulseless,
          morphology: { ...state.morphology, ectopy: 'none' },
        },
        transitionSec: 4,
      };
    }

    case 'fluid_bolus': {
      if (state.pulseless) {
        return {
          effective: true,
          message: '500 mL NS Bolus administered (treating potential hypovolemia H&T).',
          immediatePatch: { cvp: Math.min(20, state.cvp + 2) },
          transitionSec: 5,
        };
      }
      return {
        effective: true,
        message: '500 mL NS Bolus → Preload/CVP rises, BP improves, reflex tachycardia eases.',
        immediatePatch: {
          sbp: Math.min(155, state.sbp + 16),
          dbp: Math.min(95, state.dbp + 9),
          hr: state.hr > 105 ? state.hr - 14 : state.hr,
          cvp: Math.min(18, state.cvp + 3),
          abpVariant: state.abpVariant === 'poor' ? 'normal' : state.abpVariant,
        },
        transitionSec: 8,
      };
    }

    default:
      return { effective: false, message: 'Unknown medication.', transitionSec: 0 };
  }
}

export function getDynamicDrugDose(drugId: string, weightKg: number, isPediatric: boolean): string {
  if (!isPediatric) {
    return DRUGS.find((d) => d.id === drugId)?.dose || '';
  }
  switch (drugId) {
    case 'adenosine':
      return `${Math.min(6, Number((weightKg * 0.1).toFixed(1)))} mg (0.1 mg/kg)`;
    case 'amiodarone':
      return `${Math.min(300, Math.round(weightKg * 5))} mg (5 mg/kg)`;
    case 'atropine':
      return `${Math.max(0.1, Math.min(0.5, Number((weightKg * 0.02).toFixed(2))))} mg (0.02 mg/kg)`;
    case 'epinephrine':
      return `${Math.min(1, Number((weightKg * 0.01).toFixed(2)))} mg (0.01 mg/kg)`;
    case 'magnesium':
      return `${Math.min(2000, Math.round(weightKg * 50))} mg (50 mg/kg)`;
    case 'fluid_bolus':
      return `${Math.min(500, Math.round(weightKg * 20))} mL NS (20 mL/kg)`;
    default:
      return DRUGS.find((d) => d.id === drugId)?.dose || '';
  }
}

export const CLINICAL_SCENARIOS: ClinicalScenario[] = [
  {
    id: 'alnas_infant_svt',
    name: 'Al Nas PICU: Infant SVT (285 BPM · 6 kg)',
    category: 'PALS / PICU',
    brief: '4-month-old (6 kg) brought to Al Nas Pediatric Cardiac ER with irritability, poor feeding, HR 285 narrow regular QRS. Give Adenosine 0.6 mg (0.1 mg/kg) or Sync Cardioversion 6–12 J!',
    transitionSec: 2,
    patch: {
      profile: 'infant',
      weightKg: 6,
      patientLabel: 'Al Nas PICU 01 · Infant 4m (6 kg)',
      rhythm: 'svt',
      hr: 285,
      sbp: 64,
      dbp: 38,
      spo2: 92,
      etco2: 30,
      rr: 46,
      pulseless: false,
      abpVariant: 'poor',
      capnoVariant: 'normal',
      defib: {
        energyJoules: 12,
        syncMode: true,
        charging: false,
        charged: false,
        pacerActive: false,
        pacerRate: 120,
        pacerMa: 25,
        pacerThresholdMa: 45,
        autoConvertOnShock: true,
        shockCount: 0,
        lastShockAt: null,
      },
    },
  },
  {
    id: 'alnas_tet_spell',
    name: 'Al Nas PICU: Tetralogy of Fallot "Tet Spell"',
    category: 'PALS / PICU',
    brief: '1-year-old congenital ToF child crying intensely: SpO₂ plunges to 58%, systolic ejection murmur softens, severe RVOT spasm & metabolic acidosis. Knee-chest + O₂ + Fluid Bolus + Phenylephrine/β-blocker!',
    transitionSec: 6,
    patch: {
      profile: 'infant',
      weightKg: 9,
      patientLabel: 'Al Nas Congenital PICU 03 · ToF Child (9 kg)',
      rhythm: 'sinus_tachy',
      hr: 184,
      sbp: 74,
      dbp: 42,
      spo2: 58,
      etco2: 26,
      rr: 44,
      pulseless: false,
      abpVariant: 'poor',
      capnoVariant: 'hyperventilation',
      heartSound: 'systolic_murmur',
      lungSound: 'clear',
      labs: {
        ph: 7.21,
        paco2: 28,
        pao2: 36,
        hco3: 13,
        lactate: 5.2,
        na: 138,
        k: 4.4,
        ca: 9.1,
        mg: 1.9,
        glucose: 96,
        hb: 17.8,
        troponin: 18,
      },
    },
  },
  {
    id: 'alnas_postop_jet',
    name: 'Al Nas Cardiac Post-Op: Pediatric JET (210 BPM)',
    category: 'PALS / PICU',
    brief: '6-year-old (20 kg) 6 hours post-VSD/AVSD surgical repair at Al Nas Heart Center: febrile 38.6°C, rapid narrow QRS 210 bpm with AV dissociation & dropping BP. Give Amiodarone + cool patient!',
    transitionSec: 4,
    patch: {
      profile: 'pediatric',
      weightKg: 20,
      patientLabel: 'Al Nas Cardiac Surgical PICU · 6y Post-Op (20 kg)',
      rhythm: 'jet',
      hr: 210,
      sbp: 72,
      dbp: 42,
      spo2: 93,
      etco2: 31,
      rr: 28,
      temp: 38.6,
      cvp: 14,
      pulseless: false,
      abpVariant: 'poor',
    },
  },
  {
    id: 'acls_vfib',
    name: 'ACLS Code Blue: Witnessed VFib Arrest',
    category: 'ACLS',
    brief: '62M collapses in ER triage. Coarse VFib on monitor, pulseless, apneic. Requires immediate 200J Defib + CPR + Epi.',
    transitionSec: 0,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Code Blue · 62M Collapsed in ER',
      rhythm: 'vfib_coarse',
      hr: 0,
      sbp: 0,
      dbp: 0,
      spo2: 0,
      etco2: 11,
      rr: 0,
      pulseless: true,
      abpVariant: 'pulseless',
      capnoVariant: 'cpr_low',
      heartSound: 'muffled',
      lungSound: 'clear',
      labs: {
        ph: 7.18,
        paco2: 56,
        pao2: 58,
        hco3: 18,
        lactate: 6.4,
        na: 139,
        k: 4.6,
        ca: 8.8,
        mg: 1.8,
        glucose: 162,
        hb: 13.1,
        troponin: 420,
      },
    },
  },
  {
    id: 'unstable_svt',
    name: 'Unstable SVT (220 BPM · Hypotensive)',
    category: 'ACLS',
    brief: '34F with sudden palpitations, diaphoresis, BP 78/48, HR 220. Try Adenosine 6 mg or Synchronized Cardioversion!',
    transitionSec: 3,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'ER Resus 02 · 34F Palpitations',
      rhythm: 'svt',
      hr: 220,
      sbp: 78,
      dbp: 48,
      spo2: 94,
      etco2: 30,
      rr: 24,
      pulseless: false,
      abpVariant: 'poor',
      capnoVariant: 'normal',
      heartSound: 'normal',
      lungSound: 'clear',
    },
  },
  {
    id: 'inferior_stemi_chb',
    name: 'Inferior STEMI + 3° Complete Heart Block',
    category: 'Cardiology',
    brief: '58M crushing chest pain, inferior ST elevation (II, III, aVF) complicated by RCA-territory CHB at 34 bpm. Needs TCP!',
    transitionSec: 5,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Cath Lab Hold · 58M Chest Pain',
      rhythm: 'avb_3',
      hr: 34,
      sbp: 74,
      dbp: 42,
      spo2: 92,
      etco2: 31,
      rr: 22,
      pulseless: false,
      abpVariant: 'poor',
      heartSound: 's3_gallop',
      lungSound: 'crackles',
      morphology: {
        stElevationMm: 4.5,
        prIntervalMs: 160,
        qrsWidthMs: 145,
        qtFactor: 1.0,
        potassium: 4.3,
        avRatio: 2,
        stemiTerritory: 'inferior',
        ectopy: 'none',
        artifact: 'none',
        sweepSpeedMmS: 25,
        gainMmMv: 10,
        leadView: 'II',
        displayMode: 'single',
      },
      labs: {
        ph: 7.34,
        paco2: 36,
        pao2: 76,
        hco3: 20,
        lactate: 3.1,
        na: 138,
        k: 4.3,
        ca: 9.0,
        mg: 1.9,
        glucose: 194,
        hb: 14.2,
        troponin: 2850,
      },
    },
  },
  {
    id: 'severe_hyperk',
    name: 'ESRD Severe Hyperkalemia (K⁺ 7.9 mEq/L)',
    category: 'Toxicology',
    brief: '71M missed 3 dialysis sessions. Broadened QRS, giant peaked T waves, nearing sine wave. Give Calcium Gluconate!',
    transitionSec: 4,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'ICU Bed 07 · 71M Missed Dialysis',
      rhythm: 'hyperkalemia',
      hr: 46,
      sbp: 86,
      dbp: 50,
      spo2: 95,
      etco2: 29,
      rr: 26,
      pulseless: false,
      abpVariant: 'normal',
      morphology: {
        stElevationMm: 0,
        prIntervalMs: 240,
        qrsWidthMs: 155,
        qtFactor: 1.0,
        potassium: 7.9,
        avRatio: 2,
        stemiTerritory: 'none',
        ectopy: 'none',
        artifact: 'none',
        sweepSpeedMmS: 25,
        gainMmMv: 10,
        leadView: 'II',
        displayMode: 'single',
      },
      labs: {
        ph: 7.24,
        paco2: 30,
        pao2: 92,
        hco3: 13,
        lactate: 2.8,
        na: 133,
        k: 7.9,
        ca: 7.9,
        mg: 2.3,
        glucose: 142,
        hb: 9.4,
        troponin: 44,
      },
    },
  },
  {
    id: 'septic_shock',
    name: 'ICU Septic Shock + AFib with RVR',
    category: 'ICU',
    brief: '66F urosepsis: Temp 39.4°C, BP 72/40 (MAP 51), AFib 154 bpm, Lactate 5.8. Needs Fluid Bolus + Norepinephrine!',
    transitionSec: 8,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'MICU Bed 02 · 66F Urosepsis',
      rhythm: 'afib',
      hr: 154,
      sbp: 72,
      dbp: 40,
      spo2: 91,
      etco2: 28,
      rr: 28,
      temp: 39.4,
      cvp: 3,
      pulseless: false,
      abpVariant: 'poor',
      capnoVariant: 'hyperventilation',
      heartSound: 'normal',
      lungSound: 'crackles',
      labs: {
        ph: 7.26,
        paco2: 29,
        pao2: 71,
        hco3: 14,
        lactate: 5.8,
        na: 135,
        k: 4.8,
        ca: 8.4,
        mg: 1.7,
        glucose: 248,
        hb: 10.6,
        troponin: 65,
      },
    },
  },
  {
    id: 'status_asthmaticus',
    name: 'Status Asthmaticus + Shark-Fin EtCO₂ + Vent',
    category: 'Respiratory',
    brief: '26M intubated severe asthma: Shark-fin capnogram, bilateral wheezes, high PIP (46) with normal Pplat on Ventilator!',
    transitionSec: 4,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'ICU Bed 09 · 26M Status Asthmaticus',
      rhythm: 'sinus_tachy',
      hr: 134,
      sbp: 108,
      dbp: 68,
      spo2: 88,
      etco2: 58,
      rr: 26,
      pulseless: false,
      capnoVariant: 'bronchospasm',
      lungSound: 'wheezes',
      heartSound: 'normal',
      vent: {
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: false,
        vtMl: 460,
        rrSet: 18,
        peep: 5,
        fio2: 70,
        tiSec: 1.0,
        ieRatio: 3.0,
        pressureSupport: 12,
        pathology: 'bronchospasm',
      },
      labs: {
        ph: 7.22,
        paco2: 64,
        pao2: 66,
        hco3: 25,
        lactate: 2.9,
        na: 140,
        k: 3.6,
        ca: 9.0,
        mg: 1.8,
        glucose: 158,
        hb: 14.5,
        troponin: 9,
      },
    },
  },
  {
    id: 'torsades_crisis',
    name: 'Drug-Induced Long QT → Torsades de Pointes',
    category: 'Toxicology',
    brief: '49F on Haloperidol + Amiodarone with K⁺ 2.8, Mg²⁺ 1.1 → twisting spindle VTach at 230 bpm! Give MgSO₄ 2 g or Defib!',
    transitionSec: 2,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'CCU Bed 05 · 49F Syncope',
      rhythm: 'torsades',
      hr: 230,
      sbp: 56,
      dbp: 32,
      spo2: 84,
      etco2: 19,
      rr: 22,
      pulseless: true,
      abpVariant: 'pulseless',
      labs: {
        ph: 7.42,
        paco2: 38,
        pao2: 82,
        hco3: 24,
        lactate: 3.4,
        na: 139,
        k: 2.8,
        ca: 8.6,
        mg: 1.1,
        glucose: 112,
        hb: 12.2,
        troponin: 28,
      },
    },
  },
  {
    id: 'tension_ptx_pea',
    name: 'Tension Pneumothorax → Obstructive PEA',
    category: 'ICU',
    brief: '41M trauma on ventilator: Sudden Peak & Plateau pressure spike, absent right breath sounds, organized Sinus 126 but FLATLINE ABP/Pleth!',
    transitionSec: 3,
    patch: {
      profile: 'adult',
      weightKg: 70,
      patientLabel: 'Trauma Bay 1 · 41M MVC',
      rhythm: 'pea',
      hr: 126,
      sbp: 0,
      dbp: 0,
      spo2: 68,
      etco2: 12,
      rr: 28,
      cvp: 24,
      pulseless: true,
      abpVariant: 'pulseless',
      capnoVariant: 'cpr_low',
      lungSound: 'absent_right',
      heartSound: 'muffled',
      vent: {
        enabled: true,
        mode: 'VC-CMV',
        autoFlow: false,
        vtMl: 500,
        rrSet: 16,
        peep: 8,
        fio2: 100,
        tiSec: 1.1,
        ieRatio: 2.0,
        pressureSupport: 10,
        pathology: 'pneumothorax',
      },
    },
  },
  {
    id: 'picu_epicardial_loc',
    name: 'Post-Op Epicardial Pacemaker Loss of Capture',
    category: 'PALS / PICU',
    brief: 'Post-op VSD repair child on temporary epicardial DDD box: Regular pacing spikes failing to capture (HR 44, BP 66/38) — check wires, boost mA output, or start backup TCP!',
    transitionSec: 2,
    patch: {
      profile: 'pediatric',
      weightKg: 20,
      patientLabel: 'Al Nas PICU 01 · Post-Op Epicardial Pacer',
      rhythm: 'paced_fail_capture',
      hr: 44,
      sbp: 66,
      dbp: 38,
      spo2: 90,
      etco2: 28,
      rr: 26,
      cvp: 12,
      abpVariant: 'poor',
      remoteCue: 'Epicardial pacemaker spikes visible with NO QRS capture — check connections & ↑ mA output!',
      morphology: { qrsWidthMs: 150 },
    },
  },
  {
    id: 'ddd_pmt_loop',
    name: 'DDD Pacemaker-Mediated Tachycardia (PMT)',
    category: 'Cardiology',
    brief: '68M with dual-chamber DDD pacemaker: Sudden regular wide-complex paced tachycardia at Upper Tracking Rate (138 bpm, BP 84/52) — apply magnet to break endless loop!',
    transitionSec: 2,
    patch: {
      profile: 'adult',
      weightKg: 74,
      patientLabel: 'CCU Bed 08 · 68M DDD Pacemaker',
      rhythm: 'paced_pmt',
      hr: 138,
      sbp: 84,
      dbp: 52,
      spo2: 93,
      etco2: 32,
      rr: 22,
      remoteCue: 'DDD Upper Tracking Rate PMT (138 bpm) — Apply Magnet to convert to DOO & break loop!',
      morphology: { qrsWidthMs: 150 },
    },
  },
];
