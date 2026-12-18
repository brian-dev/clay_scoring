import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { EventSetup } from '../admin/adminApi.ts';
import { errText } from '../admin/AdminApp.tsx';
import { getAdminApi } from '../lib/env.ts';
import { dollars, PAY_METHODS } from '../side/sideApi.ts';
import { buildReport, moneyCsv, scoresCsv, type ReportSource, type ShootReport, type TargetRow } from './report.ts';

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n)}%`);
const one = (n: number | null) => (n === null ? '—' : (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, ''));
const count = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? word : many}`;
const minutes = (n: number | null) => {
  if (n === null) return '—';
  const m = Math.round(n);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const longDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const clock = (seconds: number, withDay: boolean) =>
  new Date(seconds * 1000).toLocaleString('en-US', { ...(withDay ? { month: 'short', day: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' });
const ORDINAL = ['', '1st', '2nd', '3rd'];

function save(name: string, text: string) {
  const a = document.createElement('a');
  // The mark at the start tells Excel the file is UTF-8, so names like Muñoz come out right.
  a.href = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const Tile = ({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) => (
  <div className="rtile"><span className="lab">{label}</span><b>{value}</b>{note && <small>{note}</small>}</div>
);

/** A share with a bar behind the number; the number carries the meaning. */
const Share = ({ value }: { value: number | null }) => (
  <span className="rshare"><span className="rbar" aria-hidden="true"><i style={{ width: `${value ?? 0}%` }} /></span><span>{pct(value)}</span></span>
);

const Section = ({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) => (
  <section className="card stack rsec" aria-label={title}>
    <h2>{title}</h2>
    {intro && <p className="muted small" style={{ margin: 0 }}>{intro}</p>}
    {children}
  </section>
);

function Targets({ title, rows }: { title: string; rows: TargetRow[] }) {
  return (
    <div>
      <h3>{title}</h3>
      <table className="tbl rtbl">
        <thead><tr><th>Station</th><th>Target</th><th>Broken</th></tr></thead>
        <tbody>{rows.map((t) => <tr key={`${t.station}-${t.target}`}><td>{t.station}</td><td>{t.target}</td><td><Share value={t.pct} /></td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Body({ r }: { r: ShootReport }) {
  const { turnout: t, numbers: n, day } = r;
  const several = (r.standings.games?.length ?? 0) > 1;
  const span = day.first !== null && day.last !== null ? day.last - day.first : 0;
  const days = day.first !== null && day.last !== null && new Date(day.first * 1000).toDateString() !== new Date(day.last * 1000).toDateString();
  const hasMinutes = r.stations.some((s) => s.minutes !== null);
  const slowest = [...r.stations].filter((s) => s.minutes !== null).sort((a, b) => b.minutes! - a.minutes!)[0];
  const missing = [t.noShow && `${t.noShow} didn’t shoot`, t.withdrawn && `${t.withdrawn} withdrew`, t.unfinished && `${t.unfinished} didn’t finish`].filter(Boolean).join(', ');
  return (
    <>
      <div className="rtiles">
        <Tile label="Shooters" value={t.shot} note={`of ${t.registered} registered${missing ? ` · ${missing}` : ''}`} />
        <Tile label={several ? 'Average High Overall' : 'Average score'} value={n.average === null ? '—' : <>{one(n.average)}<em>/{n.targets}</em></>} note={n.average === null ? 'nobody finished' : `${pct(n.averagePct)} · ${count(n.finished, 'finished round')}`} />
        <Tile label="Top score" value={n.high === null ? '—' : <>{n.high}<em>/{n.targets}</em></>} note={r.winners[0]?.places.filter((p) => p.rank === 1).map((p) => p.name).join(', ')} />
        <Tile label="Targets shot" value={r.targetsThrown.toLocaleString('en-US')} note={`${pct(r.hitPct)} broken`} />
        {r.side.games.length > 0 && <Tile label="Side games took in" value={dollars(r.side.total)} note={r.side.byMethod.map((m) => `${dollars(m.amount)} ${PAY_METHODS.find((p) => p.id === m.method)?.label.toLowerCase()}`).join(' · ') || 'no payments recorded'} />}
      </div>

      {r.winners.length > 0 && (
        <Section title="Winners">
          <div className="rgrid">
            {r.winners.map((w, i) => (
              <div key={`${w.title}-${i}`}>
                <h3>{w.title}</h3>
                <ol className="rplaces">
                  {w.places.map((p, k) => (
                    <li key={`${p.name}-${k}`}><span className="mono">{ORDINAL[p.rank] ?? `${p.rank}th`}</span><span>{p.name}{p.note && <small> {p.note}</small>}</span><b className="mono">{p.score}</b></li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </Section>
      )}

      {r.games.length > 1 && (
        <Section title="Games">
          <div className="scroll"><table className="tbl rtbl">
            <thead><tr><th>Game</th><th>Shooters</th><th>Targets</th><th>Average</th><th>Top score</th></tr></thead>
            <tbody>{r.games.map((g) => <tr key={g.name}><td>{g.name}</td><td>{g.shooters}</td><td>{g.targets}</td><td>{one(g.average)}{g.average !== null && <small> {pct((g.average / g.targets) * 100)}</small>}</td><td>{g.high ?? '—'}</td></tr>)}</tbody>
          </table></div>
        </Section>
      )}

      {r.divisions.length > 0 && (
        <Section title="Divisions">
          <div className="scroll"><table className="tbl rtbl">
            <thead><tr><th>Division</th><th>Shooters</th><th>Average</th><th>Top score</th></tr></thead>
            <tbody>{r.divisions.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.shooters}</td><td>{one(d.average)}</td><td>{d.high ?? '—'}</td></tr>)}</tbody>
          </table></div>
        </Section>
      )}

      {r.targetsThrown > 0 && (
        <Section title="Stations and targets">
          <div className="scroll"><table className="tbl rtbl">
            <thead><tr><th>Station</th>{several && <th>Game</th>}<th>Targets</th><th>Broken</th><th>Hardest target</th>{hasMinutes && <th>Time per squad</th>}</tr></thead>
            <tbody>
              {r.stations.map((s) => (
                <tr key={s.id}>
                  <td><b className="mono">{s.number}</b> {s.name}</td>{several && <td>{s.game}</td>}<td>{s.targets}</td><td><Share value={s.pct} /></td>
                  <td>{s.hardest ? `Target ${s.hardest.target} (${pct(s.hardest.pct)})` : '—'}</td>{hasMinutes && <td>{minutes(s.minutes)}</td>}
                </tr>
              ))}
            </tbody>
          </table></div>
          {r.hardest.length > 1 && <div className="rgrid"><Targets title="Hardest targets" rows={r.hardest} /><Targets title="Easiest targets" rows={r.easiest} /></div>}
          {r.kinds.length > 0 && (
            <div>
              <h3>Singles and pairs</h3>
              <div className="scroll"><table className="tbl rtbl">
                <thead><tr><th>Thrown as</th><th>Targets</th><th>Broken</th><th>Hit both</th><th>Hit one</th><th>Missed both</th></tr></thead>
                <tbody>{r.kinds.map((k) => {
                  const of = (x: number) => (k.pairs ? pct((x / k.pairs.thrown) * 100) : '—');
                  return <tr key={k.kind}><td>{k.label}</td><td>{k.shots.toLocaleString('en-US')}</td><td><Share value={k.pct} /></td><td>{of(k.pairs?.both ?? 0)}</td><td>{of(k.pairs?.one ?? 0)}</td><td>{of(k.pairs?.none ?? 0)}</td></tr>;
                })}</tbody>
              </table></div>
            </div>
          )}
        </Section>
      )}

      {day.first !== null && day.last !== null && (
        <Section title="How the day ran">
          <dl className="rfacts">
            <div><dt>First target</dt><dd>{clock(day.first, days)}</dd></div>
            <div><dt>Last target</dt><dd>{clock(day.last, days)}{!days && span > 0 && <small> {minutes(span / 60)} in all</small>}</dd></div>
            {day.averageSquadMinutes !== null && <div><dt>Average squad</dt><dd>{minutes(day.averageSquadMinutes)} first target to last</dd></div>}
            {slowest && <div><dt>Slowest station</dt><dd>{slowest.number} {slowest.name} <small>{minutes(slowest.minutes)} per squad</small></dd></div>}
            <div><dt>Disputes</dt><dd>{day.disputes.raised === 0 ? 'None' : <>{day.disputes.raised} <small>{[day.disputes.upheld && `${day.disputes.upheld} upheld`, day.disputes.changed && `${day.disputes.changed} changed`, day.disputes.open && `${day.disputes.open} still open`].filter(Boolean).join(', ')}</small></>}</dd></div>
            <div><dt>Corrected scores</dt><dd>{day.corrections || 'None'}</dd></div>
            {day.conflicts > 0 && <div><dt>Scored on two phones</dt><dd>{count(day.conflicts, 'target')} <small>the later score counts</small></dd></div>}
          </dl>
          <div className="rgrid">
            {day.squads.length > 0 && (
              <div>
                <h3>Squads</h3>
                <table className="tbl rtbl">
                  <thead><tr><th>Squad</th><th>Started</th><th>Finished</th><th>Time</th></tr></thead>
                  <tbody>{day.squads.map((q) => <tr key={q.number}><td>{q.number}</td><td>{clock(q.start, days)}</td><td>{clock(q.end, days)}</td><td>{minutes(q.minutes)}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            {day.volunteers.length > 0 && (
              <div>
                <h3>Who scored</h3>
                <table className="tbl rtbl">
                  <thead><tr><th>Name</th><th>Targets</th><th>Squads scored</th></tr></thead>
                  <tbody>{day.volunteers.map((v) => <tr key={v.id}><td>{v.name}{v.role && v.role !== 'Scorer' && <small className="muted"> {v.role}</small>}</td><td>{v.targets.toLocaleString('en-US')}</td><td>{v.stations}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        </Section>
      )}

      {r.side.games.length > 0 && (
        <Section title="Side games" intro="Money taken in, as recorded with each game. Prizes and costs aren’t recorded in Birdline, so they aren’t taken off.">
          <div className="scroll"><table className="tbl rtbl">
            <thead><tr><th>Game</th><th>Players</th><th>Played</th><th>Winner</th><th>Money in</th></tr></thead>
            <tbody>
              {r.side.games.map((g) => <tr key={g.id}><td>{g.name}</td><td>{g.players}</td><td>{g.entries} {g.entries === 1 ? g.entriesLabel.replace(/ies$/, 'y').replace(/s$/, '') : g.entriesLabel}</td><td>{g.winners}</td><td className="mono">{dollars(g.money)}</td></tr>)}
              <tr className="rtotal"><td colSpan={4}>Total</td><td className="mono">{dollars(r.side.total)}</td></tr>
            </tbody>
          </table></div>
        </Section>
      )}

      <Section title="Compared with past shoots" intro={r.past.length ? 'Your club’s earlier locked events. Averages are a share of the targets, so shoots of different sizes compare.' : undefined}>
        {r.past.length === 0 ? <p className="muted" style={{ margin: 0 }}>No earlier locked shoots to compare with yet. They’ll show here from your next one.</p> : (
          <div className="scroll"><table className="tbl rtbl">
            <thead><tr><th>Shoot</th><th>Shooters</th><th>Targets</th><th>Average</th><th>Top score</th><th>Side games</th></tr></thead>
            <tbody>{r.past.map((p) => (
              <tr key={p.id} className={p.current ? 'rnow' : ''}>
                <td>{p.name}{p.current && <small> this shoot</small>}{p.date && <small className="muted rdate">{longDate(p.date)}</small>}</td>
                <td>{p.numbers?.shooters ?? '—'}</td><td>{p.numbers?.targets ?? '—'}</td><td><Share value={p.numbers?.averagePct ?? null} /></td><td>{p.numbers?.high ?? '—'}</td><td className="mono">{dollars(p.sideMoney)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Section>
    </>
  );
}

/** Organizers only: what happened at the shoot, to read, print or download. */
export function ReportPanel({ setup }: { setup: EventSetup }) {
  const [source, setSource] = useState<ReportSource | null>(null);
  const [report, setReport] = useState<ShootReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { id, status } = setup.event;
  const load = useCallback(() => {
    setError(null);
    getAdminApi().loadReport(id).then((s) => { setReport(buildReport(s)); setSource(s); }, (e) => setError(errText(e)));
  }, [id]);
  useEffect(load, [load, status]);

  // A printed report gets normal page margins (squad cards and signs print edge to edge).
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = '@media print { @page { size: letter; margin: 0.6in; } }';
    document.head.append(style);
    return () => style.remove();
  }, []);

  if (error) return <div className="error" role="alert">{error} <button type="button" className="link-btn" onClick={load}>Try again</button></div>;
  if (!report || !source) return <p className="muted">Putting the report together…</p>;
  const e = source.raw.event;
  const file = `${e.name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}${e.event_date ? ` ${e.event_date}` : ''}`;
  const empty = report.turnout.shot === 0 && report.side.games.length === 0;
  return (
    <div className="stack report">
      <header className="card stack rhead">
        <span className="eyebrow">Shoot report</span>
        <h1>{e.name}</h1>
        <p className="muted" style={{ margin: 0 }}>{[e.event_date && longDate(e.event_date), e.venue].filter(Boolean).join(' · ')}</p>
        <p style={{ margin: 0 }}>
          {report.closed
            ? <>Final results{e.locked_at && <>, locked {new Date(e.locked_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</>}.</>
            : <><b>So far.</b> This event is still open, so these numbers can change. Set its status to Locked on the <Link to={`/admin/${id}/event`}>Event tab</Link> for the final report.</>}
        </p>
        {source.sample && <div className="note">Sample scores: nothing has been scored in this demo yet.</div>}
        <div className="row-form noprint">
          <button type="button" className="btn btn-clay btn-sm" onClick={() => window.print()} disabled={empty}>Print or save as PDF</button>
          <button type="button" className="btn btn-ink btn-sm" onClick={() => save(`${file} scores.csv`, scoresCsv(source))} disabled={report.turnout.registered === 0}>Download scores</button>
          {report.side.games.some((g) => g.payments > 0) && (
            <button type="button" className="btn btn-ink btn-sm" onClick={() => save(`${file} side game money.csv`, moneyCsv(source.raw))}>Download side game money</button>
          )}
        </div>
        <p className="muted small noprint" style={{ margin: 0 }}>Only this event’s organizers can see this page. Downloads open in Excel or Google Sheets.</p>
      </header>
      {empty ? <p className="muted">Nothing has been scored yet. The report fills in as scores arrive.</p> : <Body r={report} />}
    </div>
  );
}
