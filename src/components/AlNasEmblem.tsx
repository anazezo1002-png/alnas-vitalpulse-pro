/**
 * Official Al Nas Hospital (16441) 6-Tile Mosaic Emblem & Institutional Lockup.
 * Crisp integer-aligned vector SVG geometry — adaptive across Day & Night modes,
 * white-label ready via src/config/branding.ts, and screen-reader clean.
 */
import React from 'react';
import { BRANDING } from '../config/branding';

interface AlNasEmblemProps {
  /** Height in pixels (width scales at authentic 3:2 proportion). */
  size?: number;
  pulsing?: boolean;
  decorative?: boolean;
  className?: string;
}

export const AlNasEmblem: React.FC<AlNasEmblemProps> = ({
  size = 34,
  pulsing = false,
  decorative = false,
  className = '',
}) => {
  const width = Math.round(size * 1.5);
  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 96 64"
      fill="none"
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : `${BRANDING.hospitalName} Emblem`}
      className={`shrink-0 ${className}`}
    >
      {/* Row 1, Col 1: A — Al Nas Humanitarian Red (#E91C2D) */}
      <rect x="1" y="1" width="30" height="30" rx="6" fill="#E91C2D" />
      <path
        d="M16 8L10 24M16 8L22 24M12 19H20"
        stroke="#FFFFFF"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 1, Col 2: L — Al Nas Warm Amber (#FA9E00) */}
      <rect x="33" y="1" width="30" height="30" rx="6" fill="#FA9E00" />
      <path
        d="M43 8V24H54"
        stroke="#FFFFFF"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 1, Col 3: Living Heart — Al Nas Life Green (#8DC63F) */}
      <rect x="65" y="1" width="30" height="30" rx="6" fill="#8DC63F" />
      <g
        style={{
          transformOrigin: '80px 16px',
          transform: pulsing ? 'scale(1.12)' : 'scale(1)',
          transition: 'transform 110ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <path
          d="M80 24C80 24 71 18.5 71 12.8C71 9.8 73.3 7.5 76 7.5C77.8 7.5 79.2 8.5 80 10C80.8 8.5 82.2 7.5 84 7.5C86.7 7.5 89 9.8 89 12.8C89 18.5 80 24 80 24Z"
          fill="#FFFFFF"
        />
      </g>

      {/* Row 2, Col 1: N — Al Nas Life Green (#8DC63F) */}
      <rect x="1" y="33" width="30" height="30" rx="6" fill="#8DC63F" />
      <path
        d="M10 56V40L21 56V40"
        stroke="#FFFFFF"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 2, Col 2: A — Al Nas Clinical Cerulean (#008FC1) */}
      <rect x="33" y="33" width="30" height="30" rx="6" fill="#008FC1" />
      <path
        d="M48 40L42 56M48 40L54 56M44 51H52"
        stroke="#FFFFFF"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Row 2, Col 3: S — Al Nas Royal Purple (#582D83) */}
      <rect x="65" y="33" width="30" height="30" rx="6" fill="#582D83" />
      <path
        d="M85 43C84 41 82 40 80 40C77 40 75 41.5 75 44C75 46.5 77.5 47.4 80.5 48.3C83.5 49.2 86 50.5 86 53C86 55.5 83.5 57 80 57C77 57 75 56 74 54"
        stroke="#FFFFFF"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

interface AlNasLogoLockupProps {
  pulsing?: boolean;
  compact?: boolean;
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
        decorative
        className={hideEmblemOnDesktop ? 'md:hidden' : ''}
      />
      <div className="min-w-0 leading-tight">
        <div className="flex items-center gap-2">
          <h1 className="truncate text-[15px] font-extrabold tracking-tight text-[var(--vp-text)] sm:text-base">
            {BRANDING.hospitalName}
          </h1>
          <span className="vp-num hidden rounded border border-[var(--vp-border)] bg-[var(--vp-raised)] px-1.5 py-0.5 text-[12px] font-bold text-[var(--alnas-cyan-strong)] sm:inline">
            {BRANDING.hotline}
          </span>
        </div>
        <div className="truncate text-[13px] font-medium text-[var(--vp-muted)]">
          <span className="sm:hidden">{BRANDING.appName}</span>
          <span className="hidden sm:inline">
            {BRANDING.appName} · {BRANDING.subtitle}
          </span>
        </div>
      </div>
    </div>
  );
};
