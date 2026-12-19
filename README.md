# Al Nas VitalPulse Pro — Cardiac ICU, PICU & Dräger Ventilator Simulator

**Live Free Worldwide Web App (Zero-Install PWA):** https://anazezo1002-png.github.io/alnas-vitalpulse-pro/

## What It Is
**Al Nas VitalPulse Pro** is a browser-based (PWA) hospital ICU & Pediatric Cardiac ICU (PICU) telemetry monitor, 40-rhythm arrhythmia & pacemaker synthesizer, **Dräger Evita V800 / Babylog VN800 / Savina 300** mechanical ventilator, Dual Cardiopulmonary ICU Station, defibrillator/transcutaneous pacer, pharmacology engine, and dual-device remote-controlled clinical simulator.

- **40 Synthesized Cardiac & Pacemaker Rhythms:** Sinus, Atrial/SVT, PICU Post-Op JET, AV Blocks, Ventricular/Arrest, STEMI (5 territories with reciprocal depression), Wellens, Long QT, Hyperkalemia K⁺ progression, Brugada, WPW, plus a complete **10-Rhythm Pacemaker Suite** (AAI, VVI, DDD, VAT, BiV CRT + Failure to Capture, Undersensing, Oversensing, PMT, and Runaway Pacemaker with Magnet Mode).
- **Dräger Evita V800 / Babylog VN800 / Savina 300 Ventilator:** 8 real modes (`VC-CMV`, `PC-CMV`, `VC-SIMV`, `PC-BIPAP`, `PC-APRV`, `SPN-CPAP/PS`, `PC-AC+VG`, `PC-HFO`), authentic Dräger Blue-on-White & Classic Blue skins, rotary knob controls, P-V & F-V loops, Smart Pulmonary View, Freeze Caliper, Inspiratory/Expiratory Hold & O₂ Suction maneuvers, and Dual ICU Auto-Physiology Coupling.
- **Adult ICU + Pediatric (6y) + Infant PICU (4m) Profiles:** Age-accurate IEC 60601-1-8 alarm thresholds, default vitals, PALS weight-based dosing (`mg/kg`), pediatric defibrillation (`J/kg`), and automatic Babylog VN800 PICU switch.
- **Unrestricted Manual All-Vitals Scrub Deck:** Precision tuning for **HR (0–450 BPM)** on any rhythm (e.g., `SVT @ 400 BPM`), SBP (0–300), DBP (0–200), SpO₂ (0–100%), EtCO₂ (0–100 + 7 capnography shapes), RR (0–80), Temp, CVP, ST-Shift, Potassium K⁺, PR, QRS, Ectopy, and Artifacts — plus `Keep Vitals` lock and timed transitions (`Instant / 5s / 15s / 30s / 60s`).
- **Simultaneous Multi-Lead ECG (`1L / 2L / 3L`) & Diagnostic 12-Lead ECG:** Live single, dual (`II + V1`), and triple (`II + V1 + V5`) bedside leads plus a calibrated downloadable/printable **12-Lead ECG** modal.
- **Dual-Device Cloud WSS & LAN Wi-Fi QR Sync:** Instant scannable QR Code + isolated room codes supporting 1-to-1 Instructor-to-Monitor or classroom broadcast, Remote Screen Push (`12-Lead / Ventilator / ABG Labs / Trends`), Remote Resuscitation controls, and live **Clinical Cue Banners**.
- **Independent Multi-Channel Clinical Audio Mixer & Keyboard Shortcuts:** Independent mute/volume sliders for QRS/SpO₂ Beep (with automatic CPR ducking), CPR Metronome, Cardiac Alarms, Dräger Pneumatic Breath, Dräger Alarms, and Defib/NIBP SFX, plus full bedside keyboard shortcuts (`?`).

## How to Run Locally

### Development Mode (Live HMR + LAN Wi-Fi Sync Server)
```bash
npm install
npm run dev
```

### Production Single-Command Mode (Cloud & LAN)
```bash
npm install --include=dev
npm run build
npm start
```
Serves both the compiled app and WebSocket sync broker on `PORT` (defaults to `3000`).

## How to Test
```bash
npm run lint
npm test
```

## Project Structure
- `server/sync-server.mjs` — Hardened HTTP static server & WebSocket room broker with origin validation, path containment, optional room write-key, backpressure caps, heartbeat, and rate limiting.
- `src/config/branding.ts` — Centralized white-label hospital & institution branding configuration.
- `src/engine/` — Pure TypeScript physiology engines (`ecgSynthesizer`, `hemodynamics`, `ventilator`, `cardiopulmCoupling`, `pharmacology`, `defibEngine`, `patientProfiles`, `audioEngine`, `dragerAudioEngine`, `transitionEngine`, `normalizeState`, `clinicalHelpers`, `rhythms`).
- `src/sync/` — Hybrid LAN WebSocket + Cloud WSS (`tinyMqttWs`) + same-origin BroadcastChannel room sync.
- `src/components/` — Bedside Monitor, Dräger Evita/Babylog Ventilator, Dual Cardiopulmonary Station, Instructor Remote, 12-Lead ECG, ABG & Auscultation, CodeTrack CSV/Print Log, Blind OSCE Quiz, Audio Mixer, QR Pairing, and Keyboard Shortcuts.
- `tests/` — Vitest regression suites covering all 40 rhythms, pacemakers, pharmacology, defibrillation, Dräger ventilator physics, cardiopulmonary coupling, state normalization, and CSV sanitization.
