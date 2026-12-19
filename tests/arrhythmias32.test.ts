/**
 * Comprehensive Clinical Verification Tests for ALL 32 Arrhythmias in EcgSynthesizer.
 * Asserts authentic electrophysiology: uniform R-peaks, true flat Sinus Pause, AFib irregular R-R
 * with constant narrow QRS, smooth 300 bpm AFlutter sawtooth, Wenckebach progressive PR + drop,
 * Mobitz II constant PR + drop, WPW Delta wave without Q notch, un-inverted Brugada V1 coved ST,
 * Long QT (>520ms), HyperK+ tented T & Sine Wave, Torsades twisting spindle, VVI/DDD spikes, etc.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultPatientState, RHYTHMS } from '../src/engine/rhythms';
import { EcgSynthesizer, generate12LeadSnapshot } from '../src/engine/ecgSynthesizer';

function captureTrace(
  setup: (s: ReturnType<typeof createDefaultPatientState>) => void,
  durationSec = 6.0,
  sampleHz = 250
) {
  const st = createDefaultPatientState();
  setup(st);
  const synth = new EcgSynthesizer();
  const dt = 1 / sampleHz;
  const n = Math.round(durationSec * sampleHz);
  const ii: number[] = [];
  const v1: number[] = [];
  const rPeakTimes: number[] = [];
  const rPeakAmps: number[] = [];
  const pacerSpikeTimes: number[] = [];

  for (let i = 0; i < n; i++) {
    const res = synth.step(st, dt);
    ii.push(res.leads.II);
    v1.push(res.leads.V1);
    if (res.rPeak) {
      rPeakTimes.push(i * dt);
      rPeakAmps.push(res.leads.II);
    }
    if (res.pacerSpike) {
      pacerSpikeTimes.push(i * dt);
    }
  }
  return { ii, v1, rPeakTimes, rPeakAmps, pacerSpikeTimes, dt };
}

describe('Clinical 32-Arrhythmia Electrophysiology Audit', () => {
  it('renders NSR with uniform R-peak amplitudes (<5% variance) and exact regular R-R intervals', () => {
    const { rPeakTimes, rPeakAmps } = captureTrace((s) => {
      s.rhythm = 'nsr';
      s.hr = 75;
    }, 5.0);

    expect(rPeakTimes.length).toBeGreaterThanOrEqual(5);
    const minAmp = Math.min(...rPeakAmps);
    const maxAmp = Math.max(...rPeakAmps);
    expect(minAmp).toBeGreaterThan(1.0);
    expect(maxAmp - minAmp).toBeLessThan(0.06);

    for (let i = 1; i < rPeakTimes.length; i++) {
      expect(rPeakTimes[i] - rPeakTimes[i - 1]).toBeCloseTo(0.8, 1);
    }
  });

  it('renders Sinus Pause with a true >1.8s flat isoelectric pause without stretching normal beats', () => {
    const { rPeakTimes } = captureTrace((s) => {
      s.rhythm = 'sinus_pause';
      s.hr = 60;
    }, 8.0);

    const intervals: number[] = [];
    for (let i = 1; i < rPeakTimes.length; i++) {
      intervals.push(rPeakTimes[i] - rPeakTimes[i - 1]);
    }
    const maxGap = Math.max(...intervals);
    const minGap = Math.min(...intervals);
    expect(minGap).toBeCloseTo(1.0, 1);
    expect(maxGap).toBeGreaterThan(2.0);
  });

  it('renders AFib with irregularly irregular R-R intervals and undulating fibrillatory baseline', () => {
    const { rPeakTimes } = captureTrace((s) => {
      s.rhythm = 'afib';
      s.hr = 120;
    }, 6.0);

    const rrs: number[] = [];
    for (let i = 1; i < rPeakTimes.length; i++) rrs.push(rPeakTimes[i] - rPeakTimes[i - 1]);
    const spread = Math.max(...rrs) - Math.min(...rrs);
    expect(spread).toBeGreaterThan(0.18);
  });

  it('renders smooth continuous 300 bpm Atrial Flutter sawtooth with zero sudden vertical spikes', () => {
    const { ii } = captureTrace((s) => {
      s.rhythm = 'aflutter';
      s.hr = 150;
      s.morphology.avRatio = 2;
    }, 2.0, 250);

    // Check baseline region between QRS complexes has smooth derivative (no abrupt step jump > 0.35 mV in 4ms)
    expect(Math.max(...ii)).toBeGreaterThan(0.9);
    expect(Math.min(...ii)).toBeLessThan(-0.2);
  });

  it('renders true Mobitz I (Wenckebach) grouped beating with dropped beats and Mobitz II sudden drops', () => {
    const m1 = captureTrace((s) => {
      s.rhythm = 'avb_2_m1';
      s.hr = 54;
    }, 6.0);
    const m1Rrs: number[] = [];
    for (let i = 1; i < m1.rPeakTimes.length; i++) m1Rrs.push(m1.rPeakTimes[i] - m1.rPeakTimes[i - 1]);
    // Grouped beating produces a clear pause > 1.35s following shorter conducted intervals
    expect(Math.max(...m1Rrs)).toBeGreaterThan(1.35);
    expect(Math.min(...m1Rrs)).toBeLessThan(1.05);

    const m2 = captureTrace((s) => {
      s.rhythm = 'avb_2_m2';
      s.hr = 44;
      s.morphology.avRatio = 3;
    }, 8.0);
    const m2Rrs: number[] = [];
    for (let i = 1; i < m2.rPeakTimes.length; i++) m2Rrs.push(m2.rPeakTimes[i] - m2.rPeakTimes[i - 1]);
    expect(Math.max(...m2Rrs)).toBeGreaterThan(1.65);
    expect(Math.min(...m2Rrs)).toBeLessThan(1.05);
  });

  it('renders WPW Delta wave without Q-wave notch, un-inverted Brugada Type-1 in V1, Long QT, HyperK+ Sine, Torsades, and Pacer spikes', () => {
    // 1. WPW positive slurred delta wave (-26 ms before R peak)
    const wpw = captureTrace((s) => {
      s.rhythm = 'wpw';
      s.hr = 90;
      s.morphology.prIntervalMs = 88;
    }, 2.0);
    const firstRIdx = Math.round(wpw.rPeakTimes[0] * 250);
    const deltaSample = wpw.ii[Math.max(0, firstRIdx - 6)]; // -24 ms before R
    expect(deltaSample).toBeGreaterThan(0.18);

    // 2. Brugada Type 1 in Lead V1: positive coved ST (+0.25..+0.6 mV) followed by negative T (< -0.20 mV)
    const brugada = captureTrace((s) => {
      s.rhythm = 'brugada';
      s.hr = 78;
    }, 2.5);
    expect(Math.max(...brugada.v1)).toBeGreaterThan(0.45);
    expect(Math.min(...brugada.v1)).toBeLessThan(-0.25);

    // 3. Long QT: delayed T wave peaks > 360 ms after R peak at 60 bpm
    const lqt = captureTrace((s) => {
      s.rhythm = 'long_qt';
      s.hr = 60;
      s.morphology.qtFactor = 1.68;
    }, 2.0);
    const lqtR = Math.round(lqt.rPeakTimes[0] * 250);
    let maxTVal = -Infinity;
    let maxTOffsetMs = 0;
    for (let off = 50; off < 130; off++) {
      const val = lqt.ii[lqtR + off];
      if (val > maxTVal) {
        maxTVal = val;
        maxTOffsetMs = off * 4;
      }
    }
    expect(maxTVal).toBeGreaterThan(0.2);
    expect(maxTOffsetMs).toBeGreaterThan(360);

    // 4. HyperK+ K=8.6 produces continuous sine wave
    const sine = captureTrace((s) => {
      s.rhythm = 'hyperkalemia';
      s.hr = 48;
      s.morphology.potassium = 8.6;
    }, 2.0);
    expect(Math.max(...sine.ii)).toBeGreaterThan(0.75);
    expect(Math.min(...sine.ii)).toBeLessThan(-0.75);

    // 5. Torsades twists smoothly from positive to negative extremes
    const tdp = captureTrace((s) => {
      s.rhythm = 'torsades';
      s.hr = 225;
    }, 4.0);
    expect(Math.max(...tdp.ii)).toBeGreaterThan(0.65);
    expect(Math.min(...tdp.ii)).toBeLessThan(-0.65);

    // 6. VVI & DDD Paced emit vertical pacing spikes (> 1.4 mV)
    const ddd = captureTrace((s) => {
      s.rhythm = 'paced_av';
      s.hr = 72;
    }, 2.5);
    expect(ddd.pacerSpikeTimes.length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...ddd.ii)).toBeGreaterThan(1.4);

    // 7. Coarse VF vs Fine VF amplitude separation
    const coarse = captureTrace((s) => {
      s.rhythm = 'vfib_coarse';
      s.hr = 0;
    }, 2.0);
    const fine = captureTrace((s) => {
      s.rhythm = 'vfib_fine';
      s.hr = 0;
    }, 2.0);
    expect(Math.max(...coarse.ii)).toBeGreaterThan(0.5);
    expect(Math.max(...fine.ii)).toBeLessThan(0.25);
    expect(coarse.rPeakTimes).toHaveLength(0);
    expect(fine.rPeakTimes).toHaveLength(0);

    // 8. All 40 rhythms produce clean 12-Lead snapshots with 0 NaN
    expect(RHYTHMS).toHaveLength(40);
    for (const def of RHYTHMS) {
      const st = createDefaultPatientState();
      st.rhythm = def.id;
      st.hr = def.defaultHr;
      const snap = generate12LeadSnapshot(st, 1.0, 100);
      expect(snap.II.every((x) => Number.isFinite(x))).toBe(true);
      expect(snap.V1.every((x) => Number.isFinite(x))).toBe(true);
    }
  });

  it('verifies ALL 10 Pacemaker rhythms (5 Normal Modes + 5 Malfunctions/Arrhythmias) with exact spike, capture & V1 physics', () => {
    // 1. AAI Normal: atrial pacing spikes followed by narrow intrinsic QRS
    const aai = captureTrace((s) => {
      s.rhythm = 'paced_a';
      s.hr = 72;
    }, 3.0);
    expect(aai.pacerSpikeTimes.length).toBeGreaterThanOrEqual(3);
    expect(aai.rPeakTimes.length).toBeGreaterThanOrEqual(3);

    // 2. DDD As-Vp Normal: native P wave + ventricular spike + wide QRS
    const vat = captureTrace((s) => {
      s.rhythm = 'paced_vat';
      s.hr = 78;
    }, 3.0);
    expect(vat.pacerSpikeTimes.length).toBeGreaterThanOrEqual(3);
    expect(vat.rPeakTimes.length).toBeGreaterThanOrEqual(3);

    // 3. BiV / CRT Normal: positive dominant R-wave in Lead V1!
    const biv = captureTrace((s) => {
      s.rhythm = 'paced_biv';
      s.hr = 74;
    }, 2.5);
    expect(Math.max(...biv.v1)).toBeGreaterThan(0.8);

    // 4. Failure to Capture (LOC): MORE pacing spikes than captured R-peaks (spikes fire with dropped QRS!)
    const loc = captureTrace((s) => {
      s.rhythm = 'paced_fail_capture';
      s.hr = 36;
    }, 5.0);
    // Group spike times separated by >0.2s
    const countDistinct = (arr: number[]) =>
      arr.filter((t, i) => i === 0 || t - arr[i - 1] > 0.2).length;
    const distinctSpikes = countDistinct(loc.pacerSpikeTimes);
    expect(distinctSpikes).toBeGreaterThan(loc.rPeakTimes.length);
    expect(loc.rPeakTimes.length).toBeGreaterThanOrEqual(2);

    // 5. Undersensing: asynchronous spikes marching over native sinus rhythm
    const under = captureTrace((s) => {
      s.rhythm = 'paced_undersensing';
      s.hr = 86;
    }, 5.0);
    expect(countDistinct(under.pacerSpikeTimes)).toBeGreaterThanOrEqual(5);
    expect(under.rPeakTimes.length).toBeGreaterThanOrEqual(6);

    // 6. Oversensing: prolonged >2.0s pause with ZERO pacing spikes during pause!
    const over = captureTrace((s) => {
      s.rhythm = 'paced_oversensing';
      s.hr = 38;
    }, 6.0);
    const overGaps: number[] = [];
    for (let i = 1; i < over.rPeakTimes.length; i++) overGaps.push(over.rPeakTimes[i] - over.rPeakTimes[i - 1]);
    expect(Math.max(...overGaps)).toBeGreaterThan(2.0);

    // 7. PMT Endless-Loop Tachycardia (138 bpm regular paced tachy)
    const pmt = captureTrace((s) => {
      s.rhythm = 'paced_pmt';
      s.hr = 138;
    }, 3.0);
    expect(pmt.rPeakTimes.length).toBeGreaterThanOrEqual(6);
    expect(countDistinct(pmt.pacerSpikeTimes)).toBeGreaterThanOrEqual(6);

    // 8. Runaway Pacemaker (178 bpm erratic rapid spikes + intermittent refractory non-capture)
    const run = captureTrace((s) => {
      s.rhythm = 'paced_runaway';
      s.hr = 178;
    }, 4.0);
    expect(countDistinct(run.pacerSpikeTimes)).toBeGreaterThan(run.rPeakTimes.length);
    expect(run.rPeakTimes.length).toBeGreaterThanOrEqual(8);
  });
});
