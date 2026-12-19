/**
 * Al Nas VitalPulse Pro — Commercial 3-Zone Clinical Shell (Morning Day & Night ICU Modes).
 * Features: zero per-beat React re-renders, mobile-first default workspace, lazy-loaded modals & Dräger
 * workspaces with idle prefetch, Screen Wake Lock, Blind OSCE mode isolation, and clinical keyboard shortcuts.
 */
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Baby,
  ClipboardList,
  FileSpreadsheet,
  FlaskConical,
  GraduationCap,
  Moon,
  QrCode,
  Sliders,
  Sun,
  TrendingUp,
  User,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import type { PatientProfileId, StemiTerritory, ViewMode } from './types/monitor';
import { PATIENT_PROFILES } from './engine/patientProfiles';
import { generateRoomCode } from './sync/useRoomSync';
import { useClinicalSession } from './hooks/useClinicalSession';
import { useColorScheme } from './hooks/useColorScheme';
import { AlNasLogoLockup } from './components/AlNasEmblem';
import { AppRail } from './components/AppRail';
import { MonitorView } from './components/MonitorView';
import { ControllerView } from './components/ControllerView';

// Lazy-load secondary workspaces & modals for lean mobile QR first paint, with idle prefetch
const loadTwelveLead = () => import('./components/TwelveLeadModal');
const loadVentPanel = () => import('./components/VentilatorPanel');
const loadLabsPanel = () => import('./components/LabsAndAudioPanel');
const loadCodeLog = () => import('./components/CodeLogModal');
const loadQuizPanel = () => import('./components/QuizModePanel');
const loadSyncPair = () => import('./components/SyncPairModal');
const loadAudioMixer = () => import('./components/AudioMixerModal');
const loadShortcuts = () => import('./components/KeyboardShortcutsModal');
const loadDragerView = () => import('./components/drager/DragerVentView');
const loadDualIcuView = () => import('./components/drager/DualCardiopulmView');

const TwelveLeadModal = lazy(() => loadTwelveLead().then((m) => ({ default: m.TwelveLeadModal })));
const VentilatorPanel = lazy(() => loadVentPanel().then((m) => ({ default: m.VentilatorPanel })));
const LabsAndAudioPanel = lazy(() => loadLabsPanel().then((m) => ({ default: m.LabsAndAudioPanel })));
const CodeLogModal = lazy(() => loadCodeLog().then((m) => ({ default: m.CodeLogModal })));
const QuizModePanel = lazy(() => loadQuizPanel().then((m) => ({ default: m.QuizModePanel })));
const SyncPairModal = lazy(() => loadSyncPair().then((m) => ({ default: m.SyncPairModal })));
const AudioMixerModal = lazy(() => loadAudioMixer().then((m) => ({ default: m.AudioMixerModal })));
const KeyboardShortcutsModal = lazy(() => loadShortcuts().then((m) => ({ default: m.KeyboardShortcutsModal })));
const DragerVentView = lazy(() => loadDragerView().then((m) => ({ default: m.DragerVentView })));
const DualCardiopulmView = lazy(() => loadDualIcuView().then((m) => ({ default: m.DualCardiopulmView })));

const WorkspaceFallback: React.FC = () => (
  <div className="flex h-full min-h-[320px] items-center justify-center rounded-lg border border-[var(--vp-border)] bg-[var(--vp-surface)] text-sm font-semibold text-[var(--vp-muted)]">
    Loading clinical workspace…
  </div>
);

function getInitialParams(): { mode: ViewMode; room: string; writeKey: string | null } {
  if (typeof window === 'undefined') return { mode: 'studio', room: 'ALNAS', writeKey: null };
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get('mode');
  const isMobileViewport = window.innerWidth < 768;
  const mode: ViewMode =
    rawMode === 'monitor' ||
    rawMode === 'controller' ||
    rawMode === 'studio' ||
    rawMode === 'ventilator' ||
    rawMode === 'dual_icu'
      ? rawMode
      : isMobileViewport
      ? 'monitor'
      : 'studio';
  const room = (params.get('room') || generateRoomCode())
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  const rawKey = (params.get('key') || '').trim().slice(0, 64);
  return { mode, room: room || 'ALNAS', writeKey: rawKey || null };
}

export const App: React.FC = () => {
  const initial = useRef(getInitialParams());
  const [viewMode, setViewMode] = useState<ViewMode>(initial.current.mode);
  const [roomCode, setRoomCode] = useState<string>(initial.current.room);
  const writeKey = initial.current.writeKey;

  const { scheme, toggleColorScheme } = useColorScheme();

  // Clinical drawers & native <dialog> modals
  const [showTrends, setShowTrends] = useState(false);
  const [show12Lead, setShow12Lead] = useState(false);
  const [showVent, setShowVent] = useState(false);
  const [showLabs, setShowLabs] = useState(false);
  const [showCodeLog, setShowCodeLog] = useState(false);
  const [showQuiz, setShowQuiz] = useState(false);
  const [showSyncPair, setShowSyncPair] = useState(false);
  const [showAudioMixer, setShowAudioMixer] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [modalsPrefetched, setModalsPrefetched] = useState(false);

  const preQuizViewModeRef = useRef<ViewMode | null>(null);

  const session = useClinicalSession(roomCode, viewMode, showVent, writeKey);

  // Idle-prefetch modal & secondary workspace chunks after initial paint so dialog opening stays instantaneous
  useEffect(() => {
    const prefetch = () => {
      void Promise.allSettled([
        loadTwelveLead(),
        loadVentPanel(),
        loadLabsPanel(),
        loadCodeLog(),
        loadQuizPanel(),
        loadSyncPair(),
        loadAudioMixer(),
        loadShortcuts(),
      ]).finally(() => setModalsPrefetched(true));
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    if (ric) {
      const id = ric(prefetch, { timeout: 600 });
      return () => {
        const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
        cic?.(id);
      };
    }
    const tid = window.setTimeout(prefetch, 180);
    return () => window.clearTimeout(tid);
  }, []);

  // Keep URL query params synchronized (preserving optional ?key= room token)
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('mode', viewMode);
    url.searchParams.set('room', roomCode);
    if (writeKey) url.searchParams.set('key', writeKey);
    window.history.replaceState({}, '', url.toString());
  }, [viewMode, roomCode, writeKey]);

  // Screen Wake Lock so bedside display tablets/projectors stay awake during live lectures
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock || viewMode === 'controller') return;
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        if (document.visibilityState === 'visible' && !cancelled) {
          sentinel = await nav.wakeLock!.request('screen');
        }
      } catch {
        // Wake Lock unsupported or denied by browser power policy
      }
    };
    void acquire();
    const onVis = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void sentinel?.release().catch(() => {});
    };
  }, [viewMode]);

  // Reactively honor Remote Screen Push (12-Lead / Ventilator / ABG Labs / Trends) on Monitor & Studio screens
  useEffect(() => {
    if (viewMode === 'controller') return;
    const ov = session.state.remoteOverlay || 'none';
    setShow12Lead(ov === '12lead');
    setShowVent(ov === 'ventilator' && viewMode !== 'ventilator');
    setShowLabs(ov === 'labs');
  }, [session.state.remoteOverlay, viewMode]);

  useEffect(() => {
    if (viewMode === 'controller') return;
    setShowTrends(Boolean(session.state.remoteTrendsOpen));
  }, [session.state.remoteTrendsOpen, viewMode]);

  const handleCloseOverlayModal = useCallback(
    (which: '12lead' | 'ventilator' | 'labs') => {
      if (which === '12lead') setShow12Lead(false);
      if (which === 'ventilator') setShowVent(false);
      if (which === 'labs') setShowLabs(false);
      if (session.state.remoteOverlay === which) {
        session.applyPatch({ remoteOverlay: 'none' }, 0);
      }
    },
    [session]
  );

  const handleToggleTrends = useCallback(() => {
    const next = !showTrends;
    setShowTrends(next);
    session.applyPatch({ remoteTrendsOpen: next }, 0);
  }, [session, showTrends]);

  const handleChangeRoomCode = useCallback((raw: string) => {
    const clean = raw
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8);
    if (clean) setRoomCode(clean);
  }, []);

  const handleToggleCpr = useCallback(() => {
    const next = !session.stateRef.current.cprActive;
    session.applyPatch({ cprActive: next }, 0, next ? 'CPR Started (110 BPM)' : 'CPR Paused', 'cpr');
  }, [session]);

  const handleNibpMeasure = useCallback(() => {
    const cur = session.stateRef.current;
    session.sync.broadcastAction('nibp');
    session.appendLog('vitals', `NIBP Cycle: ${Math.round(cur.sbp)}/${Math.round(cur.dbp)} mmHg`);
  }, [session]);

  const handleOpenQuiz = useCallback(() => {
    // Isolate Monitor view during Blind OSCE so ControllerView never reveals the hidden rhythm name
    if (viewMode === 'studio' || viewMode === 'controller') {
      preQuizViewModeRef.current = viewMode;
      setViewMode('monitor');
    } else {
      preQuizViewModeRef.current = null;
    }
    session.applyPatch({ hideRhythmBanner: true });
    setShowQuiz(true);
  }, [session, viewMode]);

  const handleExitQuiz = useCallback(() => {
    setShowQuiz(false);
    session.applyPatch({ hideRhythmBanner: false });
    if (preQuizViewModeRef.current) {
      setViewMode(preQuizViewModeRef.current);
      preQuizViewModeRef.current = null;
    }
  }, [session]);

  const handleUpdateDefib = useCallback(
    (p: Partial<typeof session.state.defib>, msg?: string) => {
      session.applyPatch({ defib: p }, 0, msg);
    },
    [session]
  );

  const handleChangeDisplayMode = useCallback(
    (displayMode: typeof session.state.morphology.displayMode) => {
      session.applyPatch({ morphology: { displayMode } }, 0, `ECG Leads → ${displayMode}`);
    },
    [session]
  );

  // Global Clinical Keyboard Shortcuts (safely ignored inside inputs or open modal dialogs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('dialog[open]')) return;

      const key = e.key;
      if (key === '?') {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }
      if (key === ' ') {
        // Don't hijack Space when a button or control has keyboard focus
        if (target && (target.tagName === 'BUTTON' || target.tagName === 'A' || target.getAttribute('role') === 'tab')) {
          return;
        }
        e.preventDefault();
        handleToggleCpr();
        return;
      }

      const lower = key.toLowerCase();
      if (lower === 'm') {
        e.preventDefault();
        session.applyPatch({ alarmsMuted: !session.stateRef.current.alarmsMuted });
      } else if (lower === 'a') {
        e.preventDefault();
        session.toggleAudio();
      } else if (lower === 'c') {
        e.preventDefault();
        session.chargeDefib();
      } else if (lower === 'x') {
        e.preventDefault();
        session.disarmDefib();
      } else if (lower === 'n') {
        e.preventDefault();
        handleNibpMeasure();
      } else if (lower === 't') {
        e.preventDefault();
        handleToggleTrends();
      } else if (lower === 'b') {
        e.preventDefault();
        if (showQuiz) handleExitQuiz();
        else handleOpenQuiz();
      } else if (key === '1') {
        setViewMode('studio');
      } else if (key === '2') {
        setViewMode('monitor');
      } else if (key === '3') {
        setViewMode('ventilator');
      } else if (key === '4') {
        setViewMode('dual_icu');
      } else if (key === '5') {
        setViewMode('controller');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleExitQuiz, handleNibpMeasure, handleOpenQuiz, handleToggleCpr, handleToggleTrends, session, showQuiz]);

  return (
    <div className="flex h-dvh w-dvw flex-col overflow-hidden bg-[var(--vp-ground)] text-[var(--vp-text)]">
      {/* Authentic 5-Color Al Nas Hospital Mosaic Spectrum Hairline */}
      <div className="grid h-[3px] w-full shrink-0 grid-cols-10" aria-hidden="true">
        <span className="col-span-2 bg-[#E91C2D]" />
        <span className="col-span-2 bg-[#FA9E00]" />
        <span className="col-span-2 bg-[#8DC63F]" />
        <span className="col-span-2 bg-[#008FC1]" />
        <span className="col-span-2 bg-[#582D83]" />
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* DATA-TERMINAL ICON RAIL (64px Scroll-Safe Desktop / 5-Item Bottom Bar Mobile) */}
        <AppRail
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          scheme={scheme}
          onToggleScheme={toggleColorScheme}
          audioOn={session.audioOn}
          onToggleAudio={session.toggleAudio}
          showTrends={showTrends}
          onToggleTrends={handleToggleTrends}
          ventEnabled={session.state.vent.enabled}
          onOpen12Lead={() => setShow12Lead(true)}
          onOpenVent={() => setShowVent(true)}
          onOpenLabs={() => setShowLabs(true)}
          onOpenCodeLog={() => setShowCodeLog(true)}
          onOpenQuiz={handleOpenQuiz}
          onOpenSyncPair={() => setShowSyncPair(true)}
          onOpenAudioMixer={() => setShowAudioMixer(true)}
          onOpenShortcuts={() => setShowShortcuts(true)}
          syncConnected={session.sync.status === 'connected'}
        />

        {/* MAIN CONTENT COLUMN */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* INSTITUTIONAL AL NAS HOSPITAL STATION HEADER */}
          <header className="flex min-h-[54px] shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--vp-border)] bg-[var(--vp-surface)] px-3 py-1.5 sm:px-4">
            {/* LEFT ZONE: Official Al Nas 6-Tile Logo Lockup + Patient Profile Selector */}
            <div className="flex min-w-0 items-center gap-3.5">
              <AlNasLogoLockup compact={true} hideEmblemOnDesktop />

              <span className="hidden h-7 w-px bg-[var(--vp-border)] lg:inline-block" aria-hidden="true" />

              {/* Patient Age Profile Switcher (Adult ICU / Pediatric 6y / Infant PICU 4m) */}
              <div
                className="hidden items-center gap-1 lg:flex"
                role="group"
                aria-label="Patient age profile"
              >
                {(['adult', 'pediatric', 'infant'] as PatientProfileId[]).map((pid) => {
                  const p = PATIENT_PROFILES[pid];
                  const active = session.state.profile === pid;
                  const isPicu = pid !== 'adult';
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => session.selectProfile(pid)}
                      aria-pressed={active}
                      className={`flex min-h-[36px] cursor-pointer items-center gap-1.5 border-b-2 px-3 text-[13px] font-bold transition ${
                        active
                          ? isPicu
                            ? 'border-[var(--alnas-purple)] bg-[var(--vp-picu-bg)] text-[var(--alnas-purple)]'
                            : 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                          : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                      }`}
                    >
                      {pid === 'adult' ? <User className="h-4 w-4" /> : <Baby className="h-4 w-4" />}
                      <span>{p.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RIGHT ZONE: Day/Night Toggle + Audio + Audio Mixer + Live Room QR Sync */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={toggleColorScheme}
                aria-label={scheme === 'dark' ? 'Switch to Morning Day Mode' : 'Switch to Night ICU Mode'}
                className="flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-[13px] font-semibold text-[var(--vp-text)] transition hover:border-[var(--alnas-cyan)] sm:px-3"
              >
                {scheme === 'dark' ? (
                  <>
                    <Sun className="h-4 w-4 text-[var(--alnas-warm)]" />
                    <span className="hidden sm:inline">Day Mode</span>
                  </>
                ) : (
                  <>
                    <Moon className="h-4 w-4 text-[var(--alnas-purple)]" />
                    <span className="hidden sm:inline">Night ICU</span>
                  </>
                )}
              </button>

              <div className="flex items-center overflow-hidden rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)]">
                <button
                  type="button"
                  onClick={session.toggleAudio}
                  aria-label={session.audioOn ? 'Mute monitor audio' : 'Enable monitor audio'}
                  className={`flex min-h-[38px] cursor-pointer items-center gap-1.5 px-2.5 text-[13px] font-semibold transition sm:px-3 ${
                    session.audioOn
                      ? 'bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
                      : 'text-[var(--vp-text)] hover:bg-[var(--vp-surface)]'
                  }`}
                >
                  {session.audioOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                  <span className="hidden sm:inline">{session.audioOn ? 'Sound On' : 'Enable Audio'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAudioMixer(true)}
                  aria-label="Open Clinical Audio Mixer"
                  title="Audio Mixer — Mute HR Beep, CPR, Alarms & Dräger independently"
                  className="flex min-h-[38px] min-w-[36px] cursor-pointer items-center justify-center gap-1 border-l border-[var(--vp-border)] px-2 text-[12.5px] font-semibold text-[var(--vp-muted)] transition hover:bg-[var(--vp-surface)] hover:text-[var(--alnas-cyan-strong)]"
                >
                  <Sliders className="h-4 w-4" />
                  <span className="hidden md:inline">Mixer</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowSyncPair(true)}
                aria-label={`Pair devices in room ${session.sync.roster.roomCode}`}
                className="flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--alnas-cyan)]/55 bg-[var(--vp-active-bg)] px-2.5 text-[13px] font-bold text-[var(--alnas-cyan-strong)] transition hover:border-[var(--alnas-cyan)] sm:px-3"
              >
                <QrCode className="h-4 w-4" />
                <span className="hidden md:inline">Pair ·</span>
                <span className="vp-num">{session.sync.roster.roomCode}</span>
                {session.sync.roster.total > 1 && (
                  <span className="vp-num rounded bg-[var(--vp-surface)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--alnas-emerald)]">
                    {session.sync.roster.total}
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    session.sync.status === 'connected' ? 'bg-[var(--alnas-emerald)]' : 'bg-[var(--alnas-warm)]'
                  }`}
                />
              </button>
            </div>
          </header>

          {/* MOBILE / TABLET PROFILE & CLINICAL TOOLS BAR (< lg) */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--vp-border)] bg-[var(--vp-surface-alt)] px-3 py-1 lg:hidden">
            <div
              className="flex flex-1 items-center gap-1"
              role="group"
              aria-label="Patient age profile mobile selector"
            >
              {(['adult', 'pediatric', 'infant'] as PatientProfileId[]).map((pid) => {
                const p = PATIENT_PROFILES[pid];
                const active = session.state.profile === pid;
                const isPicu = pid !== 'adult';
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => session.selectProfile(pid)}
                    aria-pressed={active}
                    className={`flex min-h-[38px] flex-1 cursor-pointer items-center justify-center gap-1 border-b-2 text-[13px] font-bold transition ${
                      active
                        ? isPicu
                          ? 'border-[var(--alnas-purple)] text-[var(--alnas-purple)]'
                          : 'border-[var(--alnas-cyan)] text-[var(--alnas-cyan-strong)]'
                        : 'border-transparent text-[var(--vp-muted)]'
                    }`}
                  >
                    {pid === 'adult' ? <User className="h-4 w-4 shrink-0" /> : <Baby className="h-4 w-4 shrink-0" />}
                    <span className="sm:hidden">
                      {pid === 'adult' ? 'Adult' : pid === 'pediatric' ? 'Child' : 'Infant'}
                    </span>
                    <span className="hidden truncate sm:inline">{p.labelEn}</span>
                  </button>
                );
              })}
            </div>

            {/* Mobile-only clean unboxed quick clinical module launchers */}
            <div className="flex shrink-0 items-center border-l border-[var(--vp-border)] pl-1 md:hidden">
              <button
                type="button"
                onClick={() => setShow12Lead(true)}
                aria-label="12-Lead ECG"
                title="12-Lead ECG"
                className="flex min-h-[38px] min-w-[32px] cursor-pointer items-center justify-center rounded text-[var(--vp-text)] transition hover:text-[var(--alnas-cyan-strong)]"
              >
                <FileSpreadsheet className="h-[17px] w-[17px]" />
              </button>
              <button
                type="button"
                onClick={() => setShowVent(true)}
                aria-label="ICU Ventilator"
                title="ICU Ventilator"
                className="flex min-h-[38px] min-w-[32px] cursor-pointer items-center justify-center rounded text-[var(--vp-text)] transition hover:text-[var(--alnas-cyan-strong)]"
              >
                <Wind className="h-[17px] w-[17px]" />
              </button>
              <button
                type="button"
                onClick={() => setShowLabs(true)}
                aria-label="ABG & Stethoscope"
                title="ABG & Stethoscope"
                className="flex min-h-[38px] min-w-[32px] cursor-pointer items-center justify-center rounded text-[var(--vp-text)] transition hover:text-[var(--alnas-cyan-strong)]"
              >
                <FlaskConical className="h-[17px] w-[17px]" />
              </button>
              <button
                type="button"
                onClick={handleToggleTrends}
                aria-label="Vital Trends"
                aria-pressed={showTrends}
                title="Vital Trends"
                className={`flex min-h-[38px] min-w-[32px] cursor-pointer items-center justify-center rounded transition ${
                  showTrends ? 'text-[var(--alnas-cyan-strong)]' : 'text-[var(--vp-text)] hover:text-[var(--alnas-cyan-strong)]'
                }`}
              >
                <TrendingUp className="h-[17px] w-[17px]" />
              </button>
              <button
                type="button"
                onClick={() => setShowCodeLog(true)}
                aria-label="CodeTrack Log"
                title="CodeTrack Log"
                className="flex min-h-[38px] min-w-[32px] cursor-pointer items-center justify-center rounded text-[var(--vp-text)] transition hover:text-[var(--alnas-cyan-strong)]"
              >
                <ClipboardList className="h-[17px] w-[17px]" />
              </button>
              <button
                type="button"
                onClick={handleOpenQuiz}
                aria-label="Blind OSCE Quiz"
                title="Blind OSCE Quiz"
                className="flex min-h-[38px] min-w-[32px] cursor-pointer items-center justify-center rounded text-[var(--vp-text)] transition hover:text-[var(--alnas-cyan-strong)]"
              >
                <GraduationCap className="h-[17px] w-[17px]" />
              </button>
            </div>
          </div>

          {/* MAIN CLINICAL WORKSPACE */}
          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-3 pb-[72px] md:pb-3 xl:overflow-hidden">
            {viewMode === 'studio' && (
              <div className="grid grid-cols-1 gap-3 xl:h-full xl:min-h-0 xl:grid-cols-12">
                <div className="xl:col-span-7 xl:min-h-0 2xl:col-span-8">
                  <MonitorView
                    state={session.state}
                    stateRef={session.stateRef}
                    shockSignalRef={session.shockSignalRef}
                    alarms={session.alarms}
                    trends={session.trends}
                    showTrends={showTrends}
                    onToggleTrends={handleToggleTrends}
                    onToggleMuteAlarms={() => session.applyPatch({ alarmsMuted: !session.state.alarmsMuted })}
                    qrsBeepMuted={!session.audioMixer.qrsBeep}
                    autoMuteQrsDuringCpr={session.audioMixer.autoMuteQrsDuringCpr}
                    onToggleQrsBeep={() => session.updateAudioMixer({ qrsBeep: !session.audioMixer.qrsBeep })}
                    onUpdateDefib={handleUpdateDefib}
                    onCharge={session.chargeDefib}
                    onDisarm={session.disarmDefib}
                    onDeliverShock={session.deliverShock}
                    onApplyMagnet={session.applyMagnet}
                    onToggleCpr={handleToggleCpr}
                    cprStartedAt={session.cprStartedAt}
                    onNibpMeasure={handleNibpMeasure}
                    onChangeDisplayMode={handleChangeDisplayMode}
                    onDismissCue={() => session.applyPatch({ remoteCue: '' }, 0)}
                    transitionCountdownSec={session.transitionCountdownSec}
                  />
                </div>

                <div className="xl:col-span-5 xl:min-h-0 2xl:col-span-4">
                  <ControllerView
                    state={session.state}
                    stateRef={session.stateRef}
                    shockSignalRef={session.shockSignalRef}
                    isStandaloneRemote={false}
                    onPatch={session.applyPatch}
                    onSelectRhythm={session.selectRhythm}
                    onGiveDrug={session.giveDrug}
                    onApplyScenario={session.applyScenario}
                    onResetDefault={session.resetDefault}
                    onUpdateDefib={handleUpdateDefib}
                    onCharge={session.chargeDefib}
                    onDisarm={session.disarmDefib}
                    onDeliverShock={session.deliverShock}
                    onApplyMagnet={session.applyMagnet}
                    onToggleCpr={handleToggleCpr}
                    onNibpMeasure={handleNibpMeasure}
                    onUpdateVent={session.updateVent}
                    onTriggerManeuver={session.triggerVentManeuver}
                    onPauseVentAudio={session.pauseVentAudio}
                    onApplyCoupledCase={session.applyCoupledCase}
                    onApplyCoupledRescue={session.applyCoupledRescue}
                    activeManeuver={session.activeManeuver}
                    isDarkTheme={scheme === 'dark'}
                    syncStatus={session.sync.status}
                    connectedDevices={session.sync.roster.total}
                    lastToast={session.lastToast}
                  />
                </div>
              </div>
            )}

            {viewMode === 'monitor' && (
              <div className="h-full min-h-[480px]">
                <MonitorView
                  state={session.state}
                  stateRef={session.stateRef}
                  shockSignalRef={session.shockSignalRef}
                  alarms={session.alarms}
                  trends={session.trends}
                  showTrends={showTrends}
                  onToggleTrends={handleToggleTrends}
                  onToggleMuteAlarms={() => session.applyPatch({ alarmsMuted: !session.state.alarmsMuted })}
                  qrsBeepMuted={!session.audioMixer.qrsBeep}
                  autoMuteQrsDuringCpr={session.audioMixer.autoMuteQrsDuringCpr}
                  onToggleQrsBeep={() => session.updateAudioMixer({ qrsBeep: !session.audioMixer.qrsBeep })}
                  onUpdateDefib={handleUpdateDefib}
                  onCharge={session.chargeDefib}
                  onDisarm={session.disarmDefib}
                  onDeliverShock={session.deliverShock}
                  onApplyMagnet={session.applyMagnet}
                  onToggleCpr={handleToggleCpr}
                  cprStartedAt={session.cprStartedAt}
                  onNibpMeasure={handleNibpMeasure}
                  onChangeDisplayMode={handleChangeDisplayMode}
                  onDismissCue={() => session.applyPatch({ remoteCue: '' }, 0)}
                  transitionCountdownSec={session.transitionCountdownSec}
                />
              </div>
            )}

            {viewMode === 'ventilator' && (
              <div className="h-full min-h-[500px]">
                <Suspense fallback={<WorkspaceFallback />}>
                  <DragerVentView
                    state={session.state}
                    tel={session.ventTelemetry}
                    activeManeuver={session.activeManeuver}
                    maneuverRemainingSec={session.maneuverRemainingSec}
                    ventAudioPausedSec={session.ventAudioPausedSec}
                    isDarkTheme={scheme === 'dark'}
                    audioActive={session.audioOn}
                    onUpdateVent={session.updateVent}
                    onTriggerManeuver={session.triggerVentManeuver}
                    onPauseAudio={session.pauseVentAudio}
                  />
                </Suspense>
              </div>
            )}

            {viewMode === 'dual_icu' && (
              <div className="h-full min-h-[520px]">
                <Suspense fallback={<WorkspaceFallback />}>
                  <DualCardiopulmView
                    state={session.state}
                    stateRef={session.stateRef}
                    shockSignalRef={session.shockSignalRef}
                    alarms={session.alarms}
                    trends={session.trends}
                    showTrends={showTrends}
                    ventTelemetry={session.ventTelemetry}
                    activeManeuver={session.activeManeuver}
                    maneuverRemainingSec={session.maneuverRemainingSec}
                    ventAudioPausedSec={session.ventAudioPausedSec}
                    isDarkTheme={scheme === 'dark'}
                    audioActive={session.audioOn}
                    transitionCountdownSec={session.transitionCountdownSec}
                    onToggleTrends={handleToggleTrends}
                    onToggleMuteAlarms={() => session.applyPatch({ alarmsMuted: !session.state.alarmsMuted })}
                    qrsBeepMuted={!session.audioMixer.qrsBeep}
                    autoMuteQrsDuringCpr={session.audioMixer.autoMuteQrsDuringCpr}
                    onToggleQrsBeep={() => session.updateAudioMixer({ qrsBeep: !session.audioMixer.qrsBeep })}
                    onUpdateDefib={handleUpdateDefib}
                    onCharge={session.chargeDefib}
                    onDisarm={session.disarmDefib}
                    onDeliverShock={session.deliverShock}
                    onApplyMagnet={session.applyMagnet}
                    onToggleCpr={handleToggleCpr}
                    cprStartedAt={session.cprStartedAt}
                    onNibpMeasure={handleNibpMeasure}
                    onChangeDisplayMode={handleChangeDisplayMode}
                    onDismissCue={() => session.applyPatch({ remoteCue: '' }, 0)}
                    onUpdateVent={session.updateVent}
                    onTriggerManeuver={session.triggerVentManeuver}
                    onPauseVentAudio={session.pauseVentAudio}
                    onApplyCoupledCase={session.applyCoupledCase}
                    onApplyCoupledRescue={session.applyCoupledRescue}
                    onResetAll={session.resetDefault}
                  />
                </Suspense>
              </div>
            )}

            {viewMode === 'controller' && (
              <div className="mx-auto h-full min-h-0 max-w-2xl">
                <ControllerView
                  state={session.state}
                  stateRef={session.stateRef}
                  shockSignalRef={session.shockSignalRef}
                  isStandaloneRemote
                  onPatch={session.applyPatch}
                  onSelectRhythm={session.selectRhythm}
                  onGiveDrug={session.giveDrug}
                  onApplyScenario={session.applyScenario}
                  onResetDefault={session.resetDefault}
                  onUpdateDefib={handleUpdateDefib}
                  onCharge={session.chargeDefib}
                  onDisarm={session.disarmDefib}
                  onDeliverShock={session.deliverShock}
                  onApplyMagnet={session.applyMagnet}
                  onToggleCpr={handleToggleCpr}
                  onNibpMeasure={handleNibpMeasure}
                  onUpdateVent={session.updateVent}
                  onTriggerManeuver={session.triggerVentManeuver}
                  onPauseVentAudio={session.pauseVentAudio}
                  onApplyCoupledCase={session.applyCoupledCase}
                  onApplyCoupledRescue={session.applyCoupledRescue}
                  activeManeuver={session.activeManeuver}
                  isDarkTheme={scheme === 'dark'}
                  syncStatus={session.sync.status}
                  connectedDevices={session.sync.roster.total}
                  lastToast={session.lastToast}
                />
              </div>
            )}
          </main>
        </div>
      </div>

      {/* LAZY-LOADED NATIVE <dialog> CLINICAL MODALS (Idle-prefetched after first paint for 0ms open) */}
      <Suspense fallback={null}>
        {(modalsPrefetched || show12Lead) && (
          <TwelveLeadModal
            open={show12Lead}
            state={session.state}
            onClose={() => handleCloseOverlayModal('12lead')}
            onChangeTerritory={(territory: StemiTerritory) =>
              session.applyPatch(
                {
                  morphology: {
                    stemiTerritory: territory,
                    stElevationMm: territory === 'none' ? 0 : Math.max(4.0, session.state.morphology.stElevationMm),
                  },
                },
                0,
                `12-Lead STEMI Territory → ${territory}`
              )
            }
          />
        )}

        {(modalsPrefetched || showVent) && (
          <VentilatorPanel
            open={showVent}
            vent={session.state.vent}
            profile={session.state.profile}
            weightKg={session.state.weightKg}
            etco2={session.state.etco2}
            isDarkTheme={scheme === 'dark'}
            audioActive={session.audioOn}
            onChangeVent={(vp) => session.updateVent(vp)}
            onExpandFullDrager={() => setViewMode('ventilator')}
            onClose={() => handleCloseOverlayModal('ventilator')}
          />
        )}

        {(modalsPrefetched || showLabs) && (
          <LabsAndAudioPanel
            open={showLabs}
            state={session.state}
            onPatch={session.applyPatch}
            onClose={() => handleCloseOverlayModal('labs')}
          />
        )}

        {(modalsPrefetched || showCodeLog) && (
          <CodeLogModal
            open={showCodeLog}
            entries={session.codeLog}
            onClear={session.clearCodeLog}
            onClose={() => setShowCodeLog(false)}
          />
        )}

        {(modalsPrefetched || showSyncPair) && (
          <SyncPairModal
            open={showSyncPair}
            roomCode={roomCode}
            onChangeRoomCode={handleChangeRoomCode}
            roster={session.sync.roster}
            syncStatus={session.sync.status}
            syncTransport={session.sync.transport}
            networkInfo={session.sync.networkInfo}
            buildPairUrl={session.sync.buildPairUrl}
            onClose={() => setShowSyncPair(false)}
          />
        )}

        {(modalsPrefetched || showAudioMixer) && (
          <AudioMixerModal
            open={showAudioMixer}
            audioOn={session.audioOn}
            mixer={session.audioMixer}
            onToggleMasterAudio={session.toggleAudio}
            onUpdateMixer={session.updateAudioMixer}
            onClose={() => setShowAudioMixer(false)}
          />
        )}

        {(modalsPrefetched || showShortcuts) && (
          <KeyboardShortcutsModal open={showShortcuts} onClose={() => setShowShortcuts(false)} />
        )}

        {showQuiz && (
          <QuizModePanel
            currentRhythm={session.state.rhythm}
            onStartBlindRhythm={(r) => {
              session.selectRhythm(r, false, 0);
              session.applyPatch({ hideRhythmBanner: true });
            }}
            onOpen12Lead={() => setShow12Lead(true)}
            onExitQuiz={handleExitQuiz}
          />
        )}
      </Suspense>
    </div>
  );
};

export default App;
