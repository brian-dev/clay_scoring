import { useSyncExternalStore } from 'react';
import { getThemePref, nextThemePref, setThemePref, subscribeTheme, type ThemePref } from '../lib/theme.ts';

const LABEL: Record<ThemePref, string> = { auto: 'Auto', dark: 'Dark', light: 'Light' };
const HINT: Record<ThemePref, string> = {
  auto: 'matches this device',
  dark: 'always dark',
  light: 'always light',
};

function Icon({ pref }: { pref: ThemePref }) {
  if (pref === 'dark') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
      </svg>
    );
  }
  if (pref === 'light') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4.5" fill="currentColor" />
        <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
        </g>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path fill="currentColor" d="M12 3.5a8.5 8.5 0 0 1 0 17Z" />
    </svg>
  );
}

/** Header button that cycles the color theme: Auto → Dark → Light. */
export function ThemeToggle() {
  const pref = useSyncExternalStore(subscribeTheme, getThemePref, () => 'auto' as ThemePref);
  const next = nextThemePref(pref);
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={() => setThemePref(next)}
      aria-label={`Color theme: ${LABEL[pref]}, ${HINT[pref]}. Switch to ${LABEL[next]}.`}
      title={`Theme: ${LABEL[pref]} (${HINT[pref]})`}
    >
      <Icon pref={pref} />
      <span>{LABEL[pref]}</span>
    </button>
  );
}
