/**
 * TDD Unit Tests for Dräger Evita V800 / Babylog VN800 / Savina 300 Physics Engine.
 * Verifies all 8 modes, 9 pathologies, 5 asynchronies, Insp/Exp holds, P-V/F-V loops,
 * Infant PICU scaling, Volume Guarantee Pmax capping, legacy AC-VC hydration, and <4 KB sync payload.
 */
import { describe, expect, it } from 'vitest';
import type { VentAsynchrony, VentMode, VentPathology } from '../src/types/monitor';
import { createDefaultPatientState } from '../src/engine/rhythms';
import { buildProfilePatch } from '../src/engine/patientProfiles';
import {
  computeVentTelemetry,
  createDefaultVentState,
  generateVentLoops,
  normalizeVentMode,
  normalizeVentState,
  VentilatorSynthesizer,
} from '../src/engine/ventilator';

const ALL_MODES: VentMode[] = [
  'VC-CMV',
  'PC-CMV',
  'VC-SIMV',
  'PC-BIPAP',
  'PC-APRV',
  'SPN-CPAP/PS',
  'PC-AC+VG',
  'PC-HFO',
];

const ALL_PATHOLOGIES: VentPathology[] = [
  'normal',
  'bronchospasm',
  'ards',
  'pneumothorax',
  'auto_peep',
  'secretions',
  'circuit_leak',
  'disconnect',
  'postop_fontan_picu',
];

const ALL_ASYNCHRONIES: VentAsynchrony[] = [
  'none',
  'double_trigger',
  'ineffective_effort',
  'auto_trigger',
  'flow_starvation',
  'delayed_cycling',
];

describe('Dräger Evita V800 / Babylog VN800 Physics & Waveform Engine', () => {
  it('hydrates legacy AC-VC / AC-PC / PSV payloads safely without crashing or losing alarmLimits', () => {
    expect(normalizeVentMode('AC-VC')).toBe('VC-CMV');
    expect(normalizeVentMode('AC-PC')).toBe('PC-CMV');
    expect(normalizeVentMode('PSV')).toBe('SPN-CPAP/PS');

    const legacy = normalizeVentState({ mode: 'AC-VC' as unknown as VentMode, vtMl: 450, peep: 6 }, 'adult');
    expect(legacy.mode).toBe('VC-CMV');
    expect(legacy.vtMl).toBe(450);
    expect(legacy.alarmLimits.ppeakHigh).toBe(40);
    expect(legacy.skin).toBe('v800_white_blue');
  });

  it('produces finite samples with zero NaN across all 8 modes × 9 pathologies × 6 asynchronies', () => {
    const synth = new VentilatorSynthesizer();
    for (const mode of ALL_MODES) {
      for (const pathology of ALL_PATHOLOGIES) {
        const vent = { ...createDefaultVentState('adult'), enabled: true, mode, pathology };
        synth.reset();
        for (let i = 0; i < 40; i++) {
          const s = synth.step(vent, 0.04, { profile: 'adult' });
          expect(Number.isFinite(s.pressureCmH2O)).toBe(true);
          expect(Number.isFinite(s.flowLpm)).toBe(true);
          expect(Number.isFinite(s.volumeMl)).toBe(true);
          expect(Number.isFinite(s.co2MmHg)).toBe(true);
        }
      }
    }

    for (const asynchrony of ALL_ASYNCHRONIES) {
      const vent = { ...createDefaultVentState('adult'), enabled: true, asynchrony };
      synth.reset();
      for (let i = 0; i < 80; i++) {
        const s = synth.step(vent, 0.04, { profile: 'adult' });
        expect(Number.isFinite(s.pressureCmH2O)).toBe(true);
        expect(Number.isFinite(s.flowLpm)).toBe(true);
      }
    }
  });

  it('distinguishes Bronchospasm (high PIP, normal Pplat) vs ARDS (high PIP & high Pplat) and exposes static Pplat on Insp Hold', () => {
    const base = { ...createDefaultVentState('adult'), mode: 'VC-CMV' as const, autoFlow: false, vtMl: 500 };
    const asthma = computeVentTelemetry({ ...base, pathology: 'bronchospasm' }, 'adult');
    const ards = computeVentTelemetry({ ...base, pathology: 'ards' }, 'adult');

    expect(asthma.pip).toBeGreaterThanOrEqual(40);
    expect(asthma.alarms.some((a) => a.code.includes('Paw HIGH'))).toBe(true);
    expect(asthma.pip - asthma.pplat).toBeGreaterThan(20);
    expect(asthma.pplat).toBeLessThan(26);
    expect(ards.pplat).toBeGreaterThanOrEqual(26);
    expect(ards.drivingPressure).toBeGreaterThan(15);

    const synth = new VentilatorSynthesizer();
    const holdSample = synth.step({ ...base, pathology: 'bronchospasm' }, 0.04, {
      profile: 'adult',
      activeManeuver: 'insp_hold',
    });
    expect(holdSample.flowLpm).toBe(0);
    expect(holdSample.pressureCmH2O).toBe(asthma.pplat);

    const autoPeepTel = computeVentTelemetry({ ...base, pathology: 'auto_peep' }, 'adult');
    const expHoldSample = synth.step({ ...base, pathology: 'auto_peep' }, 0.04, {
      profile: 'adult',
      activeManeuver: 'exp_hold',
    });
    expect(expHoldSample.flowLpm).toBe(0);
    expect(expHoldSample.pressureCmH2O).toBe(autoPeepTel.peepTotal);
    expect(autoPeepTel.autoPeep).toBeGreaterThanOrEqual(5);
  });

  it('auto-scales Babylog VN800 infant mechanics, Volume Guarantee Pmax-5 ceiling, PC-HFO oscillation, and ETT leak loops', () => {
    const baseState = createDefaultPatientState();
    const infantPatch = buildProfilePatch('infant', baseState);
    const infantVent = infantPatch.vent!;
    expect(infantVent.mode).toBe('PC-AC+VG');
    expect(infantVent.vtMl).toBe(36);
    expect(infantVent.alarmLimits.ppeakHigh).toBe(28);
    expect(infantVent.alarmLimits.vteLow).toBe(22);

    const normalInfant = computeVentTelemetry(infantVent, 'infant', 6);
    expect(normalInfant.compliance).toBeCloseTo(5.8, 1);
    expect(normalInfant.alarms.filter((a) => a.severity === 'high')).toHaveLength(0);

    // Pmax - 5 cap triggers VT NOT ACHIEVED alarm in stiff infant lung with high VT demand
    const capped = computeVentTelemetry(
      { ...infantVent, pathology: 'ards', vtMl: 65, pmax: 24 },
      'infant',
      6
    );
    expect(capped.vgPmaxLimited).toBe(true);
    expect(capped.pip).toBeLessThanOrEqual(19);
    expect(capped.alarms.some((a) => a.code.includes('VT NOT ACHIEVED'))).toBe(true);

    // PC-HFO generates high-frequency oscillations
    const hfoSynth = new VentilatorSynthesizer();
    const hfoVent = { ...infantVent, mode: 'PC-HFO' as const, hfoFreqHz: 10, hfoMap: 12, hfoAmp: 24 };
    const s1 = hfoSynth.step(hfoVent, 0.025, { profile: 'infant' });
    const s2 = hfoSynth.step(hfoVent, 0.05, { profile: 'infant' });
    expect(Math.abs(s1.pressureCmH2O - s2.pressureCmH2O)).toBeGreaterThan(8);

    // Uncuffed ETT / Circuit Leak keeps P-V loop open (VTe < VTi)
    const leakLoops = generateVentLoops({ ...infantVent, pathology: 'circuit_leak' }, 'infant');
    expect(leakLoops.leakGap).toBe(true);
    expect(leakLoops.pvPoints.length).toBeGreaterThan(40);
    const endPoint = leakLoops.pvPoints[leakLoops.pvPoints.length - 1];
    expect(endPoint.v).toBeGreaterThan(3);
  });

  it('triggers Apnea Backup alarm in SPN-CPAP/PS when spontaneousRate is 0 and keeps synced PatientState JSON under 4 KB', () => {
    const apneaVent = {
      ...createDefaultVentState('adult'),
      mode: 'SPN-CPAP/PS' as const,
      spontaneousRate: 0,
    };
    const tel = computeVentTelemetry(apneaVent, 'adult');
    expect(tel.apneaDetected).toBe(true);
    expect(tel.alarms.some((a) => a.code.includes('APNEA'))).toBe(true);

    const payloadBytes = new TextEncoder().encode(JSON.stringify(createDefaultPatientState())).length;
    expect(payloadBytes).toBeLessThan(4096);
  });
});
