/**
 * Patient Age & Weight Clinical Profiles (Adult ACLS + Al Nas Pediatric Cardiology PALS & PICU).
 * Drives age-accurate normal alarm limits, default vitals, ventilator Vt, and weight-based PALS dosing.
 */
import type { PatientProfileId, PatientState } from '../types/monitor';
import { createDefaultVentState } from './ventilator';

export interface PatientProfileSpec {
  id: PatientProfileId;
  labelEn: string;
  labelAr: string;
  bedLabel: string;
  weightKg: number;
  hrLimits: [number, number];
  hrExtremeLimits: [number, number];
  sbpMin: number;
  sbpMax: number;
  defaultHr: number;
  defaultSbp: number;
  defaultDbp: number;
  defaultRr: number;
  defaultDefibJ: number;
  defaultVentVtMl: number;
  defaultVentRr: number;
  palsNote: string;
}

export const PATIENT_PROFILES: Record<PatientProfileId, PatientProfileSpec> = {
  adult: {
    id: 'adult',
    labelEn: 'Adult ICU',
    labelAr: 'عناية كبار',
    bedLabel: 'Al Nas CCU 04 · Adult (70 kg)',
    weightKg: 70,
    hrLimits: [50, 120],
    hrExtremeLimits: [40, 150],
    sbpMin: 85,
    sbpMax: 185,
    defaultHr: 75,
    defaultSbp: 122,
    defaultDbp: 78,
    defaultRr: 14,
    defaultDefibJ: 200,
    defaultVentVtMl: 480,
    defaultVentRr: 14,
    palsNote: 'AHA ACLS · Biphasic 200 J · Epi 1 mg IV · Adenosine 6→12 mg',
  },
  pediatric: {
    id: 'pediatric',
    labelEn: 'Pediatric (6y)',
    labelAr: 'قلب أطفال (٦ سنوات)',
    bedLabel: 'Al Nas PICU 02 · Child 6y (20 kg)',
    weightKg: 20,
    hrLimits: [70, 140],
    hrExtremeLimits: [60, 180],
    sbpMin: 78,
    sbpMax: 135,
    defaultHr: 96,
    defaultSbp: 102,
    defaultDbp: 64,
    defaultRr: 20,
    defaultDefibJ: 40, // 2 J/kg PALS initial shock
    defaultVentVtMl: 140, // 7 mL/kg
    defaultVentRr: 20,
    palsNote: 'AHA PALS (20 kg) · Defib 2→4 J/kg (40→80 J) · Epi 0.2 mg · Adenosine 2 mg',
  },
  infant: {
    id: 'infant',
    labelEn: 'Infant PICU (4m)',
    labelAr: 'رضّع عناية قلب (٤ شهور)',
    bedLabel: 'Al Nas Congenital PICU 01 · Infant 4m (6 kg)',
    weightKg: 6,
    hrLimits: [100, 175],
    hrExtremeLimits: [80, 210],
    sbpMin: 62,
    sbpMax: 112,
    defaultHr: 136,
    defaultSbp: 82,
    defaultDbp: 48,
    defaultRr: 34,
    defaultDefibJ: 12, // 2 J/kg PALS infant shock
    defaultVentVtMl: 45, // ~7.5 mL/kg
    defaultVentRr: 32,
    palsNote: 'Al Nas PICU (6 kg) · Defib 2→4 J/kg (12→24 J) · Epi 0.06 mg · Adenosine 0.6 mg',
  },
};

export function buildProfilePatch(
  profileId: PatientProfileId,
  current: PatientState
): Partial<PatientState> {
  const spec = PATIENT_PROFILES[profileId];
  return {
    profile: profileId,
    weightKg: spec.weightKg,
    patientLabel: spec.bedLabel,
    rhythm: 'nsr',
    hr: spec.defaultHr,
    sbp: spec.defaultSbp,
    dbp: spec.defaultDbp,
    spo2: 99,
    etco2: 38,
    rr: spec.defaultRr,
    pulseless: false,
    abpVariant: 'normal',
    capnoVariant: 'normal',
    defib: {
      ...current.defib,
      energyJoules: spec.defaultDefibJ,
      charged: false,
      charging: false,
    },
    vent: {
      ...createDefaultVentState(profileId),
      enabled: current.vent.enabled,
      skin: current.vent.skin,
      couplingEnabled: current.vent.couplingEnabled,
    },
  };
}
