# Al Nas VitalPulse Pro — Cardiac ICU & PICU Clinical Simulator

**Live Free Worldwide Web App (Zero-Install PWA):** https://anazezo1002-png.github.io/alnas-vitalpulse-pro/

## What It Is
**Al Nas VitalPulse Pro** is an open-source, browser-based (PWA) hospital ICU & Pediatric Cardiac ICU (PICU) patient monitor, arrhythmia synthesizer, defibrillator/pacer, mechanical ventilator, pharmacology, and dual-device remote-controlled clinical simulator.

- **32 Synthesized Cardiac Rhythms** (Sinus, Atrial/SVT, PICU Post-Op JET, AV Blocks, Ventricular/Arrest, STEMI, Wellens, Long QT, Hyperkalemia K⁺ progression, Brugada, WPW, Paced).
- **Adult ICU + Pediatric (6y) + Infant PICU (4m) Profiles:** Age-accurate IEC alarm thresholds, default vitals, PALS weight-based medication dosing (`mg/kg`), and pediatric defibrillation (`J/kg`).
- **Unrestricted Manual All-Vitals Scrub Deck:** Always-on vertical drag-scrubbing and precision tuning for **HR (0–450 BPM)** on any rhythm (e.g., `SVT @ 400 BPM`), SBP (0–300), DBP (0–200), SpO₂ (0–100%), EtCO₂ (0–100 + 7 capnography shapes including Shark-Fin), RR (0–80), Temp, CVP, ST-Shift, Potassium K⁺, PR, QRS, Ectopy, and Artifacts — plus `Keep Vitals` lock and timed transitions (`Instant / 5s / 15s / 30s / 60s`).
- **Simultaneous Multi-Lead ECG (`1L / 2L / 3L`):** Switch live between 5-channel single lead, Dual-Lead (`II + V1`), and Triple-Lead (`II + V1 + V5`) with real precordial lead projection, plus a full calibrated **Diagnostic 12-Lead ECG** modal.
- **Dual-Device Cloud / Wi-Fi / Hotspot Remote Sync (`<15 ms`):** Scannable QR Code + isolated 4-character Room Codes via hardened WebSocket server (`/ws`) supporting 1-to-1 Instructor-to-Monitor or 1-to-Many Classroom broadcast, Remote Screen Push (`12-Lead / Ventilator / ABG Labs / Trends`), and live **Clinical Cue Banners**.
- **Morning Day Mode & Night ICU Mode:** Adaptive light/dark UI while preserving dark surgical oscilloscope glass for waveform readability.
- **Beyond Arrhythmias:** Interactive **Defibrillator / SYNC Cardioversion / Transcutaneous Pacer**, **Pharmacology Engine**, **Mechanical Ventilator Simulator** (`Paw / Flow / Volume`), **ABG & Stethoscope Auscultation**, **CodeTrack CSV Debriefing Log**, and **Blind OSCE Quiz**.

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

## Cloud Deployment (Render Blueprint)
This repository includes `render.yaml` ready for one-click deployment on Render (`Web Service`, Node 22, `/api/health`, persistent `/ws` WebSocket rooms with 25-second heartbeat).

## How to Test
```bash
npm run lint
npm test
```

## Project Structure
- `server/sync-server.mjs` — Hardened HTTP static server & WebSocket room broker with heartbeat, payload caps, and rate limiting.
- `src/engine/` — Pure TypeScript clinical physiology engines (`ecgSynthesizer`, `hemodynamics`, `ventilator`, `pharmacology`, `defibEngine`, `patientProfiles`, `audioEngine`, `transitionEngine`, `rhythms`).
- `src/sync/useRoomSync.ts` — Dual-device WebSocket (`ws://`/`wss://`) + same-origin BroadcastChannel room sync hook.
- `src/components/` — Sweep-Bar Multi-Lead Canvas, Monitor, SimMon All-Vitals Instructor Remote, Defib Dock, 12-Lead ECG, Ventilator, ABG/Auscultation, CodeTrack Log, OSCE Quiz, QR Sync Modal.
- `tests/engine.test.ts` — Comprehensive Vitest suite covering all 32 rhythms, 10 drugs, 11 clinical scenarios, PALS dosing, defib physics, Multi-Lead ECG, and ventilator mechanics.
