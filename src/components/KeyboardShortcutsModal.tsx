/**
 * Clinical Keyboard Shortcuts Reference Modal (Day & Night Adaptive).
 * Triggered via '?' key or the AppRail Keyboard button.
 */
import React from 'react';
import { Keyboard } from 'lucide-react';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: {
  title: string;
  items: { keyLabel: string; description: string }[];
}[] = [
  {
    title: 'Resuscitation & Audio',
    items: [
      { keyLabel: 'Space', description: 'Start / Pause CPR Metronome (110 BPM)' },
      { keyLabel: 'C', description: 'Charge Defibrillator' },
      { keyLabel: 'X', description: 'Disarm Charged Defibrillator' },
      { keyLabel: 'N', description: 'Trigger NIBP Cuff Cycle' },
      { keyLabel: 'A', description: 'Toggle Master Audio On / Muted' },
      { keyLabel: 'M', description: 'Silence / Resume Cardiac Monitor Alarms' },
    ],
  },
  {
    title: 'Workspaces & Teaching Tools',
    items: [
      { keyLabel: '1', description: 'Studio Split (Monitor + Instructor Remote)' },
      { keyLabel: '2', description: 'Bedside Telemetry Monitor' },
      { keyLabel: '3', description: 'Dräger Evita / Babylog Ventilator' },
      { keyLabel: '4', description: 'Dual Cardiopulmonary ICU Station' },
      { keyLabel: '5', description: 'Standalone Instructor Remote' },
      { keyLabel: 'T', description: 'Toggle 3-Minute Vital Trends Strip' },
      { keyLabel: 'B', description: 'Launch / Exit Blind OSCE Rhythm Quiz' },
      { keyLabel: '?', description: 'Open This Keyboard Shortcuts Guide' },
    ],
  },
];

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({ open, onClose }) => {
  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      title="Clinical Keyboard Shortcuts"
      subtitle="Active across bedside monitor & ventilator views (automatically paused while typing in inputs or dialogs)"
      icon={<Keyboard className="h-5 w-5 text-[var(--alnas-cyan)]" />}
      maxWidthClass="max-w-2xl"
    >
      <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
        {SHORTCUT_GROUPS.map((group) => (
          <div
            key={group.title}
            className="rounded-lg border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3"
          >
            <h3 className="mb-2.5 text-[13px] font-bold text-[var(--alnas-cyan-strong)]">
              {group.title}
            </h3>
            <ul className="space-y-2">
              {group.items.map((item) => (
                <li key={item.keyLabel} className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--vp-text)]">{item.description}</span>
                  <kbd className="vp-num shrink-0 rounded border border-[var(--vp-control-border)] bg-[var(--vp-surface)] px-2 py-0.5 text-[11px] font-bold text-[var(--vp-text)] shadow-xs">
                    {item.keyLabel}
                  </kbd>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </ClinicalDialog>
  );
};
