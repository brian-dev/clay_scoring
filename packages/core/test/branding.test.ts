import { describe, expect, it } from 'vitest';
import { normalizeBranding, safeLogoUrl, THEMES, THEME_IDS } from '../src/branding.ts';

describe('normalizeBranding', () => {
  it('defaults to the Birdline theme with the event name as title', () => {
    const b = normalizeBranding(undefined, 'Spring Shoot');
    expect(b).toEqual({ theme: 'birdline', title: 'Spring Shoot', tagline: null, accent: null, mark: 'clay', logoUrl: null, sponsors: [] });
  });

  it("keeps the Slayin' Clays look: Frontier, its own title and the sabers mark", () => {
    const b = normalizeBranding({ theme: 'frontier', title: "Slayin' Clays", tagline: 'Benefiting the Poth FFA and Poth shooting teams' }, "Slayin' Clays 2027");
    expect(b.theme).toBe('frontier');
    expect(b.title).toBe("Slayin' Clays");
    expect(b.mark).toBe('sabers');
    expect(b.tagline).toBe('Benefiting the Poth FFA and Poth shooting teams');
  });

  it('rejects unknown themes, bad colours and non-https logos', () => {
    const b = normalizeBranding({ theme: 'neon', accent: 'red', logoUrl: 'http://x.test/logo.png', mark: 'skull' }, 'E');
    expect(b.theme).toBe('birdline');
    expect(b.accent).toBeNull();
    expect(b.logoUrl).toBeNull();
    expect(b.mark).toBe('clay');
  });

  it('trims and caps text and the sponsor list', () => {
    const b = normalizeBranding({ title: '  A   very   long title '.repeat(5), sponsors: [' Acme ', '', 7, ...Array(20).fill('S')] }, 'E');
    expect(b.title.length).toBeLessThanOrEqual(40);
    expect(b.title.startsWith('A very long title')).toBe(true);
    expect(b.sponsors[0]).toBe('Acme');
    expect(b.sponsors).toHaveLength(12);
  });

  it('lowercases a valid accent colour', () => {
    expect(normalizeBranding({ accent: '#C8102E' }, 'E').accent).toBe('#c8102e');
  });
});

describe('safeLogoUrl', () => {
  it('allows https and small inline images only', () => {
    expect(safeLogoUrl('https://x.supabase.co/storage/v1/object/public/branding/e/logo.png')).toMatch(/^https:/);
    expect(safeLogoUrl('javascript:alert(1)')).toBeNull();
    expect(safeLogoUrl('data:image/png;base64,iVBORw0KGgo=')).toMatch(/^data:image\/png/);
    expect(safeLogoUrl('data:text/html;base64,PGI+')).toBeNull();
  });
});

it('offers five themes, each described', () => {
  expect(THEME_IDS).toHaveLength(5);
  for (const t of THEMES) expect(t.description.length).toBeGreaterThan(10);
});
