/** Domain contracts for Al Nas VitalPulse Pro (Adult ACLS + Pediatric Cardiology PALS/PICU). */

export type MonitorSkin = 'alnas' | 'philips' | 'mindray' | 'zoll';
export type ViewMode = 'studio' | 'monitor' | 'controller';
export type PatientProfileId = 'adult' | 'pediatric' | 'infant';
export type EcgDisplayMode = 'single' | 'dual_ii_v1' | 'triple_ii_v1_v5';
export type RemoteOverlayId = 'none' | '12lead' | 'ventilator' | 'labs';

export type RhythmCategory =
  | 'sinus'
  | 'atrial'
  | 'blocks'
  | 'ventricular'
  | 'ischemia_elec'
  | 'paced';

export type RhythmId =
  | 'nsr'
  | 'sinus_brady'
  | 'sinus_tachy'
  | 'sinus_arrhythmia'
  | 'sinus_pause'
  | 'afib'
  | 'aflutter'
  | 'svt'
  | 'jet'
  | 'wpw'
  | 'mat'
  | 'junctional'
  | 'avb_1'
  | 'avb_2_m1'
  | 'avb_2_m2'
  | 'avb_3'
  | 'vtach_mono'
  | 'vtach_poly'
  | 'torsades'
  | 'vfib_coarse'
  | 'vfib_fine'
  | 'idioventricular'
  | 'agonal'
  | 'asystole'
  | 'pea'
  | 'stemi'
  | 'wellens'
  | 'long_qt'
  | 'hyperkalemia'
  | 'brugada'
  | 'paced_v'
  | 'paced_av';

export type AbpVariant = 'normal' | 'poor' | 'underdamped' | 'overdamped' | 'pulseless';

export type CapnoVariant =
  | 'normal'
  | 'bronchospasm'
  | 'hypoventilation'
  | 'hyperventilation'
  | 'rebreathing'
  | 'cpr_low'
  | 'apnea';

export type EcgArtifact =
  | 'none'
  | 'ac_60hz'
  | 'emg_tremor'
  | 'baseline_wander'
  | 'motion_fake_vt'
  | 'lead_off';

export type StemiTerritory =
  | 'none'
  | 'anterior'
  | 'inferior'
  | 'lateral'
  | 'septal'
  | 'posterior';

export type EctopyPattern = 'none' | 'occasional' | 'bigeminy' | 'trigeminy' | 'couplets';

export type VentMode = 'AC-VC' | 'AC-PC' | 'PSV';
export type VentPathology = 'normal' | 'bronchospasm' | 'ards' | 'pneumothorax' | 'auto_peep';

export type HeartSoundId = 'normal' | 's3_gallop' | 'systolic_murmur' | 'muffled';
export type LungSoundId = 'clear' | 'wheezes' | 'crackles' | 'stridor' | 'absent_right';

export interface ActiveSensors {
  ecg: boolean;
  spo2: boolean;
  abp: boolean;
  nibp: boolean;
  etco2: boolean;
  resp: boolean;
  temp: boolean;
  cvp: boolean;
}

export interface EcgMorphology {
  stElevationMm: number; // -5 to +10 mm
  prIntervalMs: number;  // 60 to 400 ms
  qrsWidthMs: number;    // 60 to 240 ms
  qtFactor: number;      // 0.7 to 1.8
  potassium: number;     // 2.5 to 9.0 mEq/L
  avRatio: number;       // 1..5
  stemiTerritory: StemiTerritory;
  ectopy: EctopyPattern;
  artifact: EcgArtifact;
  sweepSpeedMmS: 25 | 50;
  gainMmMv: 5 | 10 | 20;
  leadView: 'II' | 'I' | 'III' | 'V1' | 'V5' | 'aVR';
  displayMode: EcgDisplayMode;
}

export interface DefibState {
  energyJoules: number;       // 5..360 J (supports 2 J/kg infant/pediatric PALS!)
  syncMode: boolean;
  charging: boolean;
  charged: boolean;
  pacerActive: boolean;
  pacerRate: number;          // 30..180 ppm
  pacerMa: number;            // 0..200 mA
  pacerThresholdMa: number;   // default 65 mA
  autoConvertOnShock: boolean;
  shockCount: number;
  lastShockAt: number | null;
}

export interface VentilatorState {
  enabled: boolean;
  mode: VentMode;
  vtMl: number;            // 40..900 mL (supports infant/pediatric tidal volumes!)
  rrSet: number;           // 6..55 /min
  peep: number;            // 0..24 cmH2O
  fio2: number;            // 21..100 %
  ieRatio: number;         // 1.5..4.0
  pressureSupport: number; // 5..30 cmH2O
  pathology: VentPathology;
}

export interface LabPanel {
  ph: number;
  paco2: number;
  pao2: number;
  hco3: number;
  lactate: number;
  na: number;
  k: number;
  ca: number;
  mg: number;
  glucose: number;
  hb: number;
  troponin: number;
}

export interface PatientState {
  profile: PatientProfileId;
  weightKg: number;
  patientLabel: string;
  rhythm: RhythmId;
  /** Unrestricted Heart Rate: 0..450 BPM across every rhythm (e.g., SVT @ 400!) */
  hr: number;
  sbp: number;
  dbp: number;
  spo2: number;
  etco2: number;
  rr: number;
  temp: number;
  cvp: number;
  abpVariant: AbpVariant;
  capnoVariant: CapnoVariant;
  pulseless: boolean;
  sensors: ActiveSensors;
  morphology: EcgMorphology;
  defib: DefibState;
  vent: VentilatorState;
  labs: LabPanel;
  heartSound: HeartSoundId;
  lungSound: LungSoundId;
  cprActive: boolean;
  alarmsMuted: boolean;
  skin: MonitorSkin;
  hideRhythmBanner: boolean;
  /** Pushes 12-Lead / Ventilator / ABG Labs remotely onto connected Bedside Monitor screens. */
  remoteOverlay: RemoteOverlayId;
  /** Shows/hides live vital trends strip remotely on connected Bedside Monitors. */
  remoteTrendsOpen: boolean;
  /** Optional instructor clinical cue banner projected onto the student monitor. */
  remoteCue: string;
}

export interface RhythmDefinition {
  id: RhythmId;
  name: string;
  shortName: string;
  category: RhythmCategory;
  defaultHr: number;
  defaultSbp: number;
  defaultDbp: number;
  defaultSpo2: number;
  defaultEtco2: number;
  defaultRr: number;
  defaultPulseless: boolean;
  shockable: boolean;
  description: string;
  keyEcgFeatures: string[];
  firstLineAction: string;
}

export interface ClinicalScenario {
  id: string;
  name: string;
  category: 'ACLS' | 'PALS / PICU' | 'ICU' | 'Cardiology' | 'Respiratory' | 'Toxicology';
  brief: string;
  transitionSec: number;
  patch: Partial<PatientState>;
}

export interface CodeLogEntry {
  id: string;
  timestamp: string;
  elapsedSec: number;
  category: 'rhythm' | 'vitals' | 'shock' | 'drug' | 'pacer' | 'cpr' | 'scenario' | 'alarm' | 'sync';
  title: string;
  detail: string;
}

export interface VitalTrendPoint {
  t: number;
  hr: number;
  spo2: number;
  map: number;
  etco2: number;
}

export interface RoomRoster {
  roomCode: string;
  total: number;
  monitors: number;
  controllers: number;
  studios: number;
}
