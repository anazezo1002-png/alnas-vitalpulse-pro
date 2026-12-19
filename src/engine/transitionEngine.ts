/**
 * Clinical Alarm Evaluator (IEC 60601-1-8 High/Medium priority) &
 * Smooth Vital Sign Interpolation Engine (SimMon/TruMonitor "Apply over X sec").
 */
import type { PatientState } from '../types/monitor';
import { computeMap } from './rhythms';
import { PATIENT_PROFILES } from './patientProfiles';

export interface ActiveAlarm {
  severity: 'high' | 'medium';
  code: string;
  message: string;
}

export function evaluateAlarms(state: PatientState): ActiveAlarm[] {
  const alarms: ActiveAlarm[] = [];
  const prof = PATIENT_PROFILES[state.profile || 'adult'];
  const [hrLow, hrHigh] = prof.hrLimits;
  const [hrExtLow, hrExtHigh] = prof.hrExtremeLimits;

  if (state.sensors.ecg) {
    if (state.morphology.artifact === 'lead_off') {
      alarms.push({ severity: 'medium', code: 'ECG LEAD OFF', message: 'Check ECG electrodes / leads' });
    } else if (state.rhythm === 'asystole') {
      alarms.push({ severity: 'high', code: '*** ASYSTOLE', message: 'CARDIAC ARREST — START CPR' });
    } else if (state.rhythm === 'vfib_coarse' || state.rhythm === 'vfib_fine') {
      alarms.push({
        severity: 'high',
        code: '*** V-FIB',
        message: `SHOCKABLE ARREST — DEFIB ${prof.defaultDefibJ}J`,
      });
    } else if (state.rhythm === 'vtach_mono' || state.rhythm === 'vtach_poly' || state.rhythm === 'torsades') {
      alarms.push({
        severity: 'high',
        code: state.rhythm === 'torsades' ? '*** TORSADES' : '*** V-TACH',
        message: `HR ${Math.round(state.hr)} BPM — CHECK PULSE`,
      });
    } else if (state.rhythm === 'pea' || state.pulseless) {
      alarms.push({ severity: 'high', code: '*** PULSELESS / PEA', message: 'NO MECHANICAL PULSE' });
    } else if (state.rhythm === 'paced_fail_capture') {
      alarms.push({
        severity: 'high',
        code: '*** PACER LOSS OF CAPTURE',
        message: 'NON-CAPTURED SPIKES — CHECK LEADS / ↑ mA',
      });
    } else if (state.rhythm === 'paced_oversensing') {
      alarms.push({
        severity: 'high',
        code: '*** PACER OVERSENSING',
        message: 'INAPPROPRIATE PAUSES — CHECK SENSITIVITY',
      });
    } else if (state.rhythm === 'paced_runaway') {
      alarms.push({
        severity: 'high',
        code: '*** RUNAWAY PACEMAKER',
        message: `ERRATIC PACING ${Math.round(state.hr)} BPM — DISCONNECT / MAGNET`,
      });
    } else if (state.rhythm === 'paced_undersensing') {
      alarms.push({
        severity: 'medium',
        code: '** PACER UNDERSENSING',
        message: 'ASYNCHRONOUS SPIKES — R-on-T RISK',
      });
    } else if (state.rhythm === 'paced_pmt') {
      alarms.push({
        severity: 'medium',
        code: '** PACER TACHY (PMT)',
        message: `ENDLESS-LOOP ${Math.round(state.hr)} BPM — APPLY MAGNET`,
      });
    } else if (state.hr >= hrExtHigh) {
      alarms.push({ severity: 'high', code: '** EXTREME TACHY', message: `HR ${Math.round(state.hr)} > ${hrExtHigh}` });
    } else if (state.hr <= hrExtLow && state.hr > 0) {
      alarms.push({ severity: 'high', code: '** EXTREME BRADY', message: `HR ${Math.round(state.hr)} < ${hrExtLow}` });
    } else if (state.hr > hrHigh) {
      alarms.push({ severity: 'medium', code: '* HR HIGH', message: `HR ${Math.round(state.hr)} > ${hrHigh}` });
    } else if (state.hr < hrLow && state.hr > 0) {
      alarms.push({ severity: 'medium', code: '* HR LOW', message: `HR ${Math.round(state.hr)} < ${hrLow}` });
    }
  }

  if (state.sensors.spo2 && !state.pulseless) {
    if (state.spo2 < 85) {
      alarms.push({ severity: 'high', code: '*** DESATURATION', message: `SpO₂ ${Math.round(state.spo2)}% < 85%` });
    } else if (state.spo2 < 92) {
      alarms.push({ severity: 'medium', code: '* SpO₂ LOW', message: `SpO₂ ${Math.round(state.spo2)}% < 92%` });
    }
  }

  if ((state.sensors.abp || state.sensors.nibp) && !state.pulseless) {
    const map = computeMap(state.sbp, state.dbp);
    if (state.sbp > 0 && state.sbp < prof.sbpMin) {
      alarms.push({ severity: 'high', code: '*** HYPOTENSION', message: `SBP ${Math.round(state.sbp)} / MAP ${map}` });
    } else if (state.sbp >= prof.sbpMax) {
      alarms.push({ severity: 'medium', code: '* HYPERTENSION', message: `SBP ${Math.round(state.sbp)} mmHg` });
    }
  }

  if (state.sensors.etco2 && (state.capnoVariant === 'apnea' || state.rr === 0)) {
    alarms.push({ severity: 'high', code: '*** APNEA', message: 'NO BREATHING DETECTED' });
  } else if (state.sensors.etco2 && state.etco2 > 50) {
    alarms.push({ severity: 'medium', code: '* HYPERCAPNIA', message: `EtCO₂ ${Math.round(state.etco2)} mmHg` });
  }

  // Sort high-priority crisis alarms first
  alarms.sort((a, b) => (a.severity === 'high' && b.severity !== 'high' ? -1 : a.severity !== 'high' && b.severity === 'high' ? 1 : 0));
  return alarms;
}

export function lerpNumber(from: number, to: number, progress: number): number {
  const clamped = Math.max(0, Math.min(1, progress));
  return from + (to - from) * clamped;
}

/** Smoothly interpolates numeric vitals between two states while switching discrete fields immediately. */
export function interpolatePatientState(
  from: PatientState,
  to: PatientState,
  progress: number
): PatientState {
  const t = Math.max(0, Math.min(1, progress));
  return {
    ...to,
    hr: Math.round(lerpNumber(from.hr, to.hr, t)),
    sbp: Math.round(lerpNumber(from.sbp, to.sbp, t)),
    dbp: Math.round(lerpNumber(from.dbp, to.dbp, t)),
    spo2: Math.round(lerpNumber(from.spo2, to.spo2, t)),
    etco2: Math.round(lerpNumber(from.etco2, to.etco2, t)),
    rr: Math.round(lerpNumber(from.rr, to.rr, t)),
    temp: Number(lerpNumber(from.temp, to.temp, t).toFixed(1)),
    cvp: Math.round(lerpNumber(from.cvp, to.cvp, t)),
    morphology: {
      ...to.morphology,
      stElevationMm: Number(lerpNumber(from.morphology.stElevationMm, to.morphology.stElevationMm, t).toFixed(1)),
      potassium: Number(lerpNumber(from.morphology.potassium, to.morphology.potassium, t).toFixed(1)),
    },
    vent: {
      ...to.vent,
      vtMl: Math.round(lerpNumber(from.vent.vtMl, to.vent.vtMl, t)),
      rrSet: Math.round(lerpNumber(from.vent.rrSet, to.vent.rrSet, t)),
      peep: Number(lerpNumber(from.vent.peep, to.vent.peep, t).toFixed(1)),
      fio2: Math.round(lerpNumber(from.vent.fio2, to.vent.fio2, t)),
    },
  };
}
