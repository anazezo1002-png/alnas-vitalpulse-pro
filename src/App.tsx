/**
 * Al Nas VitalPulse Pro — Clean 3-Zone English-Only Application Shell with Morning Day & Night ICU Modes.
 * Top Station Bar: [Al Nas Brand + Patient Profile] | [Workspace Switcher] | [Day/Night + Audio + QR Sync]
 */
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Baby,
  ClipboardList,
  FlaskConical,
  GraduationCap,
  Moon,
  QrCode,
  Sun,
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
import { AlNasEmblem } from './components/AlNasEmblem';
import { AppRail } from './components/AppRail';

const MonitorView = lazy(() => import('./components/MonitorView').then((m) => ({ default: m.MonitorView })));
const ControllerView = lazy(() => import('./components/ControllerView').then((m) => ({ default: m.ControllerView })));
const TwelveLeadModal = lazy(() => import('./components/TwelveLeadModal').then((m) => ({ default: m.TwelveLeadModal })));
const VentilatorPanel = lazy(() => import('./components/VentilatorPanel').then((m) => ({ default: m.VentilatorPanel })));
const LabsAndAudioPanel = lazy(() => import('./components/LabsAndAudioPanel').then((m) => ({ default: m.LabsAndAudioPanel })));
const CodeLogModal = lazy(() => import('./components/CodeLogModal').then((m) => ({ default: m.CodeLogModal })));
const QuizModePanel = lazy(() => import('./components/QuizModePanel').then((m) => ({ default: m.QuizModePanel })));
const SyncPairModal = lazy(() => import('./components/SyncPairModal').then((m) => ({ default: m.SyncPairModal })));

function getInitialParams(): { mode: ViewMode; room: string } {
  if (typeof window === 'undefined') return { mode: 'studio', room: 'ALNAS' };
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get('mode');
  const mode: ViewMode =
    rawMode === 'monitor' || rawMode === 'controller' || rawMode === 'studio'
      ? rawMode
      : 'studio';
  const room = (params.get('room') || generateRoomCode())
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return { mode, room: room || 'ALNAS' };
}

export const App: React.FC = () => {
  const initial = useRef(getInitialParams());
  const [viewMode, setViewMode] = useState<ViewMode>(initial.current.mode);
  const [roomCode, setRoomCode] = useState<string>(initial.current.room);
  const [beatPulsing, setBeatPulsing] = useState(false);

  const { scheme, toggleColorScheme } = useColorScheme();
  const session = useClinicalSession(roomCode, viewMode);

  // Clinical drawers & native <dialog> modals
  const [showTrends, setShowTrends] = useState(false);
  const [show12Lead, setShow12Lead] = useState(false);
  const [showVent, setShowVent] = useState(false);
  const [showLabs, setShowLabs] = useState(false);
  const [showCodeLog, setShowCodeLog] = useState(false);
  const [showQuiz, setShowQuiz] = useState(false);
  const [showSyncPair, setShowSyncPair] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('mode', viewMode);
    url.searchParams.set('room', roomCode);
    window.history.replaceState({}, '', url.toString());
  }, [viewMode, roomCode]);

  // Pre-warm SyncPairModal on Monitor/Studio screens after initial paint so clicking QR is instant (<10ms)
  useEffect(() => {
    if (viewMode === 'controller') return;
    const t = window.setTimeout(() => {
      void import('./components/SyncPairModal');
    }, 800);
    return () => window.clearTimeout(t);
  }, [viewMode]);

  // Reactively honor Remote Screen Push (12-Lead / Ventilator / ABG Labs / Trends) on Monitor & Studio screens
  useEffect(() => {
    if (viewMode === 'controller') return;
    const ov = session.state.remoteOverlay || 'none';
    setShow12Lead(ov === '12lead');
    setShowVent(ov === 'ventilator');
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
    const next = !session.state.cprActive;
    session.applyPatch({ cprActive: next }, 0, next ? 'CPR Started (110 BPM)' : 'CPR Paused', 'cpr');
  }, [session]);

  const handleNibpMeasure = useCallback(() => {
    session.sync.broadcastAction('nibp');
    session.appendLog('vitals', `NIBP Cycle: ${session.state.sbp}/${session.state.dbp} mmHg`);
  }, [session]);

  const handleBeatPulse = useCallback(() => {
    setBeatPulsing(true);
    window.setTimeout(() => setBeatPulsing(false), 120);
  }, []);

  return (
    <div className="flex h-dvh w-dvw flex-col overflow-hidden bg-[var(--vp-ground)] text-[var(--vp-text)]">
      {/* Flat 4-Segment Al Nas Institutional Spectrum Hairline */}
      <div className="grid h-[3px] w-full shrink-0 grid-cols-12" aria-hidden="true">
        <span className="col-span-5 bg-[#005a9c]" />
        <span className="col-span-3 bg-[#00a3e0]" />
        <span className="col-span-2 bg-[#16a34a]" />
        <span className="col-span-2 bg-[#e11d48]" />
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* DATA-TERMINAL ICON RAIL (58px Desktop / 5-Item Bottom Bar Mobile) */}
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
          onOpenQuiz={() => {
            session.applyPatch({ hideRhythmBanner: true });
            setShowQuiz(true);
          }}
          onOpenSyncPair={() => setShowSyncPair(true)}
          beatPulsing={beatPulsing}
          syncConnected={session.sync.status === 'connected'}
        />

        {/* MAIN CONTENT COLUMN */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* CLEAN 3-ZONE INSTITUTIONAL STATION HEADER */}
          <header className="flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--vp-border)] bg-[var(--vp-surface)] px-4 py-1.5">
            {/* LEFT ZONE: Brand Identity + Patient Profile Selector */}
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="md:hidden">
                  <AlNasEmblem size={28} pulsing={beatPulsing} />
                </span>
                <div className="min-w-0">
                  <h1 className="truncate text-sm font-bold tracking-tight text-[var(--vp-text)]">
                    Al Nas VitalPulse
                    <span className="ml-2 hidden text-xs font-medium text-[var(--vp-muted)] xl:inline">
                      Cardiac ICU &amp; PICU Simulator
                    </span>
                  </h1>
                </div>
              </div>

              <span className="hidden h-5 w-px bg-[var(--vp-border)] lg:inline-block" aria-hidden="true" />

              {/* Patient Age Profile Switcher (Adult / Pediatric / Infant PICU) */}
              <div
                className="hidden items-center gap-1 lg:flex"
                role="group"
                aria-label="Patient age profile"
              >
                {(['adult', 'pediatric', 'infant'] as PatientProfileId[]).map((pid) => {
                  const p = PATIENT_PROFILES[pid];
                  const active = session.state.profile === pid;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => session.selectProfile(pid)}
                      aria-pressed={active}
                      className={`flex min-h-[32px] cursor-pointer items-center gap-1.5 border-b-2 px-2.5 text-xs font-bold transition ${
                        active
                          ? 'border-[var(--alnas-cyan)] text-[var(--alnas-cyan-strong)]'
                          : 'border-transparent text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                      }`}
                    >
                      {pid === 'adult' ? (
                        <User className="h-3.5 w-3.5" />
                      ) : (
                        <Baby className="h-3.5 w-3.5 text-[var(--alnas-cyan)]" />
                      )}
                      <span>{p.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RIGHT ZONE: Day/Night Toggle + Audio + QR Sync */}
            <div className="flex shrink-0 items-center gap-1.5">
              {/* Morning Day Mode / Night ICU Mode Toggle */}
              <button
                type="button"
                onClick={toggleColorScheme}
                aria-label={scheme === 'dark' ? 'Switch to Morning Day Mode' : 'Switch to Night ICU Mode'}
                className="flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-xs font-semibold text-[var(--vp-text)] transition hover:border-[var(--alnas-cyan)]"
              >
                {scheme === 'dark' ? (
                  <>
                    <Sun className="h-3.5 w-3.5 text-[var(--alnas-warm)]" />
                    <span className="hidden sm:inline">Day Mode</span>
                  </>
                ) : (
                  <>
                    <Moon className="h-3.5 w-3.5 text-[#005a9c]" />
                    <span className="hidden sm:inline">Night ICU</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={session.toggleAudio}
                aria-label={session.audioOn ? 'Mute monitor audio' : 'Enable monitor audio'}
                className={`flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition ${
                  session.audioOn
                    ? 'border-[var(--alnas-emerald)]/60 bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
                    : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                {session.audioOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{session.audioOn ? 'Sound On' : 'Muted'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSyncPair(true)}
                className="flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--alnas-cyan)]/50 bg-[var(--vp-active-bg)] px-2.5 text-xs font-bold text-[var(--alnas-cyan-strong)] hover:border-[var(--alnas-cyan)]"
              >
                <QrCode className="h-3.5 w-3.5" />
                <span className="font-mono-num">{session.sync.roster.roomCode}</span>
                <span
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
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => session.selectProfile(pid)}
                    aria-pressed={active}
                    className={`flex min-h-[32px] flex-1 cursor-pointer items-center justify-center gap-1 border-b-2 text-xs font-bold transition ${
                      active
                        ? 'border-[var(--alnas-cyan)] text-[var(--alnas-cyan-strong)]'
                        : 'border-transparent text-[var(--vp-muted)]'
                    }`}
                  >
                    {pid === 'adult' ? <User className="h-3.5 w-3.5 shrink-0" /> : <Baby className="h-3.5 w-3.5 shrink-0" />}
                    <span className="sm:hidden">
                      {pid === 'adult' ? 'Adult' : pid === 'pediatric' ? 'Child' : 'Infant'}
                    </span>
                    <span className="hidden truncate sm:inline">{p.labelEn}</span>
                  </button>
                );
              })}
            </div>

            {/* Mobile-only quick clinical module launchers (Vent, ABG, Log, OSCE) */}
            <div className="flex shrink-0 items-center gap-1 border-l border-[var(--vp-border)] pl-1.5 md:hidden">
              <button
                type="button"
                onClick={() => setShowVent(true)}
                aria-label="ICU Ventilator"
                title="ICU Ventilator"
                className="flex min-h-[30px] min-w-[30px] cursor-pointer items-center justify-center rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]"
              >
                <Wind className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowLabs(true)}
                aria-label="ABG & Stethoscope"
                title="ABG & Stethoscope"
                className="flex min-h-[30px] min-w-[30px] cursor-pointer items-center justify-center rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]"
              >
                <FlaskConical className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowCodeLog(true)}
                aria-label="CodeTrack Log"
                title="CodeTrack Log"
                className="flex min-h-[30px] min-w-[30px] cursor-pointer items-center justify-center rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]"
              >
                <ClipboardList className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  session.applyPatch({ hideRhythmBanner: true });
                  setShowQuiz(true);
                }}
                aria-label="Blind OSCE Quiz"
                title="Blind OSCE Quiz"
                className="flex min-h-[30px] min-w-[30px] cursor-pointer items-center justify-center rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-text)]"
              >
                <GraduationCap className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* MAIN CLINICAL WORKSPACE */}
          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-3 pb-[72px] xl:overflow-hidden xl:pb-3">
            <Suspense
              fallback={
                <div className="flex h-full min-h-[240px] items-center justify-center text-xs font-semibold text-[var(--vp-muted)]">
                  Loading clinical workspace…
                </div>
              }
            >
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
                    onBeatPulse={handleBeatPulse}
                    onToggleMuteAlarms={() => session.applyPatch({ alarmsMuted: !session.state.alarmsMuted })}
                    onUpdateDefib={(p, msg) =>
                      session.applyPatch({ defib: { ...session.state.defib, ...p } }, 0, msg)
                    }
                    onCharge={session.chargeDefib}
                    onDeliverShock={session.deliverShock}
                    onToggleCpr={handleToggleCpr}
                    onNibpMeasure={handleNibpMeasure}
                    onChangeDisplayMode={(displayMode) =>
                      session.applyPatch(
                        { morphology: { ...session.state.morphology, displayMode } },
                        0,
                        `ECG Leads → ${displayMode}`
                      )
                    }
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
                    syncStatus={session.sync.status}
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
                  onBeatPulse={handleBeatPulse}
                  onToggleMuteAlarms={() => session.applyPatch({ alarmsMuted: !session.state.alarmsMuted })}
                  onUpdateDefib={(p, msg) =>
                    session.applyPatch({ defib: { ...session.state.defib, ...p } }, 0, msg)
                  }
                  onCharge={session.chargeDefib}
                  onDeliverShock={session.deliverShock}
                  onToggleCpr={handleToggleCpr}
                  onNibpMeasure={handleNibpMeasure}
                  onChangeDisplayMode={(displayMode) =>
                    session.applyPatch(
                      { morphology: { ...session.state.morphology, displayMode } },
                      0,
                      `ECG Leads → ${displayMode}`
                    )
                  }
                  onDismissCue={() => session.applyPatch({ remoteCue: '' }, 0)}
                  transitionCountdownSec={session.transitionCountdownSec}
                />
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
                  syncStatus={session.sync.status}
                  lastToast={session.lastToast}
                />
              </div>
            )}
            </Suspense>
          </main>
        </div>
      </div>

      {/* LAZY-LOADED NATIVE <dialog> CLINICAL MODALS (Zero bytes fetched until opened!) */}
      <Suspense fallback={null}>
        {show12Lead && (
          <TwelveLeadModal
            open={show12Lead}
            state={session.state}
            onClose={() => handleCloseOverlayModal('12lead')}
            onChangeTerritory={(territory: StemiTerritory) =>
              session.applyPatch(
                {
                  morphology: {
                    ...session.state.morphology,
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

        {showVent && (
          <VentilatorPanel
            open={showVent}
            vent={session.state.vent}
            onChangeVent={(vp) => session.applyPatch({ vent: { ...session.state.vent, ...vp } })}
            onClose={() => handleCloseOverlayModal('ventilator')}
          />
        )}

        {showLabs && (
          <LabsAndAudioPanel
            open={showLabs}
            state={session.state}
            onPatch={session.applyPatch}
            onClose={() => handleCloseOverlayModal('labs')}
          />
        )}

        {showCodeLog && (
          <CodeLogModal
            open={showCodeLog}
            entries={session.codeLog}
            onClear={session.clearCodeLog}
            onClose={() => setShowCodeLog(false)}
          />
        )}

        {showSyncPair && (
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

        {/* NON-MODAL BLIND OSCE QUIZ PANEL */}
        {showQuiz && (
          <QuizModePanel
            currentRhythm={session.state.rhythm}
            onStartBlindRhythm={(r) => {
              session.selectRhythm(r, false, 0);
              session.applyPatch({ hideRhythmBanner: true });
            }}
            onExitQuiz={() => {
              setShowQuiz(false);
              session.applyPatch({ hideRhythmBanner: false });
            }}
          />
        )}
      </Suspense>
    </div>
  );
};

export default App;
