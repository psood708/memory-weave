'use client';
import { useEffect, useState } from 'react';

// Runs in <head> before paint: saved choice, else the system setting. No flash of the wrong theme.
export const THEME_SCRIPT =
  "try{var t=localStorage.getItem('mw-theme');if(t!=='dark'&&t!=='light')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t}catch(e){}";

const isDark = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';

// Every caller (header toggle, Settings radios) stays in step through one window event.
export function useTheme(): [boolean, (dark: boolean) => void] {
  const [dark, setState] = useState(false);
  useEffect(() => {
    const sync = () => setState(isDark());
    sync();
    window.addEventListener('mw-theme', sync);
    return () => window.removeEventListener('mw-theme', sync);
  }, []);
  const setDark = (v: boolean) => {
    document.documentElement.dataset.theme = v ? 'dark' : 'light';
    try { localStorage.setItem('mw-theme', v ? 'dark' : 'light'); } catch {}
    window.dispatchEvent(new Event('mw-theme'));
  };
  return [dark, setDark];
}
