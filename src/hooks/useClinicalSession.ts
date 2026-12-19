/**
 * Deep Clinical Session Orchestrator Hook.
 * Encapsulates patient state, non-destructive smooth transitions, per-sender sync revision tracking,
 * live 3-min trend history, disarmable defibrillator + pacemaker magnet, pharmacology timing,
 * O2 suction FiO2 restoration, CodeTrack logging, and race-free IEC audio arbitration.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CodeLogEntry,
  PatientProfileId,
  PatientState,
  RhythmId,
  VentilatorState,
  VentManeuver,
  ViewMode,
  VitalTrendPoint,
} from '../types/monitor';
import { computeMap, createDefaultPatientState, RHYTHM_MAP } from '../engine/rhythms';
import { CLINICAL_SCENARIOS, computeDrugEffect, DRUGS, getDynamicDrugDose } from '../engine/pharmacology';
import { evaluateAlarms, interpolatePatientState } from '../engine/transitionEngine';
import { evaluateDefibShock } from '../engine/defibEngine';
import { buildProfilePatch, PATIENT_PROFILES } from '../engine/patientProfiles';
import { computeVentTelemetry, createDefaultVentState, normalizeVentState } from '../engine/ventilator';
import { computeCardiopulmPatch, COUPLED_ICU_CASES } from '../engine/cardiopulmCoupling';
import { clinicalAudio, type AudioMixerSettings } from '../engine/audioEngine';
import { arbitrateAlarmAudio, dragerAudio, type VentAlarmSeverity } from '../engine/dragerAudioEngine';
import { ARREST_RHYTHMS, getEffectiveHr, isPatientPulseless } from '../engine/clinicalHelpers';
import { useRoomSync, type RemoteStateMeta } from '../sync/useRoomSync';

const MAX_TREND_POINTS = 180; // 3 full minutes of 1 Hz clinical telemetry history

export type PatientPatch = Omit<
  Partial<PatientState>,
  'sensors' | 'morphology' | 'defib' | 'vent' | 'labs'
> & {
  sensors?: Partial<PatientState['sensors']>;
  morphology?: Partial<PatientState['morphology']>;
  defib?: Partial<PatientState['defib']>;
  vent?: Partial<PatientState['vent']>;
  labs?: Partial<PatientState['labs']>;
};

const VITAL_KEYS: (keyof PatientPatch)[] = [
  'rhythm',
  'hr',
  'sbp',
  'dbp',
  'spo2',
  'etco2',
  'rr',
  'temp',
  'cvp',
  'profile',
];

function patchTouchesVitals(patch: PatientPatch): boolean {
  return VITAL_KEYS.some((k) => patch[k] !== undefined);
}

export function useClinicalSession(
  roomCode: string,
  viewMode: ViewMode,
  ventModalOpen = false,
  writeKey: string | null = null
) {
  const [state, setState] = useState<PatientState>(() => createDefaultPatientState());
  const [audioOn, setAudioOn] = useState(false);
  const [audioMixer, setAudioMixer] = useState<AudioMixerSettings>(() => clinicalAudio.getMixer());
  const [lastToast, setLastToast] = useState<string | null>(null);
  const [transitionCountdownSec, setTransitionCountdownSec] = useState(0);
  const [codeLog, setCodeLog] = useState<CodeLogEntry[]>([]);
  const [activeManeuver, setActiveManeuver] = useState<VentManeuver>('none');
  const [maneuverRemainingSec, setManeuverRemainingSec] = useState(0);
  const [ventAudioPausedSec, setVentAudioPausedSec] = useState(0);
  const [cprStartedAt, setCprStartedAt] = useState<number | null>(null);
  const [trends, setTrends] = useState<VitalTrendPoint[]>(() => {
    const def = createDefaultPatientState();
    return [{ t: 0, hr: def.hr, spo2: def.spo2, map: computeMap(def.sbp, def.dbp), etco2: def.etco2 }];
  });

  const stateRef = useRef<PatientState>(state);
  stateRef.current = state;
  const viewModeRef = useRef<ViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const audioOnRef = useRef<boolean>(audioOn);
  audioOnRef.current = audioOn;

  const shockSignalRef = useRef(0);
  const sessionStartRef = useRef(Date.now());
  const transitionTimerRef = useRef<number | null>(null);
  const transitionTargetRef = useRef<PatientState | null>(null);
  const chargeTimerRef = useRef<number | null>(null);
  const maneuverTimerRef = useRef<number | null>(null);
  const ventAudioPauseTimerRef = useRef<number | null>(null);
  const pendingDrugTimersRef = useRef<number[]>([]);
  const lastRevBySenderRef = useRef<Map<string, number>>(new Map());
  const preSuctionFio2Ref = useRef<number | null>(null);

  // Persist CPR start timestamp across dock collapse and mode switches
  useEffect(() => {
    if (state.cprActive) {
      setCprStartedAt((prev) => prev ?? Date.now());
    } else {
      setCprStartedAt(null);
    }
  }, [state.cprActive]);

  // Reset per-sender watermarks when switching rooms
  useEffect(() => {
    lastRevBySenderRef.current.clear();
  }, [roomCode]);

  const clearDrugTimers = useCallback(() => {
    pendingDrugTimersRef.current.forEach((id) => window.clearTimeout(id));
    pendingDrugTimersRef.current = [];
  }, []);

  const clearChargeTimer = useCallback(() => {
    if (chargeTimerRef.current !== null) {
      window.clearTimeout(chargeTimerRef.current);
      chargeTimerRef.current = null;
    }
  }, []);

  const clearPendingTimers = useCallback(() => {
    clearChargeTimer();
    clinicalAudio.stopDefibReadyTone();
    clearDrugTimers();
  }, [clearChargeTimer, clearDrugTimers]);

  useEffect(() => {
    return clinicalAudio.subscribeMixer(setAudioMixer);
  }, []);

  const appendLog = useCallback((category: CodeLogEntry['category'], title: string, detail = '') => {
    const now = new Date();
    const entry: CodeLogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now.toTimeString().slice(0, 8),
      elapsedSec: Math.max(0, Math.round((Date.now() - sessionStartRef.current) / 1000)),
      category,
      title,
      detail,
    };
    setCodeLog((prev) => [entry, ...prev].slice(0, 200));
  }, []);

  const commitState = useCallback((nextTarget: PatientState, transitionSec = 0) => {
    if (transitionTimerRef.current !== null) {
      window.clearInterval(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    transitionTargetRef.current = null;

    if (transitionSec <= 0) {
      setTransitionCountdownSec(0);
      stateRef.current = nextTarget;
      setState(nextTarget);
      return;
    }

    const startSnapshot = structuredClone(stateRef.current);
    transitionTargetRef.current = nextTarget;
    const startedAt = Date.now();
    const durationMs = transitionSec * 1000;
    setTransitionCountdownSec(transitionSec);

    const immediate = interpolatePatientState(startSnapshot, nextTarget, 0.05);
    stateRef.current = immediate;
    setState(immediate);

    transitionTimerRef.current = window.setInterval(() => {
      const target = transitionTargetRef.current;
      if (!target) {
        if (transitionTimerRef.current !== null) {
          window.clearInterval(transitionTimerRef.current);
          transitionTimerRef.current = null;
        }
        return;
      }
      const elapsed = Date.now() - startedAt;
      const progress = Math.min(1, elapsed / durationMs);
      const remaining = Math.max(0, Math.ceil((durationMs - elapsed) / 1000));
      setTransitionCountdownSec(remaining);

      const blended = interpolatePatientState(startSnapshot, target, progress);
      stateRef.current = blended;
      setState(blended);

      if (progress >= 1 && transitionTimerRef.current !== null) {
        window.clearInterval(transitionTimerRef.current);
        transitionTimerRef.current = null;
        transitionTargetRef.current = null;
        setTransitionCountdownSec(0);
      }
    }, 200);
  }, []);

  const handleRemoteState = useCallback(
    (remoteState: PatientState, transitionSec: number, reason: string, meta?: RemoteStateMeta) => {
      const senderKey = meta?.senderId || 'remote';
      const incomingRev = typeof remoteState.syncRev === 'number' ? remoteState.syncRev : null;
      const prevSenderRev = lastRevBySenderRef.current.get(senderKey) ?? -1;
      // Only drop strictly older out-of-order packets from the SAME sender (never lock out a refreshed remote!)
      if (incomingRev !== null && prevSenderRev >= 0 && incomingRev < prevSenderRev) {
        // If sender restarted (incomingRev <= 2 while prev was much larger), accept the new epoch
        if (incomingRev > 2 || prevSenderRev <= 5) return;
      }
      if (incomingRev !== null) {
        lastRevBySenderRef.current.set(senderKey, incomingRev);
      }

      if (!remoteState.defib.charging && !remoteState.defib.charged) {
        clearChargeTimer();
      }

      const hydrated: PatientState = {
        ...remoteState,
        vent: normalizeVentState(remoteState.vent, remoteState.profile || 'adult'),
        syncRev: Math.max(stateRef.current.syncRev || 0, incomingRev ?? 0),
      };
      commitState(hydrated, transitionSec);
      if (reason && !meta?.isHydration) {
        if (!hydrated.hideRhythmBanner) {
          setLastToast(`Remote sync: ${reason}`);
        }
        appendLog('sync', reason, `Room ${roomCode}`);
      }
    },
    [appendLog, clearChargeTimer, commitState, roomCode]
  );

  const restoreSuctionFio2Ref = useRef<() => void>(() => {});

  const startLocalManeuver = useCallback((kind: VentManeuver, durationSec: number) => {
    if (maneuverTimerRef.current !== null) {
      window.clearInterval(maneuverTimerRef.current);
      maneuverTimerRef.current = null;
    }
    if (kind === 'none' || durationSec <= 0) {
      setActiveManeuver('none');
      setManeuverRemainingSec(0);
      if (preSuctionFio2Ref.current !== null) {
        restoreSuctionFio2Ref.current();
      }
      return;
    }
    const endAt = performance.now() + durationSec * 1000;
    setActiveManeuver(kind);
    setManeuverRemainingSec(durationSec);
    maneuverTimerRef.current = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((endAt - performance.now()) / 1000));
      setManeuverRemainingSec(rem);
      if (rem <= 0) {
        if (maneuverTimerRef.current !== null) {
          window.clearInterval(maneuverTimerRef.current);
          maneuverTimerRef.current = null;
        }
        setActiveManeuver('none');
        if (kind === 'o2_suction' && preSuctionFio2Ref.current !== null) {
          restoreSuctionFio2Ref.current();
        }
      }
    }, 250);
  }, []);

  const startLocalVentAudioPause = useCallback((durationSec: number) => {
    if (ventAudioPauseTimerRef.current !== null) {
      window.clearInterval(ventAudioPauseTimerRef.current);
      ventAudioPauseTimerRef.current = null;
    }
    if (durationSec <= 0) {
      setVentAudioPausedSec(0);
      return;
    }
    const endAt = performance.now() + durationSec * 1000;
    setVentAudioPausedSec(durationSec);
    ventAudioPauseTimerRef.current = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((endAt - performance.now()) / 1000));
      setVentAudioPausedSec(rem);
      if (rem <= 0 && ventAudioPauseTimerRef.current !== null) {
        window.clearInterval(ventAudioPauseTimerRef.current);
        ventAudioPauseTimerRef.current = null;
      }
    }, 500);
  }, []);

  const handleRemoteAction = useCallback(
    (action: string, payload: unknown) => {
      const canPlayCardiacSfx =
        viewModeRef.current !== 'controller' && viewModeRef.current !== 'ventilator';

      if (action === 'shock') {
        shockSignalRef.current += 1;
        if (canPlayCardiacSfx) clinicalAudio.playDefibShock();
        appendLog('shock', 'Remote Defibrillator Shock Delivered', String(payload || ''));
      } else if (action === 'charge') {
        if (canPlayCardiacSfx) clinicalAudio.playDefibCharge();
      } else if (action === 'nibp') {
        if (canPlayCardiacSfx) clinicalAudio.playNibpCycle();
      } else if (action === 'vent_maneuver' && typeof payload === 'string') {
        const [kindRaw, durRaw] = payload.split(':');
        const valid: VentManeuver[] = ['none', 'insp_hold', 'exp_hold', 'manual_insp', 'o2_suction'];
        const kind = valid.includes(kindRaw as VentManeuver) ? (kindRaw as VentManeuver) : 'none';
        const parsedDur = Number(durRaw);
        const dur = Number.isFinite(parsedDur) ? Math.max(0, Math.min(180, parsedDur)) : 3;
        startLocalManeuver(kind, dur);
        appendLog('vent', `Remote Maneuver: ${kind.replace('_', ' ').toUpperCase()}`, `${dur}s`);
      } else if (action === 'vent_audio_pause') {
        // Explicit Number.isFinite check so '0' resumes immediately instead of falling back to 120!
        const parsed = Number(payload);
        const dur = Number.isFinite(parsed) ? Math.max(0, Math.min(180, parsed)) : 120;
        startLocalVentAudioPause(dur);
      }
    },
    [appendLog, startLocalManeuver, startLocalVentAudioPause]
  );

  const sync = useRoomSync({
    roomCode,
    role: viewMode,
    writeKey,
    getCurrentState: () => stateRef.current,
    onRemoteState: handleRemoteState,
    onRemoteAction: handleRemoteAction,
  });

  // Record 1 Hz clinical vital trends using shared TCP-aware & pulseless-aware helpers
  useEffect(() => {
    const id = window.setInterval(() => {
      const cur = stateRef.current;
      const elapsed = Math.round((Date.now() - sessionStartRef.current) / 1000);
      const pulseless = isPatientPulseless(cur);
      const point: VitalTrendPoint = {
        t: elapsed,
        hr: getEffectiveHr(cur),
        spo2: pulseless ? 0 : Math.round(cur.spo2),
        map: pulseless ? 0 : computeMap(cur.sbp, cur.dbp),
        etco2: cur.capnoVariant === 'apnea' || (!cur.cprActive && cur.rr === 0) ? 0 : Math.round(cur.etco2),
      };
      setTrends((prev) => [...prev.slice(-(MAX_TREND_POINTS - 1)), point]);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Memoized clinical alarms & Dräger telemetry
  const alarms = useMemo(() => evaluateAlarms(state), [state]);
  const topSeverity: 'none' | 'medium' | 'high' =
    alarms[0]?.severity === 'high' ? 'high' : alarms[0]?.severity === 'medium' ? 'medium' : 'none';

  const ventTelemetry = useMemo(
    () => computeVentTelemetry(state.vent, state.profile, state.weightKg),
    [state.vent, state.profile, state.weightKg]
  );
  const ventTopSeverity: VentAlarmSeverity = ventTelemetry.alarms[0]?.severity ?? 'none';

  // Boolean pause flag prevents 1 Hz alarm restarts while 2:00 timer counts down!
  const isVentAudioPaused = ventAudioPausedSec > 0;

  useEffect(() => {
    const decision = arbitrateAlarmAudio({
      viewMode,
      cardiacSeverity: topSeverity,
      ventSeverity: ventTopSeverity,
      cardiacMuted: state.alarmsMuted || !audioMixer.cardiacAlarms,
      ventAudioPaused: isVentAudioPaused || !audioMixer.ventAlarms,
      ventEnabled: state.vent.enabled || viewMode === 'ventilator' || viewMode === 'dual_icu',
      ventModalOpen,
    });
    clinicalAudio.syncAlarmLoop(decision.playCardiac, false);
    dragerAudio.syncVentAlarmLoop(decision.playVent, false);
  }, [
    audioOn,
    audioMixer.cardiacAlarms,
    audioMixer.ventAlarms,
    state.alarmsMuted,
    state.vent.enabled,
    topSeverity,
    ventTopSeverity,
    isVentAudioPaused,
    ventModalOpen,
    viewMode,
  ]);

  // Reactive Defib Charged Ready tone — automatically stops on disarm, shock, profile switch, or mute!
  useEffect(() => {
    const shouldSoundReady =
      state.defib.charged &&
      audioOn &&
      audioMixer.defibAndNibp &&
      viewMode !== 'controller' &&
      viewMode !== 'ventilator';
    if (shouldSoundReady) {
      clinicalAudio.startDefibReadyTone();
    } else {
      clinicalAudio.stopDefibReadyTone();
    }
  }, [state.defib.charged, audioOn, audioMixer.defibAndNibp, viewMode]);

  useEffect(() => {
    if (viewMode !== 'controller' && viewMode !== 'ventilator') {
      clinicalAudio.setCprMetronome(state.cprActive && audioOn);
    } else {
      clinicalAudio.stopCprMetronome();
    }
  }, [state.cprActive, audioOn, viewMode]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) window.clearInterval(transitionTimerRef.current);
      if (maneuverTimerRef.current !== null) window.clearInterval(maneuverTimerRef.current);
      if (ventAudioPauseTimerRef.current !== null) window.clearInterval(ventAudioPauseTimerRef.current);
      clearPendingTimers();
      dragerAudio.stopAll();
      clinicalAudio.setEnabled(false);
    };
  }, [clearPendingTimers]);

  const applyPatch = useCallback(
    (
      patch: PatientPatch,
      transitionSec = 0,
      reason = '',
      logCategory: CodeLogEntry['category'] | false = 'vitals'
    ) => {
      const current = stateRef.current;
      const mergeInto = (base: PatientState): PatientState => {
        const mergedVent = patch.vent
          ? normalizeVentState(
              {
                ...base.vent,
                ...patch.vent,
                alarmLimits: patch.vent.alarmLimits
                  ? { ...base.vent.alarmLimits, ...patch.vent.alarmLimits }
                  : base.vent.alarmLimits,
              },
              patch.profile || base.profile || 'adult'
            )
          : base.vent;

        return {
          ...base,
          ...patch,
          sensors: patch.sensors ? { ...base.sensors, ...patch.sensors } : base.sensors,
          morphology: patch.morphology ? { ...base.morphology, ...patch.morphology } : base.morphology,
          defib: patch.defib ? { ...base.defib, ...patch.defib } : base.defib,
          vent: mergedVent,
          labs: patch.labs ? { ...base.labs, ...patch.labs } : base.labs,
          syncRev: (current.syncRev || 0) + 1,
        };
      };

      const merged = mergeInto(current);

      // Non-vital UI toggles (Mute, 2L, Trends, Charge, Dismiss Cue) update both live state AND active transition target without aborting the smooth ramp!
      if (transitionSec === 0 && transitionTimerRef.current !== null && transitionTargetRef.current && !patchTouchesVitals(patch)) {
        transitionTargetRef.current = mergeInto(transitionTargetRef.current);
        stateRef.current = merged;
        setState(merged);
      } else {
        commitState(merged, transitionSec);
      }

      sync.broadcastState(merged, transitionSec, reason);
      if (reason) {
        // Suppress rhythm-name toast leaks while Blind OSCE Quiz is active
        if (!(merged.hideRhythmBanner && (logCategory === 'rhythm' || logCategory === 'scenario'))) {
          setLastToast(reason);
        }
        if (logCategory !== false) {
          appendLog(logCategory, reason);
        }
      }
    },
    [appendLog, commitState, sync]
  );

  const selectProfile = useCallback(
    (profileId: PatientProfileId) => {
      clearPendingTimers();
      preSuctionFio2Ref.current = null;
      const spec = PATIENT_PROFILES[profileId];
      applyPatch(buildProfilePatch(profileId, stateRef.current), 0, `Profile → ${spec.labelEn} (${spec.weightKg} kg)`);
    },
    [applyPatch, clearPendingTimers]
  );

  const selectRhythm = useCallback(
    (rhythmId: RhythmId, keepCurrentVitals: boolean, transitionSec: number) => {
      clearDrugTimers();
      const def = RHYTHM_MAP[rhythmId];
      const cur = stateRef.current;
      const isArrest = ARREST_RHYTHMS.has(rhythmId);
      const preserve = keepCurrentVitals && !isArrest;

      const nextHr = preserve ? cur.hr : def.defaultHr;
      const nextSbp = preserve ? cur.sbp : def.defaultSbp;
      const nextDbp = preserve ? cur.dbp : def.defaultDbp;
      const nextSpo2 = preserve ? cur.spo2 : def.defaultSpo2;
      const nextEtco2 = preserve ? cur.etco2 : def.defaultEtco2;
      const nextRr = preserve ? cur.rr : def.defaultRr;
      const nextK = rhythmId === 'hyperkalemia' ? 7.4 : cur.morphology.potassium > 6 ? 4.2 : cur.morphology.potassium;

      applyPatch(
        {
          rhythm: rhythmId,
          hr: nextHr,
          sbp: nextSbp,
          dbp: nextDbp,
          spo2: nextSpo2,
          etco2: nextEtco2,
          rr: nextRr,
          pulseless: def.defaultPulseless,
          abpVariant: def.defaultPulseless ? 'pulseless' : cur.abpVariant === 'pulseless' ? 'normal' : cur.abpVariant,
          capnoVariant: def.defaultPulseless
            ? 'cpr_low'
            : cur.capnoVariant === 'apnea' || cur.capnoVariant === 'cpr_low'
            ? 'normal'
            : cur.capnoVariant,
          labs: {
            ...cur.labs,
            k: rhythmId === 'hyperkalemia' ? 7.4 : cur.labs.k > 6 ? 4.2 : cur.labs.k,
          },
          morphology: {
            ...cur.morphology,
            stElevationMm: rhythmId === 'stemi' ? 4.0 : 0,
            stemiTerritory: rhythmId === 'stemi' ? 'anterior' : 'none',
            potassium: nextK,
            qtFactor: rhythmId === 'long_qt' ? 1.68 : 1.0,
            prIntervalMs: rhythmId === 'avb_1' ? 280 : rhythmId === 'wpw' ? 88 : 160,
            avRatio: rhythmId === 'avb_2_m2' ? 3 : rhythmId === 'aflutter' ? 2 : cur.morphology.avRatio,
            displayMode:
              (rhythmId === 'brugada' || rhythmId === 'paced_biv') && cur.morphology.displayMode === 'single'
                ? 'dual_ii_v1'
                : cur.morphology.displayMode,
            qrsWidthMs:
              rhythmId === 'agonal'
                ? 240
                : rhythmId === 'vtach_mono' ||
                  rhythmId === 'vtach_poly' ||
                  rhythmId === 'torsades' ||
                  rhythmId === 'hyperkalemia' ||
                  rhythmId === 'avb_3' ||
                  rhythmId === 'paced_v' ||
                  rhythmId === 'paced_av' ||
                  rhythmId === 'paced_vat' ||
                  rhythmId === 'paced_fail_capture' ||
                  rhythmId === 'paced_oversensing' ||
                  rhythmId === 'paced_pmt' ||
                  rhythmId === 'paced_runaway' ||
                  rhythmId === 'idioventricular'
                ? 150
                : rhythmId === 'wpw' || rhythmId === 'avb_2_m2'
                ? 130
                : rhythmId === 'paced_biv'
                ? 115
                : 90,
          },
        },
        transitionSec,
        cur.hideRhythmBanner ? '' : `Rhythm → ${def.name} (HR ${nextHr})`,
        false
      );
      appendLog('rhythm', `Rhythm switched to ${def.name}`, `HR ${nextHr} bpm · BP ${nextSbp}/${nextDbp}`);
    },
    [appendLog, applyPatch, clearDrugTimers]
  );

  const giveDrug = useCallback(
    (drugId: string) => {
      clearDrugTimers();
      const cur = stateRef.current;
      const drug = DRUGS.find((d) => d.id === drugId);
      const dose = getDynamicDrugDose(drugId, cur.weightKg, cur.profile !== 'adult');
      const effect = computeDrugEffect(drugId, cur);

      appendLog('drug', `${drug?.name || drugId} (${dose})`, effect.message);
      setLastToast(effect.message);

      if (effect.immediatePatch) {
        applyPatch(effect.immediatePatch, effect.transitionSec);
      }

      if (effect.delayedPatch && effect.delayMs) {
        const delayed = effect.delayedPatch;
        const tid = window.setTimeout(() => {
          pendingDrugTimersRef.current = pendingDrugTimersRef.current.filter((id) => id !== tid);
          // Merge delayed morphology/labs cleanly against fresh stateRef.current
          const fresh = stateRef.current;
          const safeDelayed: PatientPatch = {
            ...delayed,
            ...(delayed.morphology ? { morphology: { ...fresh.morphology, ...delayed.morphology } } : {}),
            ...(delayed.labs ? { labs: { ...fresh.labs, ...delayed.labs } } : {}),
          };
          applyPatch(safeDelayed, 2, `${drug?.name || drugId} response`);
        }, effect.delayMs);
        pendingDrugTimersRef.current.push(tid);
      }
    },
    [appendLog, applyPatch, clearDrugTimers]
  );

  const applyScenario = useCallback(
    (scenarioId: string, transitionSec: number) => {
      const sc = CLINICAL_SCENARIOS.find((s) => s.id === scenarioId);
      if (!sc) return;
      clearPendingTimers();
      preSuctionFio2Ref.current = null;
      const cur = stateRef.current;
      const targetProfile = sc.patch.profile || 'adult';
      const profSpec = PATIENT_PROFILES[targetProfile];
      const base = createDefaultPatientState();
      const profDefaults = buildProfilePatch(targetProfile, base);
      const defaultVent = createDefaultVentState(targetProfile);
      // Base every scenario on clean target-profile defaults so stale pulseless/temp/labs NEVER leak!
      const cleanPatch: PatientPatch = {
        ...base,
        ...profDefaults,
        ...sc.patch,
        profile: targetProfile,
        weightKg: sc.patch.weightKg ?? profSpec.weightKg,
        skin: cur.skin,
        remoteCue: sc.patch.remoteCue ?? '',
        cprActive: false,
        morphology: sc.patch.morphology ? { ...base.morphology, ...sc.patch.morphology } : base.morphology,
        defib: sc.patch.defib
          ? { ...base.defib, energyJoules: profSpec.defaultDefibJ, ...sc.patch.defib, charged: false, charging: false }
          : { ...base.defib, energyJoules: profSpec.defaultDefibJ, charged: false, charging: false },
        vent: sc.patch.vent
          ? normalizeVentState({ ...defaultVent, skin: cur.vent.skin, ...sc.patch.vent }, targetProfile)
          : { ...defaultVent, skin: cur.vent.skin },
        labs: sc.patch.labs ? { ...base.labs, ...sc.patch.labs } : base.labs,
      };
      const effTransition = cur.profile !== targetProfile ? 0 : transitionSec;
      applyPatch(cleanPatch, effTransition, `Scenario: ${sc.name}`, false);
      appendLog('scenario', sc.name, sc.brief);
    },
    [appendLog, applyPatch, clearPendingTimers]
  );

  const chargeDefib = useCallback(() => {
    clearChargeTimer();
    clinicalAudio.playDefibCharge();
    sync.broadcastAction('charge', stateRef.current.defib.energyJoules);
    applyPatch({ defib: { charging: true, charged: false } });
    chargeTimerRef.current = window.setTimeout(() => {
      chargeTimerRef.current = null;
      applyPatch({ defib: { charging: false, charged: true } });
    }, 1650);
  }, [applyPatch, clearChargeTimer, sync]);

  const disarmDefib = useCallback(() => {
    clearChargeTimer();
    clinicalAudio.stopDefibReadyTone();
    if (!stateRef.current.defib.charging && !stateRef.current.defib.charged) return;
    applyPatch({ defib: { charging: false, charged: false } }, 0, 'Defibrillator Disarmed', 'shock');
  }, [applyPatch, clearChargeTimer]);

  const deliverShock = useCallback(() => {
    const cur = stateRef.current;
    if (!cur.defib.charged) return;
    clearPendingTimers();

    shockSignalRef.current += 1;
    clinicalAudio.playDefibShock();
    sync.broadcastAction('shock', `${cur.defib.energyJoules}J ${cur.defib.syncMode ? 'SYNC' : 'UNSYNC'}`);

    const evaluation = evaluateDefibShock(cur);
    appendLog('shock', `${cur.defib.syncMode ? 'SYNC' : 'DEFIB'} ${cur.defib.energyJoules}J`, evaluation.outcomeMessage);
    applyPatch(evaluation.patch, 0, evaluation.outcomeMessage, false);
  }, [appendLog, applyPatch, clearPendingTimers, sync]);

  /** Apply Clinical Pacemaker Magnet (breaks PMT / stops oversensing pauses / stabilizes asynchronous pacing). */
  const applyMagnet = useCallback(() => {
    const cur = stateRef.current;
    const prof = PATIENT_PROFILES[cur.profile || 'adult'];
    if (cur.rhythm === 'paced_pmt') {
      applyPatch(
        {
          rhythm: 'paced_av',
          hr: Math.min(85, prof.defaultHr),
          sbp: Math.max(cur.sbp, prof.defaultSbp),
          dbp: Math.max(cur.dbp, prof.defaultDbp),
          abpVariant: 'normal',
        },
        0,
        'Magnet Applied → Switched to DOO asynchronous mode; PMT endless-loop broken!',
        'pacer'
      );
      return;
    }
    if (cur.rhythm === 'paced_oversensing') {
      applyPatch(
        {
          rhythm: 'paced_v',
          hr: 80,
          sbp: Math.max(cur.sbp, prof.defaultSbp),
          dbp: Math.max(cur.dbp, prof.defaultDbp),
          abpVariant: 'normal',
        },
        0,
        'Magnet Applied → Disabled sensing (VOO 80 ppm); oversensing pauses eliminated!',
        'pacer'
      );
      return;
    }
    if (cur.rhythm === 'paced_runaway') {
      applyPatch(
        {
          rhythm: 'paced_v',
          hr: 70,
          sbp: Math.max(cur.sbp, prof.defaultSbp - 8),
          dbp: Math.max(cur.dbp, prof.defaultDbp - 4),
          abpVariant: 'normal',
        },
        0,
        'Magnet / Emergency Reprogram → Runaway rate clamped to safe VOO 70 ppm!',
        'pacer'
      );
      return;
    }
    setLastToast('Pacemaker Magnet applied — asynchronous magnet rate (DOO/VOO) active.');
    appendLog('pacer', 'Pacemaker Magnet Applied', cur.rhythm);
  }, [appendLog, applyPatch]);

  // React 19 StrictMode-pure audio toggle (side effects outside state updater!)
  const toggleAudio = useCallback(() => {
    const next = !audioOnRef.current;
    clinicalAudio.setEnabled(next);
    if (!next) dragerAudio.stopAll();
    setAudioOn(next);
  }, []);

  const updateAudioMixer = useCallback((patch: Partial<AudioMixerSettings>) => {
    clinicalAudio.updateMixer(patch);
  }, []);

  /** Originator-only Dräger ventilator update with mode hygiene & live Cardiopulmonary Coupling. */
  const updateVent = useCallback(
    (patch: Partial<VentilatorState>, reason = '', allowCoupling = true) => {
      const cur = stateRef.current;
      // Scope volumeGuarantee cleanly on mode switches & auto-seed spontaneousRate for SPN-CPAP/PS
      const nextMode = patch.mode ?? cur.vent.mode;
      const modeChanged = patch.mode !== undefined && patch.mode !== cur.vent.mode;
      const nextVolumeGuarantee =
        patch.volumeGuarantee !== undefined
          ? patch.volumeGuarantee
          : modeChanged
          ? nextMode === 'PC-AC+VG'
          : cur.vent.volumeGuarantee;
      const nextSpontaneousRate =
        patch.spontaneousRate !== undefined
          ? patch.spontaneousRate
          : nextMode === 'SPN-CPAP/PS' && cur.vent.spontaneousRate === 0
          ? cur.profile === 'infant'
            ? 30
            : cur.profile === 'pediatric'
            ? 20
            : 16
          : cur.vent.spontaneousRate;

      const clearCoupledBanner =
        patch.activeCoupledCaseId === undefined &&
        cur.vent.activeCoupledCaseId !== null &&
        (patch.peep !== undefined ||
          patch.pathology !== undefined ||
          patch.rrSet !== undefined ||
          patch.vtMl !== undefined ||
          patch.mode !== undefined);

      const mergedVent = normalizeVentState(
        {
          ...cur.vent,
          ...patch,
          volumeGuarantee: nextVolumeGuarantee,
          spontaneousRate: nextSpontaneousRate,
          enabled: patch.enabled ?? true,
          ...(clearCoupledBanner ? { activeCoupledCaseId: null } : {}),
          alarmLimits: patch.alarmLimits
            ? { ...cur.vent.alarmLimits, ...patch.alarmLimits }
            : cur.vent.alarmLimits,
        },
        cur.profile || 'adult'
      );

      const affectsPhysiology =
        allowCoupling &&
        mergedVent.couplingEnabled &&
        (patch.pathology !== undefined ||
          patch.peep !== undefined ||
          patch.fio2 !== undefined ||
          patch.vtMl !== undefined ||
          patch.rrSet !== undefined ||
          patch.pinsp !== undefined ||
          patch.mode !== undefined ||
          patch.hfoFreqHz !== undefined ||
          patch.hfoAmp !== undefined ||
          patch.asynchrony !== undefined ||
          patch.complianceOverride !== undefined ||
          patch.resistanceOverride !== undefined);

      const coupledCardiac = affectsPhysiology ? computeCardiopulmPatch(cur, mergedVent) : {};
      applyPatch(
        { ...coupledCardiac, vent: mergedVent },
        0,
        reason || `Ventilator → ${mergedVent.mode}`,
        'vent'
      );
    },
    [applyPatch]
  );

  // Wire O2 suction restoration callback safely after updateVent is defined
  restoreSuctionFio2Ref.current = () => {
    const prevFio2 = preSuctionFio2Ref.current;
    preSuctionFio2Ref.current = null;
    if (prevFio2 !== null && stateRef.current.vent.fio2 !== prevFio2) {
      updateVent({ fio2: prevFio2 }, `O₂ Suction Complete → Restored FiO₂ ${prevFio2}%`, true);
    }
  };

  const triggerVentManeuver = useCallback(
    (kind: VentManeuver, durationSec?: number) => {
      const dur =
        durationSec ??
        (kind === 'o2_suction' ? 120 : kind === 'manual_insp' ? 2 : kind === 'none' ? 0 : 4);
      if (kind === 'o2_suction') {
        if (preSuctionFio2Ref.current === null) {
          preSuctionFio2Ref.current = stateRef.current.vent.fio2;
        }
        startLocalManeuver(kind, dur);
        sync.broadcastAction('vent_maneuver', `${kind}:${dur}`);
        dragerAudio.playConfirmChime();
        const boostFio2 =
          stateRef.current.profile === 'infant' ? Math.min(100, stateRef.current.vent.fio2 + 20) : 100;
        updateVent({ fio2: boostFio2 }, `O₂ Suction Boost (${boostFio2}% · 2:00)`, true);
        return;
      }

      startLocalManeuver(kind, dur);
      sync.broadcastAction('vent_maneuver', `${kind}:${dur}`);
      if (kind !== 'none') {
        dragerAudio.playConfirmChime();
        appendLog('vent', `Maneuver: ${kind.replace('_', ' ').toUpperCase()}`, `${dur}s`);
        setLastToast(`Dräger ${kind.replace('_', ' ').toUpperCase()} (${dur}s)`);
      }
    },
    [appendLog, startLocalManeuver, sync, updateVent]
  );

  const pauseVentAudio = useCallback(() => {
    const nextDur = ventAudioPausedSec > 0 ? 0 : 120;
    startLocalVentAudioPause(nextDur);
    sync.broadcastAction('vent_audio_pause', String(nextDur));
    appendLog('vent', nextDur > 0 ? 'Dräger Audio Paused (2:00)' : 'Dräger Audio Resumed');
  }, [appendLog, startLocalVentAudioPause, sync, ventAudioPausedSec]);

  const applyCoupledCase = useCallback(
    (caseId: string) => {
      const item = COUPLED_ICU_CASES.find((c) => c.id === caseId);
      if (!item) return;
      clearPendingTimers();
      preSuctionFio2Ref.current = null;
      const cur = stateRef.current;
      const base = createDefaultPatientState();
      const profPatch = buildProfilePatch(item.profile, base);
      const nextVent = normalizeVentState(
        {
          ...createDefaultVentState(item.profile),
          ...(item.initialPatch.vent || {}),
          skin: cur.vent.skin,
          enabled: true,
          couplingEnabled: true,
          activeCoupledCaseId: item.id,
        },
        item.profile
      );
      const effTransition = cur.profile !== item.profile ? 0 : 2;
      applyPatch(
        {
          ...base,
          ...profPatch,
          ...item.initialPatch,
          skin: cur.skin,
          cprActive: false,
          remoteCue: item.initialPatch.remoteCue ?? '',
          morphology: item.initialPatch.morphology
            ? { ...base.morphology, ...item.initialPatch.morphology }
            : base.morphology,
          labs: item.initialPatch.labs ? { ...base.labs, ...item.initialPatch.labs } : base.labs,
          vent: nextVent,
        },
        effTransition,
        `Coupled ICU Case: ${item.name}`,
        'scenario'
      );
    },
    [applyPatch, clearPendingTimers]
  );

  const applyCoupledRescue = useCallback(
    (caseId: string) => {
      const item = COUPLED_ICU_CASES.find((c) => c.id === caseId);
      if (!item) return;
      const nextVent = normalizeVentState(
        {
          ...stateRef.current.vent,
          ...(item.interventionPatch.vent || {}),
          skin: stateRef.current.vent.skin,
          activeCoupledCaseId: null,
        },
        stateRef.current.profile || item.profile
      );
      dragerAudio.playConfirmChime();
      applyPatch(
        {
          ...item.interventionPatch,
          vent: nextVent,
        },
        2,
        item.interventionToast,
        'vent'
      );
    },
    [applyPatch]
  );

  const resetDefault = useCallback(() => {
    clearPendingTimers();
    preSuctionFio2Ref.current = null;
    startLocalManeuver('none', 0);
    startLocalVentAudioPause(0);
    const cur = stateRef.current;
    const base = createDefaultPatientState();
    const profilePatch = buildProfilePatch(cur.profile || 'adult', base);
    applyPatch(
      {
        ...base,
        ...profilePatch,
        skin: cur.skin,
        remoteOverlay: 'none',
        remoteTrendsOpen: false,
        remoteCue: '',
      },
      0,
      `Reset to ${PATIENT_PROFILES[cur.profile || 'adult'].labelEn} NSR`,
      'rhythm'
    );
  }, [applyPatch, clearPendingTimers, startLocalManeuver, startLocalVentAudioPause]);

  return {
    state,
    stateRef,
    shockSignalRef,
    audioOn,
    toggleAudio,
    audioMixer,
    updateAudioMixer,
    lastToast,
    transitionCountdownSec,
    codeLog,
    clearCodeLog: useCallback(() => setCodeLog([]), []),
    appendLog,
    trends,
    alarms,
    ventTelemetry,
    activeManeuver,
    maneuverRemainingSec,
    ventAudioPausedSec,
    cprStartedAt,
    sync,
    applyPatch,
    updateVent,
    triggerVentManeuver,
    pauseVentAudio,
    applyCoupledCase,
    applyCoupledRescue,
    selectProfile,
    selectRhythm,
    giveDrug,
    applyScenario,
    chargeDefib,
    disarmDefib,
    deliverShock,
    applyMagnet,
    resetDefault,
  };
}
