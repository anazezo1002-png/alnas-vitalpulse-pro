/**
 * Deep Clinical Session Orchestrator Hook.
 * Encapsulates patient state, smooth transitions, WebSocket dual-device sync, live 5-min trend history,
 * defibrillator clinical logic, pharmacology timing, CodeTrack logging, and IEC audio synchronization.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CodeLogEntry,
  PatientProfileId,
  PatientState,
  RhythmId,
  ViewMode,
  VitalTrendPoint,
} from '../types/monitor';
import { computeMap, createDefaultPatientState, RHYTHM_MAP } from '../engine/rhythms';
import { CLINICAL_SCENARIOS, computeDrugEffect, DRUGS, getDynamicDrugDose } from '../engine/pharmacology';
import { evaluateAlarms, interpolatePatientState } from '../engine/transitionEngine';
import { evaluateDefibShock } from '../engine/defibEngine';
import { buildProfilePatch, PATIENT_PROFILES } from '../engine/patientProfiles';
import { clinicalAudio } from '../engine/audioEngine';
import { useRoomSync } from '../sync/useRoomSync';

const MAX_TREND_POINTS = 180; // 3 full minutes of 1 Hz clinical telemetry history

export function useClinicalSession(roomCode: string, viewMode: ViewMode) {
  const [state, setState] = useState<PatientState>(() => createDefaultPatientState());
  const [audioOn, setAudioOn] = useState(false);
  const [lastToast, setLastToast] = useState<string | null>(null);
  const [transitionCountdownSec, setTransitionCountdownSec] = useState(0);
  const [codeLog, setCodeLog] = useState<CodeLogEntry[]>([]);
  const [trends, setTrends] = useState<VitalTrendPoint[]>(() => {
    const def = createDefaultPatientState();
    return [{ t: 0, hr: def.hr, spo2: def.spo2, map: computeMap(def.sbp, def.dbp), etco2: def.etco2 }];
  });

  const stateRef = useRef<PatientState>(state);
  stateRef.current = state;
  const shockSignalRef = useRef(0);
  const sessionStartRef = useRef(Date.now());
  const transitionTimerRef = useRef<number | null>(null);
  const chargeTimerRef = useRef<number | null>(null);
  const pendingDrugTimersRef = useRef<number[]>([]);

  const clearPendingTimers = useCallback(() => {
    if (chargeTimerRef.current !== null) {
      window.clearTimeout(chargeTimerRef.current);
      chargeTimerRef.current = null;
    }
    pendingDrugTimersRef.current.forEach((id) => window.clearTimeout(id));
    pendingDrugTimersRef.current = [];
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

    if (transitionSec <= 0) {
      setTransitionCountdownSec(0);
      stateRef.current = nextTarget;
      setState(nextTarget);
      return;
    }

    const startSnapshot = structuredClone(stateRef.current);
    const startedAt = Date.now();
    const durationMs = transitionSec * 1000;
    setTransitionCountdownSec(transitionSec);

    const immediate = interpolatePatientState(startSnapshot, nextTarget, 0.05);
    stateRef.current = immediate;
    setState(immediate);

    transitionTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const progress = Math.min(1, elapsed / durationMs);
      const remaining = Math.max(0, Math.ceil((durationMs - elapsed) / 1000));
      setTransitionCountdownSec(remaining);

      const blended = interpolatePatientState(startSnapshot, nextTarget, progress);
      stateRef.current = blended;
      setState(blended);

      if (progress >= 1 && transitionTimerRef.current !== null) {
        window.clearInterval(transitionTimerRef.current);
        transitionTimerRef.current = null;
        setTransitionCountdownSec(0);
      }
    }, 200);
  }, []);

  const handleRemoteState = useCallback(
    (remoteState: PatientState, transitionSec: number, reason: string) => {
      commitState(remoteState, transitionSec);
      if (reason) {
        setLastToast(`Remote sync: ${reason}`);
        appendLog('sync', reason, `Room ${roomCode}`);
      }
    },
    [appendLog, commitState, roomCode]
  );

  const handleRemoteAction = useCallback(
    (action: string, payload: unknown) => {
      if (action === 'shock') {
        shockSignalRef.current += 1;
        clinicalAudio.playDefibShock();
        appendLog('shock', 'Remote Defibrillator Shock Delivered', String(payload || ''));
      } else if (action === 'charge') {
        clinicalAudio.playDefibCharge();
      } else if (action === 'nibp') {
        clinicalAudio.playNibpCycle();
      }
    },
    [appendLog]
  );

  const sync = useRoomSync({
    roomCode,
    role: viewMode,
    getCurrentState: () => stateRef.current,
    onRemoteState: handleRemoteState,
    onRemoteAction: handleRemoteAction,
  });

  // Record 1 Hz clinical vital trends for the Live Trends chart
  useEffect(() => {
    const id = window.setInterval(() => {
      const cur = stateRef.current;
      const elapsed = Math.round((Date.now() - sessionStartRef.current) / 1000);
      const point: VitalTrendPoint = {
        t: elapsed,
        hr: cur.pulseless && (cur.rhythm === 'asystole' || cur.rhythm === 'vfib_coarse' || cur.rhythm === 'vfib_fine') ? 0 : Math.round(cur.hr),
        spo2: cur.pulseless ? 0 : Math.round(cur.spo2),
        map: cur.pulseless ? 0 : computeMap(cur.sbp, cur.dbp),
        etco2: cur.capnoVariant === 'apnea' ? 0 : Math.round(cur.etco2),
      };
      setTrends((prev) => [...prev.slice(-(MAX_TREND_POINTS - 1)), point]);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // IEC Alarm audio loop synchronization
  const alarms = evaluateAlarms(state);
  const topSeverity: 'none' | 'medium' | 'high' =
    alarms[0]?.severity === 'high' ? 'high' : alarms[0]?.severity === 'medium' ? 'medium' : 'none';

  useEffect(() => {
    if (viewMode === 'controller') {
      clinicalAudio.stopAlarmLoop();
      return;
    }
    clinicalAudio.syncAlarmLoop(topSeverity, state.alarmsMuted);
  }, [audioOn, state.alarmsMuted, topSeverity, viewMode]);

  useEffect(() => {
    if (viewMode !== 'controller') {
      clinicalAudio.setCprMetronome(state.cprActive && audioOn);
    }
  }, [state.cprActive, audioOn, viewMode]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) window.clearInterval(transitionTimerRef.current);
      clearPendingTimers();
      clinicalAudio.setEnabled(false);
    };
  }, [clearPendingTimers]);

  const applyPatch = useCallback(
    (
      patch: Partial<PatientState>,
      transitionSec = 0,
      reason = '',
      logCategory: CodeLogEntry['category'] | false = 'vitals'
    ) => {
      const current = stateRef.current;
      const merged: PatientState = {
        ...current,
        ...patch,
        sensors: patch.sensors ? { ...current.sensors, ...patch.sensors } : current.sensors,
        morphology: patch.morphology ? { ...current.morphology, ...patch.morphology } : current.morphology,
        defib: patch.defib ? { ...current.defib, ...patch.defib } : current.defib,
        vent: patch.vent ? { ...current.vent, ...patch.vent } : current.vent,
        labs: patch.labs ? { ...current.labs, ...patch.labs } : current.labs,
      };
      commitState(merged, transitionSec);
      sync.broadcastState(merged, transitionSec, reason);
      if (reason) {
        setLastToast(reason);
        if (logCategory !== false) {
          appendLog(logCategory, reason);
        }
      }
    },
    [appendLog, commitState, sync]
  );

  const selectProfile = useCallback(
    (profileId: PatientProfileId) => {
      const spec = PATIENT_PROFILES[profileId];
      applyPatch(buildProfilePatch(profileId, stateRef.current), 0, `Profile → ${spec.labelEn} (${spec.weightKg} kg)`);
    },
    [applyPatch]
  );

  const selectRhythm = useCallback(
    (rhythmId: RhythmId, keepCurrentVitals: boolean, transitionSec: number) => {
      const def = RHYTHM_MAP[rhythmId];
      const cur = stateRef.current;
      const isArrest =
        rhythmId === 'asystole' ||
        rhythmId === 'vfib_coarse' ||
        rhythmId === 'vfib_fine' ||
        rhythmId === 'pea';
      const preserve = keepCurrentVitals && !isArrest;

      const nextHr = preserve ? cur.hr : def.defaultHr;
      const nextSbp = preserve ? cur.sbp : def.defaultSbp;
      const nextDbp = preserve ? cur.dbp : def.defaultDbp;
      const nextSpo2 = preserve ? cur.spo2 : def.defaultSpo2;
      const nextEtco2 = preserve ? cur.etco2 : def.defaultEtco2;
      const nextRr = preserve ? cur.rr : def.defaultRr;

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
          capnoVariant: def.defaultPulseless ? 'cpr_low' : cur.capnoVariant === 'apnea' ? 'normal' : cur.capnoVariant,
          morphology: {
            ...cur.morphology,
            stElevationMm: rhythmId === 'stemi' ? 4.0 : 0,
            stemiTerritory: rhythmId === 'stemi' ? 'anterior' : cur.morphology.stemiTerritory,
            potassium: rhythmId === 'hyperkalemia' ? 7.4 : cur.morphology.potassium > 6 ? 4.2 : cur.morphology.potassium,
            qtFactor: rhythmId === 'long_qt' ? 1.6 : 1.0,
            qrsWidthMs:
              rhythmId === 'vtach_mono' || rhythmId === 'vtach_poly' || rhythmId === 'avb_3' || rhythmId === 'paced_v'
                ? 150
                : 90,
          },
        },
        transitionSec,
        `Rhythm → ${def.name} (HR ${nextHr})`,
        false
      );
      appendLog('rhythm', `Rhythm switched to ${def.name}`, `HR ${nextHr} bpm · BP ${nextSbp}/${nextDbp}`);
    },
    [appendLog, applyPatch]
  );

  const giveDrug = useCallback(
    (drugId: string) => {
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
        const tid = window.setTimeout(() => {
          applyPatch(effect.delayedPatch!, 2, `${drug?.name || drugId} response`);
        }, effect.delayMs);
        pendingDrugTimersRef.current.push(tid);
      }
    },
    [appendLog, applyPatch]
  );

  const applyScenario = useCallback(
    (scenarioId: string, transitionSec: number) => {
      const sc = CLINICAL_SCENARIOS.find((s) => s.id === scenarioId);
      if (!sc) return;
      clearPendingTimers();
      const targetProfile = sc.patch.profile || 'adult';
      const profSpec = PATIENT_PROFILES[targetProfile];
      const base = createDefaultPatientState();
      const cleanPatch: Partial<PatientState> = {
        ...sc.patch,
        profile: targetProfile,
        weightKg: sc.patch.weightKg ?? profSpec.weightKg,
        remoteCue: sc.patch.remoteCue ?? '',
        cprActive: false,
        morphology: sc.patch.morphology ? { ...base.morphology, ...sc.patch.morphology } : base.morphology,
        defib: sc.patch.defib
          ? { ...base.defib, ...sc.patch.defib }
          : { ...stateRef.current.defib, energyJoules: profSpec.defaultDefibJ, charged: false, charging: false },
      };
      applyPatch(cleanPatch, transitionSec, `Scenario: ${sc.name}`, false);
      appendLog('scenario', sc.name, sc.brief);
    },
    [appendLog, applyPatch, clearPendingTimers]
  );

  const chargeDefib = useCallback(() => {
    if (chargeTimerRef.current !== null) {
      window.clearTimeout(chargeTimerRef.current);
      chargeTimerRef.current = null;
    }
    clinicalAudio.playDefibCharge();
    sync.broadcastAction('charge', stateRef.current.defib.energyJoules);
    applyPatch({ defib: { ...stateRef.current.defib, charging: true, charged: false } });
    chargeTimerRef.current = window.setTimeout(() => {
      chargeTimerRef.current = null;
      applyPatch({ defib: { ...stateRef.current.defib, charging: false, charged: true } });
    }, 1650);
  }, [applyPatch, sync]);

  const deliverShock = useCallback(() => {
    const cur = stateRef.current;
    if (!cur.defib.charged) return;
    if (chargeTimerRef.current !== null) {
      window.clearTimeout(chargeTimerRef.current);
      chargeTimerRef.current = null;
    }

    shockSignalRef.current += 1;
    clinicalAudio.playDefibShock();
    sync.broadcastAction('shock', `${cur.defib.energyJoules}J ${cur.defib.syncMode ? 'SYNC' : 'UNSYNC'}`);

    const evaluation = evaluateDefibShock(cur);
    appendLog('shock', `${cur.defib.syncMode ? 'SYNC' : 'DEFIB'} ${cur.defib.energyJoules}J`, evaluation.outcomeMessage);
    applyPatch(evaluation.patch, 0, evaluation.outcomeMessage, false);
  }, [appendLog, applyPatch, sync]);

  const toggleAudio = useCallback(() => {
    setAudioOn((prev) => {
      const next = !prev;
      clinicalAudio.setEnabled(next);
      return next;
    });
  }, []);

  return {
    state,
    stateRef,
    shockSignalRef,
    audioOn,
    toggleAudio,
    lastToast,
    transitionCountdownSec,
    codeLog,
    clearCodeLog: () => setCodeLog([]),
    appendLog,
    trends,
    alarms,
    sync,
    applyPatch,
    selectProfile,
    selectRhythm,
    giveDrug,
    applyScenario,
    chargeDefib,
    deliverShock,
    resetDefault: () => {
      clearPendingTimers();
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
    },
  };
}
