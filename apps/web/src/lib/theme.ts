/**
 * Light / dark mode. "auto" (the default) follows the phone or computer's own setting;
 * people can pin Light or Dark, remembered per device. index.html sets the theme before
 * the first paint with the same rules, so pages never flash the wrong colors.
 */

export type ThemePref = 'auto' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'cs.theme';
const BAND_COLOR: Record<Theme, string> = { light: '#16202a', dark: '#090e13' };
const listeners = new Set<() => void>();

const systemDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export const resolveTheme = (pref: ThemePref, prefersDark = systemDark()): Theme =>
  pref === 'auto' ? (prefersDark ? 'dark' : 'light') : pref;

export function applyTheme(pref: ThemePref = getThemePref()): Theme {
  const theme = resolveTheme(pref);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAND_COLOR[theme]);
  return theme;
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* not remembered, but still applied for this visit */
  }
  applyTheme(pref);
  listeners.forEach((l) => l());
}

/** Next choice for the header button: Auto → Dark → Light → Auto. */
export const nextThemePref = (pref: ThemePref): ThemePref => (pref === 'auto' ? 'dark' : pref === 'dark' ? 'light' : 'auto');

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Keep "auto" in step when the device switches between light and dark (e.g. at sunset). */
export function watchSystemTheme() {
  if (typeof matchMedia !== 'function') return;
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getThemePref() === 'auto') {
      applyTheme('auto');
      listeners.forEach((l) => l());
    }
  });
}
