/**
 * Deep Defibrillator & Cardioversion Clinical Logic Module.
 * Pure, side-effect-free evaluation of shock delivery across Adult ACLS & Pediatric PALS (J/kg).
 */
import type { PatientState } from '../types/monitor';
import { PATIENT_PROFILES } from './patientProfiles';

export interface ShockEvaluation {
  outcomeMessage: string;
  converted: boolean;
  precipitatedVf: boolean;
  patch: Partial<PatientState>;
}

export function evaluateDefibShock(state: PatientState): ShockEvaluation {
  const profile = PATIENT_PROFILES[state.profile];
  const nextCount = state.defib.shockCount + 1;
  // Real hospital defibrillators automatically reset SYNC OFF after delivering a shock
  const nextDefib = {
    ...state.defib,
    charged: false,
    charging: false,
    syncMode: false,
    shockCount: nextCount,
    lastShockAt: Date.now(),
  };

  const modeLabel = state.defib.syncMode ? 'SYNC Cardioversion' : 'Unsynchronized Defib';
  const energyJ = state.defib.energyJoules;

  if (!state.defib.autoConvertOnShock) {
    return {
      outcomeMessage: `${modeLabel} ${energyJ}J delivered (#${nextCount}) — manual instructor outcome mode.`,
      converted: false,
      precipitatedVf: false,
      patch: { defib: nextDefib },
    };
  }

  // Minimum therapeutic defibrillation energy scales with patient weight (Adult ≥100J, PALS ≥1.5 J/kg)
  const minDefibJ = state.profile === 'adult' ? 100 : Math.max(8, Math.round(state.weightKg * 1.5));
  const r = state.rhythm;

  const isShockableArrest =
    r === 'vfib_coarse' ||
    r === 'vfib_fine' ||
    r === 'vtach_poly' ||
    r === 'torsades' ||
    (r === 'vtach_mono' && state.pulseless);

  if (isShockableArrest) {
    // Clinically, SYNC mode cannot sense reliable R-waves in VF / Polymorphic VT / Torsades
    if (state.defib.syncMode) {
      return {
        outcomeMessage: `SYNC MODE BLOCKED on ${r.toUpperCase()} — Turn SYNC OFF for unsynchronized defibrillation!`,
        converted: false,
        precipitatedVf: false,
        patch: {
          defib: {
            ...state.defib,
            charged: false,
            charging: false,
          },
        },
      };
    }

    if (energyJ >= minDefibJ) {
      return {
        outcomeMessage: `SHOCK #${nextCount} (${energyJ}J) → ROSC! Restored Sinus Rhythm (${profile.defaultHr} bpm).`,
        converted: true,
        precipitatedVf: false,
        patch: {
          defib: nextDefib,
          rhythm: 'nsr',
          hr: profile.defaultHr,
          sbp: Math.max(profile.sbpMin + 12, Math.round(profile.defaultSbp * 0.9)),
          dbp: Math.round(profile.defaultDbp * 0.9),
          spo2: 96,
          etco2: 38,
          rr: profile.defaultRr,
          pulseless: false,
          cprActive: false,
          abpVariant: 'normal',
          capnoVariant: 'normal',
          morphology: { ...state.morphology, qrsWidthMs: 90, qtFactor: 1.0 },
        },
      };
    }

    return {
      outcomeMessage: `Energy ${energyJ}J below therapeutic dose (need ≥${minDefibJ}J for ${state.weightKg} kg) — recharge higher!`,
      converted: false,
      precipitatedVf: false,
      patch: { defib: nextDefib },
    };
  }

  // Post-op Pediatric JET is an automatic junctional focus — refractory to DC cardioversion
  if (r === 'jet') {
    return {
      outcomeMessage: `JET is an automatic junctional focus — refractory to DC cardioversion! Cool patient, reduce catecholamines & give IV Amiodarone.`,
      converted: false,
      precipitatedVf: false,
      patch: { defib: nextDefib },
    };
  }

  const isCardiovertableTachy =
    r === 'svt' ||
    r === 'afib' ||
    r === 'aflutter' ||
    (r === 'vtach_mono' && !state.pulseless);

  if (isCardiovertableTachy) {
    const minSyncJ = state.profile === 'adult' ? 50 : Math.max(5, Math.round(state.weightKg * 0.5));
    if (state.defib.syncMode) {
      if (energyJ < minSyncJ) {
        return {
          outcomeMessage: `SYNC energy ${energyJ}J below cardioversion threshold (need ≥${minSyncJ}J for ${state.weightKg} kg) — increase energy!`,
          converted: false,
          precipitatedVf: false,
          patch: { defib: nextDefib },
        };
      }
      return {
        outcomeMessage: `SYNC Cardioversion ${energyJ}J → Converted ${r.toUpperCase()} cleanly to Sinus Rhythm!`,
        converted: true,
        precipitatedVf: false,
        patch: {
          defib: nextDefib,
          rhythm: 'nsr',
          hr: profile.defaultHr,
          sbp: Math.max(profile.defaultSbp, state.sbp + 14),
          dbp: Math.max(profile.defaultDbp, state.dbp + 8),
          spo2: Math.max(96, state.spo2),
          etco2: 38,
          rr: profile.defaultRr,
          pulseless: false,
          abpVariant: 'normal',
          capnoVariant: 'normal',
          morphology: { ...state.morphology, qrsWidthMs: 90, qtFactor: 1.0 },
        },
      };
    }

    return {
      outcomeMessage: `CRITICAL R-on-T! Unsynchronized shock on ${r.toUpperCase()} precipitated Coarse V-Fib!`,
      converted: false,
      precipitatedVf: true,
      patch: {
        defib: nextDefib,
        rhythm: 'vfib_coarse',
        hr: 0,
        sbp: 0,
        dbp: 0,
        spo2: 0,
        etco2: 10,
        rr: 0,
        pulseless: true,
        abpVariant: 'pulseless',
        capnoVariant: 'cpr_low',
      },
    };
  }

  if (r === 'asystole' || r === 'pea' || r === 'agonal') {
    return {
      outcomeMessage: `NON-SHOCKABLE (${r.toUpperCase()}) — Defibrillation not indicated! Continue CPR + Epinephrine.`,
      converted: false,
      precipitatedVf: false,
      patch: { defib: nextDefib },
    };
  }

  return {
    outcomeMessage: `${modeLabel} ${energyJ}J delivered (#${nextCount}).`,
    converted: false,
    precipitatedVf: false,
    patch: { defib: nextDefib },
  };
}
