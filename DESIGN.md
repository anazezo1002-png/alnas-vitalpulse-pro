# Al Nas VitalPulse Pro — Institutional Design System (`DESIGN.md`)

> Clinical ICU & Pediatric Cardiology (PICU) telemetry design system built natively for **Al Nas Hospital (مستشفى الناس · 16441)** — using the hospital's authentic 6-tile brand mark (`A L ♥ / N A S`) and official color architecture (`alnas-hospital.com`), paired with WCAG 2.2 AA accessibility and Modern Web Guidance primitives.

## 1. Official Al Nas Hospital Visual Identity

### 6-Tile Mosaic Logo (`AlNasEmblem` & `AlNasLogoLockup`)
- **Row 1:** `A` (`#E91C2D` Humanitarian Red) · `L` (`#FA9E00` Warm Amber) · `♥` (`#8DC63F` Life Green, pulses subtly on every live cardiac R-peak)
- **Row 2:** `N` (`#8DC63F` Life Green) · `A` (`#008FC1` Clinical Cerulean) · `S` (`#582D83` Royal Purple)
- Rendered in pure vector SVG (`src/components/AlNasEmblem.tsx` + `public/icon.svg`) and stamped directly onto the diagnostic **12-Lead ECG** hospital chart printout.

### Brand & Adaptive Day / Night Token Architecture
| Token | Morning Day Mode (Ward / Hall) | Night ICU Mode (Al Nas Navy) | Role |
| :--- | :--- | :--- | :--- |
| `--vp-ground` | `#EEF4F8` | `#020D19` (Official Al Nas Navy) | Application canvas |
| `--vp-surface` | `#FFFFFF` | `#071626` | Monitor & controller panels |
| `--vp-surface-alt` | `#F6F9FC` | `#04101D` | Header bars, rail, telemetry strips |
| `--vp-border` | `#C8D7E6` | `#1C3550` | Crisp 1px flat structural dividers |
| `--vp-text` | `#020D19` | `#F4F8FC` | Primary ink (>15:1 contrast) |
| `--vp-muted` | `#3F576F` | `#9CB3C9` | Secondary labels (>= 6.5:1 contrast) |
| `--alnas-cyan` | `#0076A3` | `#18A8DC` | Active selection & focus ring |
| `--alnas-purple` | `#582D83` | `#B794F6` | Pediatric / Infant PICU identity accent |
| `--alnas-emerald` | `#157A37` | `#22C55E` | Connected / ROSC / capture state |
| `--alnas-heart` | `#C91423` | `#F43F5E` | Critical alarms & shock delivery |
| `--alnas-warm` | `#9A5300` | `#FA9E00` | Caution alerts & SYNC R-wave markers |

### Oscilloscope & IEC Clinical Signal Hues
- `.vp-oscilloscope`: Always surgical dark `#020A13` (`color-scheme: only dark`) in both Morning Day Mode and Night ICU Mode so ECG, Pleth, ABP, EtCO₂, and Resp traces stay razor legible under any lighting.
- **Signals:** ECG `#00F07A` / `#04723E` · SpO₂ `#1AD8FF` / `#006894` · ABP `#FF5468` / `#B91224` · EtCO₂ `#FACC15` / `#8F5200` · Temp `#FA9E00` / `#9A5300`.

## 2. Typography & Readability Scale
- **Primary UI:** `Public Sans`, system-ui, sans-serif (base `14px`).
- **Tabular Telemetry Measurements (`.vp-num`):** `JetBrains Mono` with `font-variant-numeric: tabular-nums` strictly for live medical numbers, times, room codes, and oscilloscope scales.
- **Scale Discipline:** Primary navigation, tabs, buttons, rhythm names, and clinical labels read at **`13px–14px`**; `11–12px` is reserved strictly for secondary units, normal reference ranges, and axis ticks. Display vital numerics use accessible `clamp()` ratios (`max <= 2.5 × min`) so 200% browser zoom remains lossless (WCAG 1.4.4).

## 3. Accessibility & Modern Web Standards
- Native `<dialog>` (`showModal()`, `closedby="any"` + Safari pointer fallback, `overscroll-behavior: contain`).
- `color-scheme: light dark` + CSS `light-dark()` + `@media (forced-colors: active)` + `@media (prefers-contrast: more)` + `@media (prefers-reduced-motion: reduce)`.
- Never color-only status: IEC alarm banners and connection indicators pair explicit iconography + labels with color.
- Touch targets >= 40–44px on mobile navigation and clinical controls, zero horizontal overflow at `390px`, `768px`, and `1440px`.

## 4. Authentic Dräger Mechanical Ventilator Workstation & Dual ICU Coupling
- **Default Skin (`v800_white_blue` — Dräger Evita V800 / Babylog VN800):**
  - **Header & 360° Alarm Light Bar:** Cyan-blue hardware header `#0074A8` (WCAG AA 5.2:1 contrast with white) topped by a 5px surround alarm bar (`#D91E2A` High · `#EAB308` Medium · `#0891B2` Low).
  - **Scalars Canvas:** Crisp `#F4F7FA` outer frame + `#FFFFFF` rounded waveform cards (`Paw`, `Flow`, `Volume`, optional `CO₂`) with **solid Royal-Blue filled mandatory traces (`#2B508E`)**, **Ochre spontaneous patient-triggered traces (`#B4690E`)**, green dashed `PEEP` line, red dashed `Pmax` ceiling, and Al Nas Purple `VG` target line.
  - **Parameter Column & Therapy Bar:** Ice-blue `#E3EFF8` numerical column with `▲/▼` alarm limits (`Ppeak`, `Pplat`, `PEEP`, `VTe`, `MVe`, `RR`), far-right vertical soft-keys, and signature Dräger Teal-Green (`#0E7C6B`) bottom dials turning bright Dräger Orange (`#C75D00`) when selected for the Touch–Turn–Confirm Rotary Wheel.
- **Classic Blue Skin (`classic_blue` — Dräger Savina 300 / Evita Classic):** Deep steel-blue `#0F2944` bezel, `#0B2036` waveform cards, high-contrast `#58A6FF` waveforms, and yellow-selected confirmation tiles.
- **Pediatric / Infant Auto-Switch (`Babylog VN800 · PICU`):** Selecting `Infant PICU (4m · 6 kg)` automatically switches labeling, `VT` scaling (`36 mL`, `0–60 mL` axis), `PC-AC+VG` (Volume Guarantee with `Pmax − 5` ceiling) and `PC-HFO` (5–15 Hz high-frequency oscillation).
- **Dual Cardiopulmonary ICU Station (`dual_icu`):** Side-by-side Cardiac Telemetry Monitor (`compact`, collapsible Defib dock) + Dräger Ventilator (`compact`, all dials visible in 1 row) connected by a real-time physiological coupling strip showing **Cause → Cardiopulmonary Effect → 1-Click Bedside Intervention**.
- **Audio Architecture:** Single shared `AudioContext` unifying Cardiac QRS/SpO₂ tones with Dräger pneumatic flow modulation, HFO pulse hum, cuff-leak hiss, rotary ticks, confirm chimes, and IEC 60601-1-8 Annex F 4-harmonic Ventilation alarm melodies via `arbitrateAlarmAudio`.
