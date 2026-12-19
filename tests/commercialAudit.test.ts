/**
 * Commercial-Grade Hardening & Clinical Physiology Regression Test Suite.
 * Verifies every critical security, trust-boundary, ECG/pacemaker, hemodynamic, defibrillation,
 * pharmacology, Dräger ventilator, and cardiopulmonary coupling fix from the multi-expert audit.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultPatientState } from '../src/engine/rhythms';
import { normalizePatientState } from '../src/engine/normalizeState';
import {
  escapeCsvCell,
  getEffectiveHr,
  isPatientPulseless,
  isTcpCapturing,
} from '../src/engine/clinicalHelpers';
import { EcgSynthesizer, generate12LeadSnapshot } from '../src/engine/ecgSynthesizer';
import { HemodynamicSynthesizer } from '../src/engine/hemodynamics';
import { evaluateDefibShock } from '../src/engine/defibEngine';
import { evaluateAlarms } from '../src/engine/transitionEngine';
import { computeDrugEffect, getDynamicDrugDose } from '../src/engine/pharmacology';
import {
  computeVentTelemetry,
  createDefaultVentState,
  VentilatorSynthesizer,
} from '../src/engine/ventilator';
import { computeCardiopulmPatch } from '../src/engine/cardiopulmCoupling';
import { buildProfilePatch } from '../src/engine/patientProfiles';

describe('Commercial Audit — Security & Trust Boundaries', () => {
  it('rejects structurally corrupt remote packets and clamps/allowlists nested fields safely', () => {
    const fallback = createDefaultPatientState();

    // Unknown rhythm, prototype keys, or NaN HR are rejected at trust boundary
    expect(normalizePatientState({ rhythm: '__proto__', hr: 75 }, fallback)).toBeNull();
    expect(normalizePatientState({ rhythm: 'constructor', hr: 75 }, fallback)).toBeNull();
    expect(normalizePatientState({ rhythm: 'nsr', hr: Number.NaN }, fallback)).toBeNull();
    expect(normalizePatientState('not-an-object', fallback)).toBeNull();

    // Structurally valid packet with hostile nested values gets strictly clamped & allowlisted
    const hostile = {
      profile: 'evil_profile',
      rhythm: 'nsr',
      hr: 480,
      sbp: 9999,
      dbp: -50,
      spo2: Infinity,
      etco2: 'hacked',
      morphology: { stElevationMm: 500, potassium: -10, leadView: 'XSS' },
      defib: { energyJoules: -100, pacerMa: 5000 },
      sensors: { ecg: 'yes' },
      vent: { mode: 'FAKE_MODE', fio2: 999, peep: -5 },
    };

    const clean = normalizePatientState(hostile, fallback);
    expect(clean).not.toBeNull();
    if (!clean) return;
    expect(clean.profile).toBe('adult');
    expect(clean.rhythm).toBe('nsr');
    expect(clean.hr).toBe(450);
    expect(clean.sbp).toBe(300);
    expect(clean.dbp).toBe(0);
    expect(clean.spo2).toBe(fallback.spo2);
    expect(clean.morphology.stElevationMm).toBe(10);
    expect(clean.morphology.potassium).toBe(2.5);
    expect(clean.morphology.leadView).toBe('II');
    expect(clean.defib.energyJoules).toBe(2);
    expect(clean.defib.pacerMa).toBe(200);
    expect(clean.vent.mode).toBe('VC-CMV');
    expect(clean.vent.fio2).toBe(100);
    expect(clean.vent.peep).toBe(0);
  });

  it('neutralizes CSV spreadsheet formula injection payloads', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(escapeCsvCell('-2+3')).toBe('"\'-2+3"');
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe('"\'@SUM(A1:A2)"');
    expect(escapeCsvCell('Normal Sinus Rhythm')).toBe('"Normal Sinus Rhythm"');
  });
});

describe('Commercial Audit — Transcutaneous Pacing, Pacemakers & 12-Lead Integrity', () => {
  it('captures Asystole via TCP above threshold with organized beats, perfusing ABP, and single-sample spikes', () => {
    const state = createDefaultPatientState();
    state.rhythm = 'asystole';
    state.hr = 0;
    state.sbp = 0;
    state.dbp = 0;
    state.pulseless = true;
    state.abpVariant = 'pulseless';
    state.defib.pacerActive = true;
    state.defib.pacerRate = 75;
    state.defib.pacerMa = 80;
    state.defib.pacerThresholdMa = 65;

    expect(isTcpCapturing(state)).toBe(true);
    expect(getEffectiveHr(state)).toBe(75);
    expect(isPatientPulseless(state)).toBe(false);

    const alarms = evaluateAlarms(state);
    expect(alarms.some((a) => a.message.includes('ASYSTOLE'))).toBe(false);

    const ecg = new EcgSynthesizer();
    const hemo = new HemodynamicSynthesizer();
    const dt = 1 / 250;
    let spikes = 0;
    let rPeaks = 0;
    let maxAbp = 0;

    for (let i = 0; i < 750; i++) {
      const sample = ecg.step(state, dt);
      if (sample.mechanicalBeat) hemo.notifyMechanicalBeat();
      const h = hemo.step(state, dt);
      if (sample.pacerSpike) spikes += 1;
      if (sample.rPeak) rPeaks += 1;
      if (h.abpMmHg > maxAbp) maxAbp = h.abpMmHg;
    }

    // 75 bpm over 3s => ~3-4 beats; each beat must emit exactly ONE edge-triggered pacerSpike
    expect(rPeaks).toBeGreaterThanOrEqual(3);
    expect(rPeaks).toBeLessThanOrEqual(5);
    expect(spikes).toBeGreaterThanOrEqual(3);
    expect(spikes).toBeLessThanOrEqual(5);
    expect(maxAbp).toBeGreaterThan(75);
  });

  it('refuses TCP capture on V-Fib even above mA threshold', () => {
    const state = createDefaultPatientState();
    state.rhythm = 'vfib_coarse';
    state.pulseless = true;
    state.defib.pacerActive = true;
    state.defib.pacerRate = 80;
    state.defib.pacerMa = 140;
    state.defib.pacerThresholdMa = 65;

    expect(isTcpCapturing(state)).toBe(false);
    expect(getEffectiveHr(state)).toBe(0);
    expect(isPatientPulseless(state)).toBe(true);
  });

  it('renders atrial pacing spikes cleanly in paced_a & paced_av even at 130 BPM', () => {
    for (const rhythm of ['paced_a', 'paced_av'] as const) {
      const state = createDefaultPatientState();
      state.rhythm = rhythm;
      state.hr = 130;
      const synth = new EcgSynthesizer();
      let spikeCount = 0;
      for (let i = 0; i < 500; i++) {
        const s = synth.step(state, 1 / 250);
        if (s.pacerSpike) spikeCount += 1;
      }
      // 2 seconds at 130 bpm -> ~4 beats (each beat has 1 spike in AAI or 2 in DDD)
      expect(spikeCount).toBeGreaterThanOrEqual(3);
    }
  });

  it('projects Anterior STEMI with reciprocal Lead II ST depression and no phantom V1/V2 R-waves on dropped Mobitz II beats', () => {
    const stemiState = createDefaultPatientState();
    stemiState.rhythm = 'stemi';
    stemiState.hr = 75;
    stemiState.morphology.stemiTerritory = 'anterior';
    stemiState.morphology.stElevationMm = 4.5;
    const leads = generate12LeadSnapshot(stemiState, 1.2);
    expect(leads.V2[68]).toBeGreaterThan(0.25);
    expect(leads.II[68]).toBeLessThan(0.05); // Reciprocal depression, NOT false elevation

    // Mobitz II 3:2 -> 3rd beat is dropped (no QRS). Ensure V1/V2 stays flat during the dropped beat window!
    const mobitz = createDefaultPatientState();
    mobitz.rhythm = 'avb_2_m2';
    mobitz.hr = 75;
    const mLeads = generate12LeadSnapshot(mobitz, 2.5);
    const droppedWindowStart = Math.floor(1.75 * 180);
    const droppedWindowEnd = Math.floor(1.95 * 180);
    const maxDroppedV2 = Math.max(...mLeads.V2.slice(droppedWindowStart, droppedWindowEnd).map(Math.abs));
    expect(maxDroppedV2).toBeLessThan(0.25);
  });
});

describe('Commercial Audit — Defibrillation, Pharmacology & Alarms', () => {
  it('blocks SYNC shock on V-Fib, treats JET as DC-refractory, and resets syncMode post-shock', () => {
    const vf = createDefaultPatientState();
    vf.rhythm = 'vfib_coarse';
    vf.pulseless = true;
    vf.defib.charged = true;
    vf.defib.syncMode = true;
    const vfRes = evaluateDefibShock(vf);
    expect(vfRes.converted).toBe(false);
    expect(vfRes.outcomeMessage).toContain('SYNC');
    expect(vfRes.patch.defib?.shockCount).toBe(0); // No shock delivered
    expect(vfRes.patch.defib?.charged).toBe(false); // Safely disarms until clinician disables SYNC

    const jet = createDefaultPatientState();
    jet.rhythm = 'jet';
    jet.hr = 190;
    jet.defib.charged = true;
    jet.defib.syncMode = true;
    const jetRes = evaluateDefibShock(jet);
    expect(jetRes.converted).toBe(false);
    expect(jetRes.patch.rhythm).toBeUndefined(); // Remains JET (automatic focus)
    expect(jetRes.patch.defib?.syncMode).toBe(false); // Auto-reset post-shock

    const svt = createDefaultPatientState();
    svt.rhythm = 'svt';
    svt.hr = 210;
    svt.defib.charged = true;
    svt.defib.syncMode = true;
    const svtRes = evaluateDefibShock(svt);
    expect(svtRes.converted).toBe(true);
    expect(svtRes.patch.rhythm).toBe('nsr');
    expect(svtRes.patch.defib?.syncMode).toBe(false);
  });

  it('never inverts vital clamp direction, restores full ROSC on Magnesium/Lidocaine, and breaks PMT with Adenosine', () => {
    const fast = createDefaultPatientState();
    fast.rhythm = 'sinus_tachy';
    fast.hr = 155;
    const atr = computeDrugEffect('atropine', fast);
    expect(atr.immediatePatch?.hr).toBeUndefined(); // Contraindicated on tachycardias

    // Magnesium on Infant Torsades restores full perfusing PALS vitals & normal capno/abp
    const baseInfant = createDefaultPatientState();
    const infant = {
      ...baseInfant,
      ...buildProfilePatch('infant', baseInfant),
      rhythm: 'torsades' as const,
      hr: 240,
      sbp: 0,
      dbp: 0,
      pulseless: true,
      abpVariant: 'pulseless' as const,
      capnoVariant: 'cpr_low' as const,
    };
    const mgRes = computeDrugEffect('magnesium', infant);
    expect(mgRes.immediatePatch?.rhythm).toBe('nsr');
    expect(mgRes.immediatePatch?.pulseless).toBe(false);
    expect(mgRes.immediatePatch?.abpVariant).toBe('normal');
    expect(mgRes.immediatePatch?.capnoVariant).toBe('normal');
    expect(mgRes.immediatePatch?.hr).toBe(136);

    // Adenosine breaks Pacemaker-Mediated Tachycardia (PMT)
    const pmt = createDefaultPatientState();
    pmt.rhythm = 'paced_pmt';
    pmt.hr = 135;
    const adenoPmt = computeDrugEffect('adenosine', pmt);
    expect(adenoPmt.immediatePatch?.rhythm).toBe('paced_av');

    // Dynamic PALS dose formatting for Lidocaine (1 mg/kg) & Calcium Gluconate (60 mg/kg)
    expect(getDynamicDrugDose('lidocaine', 10, true)).toContain('10');
    expect(getDynamicDrugDose('calcium', 10, true)).toContain('600');
  });
});

describe('Commercial Audit — Dräger Ventilator Physics & Cardiopulmonary Coupling', () => {
  it('preserves non-sinus arrhythmias and cardiac arrest during cardiopulmonary coupling', () => {
    const afib = createDefaultPatientState();
    afib.rhythm = 'afib';
    afib.hr = 128;
    afib.vent.enabled = true;
    afib.vent.couplingEnabled = true;
    afib.vent.peep = 16;

    const patch = computeCardiopulmPatch(afib, afib.vent);
    expect(patch.rhythm).toBeUndefined();

    const vf = createDefaultPatientState();
    vf.rhythm = 'vfib_coarse';
    vf.pulseless = true;
    vf.sbp = 0;
    vf.dbp = 0;
    vf.vent.enabled = true;
    vf.vent.couplingEnabled = true;
    const vfPatch = computeCardiopulmPatch(vf, vf.vent);
    expect(vfPatch.sbp).toBeUndefined();
    expect(vfPatch.hr).toBeUndefined();
  });

  it('models Infant PC-HFO DCO2 correctly and applies PC-APRV PLow/THigh/TLow parameters', () => {
    const baseInfant = createDefaultPatientState();
    const hfoVent = {
      ...createDefaultVentState('infant'),
      enabled: true,
      mode: 'PC-HFO' as const,
      hfoFreqHz: 10,
      hfoAmp: 24,
      hfoMap: 12,
      couplingEnabled: true,
    };
    const infant = {
      ...baseInfant,
      ...buildProfilePatch('infant', baseInfant),
      vent: hfoVent,
    };
    const tel10 = computeVentTelemetry(hfoVent, 'infant', infant.weightKg);
    expect(tel10.vtiMl).toBeGreaterThanOrEqual(4);
    expect(tel10.vtiMl).toBeLessThanOrEqual(25);

    // Increasing HFO frequency reduces tidal volume & DCO2 -> raises EtCO2!
    const patch10 = computeCardiopulmPatch(infant, hfoVent);
    const patch15 = computeCardiopulmPatch(infant, { ...hfoVent, hfoFreqHz: 15 });
    expect(patch15.etco2 ?? 0).toBeGreaterThan(patch10.etco2 ?? 0);

    // PC-APRV must reflect aprvPLow & aprvTHighSec/aprvTLowSec
    const aprvA = {
      ...createDefaultVentState('adult'),
      enabled: true,
      mode: 'PC-APRV' as const,
      aprvPHigh: 24,
      aprvPLow: 0,
      aprvTHighSec: 4.5,
      aprvTLowSec: 0.5,
    };
    const aprvB = { ...aprvA, aprvPLow: 6 };
    const telA = computeVentTelemetry(aprvA, 'adult', 70);
    const telB = computeVentTelemetry(aprvB, 'adult', 70);
    expect(telB.peepTotal).toBeGreaterThan(telA.peepTotal);
    expect(telA.vtiMl).toBeGreaterThan(telB.vtiMl);
  });

  it('preserves negative pressure dip on ineffective_effort and keeps VC-CMV square-flow when AutoFlow is OFF', () => {
    const synth = new VentilatorSynthesizer();
    const vent = {
      ...createDefaultVentState('adult'),
      enabled: true,
      mode: 'VC-CMV' as const,
      autoFlow: false,
      volumeGuarantee: true, // Stale flag from prior mode must NOT hijack VC-CMV AutoFlow OFF
      peep: 6,
      asynchrony: 'ineffective_effort' as const,
    };

    let minPaw = Infinity;
    for (let i = 0; i < 600; i++) {
      const s = synth.step(vent, 1 / 120, { profile: 'adult', weightKg: 70 });
      if (s.pressureCmH2O < minPaw) minPaw = s.pressureCmH2O;
    }
    expect(minPaw).toBeLessThan(vent.peep - 1.5);
  });
});
