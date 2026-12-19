/**
 * Clinical Alarm Evaluator (IEC 60601-1-8 High/Medium priority) &
 * Smooth Vital Sign Interpolation Engine (SimMon/TruMonitor "Apply over X sec").
 */
import type { PatientState } from '../types/monitor';
import { computeMap } from './rhythms';
import { PATIENT_PROFILES } from './patientProfiles';
import { getEffectiveHr, isPatientPulseless, isTcpCapturing } from './clinicalHelpers';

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
  const tcpCapturing = isTcpCapturing(state);
  const effHr = getEffectiveHr(state);
  const pulseless = isPatientPulseless(state);

  if (state.sensors.ecg) {
    if (state.morphology.artifact === 'lead_off') {
      alarms.push({ severity: 'medium', code: 'ECG LEAD OFF', message: 'Check ECG electrodes / leads' });
    } else if (state.rhythm === 'asystole' && !tcpCapturing) {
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
        message: `HR ${effHr} BPM — CHECK PULSE`,
      });
    } else if (state.rhythm === 'agonal') {
      alarms.push({ severity: 'high', code: '*** AGONAL / ARREST', message: 'PRE-TERMINAL RHYTHM — START CPR' });
    } else if (state.rhythm === 'pea' || pulseless) {
      alarms.push({ severity: 'high', code: '*** PULSELESS / PEA', message: 'NO MECHANICAL PULSE' });
    } else if (state.rhythm === 'paced_fail_capture' && !tcpCapturing) {
      alarms.push({
        severity: 'high',
        code: '*** PACER LOSS OF CAPTURE',
        message: 'NON-CAPTURED SPIKES — CHECK LEADS / ↑ mA',
      });
    } else if (state.rhythm === 'paced_oversensing' && !tcpCapturing) {
      alarms.push({
        severity: 'high',
        code: '*** PACER OVERSENSING',
        message: 'INAPPROPRIATE PAUSES — CHECK SENSITIVITY',
      });
    } else if (state.rhythm === 'paced_runaway') {
      alarms.push({
        severity: 'high',
        code: '*** RUNAWAY PACEMAKER',
        message: `ERRATIC PACING ${effHr} BPM — DISCONNECT / MAGNET`,
      });
    } else {
      // Medium pacer malfunction warnings can coexist with extreme HR alarms
      if (state.rhythm === 'paced_undersensing') {
        alarms.push({
          severity: 'medium',
          code: '** PACER UNDERSENSING',
          message: 'ASYNCHRONOUS SPIKES — R-on-T RISK',
        });
      } else if (state.rhythm === 'paced_pmt') {
        alarms.push({
          severity: 'medium',
          code: '** PACER TACHY (PMT)',
          message: `ENDLESS-LOOP ${effHr} BPM — APPLY MAGNET`,
        });
      }

      if (effHr <= 0) {
        alarms.push({ severity: 'high', code: '*** NO HEART RATE', message: 'HR 0 BPM — CHECK PATIENT' });
      } else if (effHr >= hrExtHigh) {
        alarms.push({ severity: 'high', code: '** EXTREME TACHY', message: `HR ${effHr} > ${hrExtHigh}` });
      } else if (effHr <= hrExtLow) {
        alarms.push({ severity: 'high', code: '** EXTREME BRADY', message: `HR ${effHr} < ${hrExtLow}` });
      } else if (effHr > hrHigh && state.rhythm !== 'paced_pmt') {
        alarms.push({ severity: 'medium', code: '* HR HIGH', message: `HR ${effHr} > ${hrHigh}` });
      } else if (effHr < hrLow) {
        alarms.push({ severity: 'medium', code: '* HR LOW', message: `HR ${effHr} < ${hrLow}` });
      }
    }

    // ST-segment deviation alarm on organized perfusing rhythms (e.g. STEMI >= +2 mm)
    if (
      state.morphology.artifact !== 'lead_off' &&
      !pulseless &&
      Math.abs(state.morphology.stElevationMm) >= 2.0
    ) {
      const st = state.morphology.stElevationMm;
      alarms.push({
        severity: 'medium',
        code: st > 0 ? '* ST ELEVATION' : '* ST DEPRESSION',
        message: `ST ${st > 0 ? '+' : ''}${st.toFixed(1)} mm (${state.morphology.stemiTerritory !== 'none' ? state.morphology.stemiTerritory.toUpperCase() : 'LEAD II'})`,
      });
    }
  }

  if (state.sensors.spo2 && !pulseless) {
    if (state.spo2 < 85) {
      alarms.push({ severity: 'high', code: '*** DESATURATION', message: `SpO₂ ${Math.round(state.spo2)}% < 85%` });
    } else if (state.spo2 < 92) {
      alarms.push({ severity: 'medium', code: '* SpO₂ LOW', message: `SpO₂ ${Math.round(state.spo2)}% < 92%` });
    }
  }

  if ((state.sensors.abp || state.sensors.nibp) && !pulseless) {
    const map = computeMap(state.sbp, state.dbp);
    if (state.sbp > 0 && state.sbp < prof.sbpMin) {
      alarms.push({ severity: 'high', code: '*** HYPOTENSION', message: `SBP ${Math.round(state.sbp)} / MAP ${map}` });
    } else if (state.sbp >= prof.sbpMax) {
      alarms.push({ severity: 'medium', code: '* HYPERTENSION', message: `SBP ${Math.round(state.sbp)} mmHg` });
    }
  }

  if ((state.sensors.etco2 || state.sensors.resp) && !state.cprActive && (state.capnoVariant === 'apnea' || state.rr === 0)) {
    alarms.push({ severity: 'high', code: '*** APNEA', message: 'NO BREATHING DETECTED' });
  } else if (state.sensors.etco2 && state.etco2 > 50) {
    alarms.push({ severity: 'medium', code: '* HYPERCAPNIA', message: `EtCO₂ ${Math.round(state.etco2)} mmHg` });
  }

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
