/**
 * TDD Unit Tests for Dräger IEC 60601-1-8 Ventilation Alarm Melodies & Unified Alarm Audio Arbiter.
 */
import { describe, expect, it } from 'vitest';
import {
  arbitrateAlarmAudio,
  getIecVentMelody,
  IEC_VENT_FREQS,
} from '../src/engine/dragerAudioEngine';
import { clinicalAudio, DEFAULT_AUDIO_MIXER, IEC_CARDIAC_FREQS } from '../src/engine/audioEngine';

describe('Dräger Acoustic Engine & IEC 60601-1-8 Alarm Arbiter', () => {
  it('defines exact IEC 60601-1-8 Annex F Ventilation melodies (High 5-note C-A-F-A-F, Medium 3-note C-A-F, Low E-C)', () => {
    const high = getIecVentMelody('high');
    expect(high.map((n) => n.f)).toEqual([
      IEC_VENT_FREQS.C5,
      IEC_VENT_FREQS.A4,
      IEC_VENT_FREQS.F4,
      IEC_VENT_FREQS.A4,
      IEC_VENT_FREQS.F4,
    ]);

    const med = getIecVentMelody('medium');
    expect(med.map((n) => n.f)).toEqual([
      IEC_VENT_FREQS.C5,
      IEC_VENT_FREQS.A4,
      IEC_VENT_FREQS.F4,
    ]);

    const low = getIecVentMelody('low');
    expect(low.map((n) => n.f)).toEqual([IEC_VENT_FREQS.E4, IEC_VENT_FREQS.C4]);
  });

  it('mutes all alarms on mobile controller & mutes cardiac alarms inside standalone Dräger ventilator mode', () => {
    expect(
      arbitrateAlarmAudio({
        viewMode: 'controller',
        cardiacSeverity: 'high',
        ventSeverity: 'high',
        cardiacMuted: false,
        ventAudioPaused: false,
        ventEnabled: true,
      })
    ).toEqual({ playCardiac: 'none', playVent: 'none' });

    expect(
      arbitrateAlarmAudio({
        viewMode: 'ventilator',
        cardiacSeverity: 'high',
        ventSeverity: 'medium',
        cardiacMuted: false,
        ventAudioPaused: false,
        ventEnabled: true,
      })
    ).toEqual({ playCardiac: 'none', playVent: 'medium' });

    // Respects Dräger 2:00 Audio Paused button
    expect(
      arbitrateAlarmAudio({
        viewMode: 'ventilator',
        cardiacSeverity: 'high',
        ventSeverity: 'high',
        cardiacMuted: false,
        ventAudioPaused: true,
        ventEnabled: true,
      })
    ).toEqual({ playCardiac: 'none', playVent: 'none' });
  });

  it('arbitrates Dual ICU Station cleanly so cardiac & ventilator alarms never collide simultaneously', () => {
    // Vent HIGH beats Cardiac MEDIUM
    const ventWins = arbitrateAlarmAudio({
      viewMode: 'dual_icu',
      cardiacSeverity: 'medium',
      ventSeverity: 'high',
      cardiacMuted: false,
      ventAudioPaused: false,
      ventEnabled: true,
    });
    expect(ventWins).toEqual({ playCardiac: 'none', playVent: 'high' });

    // Cardiac HIGH takes priority on equal tie (life-threatening arrest)
    const cardiacTie = arbitrateAlarmAudio({
      viewMode: 'dual_icu',
      cardiacSeverity: 'high',
      ventSeverity: 'high',
      cardiacMuted: false,
      ventAudioPaused: false,
      ventEnabled: true,
    });
    expect(cardiacTie).toEqual({ playCardiac: 'high', playVent: 'none' });

    // If cardiac muted, Vent alarm plays cleanly
    const cardiacMuted = arbitrateAlarmAudio({
      viewMode: 'dual_icu',
      cardiacSeverity: 'high',
      ventSeverity: 'medium',
      cardiacMuted: true,
      ventAudioPaused: false,
      ventEnabled: true,
    });
    expect(cardiacMuted).toEqual({ playCardiac: 'none', playVent: 'medium' });
  });

  it('supports Dräger Ventilator modal audio arbitration and independent AudioMixer per-channel muting', () => {
    // Opening Ventilator Modal in Studio mode activates Dräger alarm arbitration!
    const modalAlarm = arbitrateAlarmAudio({
      viewMode: 'studio',
      cardiacSeverity: 'none',
      ventSeverity: 'high',
      cardiacMuted: false,
      ventAudioPaused: false,
      ventEnabled: false,
      ventModalOpen: true,
    });
    expect(modalAlarm).toEqual({ playCardiac: 'none', playVent: 'high' });

    // Cardiac IEC ascending melody is acoustically distinct from Ventilation descending melody
    expect(IEC_CARDIAC_FREQS.C6).toBeGreaterThan(IEC_CARDIAC_FREQS.C5);
    expect(IEC_VENT_FREQS.C5).toBeGreaterThan(IEC_VENT_FREQS.F4);

    // Independent per-channel AudioMixer toggles HR beep, CPR metronome, and Auto-Mute HR during CPR cleanly
    expect(DEFAULT_AUDIO_MIXER.autoMuteQrsDuringCpr).toBe(true);
    clinicalAudio.updateMixer({ qrsBeep: false, cprMetronome: true, ventBreath: false });
    const m = clinicalAudio.getMixer();
    expect(m.qrsBeep).toBe(false);
    expect(m.cprMetronome).toBe(true);
    expect(m.ventBreath).toBe(false);
    expect(m.ventAlarms).toBe(true);
    // Restore defaults for cleanliness
    clinicalAudio.updateMixer(DEFAULT_AUDIO_MIXER);
  });
});
