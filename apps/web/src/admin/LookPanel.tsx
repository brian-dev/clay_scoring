import {
  BRAND_MARKS,
  normalizeBranding,
  SPONSOR_MAX,
  TAGLINE_MAX,
  THEMES,
  themeInfo,
  TITLE_MAX,
  type Branding,
  type BrandMark as Mark,
  type ThemeId,
} from '@slayin/core';
import { useRef, useState, type FormEvent } from 'react';
import { BrandMark } from '../components/Brand.tsx';
import { useNotify } from '../lib/toast.tsx';
import { useBranding } from '../lib/branding.ts';
import { getAdminApi } from '../lib/env.ts';
import type { EventSetup } from './adminApi.ts';
import { errText } from './AdminApp.tsx';

/** Colours and type shown on each theme card (a small picture of the header band). */
const PREVIEW: Record<ThemeId, { band: string; accent: string; gold: string; font: string; weight: number }> = {
  birdline: { band: '#121a22', accent: '#e0582a', gold: '#d9a441', font: "'Bricolage Grotesque', sans-serif", weight: 800 },
  frontier: { band: '#16202a', accent: '#d4581c', gold: '#d9b24f', font: "'Rye', serif", weight: 400 },
  varsity: { band: '#0e2a5e', accent: '#c8102e', gold: '#f2b81b', font: "'Big Shoulders Display', sans-serif", weight: 800 },
  timber: { band: '#1e2b22', accent: '#e8641b', gold: '#d6b04c', font: "'Oswald', sans-serif", weight: 600 },
  clubhouse: { band: '#2b1a1f', accent: '#8c2f39', gold: '#b08d57', font: "'Playfair Display', serif", weight: 700 },
};

const MARK_LABEL: Record<Mark, string> = { clay: 'Clay target', sabers: 'Crossed sabers', shells: 'Shotgun shells', none: 'No mark' };

/** Organizer console: pick a theme for the event and make it the club's own. Previews live on this page. */
export function LookPanel({ setup, onChange }: { setup: EventSetup; onChange: () => Promise<void> }) {
  return (
    <LookForm
      logoFolder={setup.event.id}
      name={setup.event.name}
      initial={setup.event.branding}
      onSave={async (look) => {
        await getAdminApi().updateEvent(setup.event.id, { branding: look });
        await onChange();
      }}
      savedText="Look saved. Scorer phones, leaderboards and the TV switch over within a minute."
      tv
    />
  );
}

/** Theme, title, colour, mark and logo, for an event or a club. `tv` adds what only the clubhouse TV shows. */
export function LookForm({ logoFolder, name, initial, onSave, savedText, tv = false }: {
  /** The event's or club's id; its logos are stored under it. */
  logoFolder: string;
  name: string;
  initial: Branding;
  onSave: (look: Branding) => Promise<void>;
  savedText: string;
  tv?: boolean;
}) {
  const api = getAdminApi();
  const [b, setB] = useState<Branding>(initial);
  const [sponsorText, setSponsorText] = useState(initial.sponsors.join('\n'));
  const setMsg = useNotify();
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const draft = normalizeBranding({ ...b, sponsors: sponsorText.split('\n') }, name);
  useBranding(draft); // the whole page previews the look while editing

  const pickTheme = (id: ThemeId) => {
    // Switching themes also switches to that theme's mark, unless a logo is in use.
    setB({ ...b, theme: id, mark: b.mark === themeInfo(b.theme).defaultMark ? themeInfo(id).defaultMark : b.mark });
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setMsg(null);
    try {
      const url = await api.uploadLogo(logoFolder, file);
      setB((cur) => ({ ...cur, logoUrl: url }));
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await onSave(draft);
      setMsg({ ok: true, text: savedText });
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    }
  };

  return (
    <form className="stack" onSubmit={save}>

      <fieldset className="card stack themes" aria-label="Theme">
        <span className="eyebrow">Theme</span>
        <div className="theme-grid">
          {THEMES.map((t) => {
            const p = PREVIEW[t.id];
            return (
              <label key={t.id} className={`theme-card${b.theme === t.id ? ' on' : ''}`}>
                <input type="radio" name="theme" checked={b.theme === t.id} onChange={() => pickTheme(t.id)} />
                <span className="swatch" style={{ background: p.band, borderBottomColor: p.accent }} aria-hidden="true">
                  <span style={{ fontFamily: p.font, fontWeight: p.weight, color: '#fff' }}>{t.label}</span>
                  <span className="chips">
                    <i style={{ background: p.accent }} />
                    <i style={{ background: p.gold }} />
                  </span>
                </span>
                <b>{t.label}</b>
                <small>{t.description}</small>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="card stack">
        <span className="eyebrow">Name and words</span>
        <label className="field">
          <span>Title in the header</span>
          <input className="text" value={b.title} maxLength={TITLE_MAX} placeholder={name} onChange={(e) => setB({ ...b, title: e.target.value })} />
        </label>
        {tv && <label className="field">
          <span>Tagline (TV ticker)</span>
          <input className="text" value={b.tagline ?? ''} maxLength={TAGLINE_MAX} placeholder="Benefiting our youth shooting team" onChange={(e) => setB({ ...b, tagline: e.target.value || null })} />
        </label>}
      </div>

      <div className="card stack">
        <span className="eyebrow">Colour, mark and logo</span>
        <div className="check-row">
          <label>
            <input type="checkbox" checked={!!b.accent} onChange={(e) => setB({ ...b, accent: e.target.checked ? PREVIEW[b.theme].accent : null })} />
            <span>Use our own accent colour</span>
          </label>
          {b.accent && <input type="color" value={b.accent} aria-label="Accent colour" onChange={(e) => setB({ ...b, accent: e.target.value })} />}
        </div>
        <p className="muted small" style={{ margin: 0 }}>The accent colours buttons, the LIVE badge and the line under the header. Leave it off to use the theme's colour.</p>

        <fieldset className="choice mark-choice" aria-label="Mark">
          <legend>Mark next to the title</legend>
          <div className="marks">
            {BRAND_MARKS.map((m) => (
              <label key={m} className={draft.mark === m && !draft.logoUrl ? 'on' : ''}>
                <input type="radio" name="mark" checked={b.mark === m} onChange={() => setB({ ...b, mark: m })} disabled={!!b.logoUrl} />
                <span className="mk" style={{ color: 'var(--clay)' }}><BrandMark mark={m} logoUrl={null} title="" /></span>
                <small>{MARK_LABEL[m]}</small>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="logo-row">
          {b.logoUrl ? (
            <>
              <img className="logo-preview" src={b.logoUrl} alt="Your logo" />
              <button type="button" className="btn btn-line" onClick={() => setB({ ...b, logoUrl: null })}>Remove logo</button>
            </>
          ) : (
            <label className="btn btn-line">
              {uploading ? 'Uploading…' : 'Upload a logo'}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void upload(e.target.files?.[0])} />
            </label>
          )}
        </div>
        <p className="muted small" style={{ margin: 0 }}>PNG, JPEG or WebP up to 512 KB. A logo with a transparent background looks best on the dark header. It replaces the mark.</p>
      </div>

      {tv && <div className="card stack">
        <span className="eyebrow">Sponsors</span>
        <label className="field">
          <span>Sponsor names for the TV, one per line (up to {SPONSOR_MAX})</span>
          <textarea className="text sponsors" rows={5} value={sponsorText} onChange={(e) => setSponsorText(e.target.value)} placeholder={'Title sponsor\nCountry Feed & Supply'} />
        </label>
        <p className="muted small" style={{ margin: 0 }}>Leave it empty to hide the sponsor rail.</p>
      </div>}

      <button className="btn btn-clay">Save look</button>
    </form>
  );
}
