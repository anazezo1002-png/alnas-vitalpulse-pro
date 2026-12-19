/**
 * Strict Trust-Boundary PatientState Normalizer & Validator.
 * Enforces allowlisted enums and finite clamped bounds across every nested field
 * for remote LAN/Cloud sync packets, imported JSON presets, and version-skewed payloads.
 */
import type {
  AbpVariant,
  ActiveSensors,
  CapnoVariant,
  DefibState,
  EcgArtifact,
  EcgDisplayMode,
  EcgMorphology,
  EctopyPattern,
  HeartSoundId,
  LabPanel,
  LungSoundId,
  MonitorSkin,
  PatientProfileId,
  PatientState,
  RemoteOverlayId,
  RhythmId,
  StemiTerritory,
} from '../types/monitor';
import { createDefaultPatientState, RHYTHM_MAP } from './rhythms';
import { PATIENT_PROFILES } from './patientProfiles';
import { normalizeVentState } from './ventilator';

const ALLOWED_RHYTHMS = new Set<string>(Object.keys(RHYTHM_MAP));
const ALLOWED_PROFILES = new Set<PatientProfileId>(Object.keys(PATIENT_PROFILES) as PatientProfileId[]);
const ALLOWED_ABP = new Set<AbpVariant>(['normal', 'poor', 'underdamped', 'overdamped', 'pulseless']);
const ALLOWED_CAPNO = new Set<CapnoVariant>([
  'normal',
  'bronchospasm',
  'hypoventilation',
  'hyperventilation',
  'rebreathing',
  'cpr_low',
  'apnea',
]);
const ALLOWED_TERRITORY = new Set<StemiTerritory>([
  'none',
  'anterior',
  'inferior',
  'lateral',
  'septal',
  'posterior',
]);
const ALLOWED_ECTOPY = new Set<EctopyPattern>(['none', 'occasional', 'bigeminy', 'trigeminy', 'couplets']);
const ALLOWED_ARTIFACT = new Set<EcgArtifact>([
  'none',
  'ac_60hz',
  'emg_tremor',
  'baseline_wander',
  'motion_fake_vt',
  'lead_off',
]);
const ALLOWED_LEADS = new Set<EcgMorphology['leadView']>(['II', 'I', 'III', 'V1', 'V5', 'aVR']);
const ALLOWED_DISPLAY_MODES = new Set<EcgDisplayMode>(['single', 'dual_ii_v1', 'triple_ii_v1_v5']);
const ALLOWED_HEART_SOUNDS = new Set<HeartSoundId>(['normal', 's3_gallop', 'systolic_murmur', 'muffled']);
const ALLOWED_LUNG_SOUNDS = new Set<LungSoundId>(['clear', 'wheezes', 'crackles', 'stridor', 'absent_right']);
const ALLOWED_SKINS = new Set<MonitorSkin>(['alnas', 'philips', 'mindray', 'zoll']);
const ALLOWED_OVERLAYS = new Set<RemoteOverlayId>(['none', '12lead', 'ventilator', 'labs']);

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, raw));
}

function asBool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

function asStr(raw: unknown, maxLen: number, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  return raw.slice(0, maxLen);
}

function asEnum<T extends string>(raw: unknown, allowed: Set<T>, fallback: T): T {
  return typeof raw === 'string' && allowed.has(raw as T) ? (raw as T) : fallback;
}

/**
 * Validates and normalizes an untrusted PatientState payload into a 100% safe, complete PatientState.
 * Returns `null` if the payload is structurally invalid (not an object or missing core rhythm/HR).
 */
export function normalizePatientState(
  candidate: unknown,
  fallbackBase?: PatientState
): PatientState | null {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
  const raw = candidate as Record<string, unknown>;

  if (typeof raw.rhythm !== 'string' || !ALLOWED_RHYTHMS.has(raw.rhythm)) {
    return null;
  }
  if (typeof raw.hr !== 'number' || !Number.isFinite(raw.hr) || raw.hr < 0 || raw.hr > 500) {
    return null;
  }

  const base = fallbackBase ?? createDefaultPatientState();
  const profile = asEnum<PatientProfileId>(raw.profile, ALLOWED_PROFILES, base.profile);
  const rhythm = raw.rhythm as RhythmId;

  const rawSensors =
    raw.sensors && typeof raw.sensors === 'object' && !Array.isArray(raw.sensors)
      ? (raw.sensors as Record<string, unknown>)
      : {};
  const sensors: ActiveSensors = {
    ecg: asBool(rawSensors.ecg, base.sensors.ecg),
    spo2: asBool(rawSensors.spo2, base.sensors.spo2),
    abp: asBool(rawSensors.abp, base.sensors.abp),
    nibp: asBool(rawSensors.nibp, base.sensors.nibp),
    etco2: asBool(rawSensors.etco2, base.sensors.etco2),
    resp: asBool(rawSensors.resp, base.sensors.resp),
    temp: asBool(rawSensors.temp, base.sensors.temp),
    cvp: asBool(rawSensors.cvp, base.sensors.cvp),
  };

  const rawMorph =
    raw.morphology && typeof raw.morphology === 'object' && !Array.isArray(raw.morphology)
      ? (raw.morphology as Record<string, unknown>)
      : {};
  const sweepRaw = rawMorph.sweepSpeedMmS;
  const gainRaw = rawMorph.gainMmMv;
  const morphology: EcgMorphology = {
    stElevationMm: clampNum(rawMorph.stElevationMm, -5, 10, base.morphology.stElevationMm),
    prIntervalMs: clampNum(rawMorph.prIntervalMs, 60, 400, base.morphology.prIntervalMs),
    qrsWidthMs: clampNum(rawMorph.qrsWidthMs, 60, 240, base.morphology.qrsWidthMs),
    qtFactor: clampNum(rawMorph.qtFactor, 0.7, 1.8, base.morphology.qtFactor),
    potassium: clampNum(rawMorph.potassium, 2.5, 9.0, base.morphology.potassium),
    avRatio: Math.round(clampNum(rawMorph.avRatio, 1, 5, base.morphology.avRatio)),
    stemiTerritory: asEnum(rawMorph.stemiTerritory, ALLOWED_TERRITORY, base.morphology.stemiTerritory),
    ectopy: asEnum(rawMorph.ectopy, ALLOWED_ECTOPY, base.morphology.ectopy),
    artifact: asEnum(rawMorph.artifact, ALLOWED_ARTIFACT, base.morphology.artifact),
    sweepSpeedMmS: sweepRaw === 25 || sweepRaw === 50 ? sweepRaw : base.morphology.sweepSpeedMmS,
    gainMmMv: gainRaw === 5 || gainRaw === 10 || gainRaw === 20 ? gainRaw : base.morphology.gainMmMv,
    leadView: asEnum(rawMorph.leadView, ALLOWED_LEADS, base.morphology.leadView),
    displayMode: asEnum(rawMorph.displayMode, ALLOWED_DISPLAY_MODES, base.morphology.displayMode),
  };

  const rawDefib =
    raw.defib && typeof raw.defib === 'object' && !Array.isArray(raw.defib)
      ? (raw.defib as Record<string, unknown>)
      : {};
  const defib: DefibState = {
    energyJoules: clampNum(rawDefib.energyJoules, 2, 360, base.defib.energyJoules),
    syncMode: asBool(rawDefib.syncMode, base.defib.syncMode),
    charging: asBool(rawDefib.charging, false),
    charged: asBool(rawDefib.charged, false),
    pacerActive: asBool(rawDefib.pacerActive, base.defib.pacerActive),
    pacerRate: Math.round(clampNum(rawDefib.pacerRate, 30, 180, base.defib.pacerRate)),
    pacerMa: Math.round(clampNum(rawDefib.pacerMa, 0, 200, base.defib.pacerMa)),
    pacerThresholdMa: Math.round(clampNum(rawDefib.pacerThresholdMa, 10, 180, base.defib.pacerThresholdMa)),
    autoConvertOnShock: asBool(rawDefib.autoConvertOnShock, base.defib.autoConvertOnShock),
    shockCount: Math.round(clampNum(rawDefib.shockCount, 0, 999, base.defib.shockCount)),
    lastShockAt:
      typeof rawDefib.lastShockAt === 'number' && Number.isFinite(rawDefib.lastShockAt)
        ? rawDefib.lastShockAt
        : null,
  };

  const rawLabs =
    raw.labs && typeof raw.labs === 'object' && !Array.isArray(raw.labs)
      ? (raw.labs as Record<string, unknown>)
      : {};
  const labs: LabPanel = {
    ph: clampNum(rawLabs.ph, 6.7, 7.8, base.labs.ph),
    paco2: clampNum(rawLabs.paco2, 10, 130, base.labs.paco2),
    pao2: clampNum(rawLabs.pao2, 20, 650, base.labs.pao2),
    hco3: clampNum(rawLabs.hco3, 4, 50, base.labs.hco3),
    lactate: clampNum(rawLabs.lactate, 0.2, 25, base.labs.lactate),
    na: clampNum(rawLabs.na, 100, 180, base.labs.na),
    k: clampNum(rawLabs.k, 1.5, 10.5, base.labs.k),
    ca: clampNum(rawLabs.ca, 4, 16, base.labs.ca),
    mg: clampNum(rawLabs.mg, 0.4, 8, base.labs.mg),
    glucose: clampNum(rawLabs.glucose, 15, 900, base.labs.glucose),
    hb: clampNum(rawLabs.hb, 2, 24, base.labs.hb),
    troponin: clampNum(rawLabs.troponin, 0, 100_000, base.labs.troponin),
  };

  const vent = normalizeVentState(
    raw.vent && typeof raw.vent === 'object' && !Array.isArray(raw.vent)
      ? (raw.vent as Partial<PatientState['vent']>)
      : undefined,
    profile
  );

  const sbp = Math.round(clampNum(raw.sbp, 0, 300, base.sbp));
  const dbp = Math.round(clampNum(raw.dbp, 0, Math.max(0, Math.min(220, sbp || 220)), base.dbp));
  const syncRev =
    typeof raw.syncRev === 'number' && Number.isFinite(raw.syncRev) && raw.syncRev >= 0
      ? Math.floor(raw.syncRev)
      : undefined;

  return {
    profile,
    weightKg: clampNum(raw.weightKg, 1, 250, PATIENT_PROFILES[profile].weightKg),
    patientLabel: asStr(raw.patientLabel, 90, PATIENT_PROFILES[profile].bedLabel),
    rhythm,
    hr: Math.round(clampNum(raw.hr, 0, 450, base.hr)),
    sbp,
    dbp,
    spo2: Math.round(clampNum(raw.spo2, 0, 100, base.spo2)),
    etco2: Math.round(clampNum(raw.etco2, 0, 120, base.etco2)),
    rr: Math.round(clampNum(raw.rr, 0, 120, base.rr)),
    temp: Math.round(clampNum(raw.temp, 28, 43, base.temp) * 10) / 10,
    cvp: Math.round(clampNum(raw.cvp, -5, 40, base.cvp)),
    abpVariant: asEnum(raw.abpVariant, ALLOWED_ABP, base.abpVariant),
    capnoVariant: asEnum(raw.capnoVariant, ALLOWED_CAPNO, base.capnoVariant),
    pulseless: asBool(raw.pulseless, base.pulseless),
    sensors,
    morphology,
    defib,
    vent,
    labs,
    heartSound: asEnum(raw.heartSound, ALLOWED_HEART_SOUNDS, base.heartSound),
    lungSound: asEnum(raw.lungSound, ALLOWED_LUNG_SOUNDS, base.lungSound),
    cprActive: asBool(raw.cprActive, base.cprActive),
    alarmsMuted: asBool(raw.alarmsMuted, base.alarmsMuted),
    skin: asEnum(raw.skin, ALLOWED_SKINS, base.skin),
    hideRhythmBanner: asBool(raw.hideRhythmBanner, base.hideRhythmBanner),
    remoteOverlay: asEnum(raw.remoteOverlay, ALLOWED_OVERLAYS, 'none'),
    remoteTrendsOpen: asBool(raw.remoteTrendsOpen, false),
    remoteCue: asStr(raw.remoteCue, 200, ''),
    ...(syncRev !== undefined ? { syncRev } : {}),
  };
}
