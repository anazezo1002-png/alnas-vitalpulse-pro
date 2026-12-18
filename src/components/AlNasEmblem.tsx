/**
 * Authored SVG Emblem inspired by Al Nas Hospital (16441):
 * Sheltering human hands (Deep Medical Blue & Clinical Cyan) embracing a living heart (Crimson)
 * above a healing emerald foundation, integrated with a live QRS pulse waveform.
 * Adapts background cleanly to Day & Night modes via semantic CSS tokens.
 */
import React from 'react';

interface AlNasEmblemProps {
  size?: number;
  pulsing?: boolean;
  className?: string;
}

export const AlNasEmblem: React.FC<AlNasEmblemProps> = ({
  size = 34,
  pulsing = false,
  className = '',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 transition-transform duration-100 ${pulsing ? 'scale-105' : 'scale-100'} ${className}`}
    >
      <rect
        width="64"
        height="64"
        rx="14"
        fill="var(--vp-surface)"
        stroke="var(--vp-border)"
        strokeWidth="2.5"
      />
      {/* Left sheltering humanity hand arc (Al Nas Deep Medical Blue) */}
      <path
        d="M11 31C10 43.2 19.5 52.2 31 54.4C23.8 49.4 19.8 42.2 19.8 33C19.8 25.8 23 19.8 28 15.8C17.6 16.8 11.7 23.4 11 31Z"
        fill="#005A9C"
      />
      {/* Right sheltering humanity hand arc (Al Nas Clinical Cyan) */}
      <path
        d="M53 31C54 43.2 44.5 52.2 33 54.4C40.2 49.4 44.2 42.2 44.2 33C44.2 25.8 41 19.8 36 15.8C46.4 16.8 52.3 23.4 53 31Z"
        fill="#00A3E0"
      />
      {/* Healing emerald foundation ribbon */}
      <path
        d="M21.5 52.6C24.8 54.6 28.4 55.8 32 56C35.6 55.8 39.2 54.6 42.5 52.6C38.8 52.2 35.4 51.3 32 49.8C28.6 51.3 25.2 52.2 21.5 52.6Z"
        fill="#16A34A"
      />
      {/* Central living heart (Al Nas Humanitarian Heart Crimson) */}
      <path
        d="M32 45.6C32 45.6 19.5 37.6 19.5 27.2C19.5 22.8 22.8 19.4 26.8 19.4C29.4 19.4 31.1 20.9 32 22.6C32.9 20.9 34.6 19.4 37.2 19.4C41.2 19.4 44.5 22.8 44.5 27.2C44.5 37.6 32 45.6 32 45.6Z"
        fill="#E11D48"
      />
      {/* Crisp embedded QRS pulse line */}
      <path
        d="M21 30H26.2L28.5 24.4L31.4 36.2L34.4 26.2L36.5 30H43"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
