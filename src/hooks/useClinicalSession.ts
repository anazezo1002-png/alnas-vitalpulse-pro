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
import { useRoomSync } from '../sync/useRoomSync';

const MAX_TREND_POINTS = 180; // 3 full minutes of 1 Hz clinical telemetry history

export function useClinicalSession(roomCode: string, viewMode: ViewMode, ventModalOpen = false) {
  const [state, setState] = useState<PatientState>(() => createDefaultPatientState());
  const [audioOn, setAudioOn] = useState(false);
  const [audioMixer, setAudioMixer] = useState<AudioMixerSettings>(() => clinicalAudio.getMixer());
  const [lastToast, setLastToast] = useState<string | null>(null);
  const [transitionCountdownSec, setTransitionCountdownSec] = useState(0);
  const [codeLog, setCodeLog] = useState<CodeLogEntry[]>([]);
  const [activeManeuver, setActiveManeuver] = useState<VentManeuver>('none');
  const [maneuverRemainingSec, setManeuverRemainingSec] = useState(0);
  const [ventAudioPausedSec, setVentAudioPausedSec] = useState(0);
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
  const maneuverTimerRef = useRef<number | null>(null);
  const ventAudioPauseTimerRef = useRef<number | null>(null);
  const pendingDrugTimersRef = useRef<number[]>([]);

  const clearPendingTimers = useCallback(() => {
    if (chargeTimerRef.current !== null) {
      window.clearTimeout(chargeTimerRef.current);
      chargeTimerRef.current = null;
    }
    clinicalAudio.stopDefibReadyTone();
    pendingDrugTimersRef.current.forEach((id) => window.clearTimeout(id));
    pendingDrugTimersRef.current = [];
  }, []);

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
      const incomingRev = typeof remoteState.syncRev === 'number' ? remoteState.syncRev : null;
      const currentRev = typeof stateRef.current.syncRev === 'number' ? stateRef.current.syncRev : 0;
      if (incomingRev !== null && incomingRev < currentRev) return;

      const hydrated: PatientState = {
        ...remoteState,
        vent: normalizeVentState(remoteState.vent, remoteState.profile || 'adult'),
      };
      commitState(hydrated, transitionSec);
      if (reason) {
        setLastToast(`Remote sync: ${reason}`);
        appendLog('sync', reason, `Room ${roomCode}`);
      }
    },
    [appendLog, commitState, roomCode]
  );

  const startLocalManeuver = useCallback((kind: VentManeuver, durationSec: number) => {
    if (maneuverTimerRef.current !== null) {
      window.clearInterval(maneuverTimerRef.current);
      maneuverTimerRef.current = null;
    }
    if (kind === 'none' || durationSec <= 0) {
      setActiveManeuver('none');
      setManeuverRemainingSec(0);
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
      if (action === 'shock') {
        shockSignalRef.current += 1;
        clinicalAudio.playDefibShock();
        appendLog('shock', 'Remote Defibrillator Shock Delivered', String(payload || ''));
      } else if (action === 'charge') {
        clinicalAudio.playDefibCharge();
      } else if (action === 'nibp') {
        clinicalAudio.playNibpCycle();
      } else if (action === 'vent_maneuver' && typeof payload === 'string') {
        const [kindRaw, durRaw] = payload.split(':');
        const valid: VentManeuver[] = ['none', 'insp_hold', 'exp_hold', 'manual_insp', 'o2_suction'];
        const kind = valid.includes(kindRaw as VentManeuver) ? (kindRaw as VentManeuver) : 'none';
        const dur = Math.max(0, Math.min(180, Number(durRaw) || 3));
        startLocalManeuver(kind, dur);
        appendLog('vent', `Remote Maneuver: ${kind.replace('_', ' ').toUpperCase()}`, `${dur}s`);
      } else if (action === 'vent_audio_pause') {
        const dur = Math.max(0, Math.min(180, Number(payload) || 120));
        startLocalVentAudioPause(dur);
      }
    },
    [appendLog, startLocalManeuver, startLocalVentAudioPause]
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

  // Unified IEC 60601-1-8 Alarm Audio Arbiter (Cardiac Monitor + Dräger Ventilator)
  const alarms = evaluateAlarms(state);
  const topSeverity: 'none' | 'medium' | 'high' =
    alarms[0]?.severity === 'high' ? 'high' : alarms[0]?.severity === 'medium' ? 'medium' : 'none';

  const ventTelemetry = computeVentTelemetry(state.vent, state.profile, state.weightKg);
  const ventTopSeverity: VentAlarmSeverity = ventTelemetry.alarms[0]?.severity ?? 'none';

  useEffect(() => {
    const decision = arbitrateAlarmAudio({
      viewMode,
      cardiacSeverity: topSeverity,
      ventSeverity: ventTopSeverity,
      cardiacMuted: state.alarmsMuted,
      ventAudioPaused: ventAudioPausedSec > 0,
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
    ventAudioPausedSec,
    ventModalOpen,
    viewMode,
  ]);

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
      patch: Partial<PatientState>,
      transitionSec = 0,
      reason = '',
      logCategory: CodeLogEntry['category'] | false = 'vitals'
    ) => {
      const current = stateRef.current;
      const mergedVent = patch.vent
        ? normalizeVentState(
            {
              ...current.vent,
              ...patch.vent,
              alarmLimits: patch.vent.alarmLimits
                ? { ...current.vent.alarmLimits, ...patch.vent.alarmLimits }
                : current.vent.alarmLimits,
            },
            patch.profile || current.profile || 'adult'
          )
        : current.vent;

      const merged: PatientState = {
        ...current,
        ...patch,
        sensors: patch.sensors ? { ...current.sensors, ...patch.sensors } : current.sensors,
        morphology: patch.morphology ? { ...current.morphology, ...patch.morphology } : current.morphology,
        defib: patch.defib ? { ...current.defib, ...patch.defib } : current.defib,
        vent: mergedVent,
        labs: patch.labs ? { ...current.labs, ...patch.labs } : current.labs,
        syncRev: (current.syncRev || 0) + 1,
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
      const defaultVent = createDefaultVentState(targetProfile);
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
        vent: sc.patch.vent
          ? normalizeVentState({ ...defaultVent, ...sc.patch.vent }, targetProfile)
          : defaultVent,
        labs: sc.patch.labs ? { ...base.labs, ...sc.patch.labs } : base.labs,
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
      clinicalAudio.startDefibReadyTone();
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
      if (!next) dragerAudio.stopAll();
      return next;
    });
  }, []);

  const updateAudioMixer = useCallback((patch: Partial<AudioMixerSettings>) => {
    clinicalAudio.updateMixer(patch);
  }, []);

  /** Originator-only Dräger ventilator update with optional live Cardiopulmonary Coupling. */
  const updateVent = useCallback(
    (patch: Partial<VentilatorState>, reason = '', allowCoupling = true) => {
      const cur = stateRef.current;
      const mergedVent = normalizeVentState(
        {
          ...cur.vent,
          ...patch,
          enabled: patch.enabled ?? true,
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

  const triggerVentManeuver = useCallback(
    (kind: VentManeuver, durationSec?: number) => {
      const dur =
        durationSec ??
        (kind === 'o2_suction' ? 120 : kind === 'manual_insp' ? 2 : kind === 'none' ? 0 : 4);
      startLocalManeuver(kind, dur);
      sync.broadcastAction('vent_maneuver', `${kind}:${dur}`);
      if (kind !== 'none') {
        dragerAudio.playConfirmChime();
        if (kind === 'o2_suction') {
          const boostFio2 = stateRef.current.profile === 'infant' ? Math.min(100, stateRef.current.vent.fio2 + 20) : 100;
          updateVent({ fio2: boostFio2 }, `O₂ Suction Boost (${boostFio2}% · 2:00)`, true);
        } else {
          appendLog('vent', `Maneuver: ${kind.replace('_', ' ').toUpperCase()}`, `${dur}s`);
          setLastToast(`Dräger ${kind.replace('_', ' ').toUpperCase()} (${dur}s)`);
        }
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
      const base = createDefaultPatientState();
      const profPatch = buildProfilePatch(item.profile, base);
      const nextVent = normalizeVentState(
        {
          ...createDefaultVentState(item.profile),
          ...(item.initialPatch.vent || {}),
          skin: stateRef.current.vent.skin,
          enabled: true,
          couplingEnabled: true,
          activeCoupledCaseId: item.id,
        },
        item.profile
      );
      applyPatch(
        {
          ...profPatch,
          ...item.initialPatch,
          skin: stateRef.current.skin,
          vent: nextVent,
        },
        2,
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
    clearCodeLog: () => setCodeLog([]),
    appendLog,
    trends,
    alarms,
    ventTelemetry,
    activeManeuver,
    maneuverRemainingSec,
    ventAudioPausedSec,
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
