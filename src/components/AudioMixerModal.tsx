/**
 * Independent Per-Channel Clinical Audio Mixer Dialog (Native <dialog> ClinicalDialog).
 * Lets instructors mute/unmute every sound source individually so HR Beep, CPR Metronome,
 * Cardiac Alarms, Defib/Pacer/NIBP, Dräger M.V. Pneumatic Breath, Dräger Alarms, Rotary Clicks,
 * and Stethoscope Auscultation NEVER clash during teaching or code drills.
 */
import React from 'react';
import {
  Activity,
  Bell,
  HeartPulse,
  Play,
  Sliders,
  Stethoscope,
  Volume2,
  VolumeX,
  Wind,
  Zap,
} from 'lucide-react';
import {
  clinicalAudio,
  DEFAULT_AUDIO_MIXER,
  type AudioMixerSettings,
} from '../engine/audioEngine';
import { dragerAudio } from '../engine/dragerAudioEngine';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface AudioMixerModalProps {
  open: boolean;
  audioOn: boolean;
  mixer: AudioMixerSettings;
  onToggleMasterAudio: () => void;
  onUpdateMixer: (patch: Partial<AudioMixerSettings>) => void;
  onClose: () => void;
}

interface ChannelRow {
  key: Exclude<keyof AudioMixerSettings, 'masterVolume' | 'autoMuteQrsDuringCpr'>;
  label: string;
  desc: string;
  group: 'cardiac' | 'drager';
  icon: React.FC<{ className?: string }>;
}

const CHANNEL_ROWS: ChannelRow[] = [
  {
    key: 'qrsBeep',
    label: 'HR / SpO₂ Pulse Beep',
    desc: 'SpO₂ pitch-modulated heartbeat tone on every R-peak',
    group: 'cardiac',
    icon: HeartPulse,
  },
  {
    key: 'cardiacAlarms',
    label: 'Cardiac Monitor Alarms',
    desc: 'IEC 60601-1-8 ascending cardiovascular High & Medium alarms',
    group: 'cardiac',
    icon: Bell,
  },
  {
    key: 'cprMetronome',
    label: 'CPR Metronome (110 BPM)',
    desc: 'Distinct percussive AHA chest compression cadence',
    group: 'cardiac',
    icon: Activity,
  },
  {
    key: 'defibAndNibp',
    label: 'Defib · Pacer · NIBP SFX',
    desc: 'Capacitor charge, Ready alert, shock relay, pacer tick & cuff',
    group: 'cardiac',
    icon: Zap,
  },
  {
    key: 'ventBreath',
    label: 'Dräger M.V. Pneumatic Breath',
    desc: 'Live inspiratory/expiratory valve flow, PC-HFO hum, leak & disconnect',
    group: 'drager',
    icon: Wind,
  },
  {
    key: 'ventAlarms',
    label: 'Dräger M.V. Alarms (IEC)',
    desc: '4-harmonic Dräger Evita/Babylog High, Medium & Low melodies',
    group: 'drager',
    icon: Bell,
  },
  {
    key: 'ventClicks',
    label: 'Dräger Rotary & UI Clicks',
    desc: 'Rotary wheel detent ticks & push-to-confirm chime',
    group: 'drager',
    icon: Sliders,
  },
  {
    key: 'auscultation',
    label: 'Stethoscope Auscultation',
    desc: 'Heart (S1/S2/S3/Murmur) & Lung (Vesicular/Wheeze/Crackle/Stridor)',
    group: 'drager',
    icon: Stethoscope,
  },
];

export const AudioMixerModal: React.FC<AudioMixerModalProps> = ({
  open,
  audioOn,
  mixer,
  onToggleMasterAudio,
  onUpdateMixer,
  onClose,
}) => {
  const ensureMasterOn = () => {
    if (!audioOn) onToggleMasterAudio();
  };

  const renderChannel = (row: ChannelRow) => {
    const Icon = row.icon;
    const isOn = mixer[row.key];
    return (
      <div
        key={row.key}
        className="flex items-center justify-between gap-3 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] px-3 py-2.5"
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <Icon
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              isOn ? 'text-[var(--alnas-cyan-strong)]' : 'text-[var(--vp-muted)]'
            }`}
          />
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-[var(--vp-text)]">{row.label}</div>
            <div className="text-[12px] text-[var(--vp-muted)]">{row.desc}</div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={isOn}
          aria-label={`Toggle ${row.label}`}
          onClick={() => onUpdateMixer({ [row.key]: !isOn })}
          className={`flex min-h-[34px] min-w-[72px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border px-2.5 text-[12px] font-extrabold transition ${
            isOn
              ? 'border-[var(--alnas-emerald)] bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
              : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
          }`}
        >
          {isOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          <span>{isOn ? 'ON' : 'MUTED'}</span>
        </button>
      </div>
    );
  };

  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="w-[min(780px,95dvw)]"
      icon={<Sliders className="h-5 w-5 text-[var(--alnas-cyan-strong)]" />}
      title="Clinical Audio Mixer — Independent Sound Channels"
      subtitle="Mute or isolate HR Beep, CPR Metronome, Cardiac Alarms, and Dräger Ventilator audio independently"
    >
      <div className="space-y-4 p-4">
        {/* MASTER BAR + VOLUME + QUICK PRESETS */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--vp-border)] bg-[var(--vp-surface-alt)] p-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggleMasterAudio}
              className={`flex min-h-[40px] cursor-pointer items-center gap-2 rounded-md border px-3.5 text-[13px] font-extrabold transition ${
                audioOn
                  ? 'border-[var(--alnas-emerald)] bg-[var(--vp-ok-bg)] text-[var(--alnas-emerald)]'
                  : 'border-[var(--alnas-heart)] bg-[var(--vp-danger-bg)] text-[var(--alnas-heart)]'
              }`}
            >
              {audioOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              <span>{audioOn ? 'Master Audio: ON' : 'Master Audio: MUTED'}</span>
            </button>
          </div>

          <label className="flex min-w-[200px] flex-1 items-center gap-2.5 text-[13px] font-bold text-[var(--vp-text)]">
            <span className="shrink-0">Volume</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              aria-label="Master audio volume"
              value={Math.round(mixer.masterVolume * 100)}
              onChange={(e) => onUpdateMixer({ masterVolume: Number(e.target.value) / 100 })}
              className="vp-slider flex-1"
            />
            <span className="vp-num w-10 text-right text-[var(--alnas-cyan-strong)]">
              {Math.round(mixer.masterVolume * 100)}%
            </span>
          </label>
        </div>

        {/* SMART ANTI-CLASH RULE: AUTO-MUTE HR BEEP DURING CPR */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--alnas-cyan)]/45 bg-[var(--vp-active-bg)] px-3.5 py-2.5">
          <div>
            <div className="text-[13px] font-extrabold text-[var(--vp-text)]">
              Auto-Mute HR Beep While CPR Is Running
            </div>
            <div className="text-[12px] text-[var(--vp-muted)]">
              Automatically silences the QRS heartbeat beep whenever the 110 BPM CPR metronome is active so the two rhythms never clash.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={mixer.autoMuteQrsDuringCpr}
            onClick={() => onUpdateMixer({ autoMuteQrsDuringCpr: !mixer.autoMuteQrsDuringCpr })}
            className={`min-h-[34px] shrink-0 cursor-pointer rounded-md border px-3 text-[12px] font-extrabold transition ${
              mixer.autoMuteQrsDuringCpr
                ? 'border-[var(--alnas-cyan)] bg-[#0074A8] text-white'
                : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)]'
            }`}
          >
            {mixer.autoMuteQrsDuringCpr ? 'AUTO-MUTE ON' : 'OFF'}
          </button>
        </div>

        {/* QUICK TEACHING PRESETS */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              ensureMasterOn();
              onUpdateMixer({ ...DEFAULT_AUDIO_MIXER, masterVolume: mixer.masterVolume });
            }}
            className="min-h-[32px] cursor-pointer rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            All Channels ON
          </button>
          <button
            type="button"
            onClick={() => {
              ensureMasterOn();
              onUpdateMixer({
                qrsBeep: false,
                cprMetronome: true,
                cardiacAlarms: true,
                defibAndNibp: true,
              });
            }}
            className="min-h-[32px] cursor-pointer rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            CPR Code Drill (HR Beep Muted)
          </button>
          <button
            type="button"
            onClick={() => {
              ensureMasterOn();
              onUpdateMixer({
                qrsBeep: false,
                cardiacAlarms: false,
                cprMetronome: false,
                ventBreath: true,
                ventAlarms: true,
                ventClicks: true,
              });
            }}
            className="min-h-[32px] cursor-pointer rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            Dräger M.V. Only
          </button>
          <button
            type="button"
            onClick={() => {
              ensureMasterOn();
              onUpdateMixer({
                cardiacAlarms: false,
                ventAlarms: false,
                qrsBeep: true,
                ventBreath: true,
              });
            }}
            className="min-h-[32px] cursor-pointer rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
          >
            Silence All Alarms (Keep Breath &amp; Pulse)
          </button>
        </div>

        {/* TWO-COLUMN INDEPENDENT CHANNELS */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <h3 className="text-[12.5px] font-extrabold text-[var(--alnas-cyan-strong)]">
              Cardiac Monitor &amp; Resuscitation
            </h3>
            {CHANNEL_ROWS.filter((r) => r.group === 'cardiac').map(renderChannel)}
          </div>
          <div className="space-y-2">
            <h3 className="text-[12.5px] font-extrabold text-[var(--alnas-cyan-strong)]">
              Dräger Ventilator &amp; Stethoscope
            </h3>
            {CHANNEL_ROWS.filter((r) => r.group === 'drager').map(renderChannel)}
          </div>
        </div>

        {/* 1-CLICK ACOUSTIC VERIFICATION TEST BAR */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--vp-border)] bg-[var(--vp-ground)] px-3 py-2.5">
          <span className="text-[12.5px] font-bold text-[var(--vp-muted)]">
            Quick Speaker Test:
          </span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                ensureMasterOn();
                clinicalAudio.playTestQrsBeep(99);
              }}
              className="flex min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              <Play className="h-3 w-3" aria-hidden="true" /> HR Beep
            </button>
            <button
              type="button"
              onClick={() => {
                ensureMasterOn();
                if (!mixer.defibAndNibp) onUpdateMixer({ defibAndNibp: true });
                clinicalAudio.activate();
                clinicalAudio.runWhenUnlocked(() => clinicalAudio.playDefibShock());
              }}
              className="flex min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              <Play className="h-3 w-3" aria-hidden="true" /> Shock SFX
            </button>
            <button
              type="button"
              onClick={() => {
                ensureMasterOn();
                dragerAudio.playTestConfirmChime();
              }}
              className="flex min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              <Play className="h-3 w-3" aria-hidden="true" /> Dräger Chime
            </button>
            <button
              type="button"
              onClick={() => {
                ensureMasterOn();
                if (!mixer.auscultation) onUpdateMixer({ auscultation: true });
                clinicalAudio.activate();
                clinicalAudio.playAuscultation('heart', 'normal', 'clear', 75, 14);
              }}
              className="flex min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              <Play className="h-3 w-3" aria-hidden="true" /> S1/S2 Heart
            </button>
          </div>
        </div>
      </div>
    </ClinicalDialog>
  );
};
