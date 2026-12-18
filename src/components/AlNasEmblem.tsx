/**
 * Official Al Nas Hospital (مستشفى الناس · 16441) 6-Tile Mosaic Emblem & Institutional Lockup.
 * Faithfully reproduces the hospital's iconic 3x2 rounded tile mark:
 *   Row 1: A (#E91C2D Red) · L (#FA9E00 Amber) · ♥ (#8DC63F Lime Green, live beat pulse)
 *   Row 2: N (#8DC63F Lime Green) · A (#008FC1 Cerulean) · S (#582D83 Royal Purple)
 * Pure zero-latency vector SVG — razor sharp at any DPI and adaptive across Day & Night modes.
 */
import React from 'react';

interface AlNasEmblemProps {
  /** Height in pixels (width scales at authentic 3:2 proportion). */
  size?: number;
  pulsing?: boolean;
  className?: string;
}

export const AlNasEmblem: React.FC<AlNasEmblemProps> = ({
  size = 34,
  pulsing = false,
  className = '',
}) => {
  const width = Math.round(size * 1.48);
  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 96 64"
      fill="none"
      role="img"
      aria-label="Al Nas Hospital Emblem"
      className={`shrink-0 ${className}`}
    >
      {/* Row 1, Col 1: A — Al Nas Humanitarian Red (#E91C2D) */}
      <rect x="0.5" y="0.5" width="30.5" height="30.5" rx="6" fill="#E91C2D" />
      <path
        d="M15.75 7.4L9.3 24.1M15.75 7.4L22.2 24.1M11.45 18.7H20.05"
        stroke="#FFFFFF"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 1, Col 2: L — Al Nas Warm Amber (#FA9E00) */}
      <rect x="32.75" y="0.5" width="30.5" height="30.5" rx="6" fill="#FA9E00" />
      <path
        d="M42.8 7.6V23.9H54.2"
        stroke="#FFFFFF"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 1, Col 3: Living Heart — Al Nas Life Green (#8DC63F), pulses subtly on live cardiac R-peak */}
      <rect x="65" y="0.5" width="30.5" height="30.5" rx="6" fill="#8DC63F" />
      <g
        style={{
          transformOrigin: '80.25px 15.75px',
          transform: pulsing ? 'scale(1.13)' : 'scale(1)',
          transition: 'transform 110ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <path
          d="M80.25 24.2C80.25 24.2 71.1 18.4 71.1 12.6C71.1 9.5 73.4 7.3 76.2 7.3C78 7.3 79.4 8.3 80.25 9.8C81.1 8.3 82.5 7.3 84.3 7.3C87.1 7.3 89.4 9.5 89.4 12.6C89.4 18.4 80.25 24.2 80.25 24.2Z"
          fill="#FFFFFF"
        />
      </g>

      {/* Row 2, Col 1: N — Al Nas Life Green (#8DC63F) */}
      <rect x="0.5" y="33" width="30.5" height="30.5" rx="6" fill="#8DC63F" />
      <path
        d="M10.1 56.4V40.1L21.4 56.4V40.1"
        stroke="#FFFFFF"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 2, Col 2: A — Al Nas Clinical Cerulean (#008FC1) */}
      <rect x="32.75" y="33" width="30.5" height="30.5" rx="6" fill="#008FC1" />
      <path
        d="M48 39.9L41.55 56.6M48 39.9L54.45 56.6M43.7 51.2H52.3"
        stroke="#FFFFFF"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 2, Col 3: S — Al Nas Royal Purple (#582D83) */}
      <rect x="65" y="33" width="30.5" height="30.5" rx="6" fill="#582D83" />
      <path
        d="M85.2 42.7C84.1 40.9 82.3 39.9 79.9 39.9C76.7 39.9 74.6 41.5 74.6 43.9C74.6 46.6 77.4 47.4 80.5 48.3C83.7 49.3 85.9 50.5 85.9 53.1C85.9 55.6 83.6 57.1 80 57.1C77.2 57.1 75.2 56.1 73.9 54.2"
        stroke="#FFFFFF"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

interface AlNasLogoLockupProps {
  pulsing?: boolean;
  compact?: boolean;
  /** Hide emblem on md+ when AppRail already displays the hospital mosaic mark at top-left. */
  hideEmblemOnDesktop?: boolean;
}

export const AlNasLogoLockup: React.FC<AlNasLogoLockupProps> = ({
  pulsing = false,
  compact = false,
  hideEmblemOnDesktop = false,
}) => {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <AlNasEmblem
        size={compact ? 26 : 32}
        pulsing={pulsing}
        className={hideEmblemOnDesktop ? 'md:hidden' : ''}
      />
      <div className="min-w-0 leading-tight">
        <div className="flex items-center gap-2">
          <h1 className="truncate text-[15px] font-extrabold tracking-tight text-[var(--vp-text)] sm:text-base">
            Al Nas Hospital
          </h1>
          <span className="vp-num hidden rounded border border-[var(--vp-border)] bg-[var(--vp-raised)] px-1.5 py-0.5 text-[12px] font-bold text-[var(--alnas-cyan-strong)] sm:inline">
            16441
          </span>
        </div>
        <div className="truncate text-[13px] font-medium text-[var(--vp-muted)]">
          <span className="sm:hidden">VitalPulse Pro</span>
          <span className="hidden sm:inline">VitalPulse Pro · Cardiac ICU &amp; PICU</span>
        </div>
      </div>
    </div>
  );
};
