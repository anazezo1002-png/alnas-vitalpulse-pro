# Al Nas VitalPulse Pro — Design System (`DESIGN.md`)

> Clinical telemetry & medical simulation design system inspired by **Al Nas Hospital (مستشفى الناس · 16441)** — Egypt's charitable pediatric & adult cardiovascular medical city — engineered with the **Data Terminal** high-density monitoring aesthetic, WCAG 2.2 AA contrast discipline, and native modern web primitives.

## 1. Visual Identity & Brand Palette (Al Nas Hospital Inspired)

| Token | Value | Clinical / Brand Role |
| :--- | :--- | :--- |
| `--alnas-blue` | `#005A9C` | Al Nas institutional deep medical blue (trust, clinical excellence) |
| `--alnas-cyan` | `#00A3E0` | Primary active selection rule (2px accent line), interactive focus ring |
| `--alnas-teal` | `#0891B2` | Secondary clinical teal accent & interactive rail highlights |
| `--alnas-emerald` | `#16A34A` | Healing, stability, ROSC / capture confirmation |
| `--alnas-heart` | `#E11D48` | Al Nas living heart emblem, critical crisis alarm, shock delivery |
| `--alnas-warm` | `#F59E0B` | Medium alarm, SYNC R-wave markers, pediatric compassion accent |

### Dark Telemetry Surface Scale (Flat, Crisp 1px Structural Separation)
- `--vp-ground`: `#080B11` (app canvas)
- `--vp-surface`: `#0D121B` (monitor & controller panels)
- `--vp-raised`: `#131B29` (interactive controls & elevated sheets)
- `--vp-border`: `#1E2A3D` (1px hairline structural rules — no glowing boxes)
- `--vp-text`: `#F1F5F9` (primary ink, >15:1 contrast)
- `--vp-muted`: `#9BA8BC` (secondary ink, ≥6.8:1 contrast on `#0D121B` — exceeds WCAG AA 4.5:1)

### IEC Clinical Telemetry Data Hues (Strictly Reserved for Live Physiological Signals)
- **ECG / HR:** `#00F07A`
- **SpO₂ / Pleth:** `#1AD8FF`
- **ABP / NIBP:** `#FF4D63`
- **EtCO₂:** `#FACC15`
- **Resp:** `#E2E8F0`
- **Temp:** `#F59E0B`
- **CVP:** `#38BDF8`

## 2. Typography
- **English UI:** `Figtree`, `Public Sans`, system-ui, sans-serif
- **Arabic UI (`dir="rtl"`):** `IBM Plex Sans Arabic`, `Cairo`, sans-serif
- **Clinical Numerics & Telemetry:** `JetBrains Mono` with `font-variant-numeric: tabular-nums`
- **Scale:** Display numerics `clamp(1.75rem, 1.35rem + 1.4vw, 2.75rem)`, Page `h1` `16–18px` bold, Body `13–14px`, Micro telemetry scale `11–12px` (zero text under `11px` for interactive labels).

## 3. Signature Architectural Moves
1. **Al Nas Living Heart & Caring Hands SVG Emblem:** Custom geometric emblem combining two sheltering hands forming a heart with an embedded QRS pulse line that pulses gently on every mechanical beat.
2. **Icon Rail Shell (56px desktop → 5-item bottom bar on mobile 375px):** Maximizes bedside waveform area while providing 1-click access to Studio, Bedside Monitor, Mobile Remote, 12-Lead, Ventilator, ABG/Stethoscope, CodeTrack, OSCE Quiz, Bilingual AR/EN, and QR Pairing.
3. **2px Edge Selection Line (Data Terminal Move):** Active rail items and controller tabs use a clean 2px `--alnas-cyan` edge indicator instead of cluttered neon pill badges.
4. **Native `<dialog>` Modals (`closedby="any"` + Safari fallback):** Browser-managed focus trapping, `Esc` dismissal, top-layer rendering, and `overscroll-behavior: contain` backdrop scroll protection.
5. **Pediatric Cardiology / PALS First-Class Support:** Adult (70 kg), Pediatric Child (20 kg), and Infant PICU (6 kg) profiles with automatic weight-based Defib J/kg & drug dosing honoring Al Nas Hospital's pediatric heart mission.
