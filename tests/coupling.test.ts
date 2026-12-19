/**
 * TDD Unit Tests for Cardiopulmonary Coupling Engine & 6 Integrated ICU/PICU Cases.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultPatientState } from '../src/engine/rhythms';
import { buildProfilePatch } from '../src/engine/patientProfiles';
import { computeVentTelemetry, createDefaultVentState } from '../src/engine/ventilator';
import {
  buildLiveReasoningStrip,
  computeCardiopulmPatch,
  COUPLED_ICU_CASES,
} from '../src/engine/cardiopulmCoupling';

describe('Cardiopulmonary Coupling Engine & 6 Coupled ICU/PICU Scenarios', () => {
  it('makes zero changes to cardiac vitals when couplingEnabled is false', () => {
    const state = createDefaultPatientState();
    const vent = { ...state.vent, pathology: 'pneumothorax' as const, peep: 18, couplingEnabled: false };
    expect(computeCardiopulmPatch(state, vent)).toEqual({});
  });

  it('couples Tension Pneumothorax to obstructive shock (↓BP, ↑CVP, ↑HR, ↓SpO2, absent right lung sounds)', () => {
    const state = createDefaultPatientState();
    const ptxVent = { ...state.vent, enabled: true, pathology: 'pneumothorax' as const, couplingEnabled: true };
    const patch = computeCardiopulmPatch(state, ptxVent);

    expect(patch.sbp).toBeLessThan(85);
    expect(patch.cvp).toBeGreaterThanOrEqual(16);
    expect(patch.hr).toBeGreaterThan(120);
    expect(patch.spo2).toBeLessThan(88);
    expect(patch.lungSound).toBe('absent_right');
  });

  it('couples Post-Op Fontan PICU high PEEP on Infant (6 kg) to severe preload BP drop & desaturation', () => {
    const base = createDefaultPatientState();
    const infant = { ...base, ...buildProfilePatch('infant', base) };
    const lowPeep = computeCardiopulmPatch(infant, {
      ...createDefaultVentState('infant'),
      peep: 4,
      pathology: 'postop_fontan_picu',
      couplingEnabled: true,
    });
    const highPeep = computeCardiopulmPatch(infant, {
      ...createDefaultVentState('infant'),
      peep: 12,
      pathology: 'postop_fontan_picu',
      couplingEnabled: true,
    });

    expect((highPeep.sbp ?? 100)).toBeLessThan((lowPeep.sbp ?? 0) - 18);
    expect((highPeep.spo2 ?? 100)).toBeLessThan((lowPeep.spo2 ?? 0) - 4);
    expect((highPeep.cvp ?? 0)).toBeGreaterThan((lowPeep.cvp ?? 0));
  });

  it('couples Minute Ventilation changes inversely to EtCO2 and arterial pH/PaCO2', () => {
    const state = createDefaultPatientState();
    const hypovent = computeCardiopulmPatch(state, {
      ...state.vent,
      vtMl: 300,
      rrSet: 8,
      couplingEnabled: true,
    });
    const hypervent = computeCardiopulmPatch(state, {
      ...state.vent,
      vtMl: 600,
      rrSet: 24,
      couplingEnabled: true,
    });

    expect((hypovent.etco2 ?? 0)).toBeGreaterThan(50);
    expect((hypovent.labs?.ph ?? 7.4)).toBeLessThan(7.32);
    expect((hypervent.etco2 ?? 100)).toBeLessThan(28);
    expect((hypervent.labs?.ph ?? 7.4)).toBeGreaterThan(7.45);
  });

  it('validates all 6 coupled ICU/PICU cases have matching rescue interventions & live reasoning strips', () => {
    expect(COUPLED_ICU_CASES).toHaveLength(6);
    for (const c of COUPLED_ICU_CASES) {
      expect(c.interventionLabel.length).toBeGreaterThan(5);
      expect(c.initialPatch.vent).toBeDefined();
      expect(c.interventionPatch.vent).toBeDefined();

      const state = {
        ...createDefaultPatientState(),
        ...c.initialPatch,
        vent: { ...createDefaultVentState(c.profile), ...(c.initialPatch.vent || {}) },
      };
      const tel = computeVentTelemetry(state.vent, c.profile, state.weightKg);
      const strip = buildLiveReasoningStrip(state, tel);
      expect(strip.caseId).toBe(c.id);
      expect(strip.interventionLabel).toBe(c.interventionLabel);
    }
  });
});
