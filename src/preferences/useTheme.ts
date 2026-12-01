import { useLayoutEffect, useState } from 'react';
import { readPreference, writePreference } from './localPreferences';

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  const saved = readPreference('theme');
  if (saved === 'dark' || saved === 'light') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function useTheme() {
  const [theme, setTheme] = useState(initialTheme);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => { delete document.documentElement.dataset.theme; };
  }, [theme]);

  function toggleTheme() {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    writePreference('theme', next);
  }

  return { theme, toggleTheme };
}
