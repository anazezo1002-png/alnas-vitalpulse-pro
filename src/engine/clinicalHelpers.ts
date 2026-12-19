/**
 * Shared single-source-of-truth clinical physiology helpers & safe export utilities.
 * Keeps TCP demand capture, effective HR, pulseless state, and CSV formula sanitization
 * 100% consistent across ECG, Hemodynamics, Alarms, Trends, DefibPanel, MonitorView, and CodeLog.
 */
import type { PatientState, RhythmId } from '../types/monitor';

export const NON_CAPTURABLE_ARREST_RHYTHMS = new Set<RhythmId>([
  'vfib_coarse',
  'vfib_fine',
]);

export const ARREST_RHYTHMS = new Set<RhythmId>([
  'asystole',
  'vfib_coarse',
  'vfib_fine',
  'pea',
  'agonal',
  'vtach_poly',
  'torsades',
]);

export const FIXED_PACEMAKER_RHYTHMS = new Set<RhythmId>([
  'paced_a',
  'paced_v',
  'paced_av',
  'paced_vat',
  'paced_biv',
  'paced_fail_capture',
  'paced_undersensing',
  'paced_oversensing',
  'paced_runaway',
]);

/**
 * Demand transcutaneous pacing (TCP) capture logic:
 * - Requires pacerActive, pacerMa >= threshold, pacerRate > 0
 * - Cannot capture ventricular fibrillation
 * - In demand mode: captures asystole OR whenever set pacerRate exceeds intrinsic HR
 *   (or during loss-of-capture / oversensing pause states when pacerRate > intrinsic rate).
 */
export function isTcpCapturing(state: PatientState): boolean {
  const { defib, rhythm } = state;
  if (!defib.pacerActive) return false;
  if (defib.pacerMa < defib.pacerThresholdMa) return false;
  if (defib.pacerRate <= 0) return false;
  if (NON_CAPTURABLE_ARREST_RHYTHMS.has(rhythm)) return false;
  if (rhythm === 'asystole') return true;
  return defib.pacerRate > state.hr;
}

/**
 * Effective ventricular rate accounting for arrest states and demand TCP capture.
 */
export function getEffectiveHr(state: PatientState): number {
  if (NON_CAPTURABLE_ARREST_RHYTHMS.has(state.rhythm)) return 0;
  if (isTcpCapturing(state)) return Math.round(state.defib.pacerRate);
  if (state.rhythm === 'asystole') return 0;
  return Math.max(0, Math.round(state.hr));
}

/**
 * True when the patient has no perfusing mechanical pulse (disables ABP/Pleth pulsatility).
 * Note: Successful TCP electrical+mechanical capture on Asystole restores a paced pulse!
 */
export function isPatientPulseless(state: PatientState): boolean {
  if (isTcpCapturing(state) && state.rhythm === 'asystole') {
    return false;
  }
  return (
    state.pulseless ||
    state.abpVariant === 'pulseless' ||
    state.rhythm === 'asystole' ||
    state.rhythm === 'vfib_coarse' ||
    state.rhythm === 'vfib_fine' ||
    state.rhythm === 'pea'
  );
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) and RFC 4180 quote CSV cells.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = String(value ?? '');
  const trimmedStart = raw.replace(/^[\u0000-\u001F]+/, '');
  const safe = /^[=+\-@\t\r]/.test(trimmedStart) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Generate cryptographically secure alphanumeric code when Web Crypto is available.
 */
export function secureRandomCode(length: number, alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'): string {
  const out: string[] = [];
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i++) {
      out.push(alphabet[bytes[i] % alphabet.length]);
    }
    return out.join('');
  }
  for (let i = 0; i < length; i++) {
    out.push(alphabet[Math.floor(Math.random() * alphabet.length)]);
  }
  return out.join('');
}

/** Clean human-readable labels for capnography, ABP, and artifact enums (never raw snake_case in UI). */
export const CAPNO_LABELS: Record<string, string> = {
  normal: 'Normal',
  bronchospasm: 'Bronchospasm',
  hypoventilation: 'Hypoventilation',
  hyperventilation: 'Hyperventilation',
  rebreathing: 'Rebreathing',
  cpr_low: 'CPR Low-Flow',
  apnea: 'Apnea',
};

export const ABP_LABELS: Record<string, string> = {
  normal: 'Normal',
  poor: 'Low Perfusion',
  underdamped: 'Underdamped',
  overdamped: 'Overdamped',
  pulseless: 'Pulseless',
};

export const ARTIFACT_LABELS: Record<string, string> = {
  none: 'Clean Signal',
  ac_60hz: '60 Hz Interference',
  emg_tremor: 'EMG Muscle Tremor',
  baseline_wander: 'Baseline Wander',
  motion_fake_vt: 'Motion Artifact (Pseudo-VT)',
  lead_off: 'ECG Lead Off',
};
