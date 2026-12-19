/**
 * Data-Terminal Clinical Icon Rail (64px Scroll-Safe Desktop -> 5-item Thumb Bar on Mobile < md).
 * Unified Wind icon for Dräger across desktop & mobile, Audio Mixer & Keyboard Shortcuts quick-launchers.
 */
import React from 'react';
import {
  ClipboardList,
  Columns2,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  GraduationCap,
  Keyboard,
  LayoutPanelLeft,
  Monitor,
  Moon,
  QrCode,
  SlidersHorizontal,
  Smartphone,
  Sun,
  TrendingUp,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import type { ViewMode } from '../types/monitor';
import type { ColorSchemeMode } from '../hooks/useColorScheme';
import { AlNasEmblem } from './AlNasEmblem';

interface AppRailProps {
  viewMode: ViewMode;
  onChangeViewMode: (m: ViewMode) => void;
  scheme: ColorSchemeMode;
  onToggleScheme: () => void;
  audioOn: boolean;
  onToggleAudio: () => void;
  showTrends: boolean;
  onToggleTrends: () => void;
  ventEnabled: boolean;
  onOpen12Lead: () => void;
  onOpenVent: () => void;
  onOpenLabs: () => void;
  onOpenCodeLog: () => void;
  onOpenQuiz: () => void;
  onOpenSyncPair: () => void;
  onOpenAudioMixer?: () => void;
  onOpenShortcuts?: () => void;
  beatPulsing?: boolean;
  syncConnected: boolean;
}

export const AppRail: React.FC<AppRailProps> = ({
  viewMode,
  onChangeViewMode,
  scheme,
  onToggleScheme,
  audioOn,
  onToggleAudio,
  showTrends,
  onToggleTrends,
  ventEnabled,
  onOpen12Lead,
  onOpenVent,
  onOpenLabs,
  onOpenCodeLog,
  onOpenQuiz,
  onOpenSyncPair,
  onOpenAudioMixer,
  onOpenShortcuts,
  beatPulsing = false,
  syncConnected,
}) => {
  const navModes: { id: ViewMode; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'studio', label: 'Studio Split', icon: LayoutPanelLeft },
    { id: 'monitor', label: 'Bedside Monitor', icon: Monitor },
    { id: 'ventilator', label: 'Dräger Ventilator', icon: Wind },
    { id: 'dual_icu', label: 'Dual ICU Station', icon: Columns2 },
    { id: 'controller', label: 'Instructor Remote', icon: Smartphone },
  ];

  const clinicalModules = [
    { id: '12lead', label: '12-Lead ECG', icon: FileSpreadsheet, onClick: onOpen12Lead, active: false },
    { id: 'vent', label: 'ICU Ventilator', icon: Gauge, onClick: onOpenVent, active: ventEnabled },
    { id: 'labs', label: 'ABG & Stethoscope', icon: FlaskConical, onClick: onOpenLabs, active: false },
    { id: 'trends', label: 'Vital Trends', icon: TrendingUp, onClick: onToggleTrends, active: showTrends },
    { id: 'log', label: 'CodeTrack Log', icon: ClipboardList, onClick: onOpenCodeLog, active: false },
    { id: 'quiz', label: 'Blind OSCE Quiz', icon: GraduationCap, onClick: onOpenQuiz, active: false },
  ];

  return (
    <>
      {/* DESKTOP 64px INSTITUTIONAL CLINICAL RAIL (scroll-safe on 768px laptops & 200% zoom) */}
      <aside
        aria-label="Primary clinical navigation"
        className="vp-print-hide hidden h-full w-[64px] shrink-0 flex-col items-center justify-between border-r border-[var(--vp-border)] bg-[var(--vp-surface-alt)] py-2 md:flex"
      >
        <div className="mb-1 flex shrink-0 flex-col items-center px-1">
          <AlNasEmblem size={30} pulsing={beatPulsing} />
        </div>

        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden py-1">
          <nav aria-label="Workspace layouts" className="flex w-full flex-col items-center gap-0.5">
            {navModes.map(({ id, label, icon: Icon }) => {
              const active = viewMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onChangeViewMode(id)}
                  className={`relative flex h-10 w-full shrink-0 cursor-pointer items-center justify-center transition ${
                    active
                      ? 'bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                      : 'text-[var(--vp-muted)] hover:bg-[var(--vp-hover)] hover:text-[var(--vp-text)]'
                  }`}
                >
                  {active && (
                    <span className="absolute inset-y-2 left-0 w-[3px] bg-[var(--alnas-cyan)]" aria-hidden="true" />
                  )}
                  <Icon className="h-[19px] w-[19px]" aria-hidden="true" />
                </button>
              );
            })}
          </nav>

          <div className="my-1 h-px w-7 shrink-0 bg-[var(--vp-border)]" aria-hidden="true" />

          <div className="flex w-full flex-col items-center gap-0.5">
            {clinicalModules.map(({ id, label, icon: Icon, onClick, active }) => (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={id === 'trends' ? active : undefined}
                onClick={onClick}
                className={`relative flex h-10 w-full shrink-0 cursor-pointer items-center justify-center transition ${
                  active
                    ? 'bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                    : 'text-[var(--vp-muted)] hover:bg-[var(--vp-hover)] hover:text-[var(--vp-text)]'
                }`}
              >
                {active && (
                  <span className="absolute inset-y-2 left-0 w-[3px] bg-[var(--alnas-cyan)]" aria-hidden="true" />
                )}
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>

        {/* Bottom Utility Cluster */}
        <div className="flex w-full shrink-0 flex-col items-center gap-0.5 border-t border-[var(--vp-border)] pt-1.5">
          {onOpenAudioMixer && (
            <button
              type="button"
              title="Audio Channel Mixer"
              aria-label="Audio Channel Mixer"
              onClick={onOpenAudioMixer}
              className="flex h-9 w-full cursor-pointer items-center justify-center text-[var(--vp-muted)] transition hover:bg-[var(--vp-hover)] hover:text-[var(--vp-text)]"
            >
              <SlidersHorizontal className="h-[17px] w-[17px]" aria-hidden="true" />
            </button>
          )}
          {onOpenShortcuts && (
            <button
              type="button"
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts"
              onClick={onOpenShortcuts}
              className="flex h-9 w-full cursor-pointer items-center justify-center text-[var(--vp-muted)] transition hover:bg-[var(--vp-hover)] hover:text-[var(--vp-text)]"
            >
              <Keyboard className="h-[17px] w-[17px]" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            title={scheme === 'dark' ? 'Switch to Day Mode' : 'Switch to Night ICU Mode'}
            aria-label={scheme === 'dark' ? 'Switch to Day Mode' : 'Switch to Night ICU Mode'}
            onClick={onToggleScheme}
            className="flex h-9 w-full cursor-pointer items-center justify-center text-[var(--vp-muted)] transition hover:bg-[var(--vp-hover)] hover:text-[var(--vp-text)]"
          >
            {scheme === 'dark' ? (
              <Sun className="h-[18px] w-[18px]" aria-hidden="true" />
            ) : (
              <Moon className="h-[18px] w-[18px]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            title="Wi-Fi QR Pairing"
            aria-label="Wi-Fi QR Pairing"
            onClick={onOpenSyncPair}
            className="relative flex h-9 w-full cursor-pointer items-center justify-center text-[var(--alnas-cyan-strong)] transition hover:bg-[var(--vp-hover)]"
          >
            <QrCode className="h-[18px] w-[18px]" aria-hidden="true" />
            <span
              className={`absolute top-2 right-3.5 h-2 w-2 rounded-full ${
                syncConnected ? 'bg-[var(--alnas-emerald)]' : 'bg-[var(--alnas-warm)]'
              }`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            title={audioOn ? 'Mute Monitor Audio' : 'Enable Monitor Audio'}
            aria-label={audioOn ? 'Mute Monitor Audio' : 'Enable Monitor Audio'}
            onClick={onToggleAudio}
            className={`flex h-9 w-full cursor-pointer items-center justify-center transition hover:bg-[var(--vp-hover)] ${
              audioOn ? 'text-[var(--vp-ecg)]' : 'text-[var(--vp-muted)]'
            }`}
          >
            {audioOn ? (
              <Volume2 className="h-[18px] w-[18px]" aria-hidden="true" />
            ) : (
              <VolumeX className="h-[18px] w-[18px]" aria-hidden="true" />
            )}
          </button>
        </div>
      </aside>

      {/* MOBILE BOTTOM NAVIGATION BAR (< md — 5 clear thumb targets >= 54px) */}
      <nav
        aria-label="Mobile clinical navigation"
        className="vp-print-hide fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--vp-border)] bg-[var(--vp-surface)] px-2 md:hidden"
      >
        {[
          { id: 'monitor', label: 'Monitor', icon: Monitor, active: viewMode === 'monitor', onClick: () => onChangeViewMode('monitor') },
          { id: 'ventilator', label: 'Dräger', icon: Wind, active: viewMode === 'ventilator', onClick: () => onChangeViewMode('ventilator') },
          { id: 'dual_icu', label: 'Dual', icon: Columns2, active: viewMode === 'dual_icu', onClick: () => onChangeViewMode('dual_icu') },
          { id: 'controller', label: 'Remote', icon: Smartphone, active: viewMode === 'controller', onClick: () => onChangeViewMode('controller') },
          { id: 'pair', label: 'QR Sync', icon: QrCode, active: false, onClick: onOpenSyncPair },
        ].map(({ id, label, icon: Icon, active, onClick }) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            aria-current={active ? 'page' : undefined}
            className={`relative flex min-h-[56px] cursor-pointer flex-col items-center justify-center gap-1 px-1 text-[12px] font-semibold transition ${
              active ? 'text-[var(--alnas-cyan-strong)]' : 'text-[var(--vp-muted)]'
            }`}
          >
            {active && <span className="absolute inset-x-3 top-0 h-[2.5px] bg-[var(--alnas-cyan)]" aria-hidden="true" />}
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>
    </>
  );
};
