/**
 * Real unit tests verifying Al Nas VitalPulse Pro's core physiology, waveform synthesis,
 * unrestricted 400 BPM SVT, pediatric/infant PALS age-aware alarms & dosing,
 * defibrillator R-on-T physics, 12-Lead STEMI/Wellens localization, and ventilator mechanics.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultPatientState, computeMap, RHYTHMS } from '../src/engine/rhythms';
import { EcgSynthesizer, generate12LeadSnapshot } from '../src/engine/ecgSynthesizer';
import { HemodynamicSynthesizer } from '../src/engine/hemodynamics';
import { CLINICAL_SCENARIOS, computeDrugEffect, DRUGS, getDynamicDrugDose } from '../src/engine/pharmacology';
import { computeVentTelemetry, VentilatorSynthesizer } from '../src/engine/ventilator';
import { evaluateAlarms, interpolatePatientState } from '../src/engine/transitionEngine';
import { evaluateDefibShock } from '../src/engine/defibEngine';
import { buildProfilePatch } from '../src/engine/patientProfiles';

describe('Al Nas VitalPulse Pro — Physiology, PALS & Defib Engines', () => {
  it('supports unrestricted 400 BPM SVT with crisp distinct R-peaks (~20 beats in 3s)', () => {
    const state = createDefaultPatientState();
    state.rhythm = 'svt';
    state.hr = 400;

    const synth = new EcgSynthesizer();
    const dt = 1 / 250;
    let rPeaks = 0;
    let maxMv = -Infinity;
    let minMv = Infinity;

    for (let i = 0; i < 750; i++) {
      const res = synth.step(state, dt);
      if (res.rPeak) rPeaks += 1;
      if (res.voltageMv > maxMv) maxMv = res.voltageMv;
      if (res.voltageMv < minMv) minMv = res.voltageMv;
    }

    expect(rPeaks).toBeGreaterThanOrEqual(18);
    expect(rPeaks).toBeLessThanOrEqual(21);
    expect(maxMv).toBeGreaterThan(0.8);
    expect(minMv).toBeLessThan(0.1);
  });

  it('couples mechanical pulse waves to ECG and collapses ABP/Pleth flat during PEA and VFib', () => {
    const normalState = createDefaultPatientState();
    const ecg = new EcgSynthesizer();
    const hemo = new HemodynamicSynthesizer();
    const dt = 1 / 250;

    let maxAbpNormal = 0;
    for (let i = 0; i < 500; i++) {
      const r = ecg.step(normalState, dt);
      if (r.mechanicalBeat) hemo.notifyMechanicalBeat();
      const h = hemo.step(normalState, dt);
      if (h.abpMmHg > maxAbpNormal) maxAbpNormal = h.abpMmHg;
    }
    expect(maxAbpNormal).toBeGreaterThan(105);

    const peaState = createDefaultPatientState();
    peaState.rhythm = 'pea';
    peaState.hr = 90;
    peaState.pulseless = true;
    peaState.sbp = 0;
    peaState.dbp = 0;
    hemo.reset();

    let maxAbpPea = 0;
    for (let i = 0; i < 500; i++) {
      const r = ecg.step(peaState, dt);
      expect(r.mechanicalBeat).toBe(false);
      const h = hemo.step(peaState, dt);
      if (h.abpMmHg > maxAbpPea) maxAbpPea = h.abpMmHg;
    }
    expect(maxAbpPea).toBeLessThan(12);
  });

  it('generates 12-Lead ECG with Inferior STEMI elevation & Wellens precordial T-wave inversion', () => {
    const stemiState = createDefaultPatientState();
    stemiState.rhythm = 'stemi';
    stemiState.morphology.stemiTerritory = 'inferior';
    stemiState.morphology.stElevationMm = 5;

    const leads = generate12LeadSnapshot(stemiState, 1.5, 200);
    expect(Object.keys(leads)).toHaveLength(12);
    expect(leads.II.length).toBe(300);
    expect(leads.III[68]).toBeGreaterThan(0.2);
    expect(leads.aVL[68]).toBeLessThan(-0.1);

    const wellensState = createDefaultPatientState();
    wellensState.rhythm = 'wellens';
    const wLeads = generate12LeadSnapshot(wellensState, 1.0, 200);
    expect(Math.min(...wLeads.V2)).toBeLessThan(-0.5);
  });

  it('models Defibrillation, SYNC Cardioversion, R-on-T precipitation, and Infant PALS J/kg dosing', () => {
    // 1. Unsynchronized shock on organized SVT triggers R-on-T Coarse V-Fib
    const svt = createDefaultPatientState();
    svt.rhythm = 'svt';
    svt.hr = 210;
    svt.defib.syncMode = false;
    svt.defib.energyJoules = 100;
    const rOnT = evaluateDefibShock(svt);
    expect(rOnT.precipitatedVf).toBe(true);
    expect(rOnT.patch.rhythm).toBe('vfib_coarse');

    // 2. Infant (6 kg) V-Fib converts cleanly at 12 J (2 J/kg PALS)
    const infantBase = createDefaultPatientState();
    const infantState = {
      ...infantBase,
      ...buildProfilePatch('infant', infantBase),
      rhythm: 'vfib_coarse' as const,
      pulseless: true,
    };
    infantState.defib.energyJoules = 12;
    const palsShock = evaluateDefibShock(infantState);
    expect(palsShock.converted).toBe(true);
    expect(palsShock.patch.rhythm).toBe('nsr');
    expect(palsShock.patch.hr).toBe(136);
  });

  it('enforces age-specific alarm thresholds (Infant HR 138 is normal; Adult HR 138 alarms) & PALS weight dosing', () => {
    const base = createDefaultPatientState();
    const infant = { ...base, ...buildProfilePatch('infant', base), hr: 138 };
    const adultHigh = { ...base, hr: 138 };

    expect(evaluateAlarms(infant)).toHaveLength(0);
    expect(evaluateAlarms(adultHigh).some((a) => a.code.includes('HR HIGH'))).toBe(true);

    expect(getDynamicDrugDose('adenosine', 6, true)).toContain('0.6 mg');
    expect(getDynamicDrugDose('epinephrine', 20, true)).toContain('0.2 mg');
  });

  it('models clinical pharmacology accurately (Adenosine pause on SVT; Atropine failure on 3rd-degree CHB)', () => {
    const svtState = createDefaultPatientState();
    svtState.rhythm = 'svt';
    svtState.hr = 210;
    const aden = computeDrugEffect('adenosine', svtState);
    expect(aden.effective).toBe(true);
    expect(aden.immediatePatch?.rhythm).toBe('asystole');
    expect(aden.delayedPatch?.rhythm).toBe('nsr');

    const chbState = createDefaultPatientState();
    chbState.rhythm = 'avb_3';
    chbState.hr = 34;
    const atropine = computeDrugEffect('atropine', chbState);
    expect(atropine.effective).toBe(false);
    expect(atropine.message).toContain('INEFFECTIVE');
  });

  it('computes accurate Ventilator mechanics and synthesizes all 32 cardiac rhythms including PICU JET', () => {
    const base = createDefaultPatientState().vent;
    const asthmaTel = computeVentTelemetry({ ...base, pathology: 'bronchospasm' });
    const ardsTel = computeVentTelemetry({ ...base, pathology: 'ards' });
    expect(asthmaTel.pip - asthmaTel.pplat).toBeGreaterThan(10);
    expect(ardsTel.pplat).toBeGreaterThan(22);

    const vs = new VentilatorSynthesizer();
    expect(vs.step({ ...base, pathology: 'normal' }, 0.05).pressureCmH2O).toBeGreaterThanOrEqual(base.peep);

    expect(RHYTHMS.length).toBe(32);
    const jetState = createDefaultPatientState();
    jetState.rhythm = 'jet';
    jetState.hr = 210;
    const ecg = new EcgSynthesizer();
    let jetPeaks = 0;
    for (let i = 0; i < 500; i++) {
      if (ecg.step(jetState, 1 / 250).rPeak) jetPeaks += 1;
    }
    expect(jetPeaks).toBeGreaterThanOrEqual(6);

    const mid = interpolatePatientState(createDefaultPatientState(), { ...createDefaultPatientState(), hr: 195, sbp: 72 }, 0.5);
    expect(mid.hr).toBe(135);
    expect(computeMap(120, 80)).toBe(93);
  });

  it('synthesizes simultaneous Multi-Lead ECG channels (II, V1, V5) with V1 negative orientation & Lateral V5 STEMI', () => {
    const state = createDefaultPatientState();
    state.rhythm = 'nsr';
    state.hr = 75;
    state.morphology.displayMode = 'triple_ii_v1_v5';
    state.morphology.stemiTerritory = 'lateral';
    state.morphology.stElevationMm = 5;

    const ecg = new EcgSynthesizer();
    let maxII = -Infinity;
    let minV1 = Infinity;
    let maxV5St = -Infinity;

    for (let i = 0; i < 250; i++) {
      const sample = ecg.step(state, 1 / 250);
      if (sample.leads.II > maxII) maxII = sample.leads.II;
      if (sample.leads.V1 < minV1) minV1 = sample.leads.V1;
      if (sample.leads.V5 > maxV5St) maxV5St = sample.leads.V5;
    }

    // Lead II has upright R peak, Lead V1 has characteristic deep negative deflection, V5 reflects positive R/ST
    expect(maxII).toBeGreaterThan(0.9);
    expect(minV1).toBeLessThan(-0.4);
    expect(maxV5St).toBeGreaterThan(1.0);
    expect(state.remoteOverlay).toBe('none');
    expect(state.remoteTrendsOpen).toBe(false);
    expect(state.remoteCue).toBe('');
  });

  it('verifies every single one of all 32 rhythms synthesizes finite samples without NaN or Infinity', () => {
    for (const def of RHYTHMS) {
      const st = createDefaultPatientState();
      st.rhythm = def.id;
      st.hr = def.defaultHr;
      st.sbp = def.defaultSbp;
      st.dbp = def.defaultDbp;
      st.pulseless = def.defaultPulseless;

      const ecg = new EcgSynthesizer();
      const hemo = new HemodynamicSynthesizer();
      for (let i = 0; i < 60; i++) {
        const e = ecg.step(st, 1 / 250);
        const h = hemo.step(st, 1 / 250);
        expect(Number.isFinite(e.voltageMv)).toBe(true);
        expect(Number.isFinite(e.leads.II)).toBe(true);
        expect(Number.isFinite(e.leads.V1)).toBe(true);
        expect(Number.isFinite(e.leads.V5)).toBe(true);
        expect(Number.isFinite(h.pleth)).toBe(true);
        expect(Number.isFinite(h.abpMmHg)).toBe(true);
        expect(Number.isFinite(h.etco2MmHg)).toBe(true);
      }
    }
  });

  it('verifies pediatric Adenosine scaling, PICU JET Amiodarone conversion, SYNC energy threshold, and adult scenario profile reset', () => {
    // 1. Infant SVT + Adenosine restores Infant NSR HR (136 bpm), not Adult 82 bpm
    const base = createDefaultPatientState();
    const infantSvt = {
      ...base,
      ...buildProfilePatch('infant', base),
      rhythm: 'svt' as const,
      hr: 285,
      sbp: 64,
      dbp: 38,
    };
    const infantAden = computeDrugEffect('adenosine', infantSvt);
    expect(infantAden.effective).toBe(true);
    expect(infantAden.message).toContain('0.6 mg');
    expect(infantAden.delayedPatch?.hr).toBe(136);

    // 2. Pediatric Post-Op JET + Amiodarone converts cleanly to NSR
    const pedJet = {
      ...base,
      ...buildProfilePatch('pediatric', base),
      rhythm: 'jet' as const,
      hr: 210,
      sbp: 72,
      dbp: 42,
    };
    const jetAmio = computeDrugEffect('amiodarone', pedJet);
    expect(jetAmio.effective).toBe(true);
    expect(jetAmio.immediatePatch?.rhythm).toBe('nsr');

    // 3. Adult SYNC cardioversion rejects sub-therapeutic 10J, converts at 100J and narrows wide QRS
    const vt = createDefaultPatientState();
    vt.rhythm = 'vtach_mono';
    vt.hr = 180;
    vt.pulseless = false;
    vt.morphology.qrsWidthMs = 155;
    vt.defib.syncMode = true;
    vt.defib.energyJoules = 10;
    expect(evaluateDefibShock(vt).converted).toBe(false);
    vt.defib.energyJoules = 100;
    const conv = evaluateDefibShock(vt);
    expect(conv.converted).toBe(true);
    expect(conv.patch.morphology?.qrsWidthMs).toBe(90);

    // 4. Every clinical scenario specifies a valid profile & all 10 drugs return valid results
    expect(CLINICAL_SCENARIOS.length).toBeGreaterThanOrEqual(11);
    for (const sc of CLINICAL_SCENARIOS) {
      expect(['adult', 'pediatric', 'infant']).toContain(sc.patch.profile);
      expect(sc.patch.weightKg).toBeGreaterThan(0);
    }
    for (const drug of DRUGS) {
      const res = computeDrugEffect(drug.id, createDefaultPatientState());
      expect(res.message.length).toBeGreaterThan(5);
    }
  });
});
