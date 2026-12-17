import { normalizeBranding, type StandingsFile } from '@slayin/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BrandTitle } from '../components/Brand.tsx';
import { useBranding } from '../lib/branding.ts';
import { isDemo } from '../lib/env.ts';
import { diffStandings, type Mover, type RowChange } from './movement.ts';
import { AnimatedNumber, ClayBurst, TvSky, useFlip } from './tvMotion.tsx';
import { useStandings } from './useStandings.ts';
import { useEventScope } from './eventScope.tsx';
import { keepSlide, tvSlides, TV_SLIDE_SECONDS, type TvSlide } from './tvSlides.ts';

// The demo changes every few seconds, so its effects fade sooner and don't pile up.
const HIGHLIGHT_MS = isDemo ? 2_600 : 8_000;
const LEADER_MS = isDemo ? 2_800 : 7_000;
const FLASH_MS = isDemo ? 2_400 : 4_000;
const MAX_TICKER = 8;

const shortDiv = (d: string | null) => (d ?? '').replace('Intermediate', 'Intermed.').replace(' Male', ' M').replace(' Female', ' F');

/** Full-screen clubhouse TV board with motion: rows slide to new places, scores count up, movers get arrows. */
export function TvPage() {
  const [params] = useSearchParams();
  // Demo only: ?demoInterval=3000 refreshes more often (pair it with ?demoSpeed=N to run the shoot faster).
  const demoInterval = isDemo ? Math.max(1000, Number(params.get('demoInterval')) || 0) : 0;
  const { data, error } = useStandings(demoInterval || 15_000);
  const { notFound } = useEventScope();
  const branding = data ? data.branding ?? normalizeBranding(undefined, data.eventName) : null;
  useBranding(branding ?? undefined);

  const prev = useRef<StandingsFile | null>(null);
  const [changes, setChanges] = useState<Map<string, RowChange>>(new Map());
  const [ticker, setTicker] = useState<Mover[]>([]);
  const [leader, setLeader] = useState<{ name: string; total: number; key: number } | null>(null);
  const [flashDivs, setFlashDivs] = useState<Set<string>>(new Set());

  // Each new snapshot: work out what moved, then let timers fade the effects out.
  useEffect(() => {
    if (!data) return;
    const before = prev.current;
    const m = diffStandings(before, data);
    prev.current = data;
    if (m.changes.size) setChanges(m.changes);
    if (m.movers.length) setTicker((t) => [...m.movers, ...t].slice(0, MAX_TICKER));
    if (m.newLeader) setLeader({ name: m.newLeader.name, total: m.newLeader.total, key: Date.now() });
    if (before) {
      const was = new Map(before.divisions.map((d) => [d.id, d.rows[0]?.shooterId]));
      const flipped = data.divisions.filter((d) => was.get(d.id) && d.rows[0] && was.get(d.id) !== d.rows[0].shooterId).map((d) => d.id);
      if (flipped.length) setFlashDivs(new Set(flipped));
    }
  }, [data]);

  useEffect(() => {
    if (!changes.size) return;
    const t = setTimeout(() => setChanges(new Map()), HIGHLIGHT_MS);
    return () => clearTimeout(t);
  }, [changes]);
  useEffect(() => {
    if (!leader) return;
    const t = setTimeout(() => setLeader(null), LEADER_MS);
    return () => clearTimeout(t);
  }, [leader]);
  useEffect(() => {
    if (!flashDivs.size) return;
    const t = setTimeout(() => setFlashDivs(new Set()), FLASH_MS);
    return () => clearTimeout(t);
  }, [flashDivs]);

  const top = useMemo(() => data?.overall.filter((r) => !r.withdrawn).slice(0, 10) ?? [], [data]);
  const listRef = useRef<HTMLElement>(null);
  useFlip(listRef, top.map((r) => r.shooterId).join());

  // Right side: a carousel of panels (division leaders, games, teams, Lewis Class, side games),
  // each sized to fit the screen. ?tvSeconds=N changes how long each one stays up.
  const seconds = Math.max(3, Number(params.get('tvSeconds')) || TV_SLIDE_SECONDS);
  const slides = useMemo(() => tvSlides(data), [data]);
  const [slideKey, setSlideKey] = useState<string | null>(null);
  const idx = keepSlide(slides, slideKey);
  const slide = slides[idx];
  // The timer restarts only when the panel changes, not on every data refresh.
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  const shownKey = slide?.key ?? null;
  const many = slides.length > 1;
  useEffect(() => {
    if (!many) return;
    const t = setTimeout(() => {
      const list = slidesRef.current;
      const at = keepSlide(list, shownKey);
      setSlideKey(list[(at + 1) % list.length]!.key);
    }, seconds * 1000);
    return () => clearTimeout(t);
  }, [shownKey, many, seconds]);

  const tickerItems = ticker.length
    ? ticker.map((m) => ({ key: `${m.kind}-${m.shooterId}-${m.text}`, text: m.text, kind: m.kind }))
    : [
        { key: 'i1', text: data ? `${data.courseTargets} targets · ${data.stationCount} stations` : 'Welcome', kind: 'info' as const },
        { key: 'i2', text: 'Follow your own scores: scan the QR code on your squad card', kind: 'info' as const },
        ...(branding?.tagline ? [{ key: 'i3', text: branding.tagline, kind: 'info' as const }] : []),
      ];
  const scenic = branding?.theme === 'frontier';
  const sponsors = branding?.sponsors ?? [];

  return (
    <div className="tv">
      <header className={`tv-head${scenic ? '' : ' plain'}`}>
        {scenic && <TvSky />}
        <div className="ttl">
          {branding && <BrandTitle branding={branding} />}
          <span className="lab">{data?.final ? 'Final results' : 'Live standings'}</span>
        </div>
        <div className="meta">
          <span className="live pulse">LIVE</span>
          <br />
          {data && <span className="mono">{data.squadsOnCourse} squads on course · {data.squadsFinished} finished</span>}
        </div>
        {leader && (
          <div className="leader-banner" key={leader.key} role="status">
            <ClayBurst />
            <span className="lab">New leader</span>
            <span className="disp">{leader.name}</span>
            <span className="disp score">{leader.total}</span>
            <ClayBurst />
          </div>
        )}
      </header>

      {notFound ? <p className="tv-msg">No event uses this address. Check the link on the event's printed cards.</p> : error && <p className="tv-msg">{error}</p>}
      {data && (
        <div className="tv-body">
          <section ref={listRef}>
            <h4>High overall · Top 10</h4>
            {top.map((r, i) => {
              const c = changes.get(r.shooterId);
              const cls = ['tvr', i === 0 ? 'first' : '', c && c.rankDelta > 0 ? 'up' : '', c && c.rankDelta < 0 ? 'down' : '', c && c.scoreDelta > 0 ? 'scored' : ''].join(' ');
              return (
                <div className={cls} key={r.shooterId} data-flip-key={r.shooterId}>
                  <span className="rk">{r.rank}</span>
                  <span className="nm">
                    {r.name}
                    {c && c.rankDelta > 0 && <span className="delta up">▲{c.rankDelta}</span>}
                    {c && c.rankDelta < 0 && <span className="delta down">▼{-c.rankDelta}</span>}
                    {c?.justFinished && <span className="delta fin">FINAL</span>}
                  </span>
                  <span className="dv">{shortDiv(r.division)}</span>
                  <span className="pr">{r.progress}</span>
                  <AnimatedNumber value={r.total} className="sc" />
                </div>
              );
            })}
          </section>
          <section className="tv-carousel" aria-roledescription="carousel" aria-label="More results">
            {slide && (
              <>
                <h4>
                  {slide.title}
                  {slide.page && <span className="pg"> · {slide.page}</span>}
                </h4>
                <div className="tv-slide" key={slide.key} aria-live="off">
                  <SlideBody slide={slide} flashDivs={flashDivs} />
                </div>
                {slides.length > 1 && (
                  <div className="tv-dots" aria-label={`Panel ${idx + 1} of ${slides.length}`}>
                    {slides.map((s2, i) => (
                      <span key={s2.key} className={i === idx ? 'on' : ''} title={s2.title}>
                        {i === idx && <i style={{ animationDuration: `${seconds}s` }} />}
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <div className="tv-ticker" aria-label="Latest moves">
        <span className="tlab lab">{ticker.length ? 'On the move' : branding?.title ?? 'Live'}</span>
        <div className="track">
          <div className="belt" key={tickerItems.map((t) => t.key).join('|')}>
            {[0, 1].map((copy) => (
              <span className="run" key={copy} aria-hidden={copy === 1}>
                {tickerItems.map((t) => (
                  <span className={`item ${t.kind}`} key={t.key}>{t.text}</span>
                ))}
              </span>
            ))}
          </div>
        </div>
      </div>

      {sponsors.length > 0 && (
        <footer className="tv-spons">
          <span className="lab">Thank you to our sponsors</span>
          {sponsors.map((s, i) => (
            <span className="slot" key={i}>{s}</span>
          ))}
        </footer>
      )}
    </div>
  );
}

function SlideBody({ slide, flashDivs }: { slide: TvSlide; flashDivs: Set<string> }) {
  if (slide.kind === 'divisions') {
    return (
      <div className="dcards">
        {slide.divisions.map((d) => (
          <div className={`dc${flashDivs.has(d.id) ? ' flash' : ''}`} key={d.id}>
            <div className="k">{d.name}</div>
            {d.rows.filter((r) => !r.withdrawn).slice(0, 3).map((r, i) => (
              <div className={`rw${i ? ' second' : ''}`} key={r.shooterId}>
                {i === 0 ? <b>{r.name}</b> : <span>{r.name}</span>}
                <AnimatedNumber value={r.total} className="disp" />
              </div>
            ))}
            {d.rows.length === 0 && <div className="rw second"><span>—</span></div>}
          </div>
        ))}
      </div>
    );
  }
  return (
    <>
      {slide.rows.length === 0 && <p className="tv-empty">{slide.empty}</p>}
      {slide.rows.map((r, i) => (
        <div className={`tm${i === 0 ? ' first' : ''}`} key={r.key}>
          <span className="rk">{r.rank}</span>
          <span className="nm">{r.name}{r.sub && <small>{r.sub}</small>}</span>
          <span className="s">{r.score}</span>
        </div>
      ))}
      {slide.note && <p className="tv-note">{slide.note}</p>}
    </>
  );
}
