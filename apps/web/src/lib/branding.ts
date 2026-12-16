import { BIRDLINE_BRANDING, type Branding } from '@slayin/core';
import { createContext, useContext, useEffect } from 'react';

/**
 * Applies an event's branding to the page: <html data-brand> picks the theme's colours and type
 * (styles/brands.css), and a custom accent colour is layered on top. The last branding used is
 * remembered so a reload paints in the right theme before the standings arrive.
 */

const LAST_KEY = 'birdline.lastBranding';

export const BrandingContext = createContext<{ branding: Branding; set: (b: Branding) => void }>({
  branding: BIRDLINE_BRANDING,
  set: () => {},
});

export function lastBranding(): Branding {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (raw) return { ...BIRDLINE_BRANDING, ...(JSON.parse(raw) as Partial<Branding>) };
  } catch {
    /* storage blocked: fall back */
  }
  return BIRDLINE_BRANDING;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]: number[]): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v!))).toString(16).padStart(2, '0')).join('');
}
function mix(hex: string, withHex: string, amount: number): string {
  const a = hexToRgb(hex);
  const b = hexToRgb(withHex);
  return rgbToHex(a.map((v, i) => v + (b[i]! - v) * amount));
}
function luminance(hex: string): number {
  const c = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

/**
 * CSS for a custom accent: the colour itself, a darker/lighter text shade, a tint and readable text on it.
 * Selectors match the theme blocks' weight and come later in the page, so the accent wins.
 */
export function accentCss(accent: string): string {
  const onClay = luminance(accent) > 0.45 ? '#16202a' : '#ffffff';
  const lightText = luminance(accent) > 0.25 ? mix(accent, '#000000', 0.35) : accent;
  return (
    `:root[data-brand]{--clay:${accent};--clay-text:${lightText};--clay-tint:${mix(accent, '#ffffff', 0.86)};--on-clay:${onClay}}` +
    `:root[data-brand][data-theme='dark']{--clay-text:${mix(accent, '#ffffff', 0.35)};--clay-tint:${mix(accent, '#000000', 0.72)}}`
  );
}

export function applyBranding(b: Branding) {
  const root = document.documentElement;
  root.dataset.brand = b.theme;
  let style = document.getElementById('brand-accent') as HTMLStyleElement | null;
  if (b.accent) {
    if (!style) {
      style = document.createElement('style');
      style.id = 'brand-accent';
      document.head.appendChild(style);
    }
    style.textContent = accentCss(b.accent);
  } else {
    style?.remove();
  }
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ theme: b.theme, accent: b.accent, title: b.title, mark: b.mark, logoUrl: b.logoUrl?.startsWith('data:') ? null : b.logoUrl }));
  } catch {
    /* ignore */
  }
}

export function useCurrentBranding(): Branding {
  return useContext(BrandingContext).branding;
}

/**
 * A page calls this with its event's branding. `undefined` = still loading (keep what's showing);
 * `null` = no event here, use Birdline's own look.
 */
export function useBranding(b: Branding | null | undefined) {
  const { set } = useContext(BrandingContext);
  const key = b === undefined ? '' : JSON.stringify(b ?? BIRDLINE_BRANDING);
  useEffect(() => {
    if (b === undefined) return;
    set(b ?? BIRDLINE_BRANDING);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
