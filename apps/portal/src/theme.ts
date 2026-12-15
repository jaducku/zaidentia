import { useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = 'zaidentia.portal.theme';

function stored(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** "system" leaves it to the CSS media query; light/dark pin it with data-theme on <html>. */
export function applyTheme(mode: ThemeMode = stored()) {
  if (mode === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', mode);
}

export function useThemeMode(): [ThemeMode, (m: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(stored);
  return [
    mode,
    (m) => {
      try {
        if (m === 'system') localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, m);
      } catch {
        // Private mode: the choice lasts for this page only.
      }
      applyTheme(m);
      setMode(m);
    },
  ];
}
