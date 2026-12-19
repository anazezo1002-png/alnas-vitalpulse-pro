/**
 * Modern Web Guidance compliant Day / Night Color Scheme Hook.
 * Syncs <meta name="color-scheme">, localStorage persistence, cross-tab storage events,
 * and OS preference changes without FOUC.
 */
import { useCallback, useEffect, useState } from 'react';

export type ColorSchemeMode = 'light' | 'dark';

const STORAGE_KEY = 'alnas-color-scheme';

function getSystemScheme(): ColorSchemeMode {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function getInitialResolvedScheme(): ColorSchemeMode {
  if (typeof window === 'undefined') return 'dark';
  const params = new URLSearchParams(window.location.search);
  const urlTheme = params.get('theme');
  if (urlTheme === 'light' || urlTheme === 'dark') return urlTheme;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage restriction
  }
  // Default to Night ICU when OS preference is dark, or Day Mode when OS is light
  return getSystemScheme();
}

function syncMeta(content: 'light' | 'dark' | 'light dark'): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = content;
  }
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor) {
    themeColor.content = content === 'dark' ? '#020D19' : '#0076A3';
  }
}

export function useColorScheme() {
  const [scheme, setScheme] = useState<ColorSchemeMode>(getInitialResolvedScheme);

  useEffect(() => {
    syncMeta(scheme);
    document.documentElement.dataset.theme = scheme;
  }, [scheme]);

  // Keep open tabs synchronized when user switches Day / Night mode
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== STORAGE_KEY) return;
      if (ev.newValue === 'light' || ev.newValue === 'dark') {
        setScheme(ev.newValue);
      } else {
        setScheme(getSystemScheme());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setColorScheme = useCallback((target: ColorSchemeMode) => {
    setScheme(target);
    try {
      localStorage.setItem(STORAGE_KEY, target);
    } catch {
      // Still apply even if storage is unavailable
    }
    syncMeta(target);
  }, []);

  const toggleColorScheme = useCallback(() => {
    setScheme((prev) => {
      const next: ColorSchemeMode = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore
      }
      syncMeta(next);
      return next;
    });
  }, []);

  return { scheme, setColorScheme, toggleColorScheme };
}
