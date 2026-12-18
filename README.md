# VitalPulse Pro — Open-Source ICU Monitor, Arrhythmia & Dual-Device Simulator

## What It Is
**VitalPulse Pro** is a full-featured, browser-based (PWA) hospital ICU bedside monitor and instructor remote simulator combining the best workflows of **SimMon**, **SIMPL**, **DART Sim**, **TruMonitor**, **iSimulate REALITi 360**, **ResusMonitor**, and **ECG-Rx**:

- **29 Synthesized Cardiac Rhythms** (Sinus, Atrial/SVT, AV Blocks, Ventricular/Arrest, STEMI, Hyperkalemia K⁺ progression, Brugada, WPW, Paced).
- **Unrestricted Manual Control** on every parameter: set **HR 0–450 BPM** on ANY rhythm (e.g., SVT at 400 BPM), SBP 0–300, DBP 0–200, SpO₂ 0–100%, EtCO₂ 0–100 + 7 Capnography shapes (including Shark-Fin), RR 0–80, Temp, CVP, ST-Shift, Potassium K⁺, PR, QRS, Ectopy, and Artifacts.
- **SimMon-Style Remote UX:** Vertical drag-scrubbing, direct numeric input, smooth timed transitions (`Instant / 5s / 15s / 30s / 60s`), progressive sensor/lead attachment, and saveable JSON scenario presets.
- **Dual-Device Wi-Fi / Mobile Hotspot Pairing:** Scannable QR Code + Room Code synced via real WebSocket server (`<15 ms`) for 1-to-1 Instructor-to-Monitor or 1-to-Many Classroom use (works 100% offline on a Phone Personal Hotspot!).
- **Beyond Arrhythmias:** Interactive **Defibrillator / SYNC Cardioversion / Transcutaneous Pacer**, **12-Lead Diagnostic ECG** with STEMI territory localization, **Pharmacology Engine** (Adenosine pause, Atropine, Amiodarone, Epi, Norepi, MgSO₄, Ca Gluconate), **Mechanical Ventilator Simulator** (Pressure/Flow/Volume), **Dynamic ABG/Labs + Heart & Lung Stethoscope Audio**, **CodeTrack Debriefing Log**, and **Blind OSCE Quiz Mode**.

## How to Run

### Development Mode (Live HMR + LAN Wi-Fi Sync Server)
```bash
npm install
npm run dev
```
Open `http://localhost:5173` on your laptop/screen, click the **QR / Room Code** button at the top right, and scan the QR code from your phone (connected to the same Wi-Fi or your phone's Personal Hotspot).

### Production Single-Command Mode
```bash
npm run build
npm start
```
Serves both the compiled app and WebSocket sync broker on port `3000` (`http://<your-wifi-ip>:3000`).

## How to Test
```bash
npm test
npm run lint
```

## Project Structure
- `server/sync-server.mjs` — Real LAN Wi-Fi WebSocket room broker & network IP discovery.
- `src/engine/` — Pure TypeScript math & clinical physics engines (`ecgSynthesizer`, `hemodynamics`, `ventilator`, `pharmacology`, `audioEngine`, `transitionEngine`, `rhythms`).
- `src/sync/useRoomSync.ts` — Dual-device WebSocket + BroadcastChannel room sync hook.
- `src/components/` — Hospital Sweep-Bar Canvas, Monitor, SimMon Remote Controller, Defib Dock, 12-Lead ECG, Ventilator, ABG/Auscultation, CodeTrack Log, Quiz Mode, QR Sync Modal.
- `tests/engine.test.ts` — Unit tests for synthesis, coupling, pharmacology, ventilator mechanics, and alarms.
