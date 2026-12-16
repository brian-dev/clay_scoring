// GENERATED from packages/core/src by scripts/sync-core.mjs. Do not edit here.
/**
 * Event branding: which look the scorer screens, leaderboards, TV and printed cards use.
 *
 * Each event picks one of a few built-in themes and can then set its own title, tagline,
 * accent colour, mark or logo, and sponsor names. Everything here is shown publicly on the
 * boards, so it is validated and clamped: bad or missing values fall back to safe defaults.
 */

export const THEME_IDS = ['birdline', 'frontier', 'varsity', 'timber', 'clubhouse'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const BRAND_MARKS = ['clay', 'sabers', 'shells', 'none'] as const;
export type BrandMark = (typeof BRAND_MARKS)[number];

export interface ThemeInfo {
  id: ThemeId;
  label: string;
  description: string;
  /** Mark used when the event hasn't picked one. */
  defaultMark: BrandMark;
}

export const THEMES: readonly ThemeInfo[] = [
  { id: 'birdline', label: 'Birdline', description: 'Clean charcoal and clay orange. Works for any club or event.', defaultMark: 'clay' },
  { id: 'frontier', label: 'Frontier', description: 'Western poster type, wheat gold and a sky-and-field TV header.', defaultMark: 'sabers' },
  { id: 'varsity', label: 'Varsity', description: 'Navy and gold with tall athletic numbers. Made for school teams.', defaultMark: 'shells' },
  { id: 'timber', label: 'Timber', description: 'Forest green and blaze orange, for hunting and outdoor clubs.', defaultMark: 'clay' },
  { id: 'clubhouse', label: 'Clubhouse', description: 'Burgundy, cream and brass with classic serif type, for upscale shoots.', defaultMark: 'none' },
];

export interface Branding {
  theme: ThemeId;
  /** Name in the header. Defaults to the event name. */
  title: string;
  /** Short line shown on the TV ticker, e.g. who the shoot benefits. */
  tagline: string | null;
  /** Replaces the theme's action colour (#rrggbb). */
  accent: string | null;
  mark: BrandMark;
  /** Uploaded logo; shown instead of the mark. */
  logoUrl: string | null;
  /** Sponsor names for the TV sponsor rail, in order. */
  sponsors: string[];
}

export const TITLE_MAX = 40;
export const TAGLINE_MAX = 90;
export const SPONSOR_MAX = 12;
export const SPONSOR_NAME_MAX = 40;

const HEX = /^#[0-9a-f]{6}$/i;

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
}

function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v);
}

function isMark(v: unknown): v is BrandMark {
  return typeof v === 'string' && (BRAND_MARKS as readonly string[]).includes(v);
}

/** Only https images (or an inline image in demo mode) may be used as a logo. */
export function safeLogoUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v) && v.length < 400_000) return v;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function themeInfo(id: ThemeId): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]!;
}

/** Turns whatever is stored for an event into a complete, safe Branding. */
export function normalizeBranding(raw: unknown, eventName: string): Branding {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const theme = isThemeId(r.theme) ? r.theme : 'birdline';
  const sponsors = Array.isArray(r.sponsors)
    ? r.sponsors.map((s) => text(s, SPONSOR_NAME_MAX)).filter((s): s is string => !!s).slice(0, SPONSOR_MAX)
    : [];
  return {
    theme,
    title: text(r.title, TITLE_MAX) ?? text(eventName, TITLE_MAX) ?? 'Live standings',
    tagline: text(r.tagline, TAGLINE_MAX),
    accent: typeof r.accent === 'string' && HEX.test(r.accent) ? r.accent.toLowerCase() : null,
    mark: isMark(r.mark) ? r.mark : themeInfo(theme).defaultMark,
    logoUrl: safeLogoUrl(r.logoUrl),
    sponsors,
  };
}

/** The look used where no event is in play (home page, coaches' practice tracker). */
export const BIRDLINE_BRANDING: Branding = {
  theme: 'birdline',
  title: 'Birdline',
  tagline: null,
  accent: null,
  mark: 'clay',
  logoUrl: null,
  sponsors: [],
};
