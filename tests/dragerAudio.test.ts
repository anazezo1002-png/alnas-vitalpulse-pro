/**
 * TDD Unit Tests for Dräger IEC 60601-1-8 Ventilation Alarm Melodies & Unified Alarm Audio Arbiter.
 */
import { describe, expect, it } from 'vitest';
import {
  arbitrateAlarmAudio,
  getIecVentMelody,
  IEC_VENT_FREQS,
} from '../src/engine/dragerAudioEngine';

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
});
