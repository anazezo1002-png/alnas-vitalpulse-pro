/**
 * Dräger Evita V800 / Babylog VN800 / Savina 300 Respiratory Physics & Waveform Engine.
 * Simulates all 8 Dräger modes (VC-CMV+AutoFlow, PC-CMV, VC-SIMV, PC-BIPAP, PC-APRV,
 * SPN-CPAP/PS, PC-AC+VG, PC-HFO), 9 lung pathologies, 5 patient-ventilator asynchronies,
 * Insp Hold / Exp Hold / O2 Suction maneuvers, real-time P-V & F-V loops, and IEC alarms.
 */
import type {
  DragerSkin,
  PatientProfileId,
  VentAlarmLimits,
  VentAsynchrony,
  VentInterfaceType,
  VentManeuver,
  VentMode,
  VentPathology,
  VentilatorState,
} from '../types/monitor';

export interface VentSample {
  pressureCmH2O: number; // 0..65 mbar/cmH2O (exact name preserved for tests)
  flowLpm: number;       // -90..+90 L/min
  volumeMl: number;      // 0..950 mL
  co2MmHg: number;       // 0..80 mmHg volumetric capnogram
  isSpontaneous: boolean;
  phase: 'insp' | 'pause' | 'exp' | 'hold';
  breathIndex: number;
}

export interface VentAlarm {
  severity: 'high' | 'medium' | 'low';
  code: string;
  message: string;
  paramKey?: 'ppeak' | 'pplat' | 'peep' | 'vte' | 'mve' | 'rr' | 'apnea';
}

export interface VentTelemetry {
  pip: number;            // Peak Inspiratory Pressure (mbar / cmH2O)
  pplat: number;          // Static Plateau Pressure (mbar / cmH2O)
  pmean: number;          // Mean Airway Pressure (mbar / cmH2O)
  peepTotal: number;      // Set PEEP + Auto-PEEP (mbar / cmH2O)
  autoPeep: number;       // Intrinsic PEEPi (mbar / cmH2O)
  drivingPressure: number;// ΔP = Pplat - PEEPtotal (ARDS mortality guardrail < 15)
  vtiMl: number;          // Inspired Tidal Volume (mL)
  vteMl: number;          // Exhaled Tidal Volume after leak (mL)
  vtPerKg: number;        // mL/kg (ARDSNet guardrail 6-8)
  minuteVentL: number;    // Exhaled Minute Volume MVe (L/min)
  rrTotal: number;        // Mandatory + Spontaneous RR (/min)
  rrSpontaneous: number;  // Patient-triggered RR (/min)
  compliance: number;     // Dynamic/Static Compliance Cdyn (mL/mbar)
  resistance: number;     // Airway Resistance R (mbar/L/s)
  leakPercent: number;    // Effective cuff/circuit leak (%)
  ieDisplay: string;      // e.g. "1 : 2.3"
  vgPinsp: number;        // Regulated Pinsp in VG / AutoFlow
  vgPmaxLimited: boolean; // True when Pmax - 5 cap prevents full VT delivery
  apneaDetected: boolean; // True in SPN-CPAP/PS with 0 spontaneous rate
  alarms: VentAlarm[];
  alarmText: string | null;
}

export interface VentLoopData {
  pvPoints: { p: number; v: number }[];
  fvPoints: { v: number; f: number }[];
  overdistensionBeak: boolean;
  airTrappingGap: boolean;
  leakGap: boolean;
}

export interface VentStepOptions {
  profile?: PatientProfileId;
  weightKg?: number;
  activeManeuver?: VentManeuver;
  apneaBackup?: boolean;
  etco2Baseline?: number;
}

const VALID_MODES = new Set<VentMode>([
  'VC-CMV',
  'PC-CMV',
  'VC-SIMV',
  'PC-BIPAP',
  'PC-APRV',
  'SPN-CPAP/PS',
  'PC-AC+VG',
  'PC-HFO',
]);

const VALID_PATHOLOGIES = new Set<VentPathology>([
  'normal',
  'bronchospasm',
  'ards',
  'pneumothorax',
  'auto_peep',
  'secretions',
  'circuit_leak',
  'disconnect',
  'postop_fontan_picu',
]);

const VALID_ASYNCHRONIES = new Set<VentAsynchrony>([
  'none',
  'double_trigger',
  'ineffective_effort',
  'auto_trigger',
  'flow_starvation',
  'delayed_cycling',
]);

export function normalizeVentMode(raw: unknown): VentMode {
  if (raw === 'AC-VC') return 'VC-CMV';
  if (raw === 'AC-PC') return 'PC-CMV';
  if (raw === 'PSV') return 'SPN-CPAP/PS';
  if (typeof raw === 'string' && VALID_MODES.has(raw as VentMode)) {
    return raw as VentMode;
  }
  return 'VC-CMV';
}

export function getDefaultAlarmLimits(profile: PatientProfileId = 'adult'): VentAlarmLimits {
  if (profile === 'infant') {
    return {
      ppeakHigh: 28,
      mveLow: 0.6,
      mveHigh: 2.6,
      rrHigh: 55,
      vteLow: 22,
      apneaSec: 12,
    };
  }
  if (profile === 'pediatric') {
    return {
      ppeakHigh: 34,
      mveLow: 1.8,
      mveHigh: 6.5,
      rrHigh: 38,
      vteLow: 90,
      apneaSec: 15,
    };
  }
  return {
    ppeakHigh: 40,
    mveLow: 4.0,
    mveHigh: 12.0,
    rrHigh: 32,
    vteLow: 280,
    apneaSec: 15,
  };
}

export function createDefaultVentState(profile: PatientProfileId = 'adult'): VentilatorState {
  if (profile === 'infant') {
    return {
      enabled: false,
      skin: 'v800_white_blue',
      interfaceType: 'tube',
      mode: 'PC-AC+VG',
      autoFlow: true,
      volumeGuarantee: true,
      vtMl: 36, // 6.0 mL/kg for 6 kg infant
      rrSet: 32,
      pinsp: 16,
      peep: 6,
      fio2: 35,
      tiSec: 0.45,
      ieRatio: 3.1,
      pressureSupport: 8,
      slopeSec: 0.1,
      pmax: 28,
      triggerFlowLpm: 0.6,
      aprvPHigh: 18,
      aprvPLow: 4,
      aprvTHighSec: 3.5,
      aprvTLowSec: 0.4,
      hfoFreqHz: 10,
      hfoMap: 12,
      hfoAmp: 24,
      o2FlowLpm: 10,
      spontaneousRate: 6,
      patientEffortCmH2O: 2.0,
      leakPercent: 6,
      complianceOverride: null,
      resistanceOverride: null,
      pathology: 'normal',
      asynchrony: 'none',
      couplingEnabled: true,
      activeCoupledCaseId: null,
      alarmLimits: getDefaultAlarmLimits('infant'),
    };
  }

  if (profile === 'pediatric') {
    return {
      enabled: false,
      skin: 'v800_white_blue',
      interfaceType: 'tube',
      mode: 'PC-BIPAP',
      autoFlow: true,
      volumeGuarantee: false,
      vtMl: 140, // 7 mL/kg for 20 kg child
      rrSet: 20,
      pinsp: 18,
      peep: 5,
      fio2: 40,
      tiSec: 0.75,
      ieRatio: 3.0,
      pressureSupport: 10,
      slopeSec: 0.15,
      pmax: 34,
      triggerFlowLpm: 1.2,
      aprvPHigh: 22,
      aprvPLow: 4,
      aprvTHighSec: 4.0,
      aprvTLowSec: 0.5,
      hfoFreqHz: 8,
      hfoMap: 14,
      hfoAmp: 30,
      o2FlowLpm: 25,
      spontaneousRate: 4,
      patientEffortCmH2O: 2.2,
      leakPercent: 2,
      complianceOverride: null,
      resistanceOverride: null,
      pathology: 'normal',
      asynchrony: 'none',
      couplingEnabled: true,
      activeCoupledCaseId: null,
      alarmLimits: getDefaultAlarmLimits('pediatric'),
    };
  }

  return {
    enabled: false,
    skin: 'v800_white_blue',
    interfaceType: 'tube',
    mode: 'VC-CMV',
    autoFlow: false,
    volumeGuarantee: false,
    vtMl: 480,
    rrSet: 14,
    pinsp: 20,
    peep: 5,
    fio2: 40,
    tiSec: 1.2,
    ieRatio: 2.5,
    pressureSupport: 10,
    slopeSec: 0.2,
    pmax: 40,
    triggerFlowLpm: 2.0,
    aprvPHigh: 26,
    aprvPLow: 0,
    aprvTHighSec: 4.5,
    aprvTLowSec: 0.6,
    hfoFreqHz: 8,
    hfoMap: 16,
    hfoAmp: 35,
    o2FlowLpm: 45,
    spontaneousRate: 0,
    patientEffortCmH2O: 2.5,
    leakPercent: 0,
    complianceOverride: null,
    resistanceOverride: null,
    pathology: 'normal',
    asynchrony: 'none',
    couplingEnabled: true,
    activeCoupledCaseId: null,
    alarmLimits: getDefaultAlarmLimits('adult'),
  };
}

function finiteOr(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

/** Hydrates partial, legacy (AC-VC/AC-PC/PSV), or untrusted synced ventilator objects safely. */
export function normalizeVentState(
  raw: Partial<VentilatorState> | undefined | null,
  profile: PatientProfileId = 'adult'
): VentilatorState {
  const def = createDefaultVentState(profile);
  if (!raw || typeof raw !== 'object') return def;

  const skin: DragerSkin = raw.skin === 'classic_blue' ? 'classic_blue' : 'v800_white_blue';
  const interfaceType: VentInterfaceType =
    raw.interfaceType === 'niv' || raw.interfaceType === 'o2_therapy' ? raw.interfaceType : 'tube';
  const pathology: VentPathology =
    typeof raw.pathology === 'string' && VALID_PATHOLOGIES.has(raw.pathology as VentPathology)
      ? (raw.pathology as VentPathology)
      : def.pathology;
  const asynchrony: VentAsynchrony =
    typeof raw.asynchrony === 'string' && VALID_ASYNCHRONIES.has(raw.asynchrony as VentAsynchrony)
      ? (raw.asynchrony as VentAsynchrony)
      : def.asynchrony;

  const limitsRaw = (raw.alarmLimits || {}) as Partial<VentAlarmLimits>;
  const alarmLimits: VentAlarmLimits = {
    ppeakHigh: finiteOr(limitsRaw.ppeakHigh, def.alarmLimits.ppeakHigh, 15, 70),
    mveLow: finiteOr(limitsRaw.mveLow, def.alarmLimits.mveLow, 0.2, 20),
    mveHigh: finiteOr(limitsRaw.mveHigh, def.alarmLimits.mveHigh, 1.0, 35),
    rrHigh: finiteOr(limitsRaw.rrHigh, def.alarmLimits.rrHigh, 12, 85),
    vteLow: finiteOr(limitsRaw.vteLow, def.alarmLimits.vteLow, 10, 700),
    apneaSec: finiteOr(limitsRaw.apneaSec, def.alarmLimits.apneaSec, 5, 60),
  };

  return {
    enabled: Boolean(raw.enabled),
    skin,
    interfaceType,
    mode: normalizeVentMode(raw.mode ?? def.mode),
    autoFlow: typeof raw.autoFlow === 'boolean' ? raw.autoFlow : def.autoFlow,
    volumeGuarantee: typeof raw.volumeGuarantee === 'boolean' ? raw.volumeGuarantee : def.volumeGuarantee,
    vtMl: finiteOr(raw.vtMl, def.vtMl, 15, 900),
    rrSet: finiteOr(raw.rrSet, def.rrSet, 4, 65),
    pinsp: finiteOr(raw.pinsp, def.pinsp, 6, 48),
    peep: finiteOr(raw.peep, def.peep, 0, 24),
    fio2: finiteOr(raw.fio2, def.fio2, 21, 100),
    tiSec: finiteOr(raw.tiSec, def.tiSec, 0.25, 3.0),
    ieRatio: finiteOr(raw.ieRatio, def.ieRatio, 0.5, 5.0),
    pressureSupport: finiteOr(raw.pressureSupport, def.pressureSupport, 0, 32),
    slopeSec: finiteOr(raw.slopeSec, def.slopeSec, 0.05, 0.6),
    pmax: finiteOr(raw.pmax, def.pmax, 15, 65),
    triggerFlowLpm: finiteOr(raw.triggerFlowLpm, def.triggerFlowLpm, 0.3, 6.0),
    aprvPHigh: finiteOr(raw.aprvPHigh, def.aprvPHigh, 10, 38),
    aprvPLow: finiteOr(raw.aprvPLow, def.aprvPLow, 0, 12),
    aprvTHighSec: finiteOr(raw.aprvTHighSec, def.aprvTHighSec, 2.5, 8.0),
    aprvTLowSec: finiteOr(raw.aprvTLowSec, def.aprvTLowSec, 0.25, 1.5),
    hfoFreqHz: finiteOr(raw.hfoFreqHz, def.hfoFreqHz, 5, 15),
    hfoMap: finiteOr(raw.hfoMap, def.hfoMap, 6, 24),
    hfoAmp: finiteOr(raw.hfoAmp, def.hfoAmp, 8, 55),
    o2FlowLpm: finiteOr(raw.o2FlowLpm, def.o2FlowLpm, 4, 80),
    spontaneousRate: finiteOr(raw.spontaneousRate, def.spontaneousRate, 0, 45),
    patientEffortCmH2O: finiteOr(raw.patientEffortCmH2O, def.patientEffortCmH2O, 0, 12),
    leakPercent: finiteOr(raw.leakPercent, def.leakPercent, 0, 75),
    complianceOverride:
      typeof raw.complianceOverride === 'number' && Number.isFinite(raw.complianceOverride)
        ? Math.max(2, Math.min(120, raw.complianceOverride))
        : null,
    resistanceOverride:
      typeof raw.resistanceOverride === 'number' && Number.isFinite(raw.resistanceOverride)
        ? Math.max(3, Math.min(60, raw.resistanceOverride))
        : null,
    pathology,
    asynchrony,
    couplingEnabled: typeof raw.couplingEnabled === 'boolean' ? raw.couplingEnabled : def.couplingEnabled,
    activeCoupledCaseId: typeof raw.activeCoupledCaseId === 'string' ? raw.activeCoupledCaseId : null,
    alarmLimits,
  };
}

export function getVentMechanics(
  vent: VentilatorState,
  profile: PatientProfileId = 'adult'
): {
  compliance: number;
  resistance: number;
  autoPeep: number;
  leakPercent: number;
} {
  // Physiologically accurate baseline compliance (mL/mbar) & airway resistance (mbar/L/s) by age
  const baseC = profile === 'infant' ? 5.8 : profile === 'pediatric' ? 22 : 60;
  const baseR = profile === 'infant' ? 28 : profile === 'pediatric' ? 14 : 7;

  let cFactor = 1.0;
  let rFactor = 1.0;
  let autoPeep = 0;
  let pathLeak = 0;

  switch (vent.pathology) {
    case 'bronchospasm':
      // Severe airway resistance (status asthmaticus / acute ETT mucus plug), normal compliance -> High PIP (>=42), Normal Pplat (~16)
      cFactor = 0.96;
      rFactor = profile === 'infant' ? 2.6 : 5.4;
      autoPeep = 3;
      break;
    case 'ards':
      // Stiff lungs -> High PIP AND High Pplat!
      cFactor = 0.4;
      rFactor = 1.45;
      autoPeep = 1;
      break;
    case 'pneumothorax':
      // Critical compliance collapse + elevated mediastinal resistance
      cFactor = 0.3;
      rFactor = 2.4;
      autoPeep = 2;
      break;
    case 'auto_peep':
      // Severe air trapping / dynamic hyperinflation (COPD / rapid RR)
      cFactor = 1.08;
      rFactor = profile === 'infant' ? 2.1 : 3.2;
      autoPeep = 7;
      break;
    case 'secretions':
      // Partial ETT obstruction + expiratory flow sawtooth
      cFactor = 0.92;
      rFactor = profile === 'infant' ? 1.9 : 2.9;
      autoPeep = 1;
      break;
    case 'circuit_leak':
      cFactor = 1.0;
      rFactor = 1.0;
      pathLeak = 28;
      break;
    case 'disconnect':
      cFactor = 1.0;
      rFactor = 0.2;
      pathLeak = 100;
      break;
    case 'postop_fontan_picu':
      // Post-op congenital cardiac PICU: mildly reduced compliance, preload-sensitive to high PEEP
      cFactor = 0.78;
      rFactor = 1.25;
      autoPeep = 0;
      break;
    default:
      break;
  }

  const compliance = Math.max(
    2,
    vent.complianceOverride !== null ? vent.complianceOverride : Number((baseC * cFactor).toFixed(1))
  );
  const resistance = Math.max(
    3,
    vent.resistanceOverride !== null ? vent.resistanceOverride : Math.round(baseR * rFactor)
  );
  const leakPercent =
    vent.pathology === 'disconnect'
      ? 100
      : Math.max(vent.leakPercent || 0, pathLeak, vent.interfaceType === 'niv' ? 12 : 0);

  // Additional rate-induced Auto-PEEP using mode-accurate effective rate / release time
  const tauSec = (compliance / 1000) * resistance; // RC time constant in seconds
  let teSec: number;
  if (vent.mode === 'PC-APRV') {
    teSec = Math.max(0.2, vent.aprvTLowSec || 0.6);
  } else {
    const effRate =
      vent.mode === 'SPN-CPAP/PS'
        ? Math.max(4, vent.spontaneousRate || vent.rrSet)
        : vent.mode === 'VC-SIMV'
        ? Math.max(4, vent.rrSet + vent.spontaneousRate)
        : Math.max(4, vent.rrSet);
    const cycleSec = 60 / effRate;
    const tiEff = Math.min(vent.tiSec || 1.0, cycleSec * 0.85);
    teSec = Math.max(0.2, cycleSec - tiEff);
  }
  const dynamicAutoPeep = teSec < 2.6 * tauSec ? Math.min(8, Math.round((2.6 * tauSec - teSec) * 3.5)) : 0;

  return {
    compliance,
    resistance,
    autoPeep: vent.pathology === 'disconnect' ? 0 : Math.max(autoPeep, dynamicAutoPeep),
    leakPercent: Math.min(100, leakPercent),
  };
}

export function evaluateVentAlarms(vent: VentilatorState, tel: Omit<VentTelemetry, 'alarms' | 'alarmText'>): VentAlarm[] {
  const alarms: VentAlarm[] = [];
  if (vent.interfaceType === 'o2_therapy') {
    if (vent.pathology === 'disconnect') {
      alarms.push({ severity: 'high', code: '!!! O₂ CIRCUIT DISCONNECT', message: 'Check HFNC cannula / flow', paramKey: 'ppeak' });
    }
    return alarms;
  }

  const lim = vent.alarmLimits || getDefaultAlarmLimits('adult');

  if (vent.pathology === 'disconnect') {
    alarms.push({
      severity: 'high',
      code: '!!! CIRCUIT DISCONNECT',
      message: 'Airway pressure low — check ETT & circuit',
      paramKey: 'ppeak',
    });
  }
  if (tel.apneaDetected) {
    alarms.push({
      severity: 'high',
      code: '!!! APNEA VENTILATION',
      message: `No spontaneous trigger > ${lim.apneaSec}s — backup active`,
      paramKey: 'apnea',
    });
  }
  if (tel.pip >= lim.ppeakHigh && vent.pathology !== 'disconnect') {
    alarms.push({
      severity: 'high',
      code: `!!! Paw HIGH (${tel.pip} mbar)`,
      message: `Peak pressure >= limit ${lim.ppeakHigh} mbar`,
      paramKey: 'ppeak',
    });
  }
  if (tel.pplat >= 30 && vent.pathology !== 'disconnect') {
    alarms.push({
      severity: 'medium',
      code: `!! Pplat HIGH (${tel.pplat} mbar)`,
      message: `Lung-protective limit >30 mbar (ΔP ${tel.drivingPressure})`,
      paramKey: 'pplat',
    });
  }
  if (tel.vgPmaxLimited) {
    alarms.push({
      severity: 'medium',
      code: '!! VT NOT ACHIEVED (Pmax)',
      message: `Volume Guarantee capped at Pmax−5 (${vent.pmax - 5} mbar)`,
      paramKey: 'vte',
    });
  }
  if (tel.autoPeep >= 5) {
    alarms.push({
      severity: 'medium',
      code: `!! AUTO-PEEP (+${tel.autoPeep} mbar)`,
      message: 'Air trapping — expiratory flow not reaching zero',
      paramKey: 'peep',
    });
  }
  if (tel.leakPercent >= 25 && vent.pathology !== 'disconnect') {
    alarms.push({
      severity: 'medium',
      code: `!! LEAKAGE (${Math.round(tel.leakPercent)}%)`,
      message: 'Check ETT cuff pressure or NIV mask seal',
      paramKey: 'vte',
    });
  }
  if (vent.interfaceType !== 'niv' && tel.vteMl < lim.vteLow && vent.mode !== 'PC-HFO') {
    alarms.push({
      severity: 'medium',
      code: `!! VTe LOW (${tel.vteMl} mL)`,
      message: `Exhaled tidal volume below ${lim.vteLow} mL`,
      paramKey: 'vte',
    });
  }
  if (tel.minuteVentL < lim.mveLow && vent.mode !== 'PC-HFO') {
    alarms.push({
      severity: 'high',
      code: `!!! MVe LOW (${tel.minuteVentL} L/min)`,
      message: `Minute ventilation below ${lim.mveLow} L/min`,
      paramKey: 'mve',
    });
  } else if (tel.minuteVentL > lim.mveHigh && vent.mode !== 'PC-HFO') {
    alarms.push({
      severity: 'medium',
      code: `!! MVe HIGH (${tel.minuteVentL} L/min)`,
      message: `Minute ventilation above ${lim.mveHigh} L/min`,
      paramKey: 'mve',
    });
  }
  if (tel.rrTotal > lim.rrHigh && vent.mode !== 'PC-HFO') {
    alarms.push({
      severity: 'low',
      code: `! RR HIGH (${tel.rrTotal}/min)`,
      message: `Respiratory rate exceeds ${lim.rrHigh}/min`,
      paramKey: 'rr',
    });
  }

  const rank: Record<VentAlarm['severity'], number> = { high: 0, medium: 1, low: 2 };
  alarms.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return alarms;
}

export function computeVentTelemetry(
  rawVent: VentilatorState,
  profile: PatientProfileId = 'adult',
  weightKgOverride?: number
): VentTelemetry {
  const vent = normalizeVentState(rawVent, profile);
  const weightKg = weightKgOverride ?? (profile === 'infant' ? 6 : profile === 'pediatric' ? 20 : 70);
  const { compliance, resistance, autoPeep, leakPercent } = getVentMechanics(vent, profile);

  if (vent.pathology === 'disconnect') {
    const base = {
      pip: 1,
      pplat: 0,
      pmean: 0,
      peepTotal: 0,
      autoPeep: 0,
      drivingPressure: 0,
      vtiMl: vent.vtMl,
      vteMl: 0,
      vtPerKg: 0,
      minuteVentL: 0,
      rrTotal: vent.rrSet,
      rrSpontaneous: 0,
      compliance,
      resistance,
      leakPercent: 100,
      ieDisplay: '1 : 2.0',
      vgPinsp: 0,
      vgPmaxLimited: false,
      apneaDetected: false,
    };
    const alarms = evaluateVentAlarms(vent, base);
    return { ...base, alarms, alarmText: alarms[0]?.code ?? null };
  }

  if (vent.interfaceType === 'o2_therapy') {
    const base = {
      pip: Math.round(1 + vent.o2FlowLpm * 0.06),
      pplat: Math.round(1 + vent.o2FlowLpm * 0.05),
      pmean: Math.round(1 + vent.o2FlowLpm * 0.05),
      peepTotal: Math.round(1 + vent.o2FlowLpm * 0.05),
      autoPeep: 0,
      drivingPressure: 0,
      vtiMl: 0,
      vteMl: 0,
      vtPerKg: 0,
      minuteVentL: 0,
      rrTotal: Math.max(10, vent.spontaneousRate || 16),
      rrSpontaneous: Math.max(10, vent.spontaneousRate || 16),
      compliance,
      resistance,
      leakPercent: 0,
      ieDisplay: 'HFNC',
      vgPinsp: 0,
      vgPmaxLimited: false,
      apneaDetected: false,
    };
    const alarms = evaluateVentAlarms(vent, base);
    return { ...base, alarms, alarmText: alarms[0]?.code ?? null };
  }

  if (vent.mode === 'PC-HFO') {
    // High-Frequency Oscillation (Babylog VN800): Vt scales ~1.8-2.2 mL/kg & inversely with f^1.3 (DCO2 = f * Vt^2)
    const pip = Math.round(vent.hfoMap + vent.hfoAmp * 0.5);
    const baseC = profile === 'infant' ? 5.8 : profile === 'pediatric' ? 22 : 60;
    const freqScale = Math.pow(10 / Math.max(5, vent.hfoFreqHz), 1.3);
    const ampScale = vent.hfoAmp / 24;
    const cScale = Math.max(0.45, Math.min(1.5, compliance / baseC));
    const vtiMl = Math.max(4, Math.round(weightKg * 2.0 * ampScale * freqScale * cScale));
    const vteMl = Math.max(0, Math.round(vtiMl * (1 - leakPercent / 100)));
    const base = {
      pip,
      pplat: Math.round(vent.hfoMap),
      pmean: Math.round(vent.hfoMap),
      peepTotal: Math.round(Math.max(2, vent.hfoMap - vent.hfoAmp * 0.35)),
      autoPeep: 0,
      drivingPressure: Math.round(vent.hfoAmp),
      vtiMl,
      vteMl,
      vtPerKg: Number((vteMl / weightKg).toFixed(1)),
      minuteVentL: Number(((vteMl * vent.hfoFreqHz * 60) / 1000 / 6).toFixed(2)),
      rrTotal: Math.round(vent.hfoFreqHz * 60),
      rrSpontaneous: 0,
      compliance,
      resistance,
      leakPercent,
      ieDisplay: `${vent.hfoFreqHz} Hz`,
      vgPinsp: Math.round(vent.hfoMap),
      vgPmaxLimited: false,
      apneaDetected: false,
    };
    const alarms = evaluateVentAlarms(vent, base);
    return { ...base, alarms, alarmText: alarms[0]?.code ?? null };
  }

  const cycleSec = 60 / Math.max(4, vent.rrSet);
  const tiEff = Math.min(vent.tiSec || cycleSec / (1 + Math.max(1, vent.ieRatio)), cycleSec * 0.85);
  const teEff = Math.max(0.2, cycleSec - tiEff);
  const ieRatioActual =
    vent.mode === 'PC-APRV'
      ? Math.max(0.1, vent.aprvTLowSec) / Math.max(0.5, vent.aprvTHighSec)
      : teEff / Math.max(0.15, tiEff);
  const ieDisplay =
    ieRatioActual >= 1
      ? `1 : ${ieRatioActual.toFixed(1)}`
      : `${(1 / Math.max(0.08, ieRatioActual)).toFixed(1)} : 1`;

  const peepTotal = (vent.mode === 'PC-APRV' ? vent.aprvPLow : vent.peep) + autoPeep;
  const isVgOrAutoFlow =
    vent.mode === 'PC-AC+VG' ||
    ((vent.mode === 'VC-CMV' || vent.mode === 'VC-SIMV') && vent.autoFlow) ||
    (vent.mode === 'PC-BIPAP' && vent.volumeGuarantee);

  const apneaDetected = vent.mode === 'SPN-CPAP/PS' && vent.spontaneousRate === 0;
  const rrSpontaneous =
    vent.mode === 'SPN-CPAP/PS'
      ? vent.spontaneousRate
      : vent.mode === 'VC-SIMV' || vent.mode === 'PC-BIPAP' || vent.mode === 'PC-APRV' || vent.mode === 'PC-AC+VG'
      ? vent.spontaneousRate
      : 0;

  let rrTotal =
    vent.mode === 'SPN-CPAP/PS'
      ? apneaDetected
        ? Math.max(12, vent.rrSet) // Apnea backup kicks in
        : vent.spontaneousRate
      : vent.mode === 'PC-APRV'
      ? Math.round(60 / Math.max(1, vent.aprvTHighSec + vent.aprvTLowSec)) + rrSpontaneous
      : vent.mode === 'VC-SIMV'
      ? vent.rrSet + rrSpontaneous
      : Math.max(vent.rrSet, rrSpontaneous);

  if (vent.asynchrony === 'auto_trigger') rrTotal += 6;
  // Note: double_trigger stacks a breath inside the cycle; avoid double-multiplying both rrTotal & vtiMl

  let pip: number;
  let pplat: number;
  let vtiMl: number;
  let vgPinsp = vent.pinsp;
  let vgPmaxLimited = false;

  if (vent.mode === 'PC-APRV') {
    pip = Math.round(vent.aprvPHigh);
    pplat = Math.round(vent.aprvPHigh);
    const deltaP = Math.max(4, vent.aprvPHigh - peepTotal);
    const tau = Math.max(0.15, (compliance / 1000) * resistance);
    const releaseFrac = Math.max(0.32, Math.min(0.88, 1 - Math.exp(-vent.aprvTLowSec / tau)));
    vtiMl = Math.round(Math.min(900, deltaP * compliance * releaseFrac));
  } else if (vent.mode === 'SPN-CPAP/PS' && !apneaDetected) {
    pip = Math.round(peepTotal + vent.pressureSupport);
    pplat = Math.round(peepTotal + vent.pressureSupport * 0.88);
    const effortBonus = vent.patientEffortCmH2O * 0.6;
    vtiMl = Math.round(Math.min(900, (vent.pressureSupport + effortBonus) * compliance * 0.82));
  } else if (vent.mode === 'PC-CMV' || (vent.mode === 'PC-BIPAP' && !vent.volumeGuarantee)) {
    pip = Math.round(Math.max(peepTotal + 4, vent.pinsp));
    const deltaP = Math.max(2, pip - peepTotal);
    const tau = (compliance / 1000) * resistance;
    const fillFrac = 1 - Math.exp(-tiEff / Math.max(0.08, tau));
    vtiMl = Math.round(Math.min(900, deltaP * compliance * fillFrac));
    pplat = Math.round(peepTotal + vtiMl / compliance);
  } else if (isVgOrAutoFlow) {
    const neededPinsp = peepTotal + vent.vtMl / compliance + (vent.vtMl / 1000 / Math.max(0.3, tiEff)) * resistance * 0.35;
    const ceiling = Math.max(peepTotal + 5, vent.pmax - 5);
    if (neededPinsp > ceiling) {
      vgPmaxLimited = true;
      vgPinsp = Math.round(ceiling);
      vtiMl = Math.max(10, Math.round((ceiling - peepTotal) * compliance * 0.92));
    } else {
      vgPinsp = Math.round(neededPinsp);
      vtiMl = Math.round(vent.vtMl);
    }
    pip = vgPinsp;
    pplat = Math.round(peepTotal + vtiMl / compliance);
  } else {
    // Classic Constant-Flow VC-CMV / VC-SIMV (profile-scaled flow floor & unified 0.86 delivery fraction)
    vtiMl = Math.round(vent.vtMl);
    const activeDeliverySec = Math.min(0.86, Math.max(0.24, tiEff * 0.86));
    const flowFloor = profile === 'infant' ? 0.12 : profile === 'pediatric' ? 0.22 : 0.65;
    const flowLs = Math.max(flowFloor, vtiMl / 1000 / activeDeliverySec);
    pplat = Math.round(peepTotal + vtiMl / compliance);
    const resistiveDrop = Math.round(flowLs * resistance);
    pip = pplat + resistiveDrop;
  }

  if (vent.asynchrony === 'double_trigger') {
    vtiMl = Math.round(vtiMl * 1.32);
    pip = Math.min(62, Math.round(pip * 1.2));
    pplat = Math.min(55, Math.round(pplat * 1.16));
  }

  const vteMl = Math.max(0, Math.round(vtiMl * (1 - leakPercent / 100)));
  const vtPerKg = Number((vteMl / Math.max(1, weightKg)).toFixed(1));
  const minuteVentL = Number(((vteMl * rrTotal) / 1000).toFixed(profile === 'infant' ? 2 : 1));
  const inspDuty = tiEff / Math.max(0.4, cycleSec);
  const pmean = Number(
    (vent.mode === 'PC-APRV'
      ? (vent.aprvPHigh * vent.aprvTHighSec + vent.aprvPLow * vent.aprvTLowSec) /
        Math.max(0.5, vent.aprvTHighSec + vent.aprvTLowSec)
      : peepTotal + (pip - peepTotal) * inspDuty * 0.72
    ).toFixed(1)
  );
  const drivingPressure = Math.max(0, Math.round(pplat - peepTotal));

  const core = {
    pip,
    pplat,
    pmean,
    peepTotal,
    autoPeep,
    drivingPressure,
    vtiMl,
    vteMl,
    vtPerKg,
    minuteVentL,
    rrTotal,
    rrSpontaneous,
    compliance,
    resistance,
    leakPercent,
    ieDisplay,
    vgPinsp,
    vgPmaxLimited,
    apneaDetected,
  };

  const alarms = evaluateVentAlarms(vent, core);
  return {
    ...core,
    alarms,
    alarmText: alarms[0]?.code ?? null,
  };
}

export class VentilatorSynthesizer {
  private phase = 0;
  private elapsedSec = 0;
  private breathIndex = 0;
  private cachedRawVent: VentilatorState | null = null;
  private cachedProfile: PatientProfileId | null = null;
  private cachedWeightKg: number | undefined = undefined;
  private cachedNormVent: VentilatorState | null = null;
  private cachedTel: VentTelemetry | null = null;

  public reset(): void {
    this.phase = 0;
    this.elapsedSec = 0;
    this.breathIndex = 0;
    this.cachedRawVent = null;
    this.cachedNormVent = null;
    this.cachedTel = null;
  }

  public step(rawVent: VentilatorState, dt: number, opts: VentStepOptions = {}): VentSample {
    const profile = opts.profile || 'adult';
    if (
      rawVent !== this.cachedRawVent ||
      profile !== this.cachedProfile ||
      opts.weightKg !== this.cachedWeightKg ||
      !this.cachedNormVent ||
      !this.cachedTel
    ) {
      this.cachedRawVent = rawVent;
      this.cachedProfile = profile;
      this.cachedWeightKg = opts.weightKg;
      this.cachedNormVent = normalizeVentState(rawVent, profile);
      this.cachedTel = computeVentTelemetry(this.cachedNormVent, profile, opts.weightKg);
    }
    const vent = this.cachedNormVent;
    const tel = this.cachedTel;
    const safeDt = Math.max(0.001, Math.min(0.1, dt));
    this.elapsedSec += safeDt;

    const etco2Target = opts.etco2Baseline ?? 38;

    // 1. Circuit Disconnection -> Flat zero lines
    if (vent.pathology === 'disconnect') {
      return {
        pressureCmH2O: 0.4,
        flowLpm: 0,
        volumeMl: 0,
        co2MmHg: 0,
        isSpontaneous: false,
        phase: 'exp',
        breathIndex: this.breathIndex,
      };
    }

    // 2. HFNC O2 Therapy -> Smooth constant flow
    if (vent.interfaceType === 'o2_therapy') {
      const gentle = Math.sin(this.elapsedSec * 1.8);
      return {
        pressureCmH2O: Math.max(0.5, tel.peepTotal + gentle * 0.4),
        flowLpm: vent.o2FlowLpm + gentle * 1.5,
        volumeMl: 0,
        co2MmHg: 0,
        isSpontaneous: true,
        phase: gentle > 0 ? 'insp' : 'exp',
        breathIndex: this.breathIndex,
      };
    }

    // 3. Babylog PC-HFO High-Frequency Oscillation (5-15 Hz)
    if (vent.mode === 'PC-HFO') {
      const omega = 2 * Math.PI * vent.hfoFreqHz * this.elapsedSec;
      const s = Math.sin(omega);
      const c = Math.cos(omega);
      return {
        pressureCmH2O: Math.max(1, vent.hfoMap + (vent.hfoAmp * 0.5) * s),
        flowLpm: (profile === 'infant' ? 9 : 24) * c,
        volumeMl: Math.max(0, tel.vteMl * (0.5 + 0.5 * s)),
        co2MmHg: Math.max(0, etco2Target * 0.92),
        isSpontaneous: false,
        phase: s >= 0 ? 'insp' : 'exp',
        breathIndex: Math.floor(this.elapsedSec * vent.hfoFreqHz),
      };
    }

    // 4. Bedside Diagnostic Holds (Insp Hold / Exp Hold) — Live flat zero-flow measurement!
    if (opts.activeManeuver === 'insp_hold') {
      return {
        pressureCmH2O: tel.pplat,
        flowLpm: 0,
        volumeMl: tel.vtiMl,
        co2MmHg: 0,
        isSpontaneous: false,
        phase: 'hold',
        breathIndex: this.breathIndex,
      };
    }
    if (opts.activeManeuver === 'exp_hold') {
      return {
        pressureCmH2O: tel.peepTotal,
        flowLpm: 0,
        volumeMl: 0,
        co2MmHg: etco2Target,
        isSpontaneous: false,
        phase: 'hold',
        breathIndex: this.breathIndex,
      };
    }
    if (opts.activeManeuver === 'manual_insp') {
      // Immediate clinician-triggered manual mandatory breath
      const mPhase = (this.elapsedSec * 0.6) % 1;
      const fill = Math.min(1, mPhase * 1.8);
      return {
        pressureCmH2O: tel.peepTotal + (tel.pip - tel.peepTotal) * fill,
        flowLpm: (profile === 'infant' ? 12 : 42) * Math.max(0, 1 - fill * 0.7),
        volumeMl: tel.vtiMl * fill,
        co2MmHg: 0,
        isSpontaneous: false,
        phase: 'insp',
        breathIndex: this.breathIndex,
      };
    }

    // 5. PC-APRV (Inverse Ratio: Long T-high at P-high + Brief Release T-low to P-low)
    if (vent.mode === 'PC-APRV') {
      const aprvCycle = Math.max(1.5, vent.aprvTHighSec + vent.aprvTLowSec);
      const prevPhase = this.phase;
      this.phase = (this.phase + safeDt / aprvCycle) % 1.0;
      if (this.phase < prevPhase) this.breathIndex += 1;

      const tInCycle = this.phase * aprvCycle;
      if (tInCycle < vent.aprvTHighSec) {
        const f = tInCycle / vent.aprvTHighSec;
        const ramp = Math.min(1, tInCycle / Math.max(0.08, vent.slopeSec));
        // Spontaneous gentle breaths riding on top of P-high
        const sponWave =
          vent.spontaneousRate > 0 ? Math.sin(2 * Math.PI * (vent.spontaneousRate / 60) * this.elapsedSec) : 0;
        const pressure = vent.aprvPLow + (vent.aprvPHigh - vent.aprvPLow) * ramp + sponWave * 1.4;
        const fillFlow = f < 0.14 ? (profile === 'infant' ? 12 : 48) * Math.exp(-16 * f) : sponWave * (profile === 'infant' ? 3 : 12);
        const vol = tel.vtiMl * (0.25 + 0.75 * Math.min(1, f * 7)) + Math.max(0, sponWave) * (tel.vtiMl * 0.12);
        return {
          pressureCmH2O: Math.max(0, pressure),
          flowLpm: fillFlow,
          volumeMl: Math.max(0, vol),
          co2MmHg: sponWave < -0.2 ? etco2Target * 0.65 : 0,
          isSpontaneous: Math.abs(sponWave) > 0.35,
          phase: 'insp',
          breathIndex: this.breathIndex,
        };
      }
      // Brief APRV release (cuts off expiratory flow at ~55-75% peak)
      const ef = (tInCycle - vent.aprvTHighSec) / Math.max(0.15, vent.aprvTLowSec);
      const peakRel = profile === 'infant' ? -13 : -58;
      return {
        pressureCmH2O: Math.max(vent.aprvPLow, vent.aprvPHigh - (vent.aprvPHigh - vent.aprvPLow) * Math.min(1, ef * 3.5)),
        flowLpm: peakRel * Math.exp(-0.65 * ef),
        volumeMl: Math.max(tel.vtiMl * 0.25, tel.vtiMl * (1 - 0.75 * ef)),
        co2MmHg: etco2Target * Math.min(1, ef * 2.5),
        isSpontaneous: false,
        phase: 'exp',
        breathIndex: this.breathIndex,
      };
    }

    // 6. Standard Time-Cycled / Pressure-Cycled Modes (VC-CMV, PC-CMV, VC-SIMV, PC-BIPAP, PC-AC+VG, SPN-CPAP/PS)
    const effectiveRr = Math.max(4, Math.min(65, tel.rrTotal));
    const cycleSec = 60 / effectiveRr;
    const prevPhase = this.phase;
    this.phase = (this.phase + safeDt / cycleSec) % 1.0;
    if (this.phase < prevPhase) this.breathIndex += 1;

    const tiEff = Math.min(vent.tiSec || cycleSec * 0.33, cycleSec * 0.82);
    const inspFrac = Math.max(0.14, Math.min(0.75, tiEff / cycleSec));

    // Determine whether this breath is Spontaneous (Dräger Ochre/Brown) or Mandatory (Dräger Royal Blue)
    let isSpontaneous = false;
    if (vent.mode === 'SPN-CPAP/PS') {
      isSpontaneous = !opts.apneaBackup && !tel.apneaDetected;
    } else if (vent.mode === 'VC-SIMV' || vent.mode === 'PC-BIPAP' || vent.mode === 'PC-AC+VG') {
      const sponRatio = vent.spontaneousRate / Math.max(1, tel.rrTotal);
      isSpontaneous = sponRatio > 0 && ((this.breathIndex * 7) % 10) / 10 < sponRatio;
    } else if (vent.asynchrony === 'auto_trigger' || vent.asynchrony === 'double_trigger') {
      isSpontaneous = this.breathIndex % 2 === 1;
    }

    const p = this.phase;
    const isClassicSquareFlow =
      (vent.mode === 'VC-CMV' || (vent.mode === 'VC-SIMV' && !isSpontaneous)) &&
      !vent.autoFlow;

    // Small negative patient trigger deflection at start of spontaneous breath
    if (isSpontaneous && p < 0.035) {
      const dip = Math.sin((p / 0.035) * Math.PI) * Math.max(1.2, vent.patientEffortCmH2O * 0.65);
      return {
        pressureCmH2O: Math.max(0, tel.peepTotal - dip),
        flowLpm: (profile === 'infant' ? 1.5 : 4.5) * Math.sin((p / 0.035) * Math.PI),
        volumeMl: 0,
        co2MmHg: 0,
        isSpontaneous: true,
        phase: 'insp',
        breathIndex: this.breathIndex,
      };
    }

    // ── INSPIRATORY PHASE ──
    if (p < inspFrac) {
      const f = p / inspFrac; // 0..1
      const rampFrac = Math.max(0.06, Math.min(0.45, vent.slopeSec / Math.max(0.2, tiEff)));

      if (isClassicSquareFlow) {
        // Authentic Dräger VC-CMV (Image 2!): Constant square flow + triangular Paw rise + end-insp pause plateau
        const pauseStart = 0.86;
        const isPause = f > pauseStart;
        const volFrac = isPause ? 1 : f / pauseStart;
        const sqFlow = ((tel.vtiMl / 1000) / Math.max(0.18, tiEff * pauseStart)) * 60;
        const resistiveStep = Math.max(1, tel.pip - tel.pplat);
        let pressure = isPause
          ? tel.pplat
          : tel.peepTotal + resistiveStep + (tel.pplat - tel.peepTotal) * volFrac;

        // Flow starvation scoops out the inspiratory pressure curve
        if (vent.asynchrony === 'flow_starvation' && !isPause) {
          pressure -= Math.sin(volFrac * Math.PI) * Math.min(8, (tel.pip - tel.peepTotal) * 0.42);
        }
        // Delayed cycling produces an end-inspiratory spike
        if (vent.asynchrony === 'delayed_cycling' && f > 0.78) {
          pressure += ((f - 0.78) / 0.22) * 5.5;
        }

        return {
          pressureCmH2O: Math.max(vent.peep, pressure),
          flowLpm: isPause ? 0 : sqFlow,
          volumeMl: tel.vtiMl * volFrac,
          co2MmHg: 0,
          isSpontaneous,
          phase: isPause ? 'pause' : 'insp',
          breathIndex: this.breathIndex,
        };
      }

      // Pressure-Controlled / AutoFlow / Volume Guarantee / Pressure Support (Square Pressure + Decelerating Flow)
      const peakFlow = Math.min(
        profile === 'infant' ? 16 : 78,
        (tel.vtiMl / 1000) * (profile === 'infant' ? 320 : 145)
      );
      const decayK = vent.pathology === 'bronchospasm' ? 1.5 : 2.55;
      const flowLpm = peakFlow * Math.exp(-decayK * f);
      const volFrac = (1 - Math.exp(-3.2 * f)) / (1 - Math.exp(-3.2));
      const rise = Math.min(1, f / rampFrac);
      let pressure = tel.peepTotal + (tel.pip - tel.peepTotal) * rise;

      if (vent.asynchrony === 'flow_starvation') {
        pressure -= Math.sin(f * Math.PI) * Math.min(6, (tel.pip - tel.peepTotal) * 0.32);
      }
      if (vent.asynchrony === 'delayed_cycling' && f > 0.75) {
        pressure += ((f - 0.75) / 0.25) * 4.5;
      }

      return {
        pressureCmH2O: Math.max(vent.peep, pressure),
        flowLpm,
        volumeMl: tel.vtiMl * volFrac,
        co2MmHg: 0,
        isSpontaneous,
        phase: 'insp',
        breathIndex: this.breathIndex,
      };
    }

    // ── EXPIRATORY PHASE ──
    const ef = (p - inspFrac) / Math.max(0.05, 1 - inspFrac); // 0..1

    // Double Triggering (Breath Stacking) fires a stacked breath at ef 0.08..0.38 with smooth handoff into expiration!
    if (vent.asynchrony === 'double_trigger' && ef > 0.08 && ef < 0.38) {
      const sf = (ef - 0.08) / 0.3;
      const peakF = profile === 'infant' ? 12 : 45;
      const baseVt = Math.round(tel.vtiMl / 1.32);
      return {
        pressureCmH2O: tel.peepTotal + (tel.pip - tel.peepTotal) * (0.68 + 0.32 * Math.sin(sf * Math.PI * 0.8)),
        flowLpm: peakF * Math.exp(-1.8 * sf),
        volumeMl: Math.min(950, baseVt * (0.72 + 0.60 * sf)),
        co2MmHg: 0,
        isSpontaneous: true,
        phase: 'insp',
        breathIndex: this.breathIndex,
      };
    }

    const isObstructed = vent.pathology === 'bronchospasm' || vent.pathology === 'auto_peep';
    const tauExp = isObstructed ? 1.55 : vent.pathology === 'ards' ? 5.2 : 4.1;
    const baseExpPeak = profile === 'infant' ? -11.5 : profile === 'pediatric' ? -28 : -54;
    const peakExpFlow = vent.pathology === 'bronchospasm' ? baseExpPeak * 0.68 : baseExpPeak;
    const expDecayU = vent.asynchrony === 'double_trigger' && ef >= 0.38 ? (ef - 0.38) / 0.62 : ef;

    let expFlow = peakExpFlow * Math.exp(-tauExp * expDecayU);
    if (tel.autoPeep >= 4) {
      expFlow -= (profile === 'infant' ? 1.4 : 5.2) * (tel.autoPeep / 7);
    }
    if (vent.pathology === 'secretions') {
      expFlow += Math.sin(ef * 48) * (profile === 'infant' ? 1.3 : 4.2) * Math.exp(-1.8 * expDecayU);
    }

    let pressure = tel.peepTotal + (tel.pplat - tel.peepTotal) * Math.exp(-9 * expDecayU);
    let effSpontaneous = false;
    if (vent.asynchrony === 'ineffective_effort' && ef > 0.42 && ef < 0.62) {
      const dip = Math.sin(((ef - 0.42) / 0.2) * Math.PI);
      pressure -= dip * 2.8;
      expFlow += dip * (profile === 'infant' ? 3.2 : 11);
      effSpontaneous = true;
    }

    const leakFloor = tel.vtiMl * (tel.leakPercent / 100);
    const remainingVol = leakFloor + (tel.vtiMl - leakFloor) * Math.exp(-tauExp * expDecayU);

    let co2 = 0;
    if (ef > 0.08 && ef < 0.94) {
      if (ef < 0.18) {
        co2 = etco2Target * ((ef - 0.08) / 0.1);
      } else {
        const slope = isObstructed ? 8 : 2.2;
        co2 = etco2Target + slope * ((ef - 0.18) / 0.76);
      }
    }

    return {
      pressureCmH2O: Math.max(0, pressure),
      flowLpm: expFlow,
      volumeMl: Math.max(0, remainingVol),
      co2MmHg: Math.max(0, co2),
      isSpontaneous: effSpontaneous,
      phase: 'exp',
      breathIndex: this.breathIndex,
    };
  }
}

/** Deterministic single-breath P-V and F-V loop generator for Dräger Loops View & Reference Comparison. */
export function generateVentLoops(
  rawVent: VentilatorState,
  profile: PatientProfileId = 'adult',
  weightKgOverride?: number
): VentLoopData {
  const vent = normalizeVentState(rawVent, profile);
  const tel = computeVentTelemetry(vent, profile, weightKgOverride);
  const pvPoints: { p: number; v: number }[] = [];
  const fvPoints: { v: number; f: number }[] = [];

  if (vent.pathology === 'disconnect' || vent.interfaceType === 'o2_therapy') {
    return { pvPoints, fvPoints, overdistensionBeak: false, airTrappingGap: false, leakGap: false };
  }

  const overdistensionBeak =
    vent.pathology === 'ards' || vent.pathology === 'pneumothorax' || tel.drivingPressure >= 16 || tel.pplat >= 30;
  const airTrappingGap = tel.autoPeep >= 4;
  const leakGap = tel.leakPercent >= 15;

  const p0 = tel.peepTotal;
  const pPeak = Math.max(p0 + 4, tel.pip);
  const pPeakDisplay = overdistensionBeak ? pPeak + 3 : pPeak;
  const vMax = Math.max(10, tel.vtiMl);
  const vLeakEnd = vMax * (tel.leakPercent / 100);
  const fInspPeak = profile === 'infant' ? 12 : profile === 'pediatric' ? 28 : 54;
  const fExpPeak =
    (vent.pathology === 'bronchospasm' ? 0.65 : 1.0) * (profile === 'infant' ? -11 : profile === 'pediatric' ? -26 : -50);

  // Anchor coordinates at u = 0.78 for C0-continuous ARDS bird-beak blend
  const uJoin = 0.78;
  const pJoin = p0 + (pPeak - p0) * (0.22 * Math.sin(uJoin * Math.PI) + uJoin);
  const vJoin = vMax * Math.pow(uJoin, 0.85);

  // Inspiration limb (32 steps)
  for (let i = 0; i <= 32; i++) {
    const u = i / 32;
    let p = p0 + (pPeak - p0) * (0.22 * Math.sin(u * Math.PI) + u);
    let v = vMax * Math.pow(u, 0.85);
    if (overdistensionBeak && u > uJoin) {
      const b = (u - uJoin) / (1 - uJoin);
      p = pJoin + (pPeakDisplay - pJoin) * Math.pow(b, 0.78);
      v = vJoin + (vMax - vJoin) * Math.sqrt(b);
    }
    pvPoints.push({ p, v });

    const f = fInspPeak * Math.sin(u * Math.PI) * (1 - 0.25 * u);
    fvPoints.push({ v, f });
  }

  // Expiration limb (32 steps, starting cleanly at the exact inspiration endpoint!)
  const expResidual = airTrappingGap ? (profile === 'infant' ? -1.8 : -6.2) : 0;
  for (let i = 0; i <= 32; i++) {
    const u = i / 32;
    const v = vMax - (vMax - vLeakEnd) * u;
    const p = p0 + (pPeakDisplay - p0) * Math.pow(1 - u, 1.85);
    pvPoints.push({ p, v });

    const scoop = vent.pathology === 'bronchospasm' || vent.pathology === 'auto_peep' ? 0.42 : 0.88;
    let f = fExpPeak * Math.sin(Math.pow(u, 0.55) * Math.PI) * Math.pow(1 - u * 0.72, 1 / scoop);
    if (airTrappingGap) {
      // Smooth continuous air-trapping residual flow failing to return to zero
      f += expResidual * Math.pow(u, 1.6);
    }
    if (vent.pathology === 'secretions') {
      f += Math.sin(u * 38) * (profile === 'infant' ? 1.2 : 3.8) * (1 - u);
    }
    fvPoints.push({ v, f });
  }

  return { pvPoints, fvPoints, overdistensionBeak, airTrappingGap, leakGap };
}
