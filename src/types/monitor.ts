/** Domain contracts for Al Nas VitalPulse Pro (Adult ACLS + Pediatric Cardiology PALS/PICU). */

export type MonitorSkin = 'alnas' | 'philips' | 'mindray' | 'zoll';
export type DragerSkin = 'v800_white_blue' | 'classic_blue';
export type ViewMode = 'studio' | 'monitor' | 'ventilator' | 'dual_icu' | 'controller';
export type PatientProfileId = 'adult' | 'pediatric' | 'infant';
export type EcgDisplayMode = 'single' | 'dual_ii_v1' | 'triple_ii_v1_v5';
export type RemoteOverlayId = 'none' | '12lead' | 'ventilator' | 'labs';
export type RemoteScreenTarget = 'monitor' | 'ventilator' | 'dual_icu';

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
  | 'paced_a'
  | 'paced_v'
  | 'paced_av'
  | 'paced_vat'
  | 'paced_biv'
  | 'paced_fail_capture'
  | 'paced_undersensing'
  | 'paced_oversensing'
  | 'paced_pmt'
  | 'paced_runaway';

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

export type VentInterfaceType = 'tube' | 'niv' | 'o2_therapy';
export type VentMode =
  | 'VC-CMV'
  | 'PC-CMV'
  | 'VC-SIMV'
  | 'PC-BIPAP'
  | 'PC-APRV'
  | 'SPN-CPAP/PS'
  | 'PC-AC+VG'
  | 'PC-HFO';
export type VentPathology =
  | 'normal'
  | 'bronchospasm'
  | 'ards'
  | 'pneumothorax'
  | 'auto_peep'
  | 'secretions'
  | 'circuit_leak'
  | 'disconnect'
  | 'postop_fontan_picu';
export type VentAsynchrony =
  | 'none'
  | 'double_trigger'
  | 'ineffective_effort'
  | 'auto_trigger'
  | 'flow_starvation'
  | 'delayed_cycling';
export type VentManeuver = 'none' | 'insp_hold' | 'exp_hold' | 'manual_insp' | 'o2_suction';

export interface VentAlarmLimits {
  ppeakHigh: number;
  mveLow: number;
  mveHigh: number;
  rrHigh: number;
  vteLow: number;
  apneaSec: number;
}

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
  skin: DragerSkin;
  interfaceType: VentInterfaceType;
  mode: VentMode;
  autoFlow: boolean;
  volumeGuarantee: boolean;
  vtMl: number; // 15..900 mL (neonate/infant PICU -> adult ICU)
  rrSet: number; // 4..65 /min
  pinsp: number; // 8..45 cmH2O
  peep: number; // 0..24 cmH2O
  fio2: number; // 21..100 %
  tiSec: number; // 0.3..3.0 s
  ieRatio: number; // 1.0..4.5 (kept synchronized for compatibility)
  pressureSupport: number; // ΔPsupp 0..30 cmH2O
  slopeSec: number; // 0.05..0.5 s
  pmax: number; // 15..60 cmH2O
  triggerFlowLpm: number; // 0.5..5.0 L/min
  aprvPHigh: number; // 15..35 cmH2O
  aprvPLow: number; // 0..8 cmH2O
  aprvTHighSec: number; // 3.0..8.0 s
  aprvTLowSec: number; // 0.3..1.2 s
  hfoFreqHz: number; // 5..15 Hz (Babylog PC-HFO)
  hfoMap: number; // 6..24 cmH2O
  hfoAmp: number; // 10..50 cmH2O
  o2FlowLpm: number; // 5..80 L/min (HFNC O2 Therapy)
  spontaneousRate: number; // 0..40 patient-triggered breaths/min
  patientEffortCmH2O: number; // 0..10 cmH2O (P0.1 effort)
  leakPercent: number; // 0..60 %
  complianceOverride: number | null;
  resistanceOverride: number | null;
  pathology: VentPathology;
  asynchrony: VentAsynchrony;
  couplingEnabled: boolean;
  activeCoupledCaseId: string | null;
  alarmLimits: VentAlarmLimits;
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
  /** Monotonic state revision for out-of-order sync frame protection. */
  syncRev?: number;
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

export type ScenarioPatch = Omit<Partial<PatientState>, 'vent' | 'morphology' | 'defib' | 'labs'> & {
  vent?: Partial<VentilatorState>;
  morphology?: Partial<EcgMorphology>;
  defib?: Partial<DefibState>;
  labs?: Partial<LabPanel>;
};

export interface ClinicalScenario {
  id: string;
  name: string;
  category: 'ACLS' | 'PALS / PICU' | 'ICU' | 'Cardiology' | 'Respiratory' | 'Toxicology';
  brief: string;
  transitionSec: number;
  patch: ScenarioPatch;
}

export interface CodeLogEntry {
  id: string;
  timestamp: string;
  elapsedSec: number;
  category: 'rhythm' | 'vitals' | 'shock' | 'drug' | 'pacer' | 'cpr' | 'scenario' | 'alarm' | 'sync' | 'vent';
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
  ventilators?: number;
  dualIcus?: number;
}
