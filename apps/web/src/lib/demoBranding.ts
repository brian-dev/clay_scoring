import { normalizeBranding, type Branding } from '@slayin/core';

/** Demo mode: the sample event, and the branding the organizer console saves in this browser. */
export const DEMO_EVENT_NAME = 'Cedar Creek Classic';
export const DEMO_JOIN_CODE = 'DEMO';

const KEY = 'birdline.demo.branding';
const DEFAULT = {
  theme: 'birdline',
  tagline: 'Demo event · made-up shooters and scores',
  sponsors: ['Your title sponsor', 'Sponsor name', 'Sponsor name', 'Scoring sponsor'],
};

export function demoBrandingRaw(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    /* storage blocked */
  }
  return DEFAULT;
}

export function demoBranding(): Branding {
  return normalizeBranding(demoBrandingRaw(), DEMO_EVENT_NAME);
}

export function saveDemoBranding(raw: unknown) {
  try {
    localStorage.setItem(KEY, JSON.stringify(raw));
  } catch {
    /* storage blocked: the change lasts until reload */
  }
}
