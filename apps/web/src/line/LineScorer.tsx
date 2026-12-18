import {
  displayName, lineHits, lineThrown, lineTurns, nextTurn, setMarks, standAt, standMarks, turnMarks,
  type LineOrder, type LineShooter,
} from '@slayin/core';
import { useEffect, useMemo, useState } from 'react';
import type { EventPack, LineGame } from '../lib/eventPack.ts';
import { payloadOf, type LineRoundsApi } from '../lib/lineApi.ts';
import type { Outbox } from '../lib/outbox.ts';
import { deviceId } from '../lib/session.ts';
import { useNotify } from '../lib/toast.tsx';
import { LineRoundsList } from './LineRoundsList.tsx';
import { LineSheet } from './LineSheet.tsx';

/** The round being scored, kept on the phone after every tap. */
interface LiveRound {
  id: string;
  gameId: string;
  scoreRound: number;
  startedAt: string;
  order: LineOrder;
  /** Last version handed to the outbox. */
  rev: number;
  shooters: LineShooter[];
  /** The rotation the line has moved to (from 0). */
  rotation: number;
  /** Earlier score sheets, for Undo. */
  past: LineShooter[][];
}

const keyFor = (gameId: string) => `cs.line.${gameId}`;
function load(gameId: string, scoreRound: number): LiveRound | null {
  try {
    const r = JSON.parse(localStorage.getItem(keyFor(gameId)) ?? 'null') as LiveRound | null;
    return r && r.scoreRound === scoreRound ? r : null;
  } catch {
    return null;
  }
}
function store(gameId: string, r: LiveRound | null) {
  try {
    if (r) localStorage.setItem(keyFor(gameId), JSON.stringify(r));
    else localStorage.removeItem(keyFor(gameId));
  } catch {
    /* storage blocked: the round lives in memory */
  }
}

const turnName = (count: number, turn: number, sizes: readonly number[]) => {
  if (count === 1) return sizes.filter((n) => n === 1).length > 1 ? `Single ${sizes.slice(0, turn + 1).filter((n) => n === 1).length}` : 'Single';
  return sizes.filter((n) => n === 2).length > 1 ? `Pair ${sizes.slice(0, turn + 1).filter((n) => n === 2).length}` : 'Pair';
};

/**
 * 5-Stand for one scorer: put up to five shooters on the line, then score turn by turn. The app
 * walks down the line, says when to move over a stand, and works with no signal.
 */
export function LineScorer({
  game,
  pack,
  outbox,
  onQueued,
  rounds,
  canFix,
  onLeave,
}: {
  game: LineGame;
  pack: EventPack;
  outbox: Outbox;
  onQueued: () => void;
  rounds: LineRoundsApi;
  canFix: boolean;
  onLeave: () => void;
}) {
  const notify = useNotify();
  const [round, setRound] = useState<LiveRound | null>(() => load(game.id, pack.scoreRound));
  const [line, setLine] = useState<string[]>([]);
  const [order, setOrder] = useState<LineOrder>(game.order);
  const [find, setFind] = useState('');
  const [finished, setFinished] = useState(0);
  const [shotHere, setShotHere] = useState<Record<string, number>>({});
  const [checking, setChecking] = useState(false);

  const names = useMemo(() => new Map(pack.shooters.map((s) => [s.id, s])), [pack]);
  const name = (id: string) => {
    const s = names.get(id);
    return s ? displayName(s) : 'Removed shooter';
  };
  const size = game.stands.length;
  const targets = game.stands.reduce((n, s) => n + s.targetCount, 0);
  const shot = (id: string) => Math.max(game.shot[id] ?? 0, shotHere[id] ?? 0);

  const update = (next: LiveRound | null) => {
    store(game.id, next);
    setRound(next);
  };
  /** Hands the whole round to the outbox; returns it with its new version number. */
  const send = async (r: LiveRound, status: 'running' | 'final' | 'void'): Promise<LiveRound> => {
    const next = { ...r, rev: r.rev + 1 };
    update(next);
    await outbox.add({ kind: 'line', payload: payloadOf(next, status, { round: r.scoreRound, device_id: deviceId() }) });
    onQueued();
    return next;
  };

  // The organizer cleared the scores: a round from before doesn't count any more.
  const stale = !!round && round.scoreRound !== pack.scoreRound;
  useEffect(() => {
    if (!stale) return;
    store(game.id, null);
    setRound(null);
    setShotHere({});
    notify({ ok: false, text: 'The organizer cleared the scores, so this round was dropped. Start a new one.' });
  }, [stale, game.id, notify]);

  const turns = useMemo(() => (round ? lineTurns(game.stands, round.shooters, round.order) : []), [round, game.stands]);
  const at = round ? nextTurn(turns, game.stands, round.shooters) : -1;
  const now = at >= 0 ? turns[at]! : null;
  const moving = !!now && now.rotation > round!.rotation;
  const done = !!round && !now;
  useEffect(() => {
    if (done) setChecking(false);
  }, [done]);

  // ------------------------------------------------------------------ setting up the line
  if (!round) {
    const isOn = (id: string) => line.includes(id);
    const blocked = (id: string) => !game.reentry && shot(id) > 0;
    const groups = pack.squads
      .filter((q) => !q.info.isPractice)
      .flatMap((q) => {
        const out: { key: string; label: string; ids: string[] }[] = [];
        const ids = q.info.shooters.map((s) => s.id);
        for (let i = 0; i < ids.length; i += size) {
          out.push({ key: `${q.info.id}-${i}`, label: `Squad ${q.info.number}${ids.length > size ? ` (${i + 1}–${Math.min(i + size, ids.length)})` : ''}`, ids: ids.slice(i, i + size) });
        }
        return out;
      });
    const addGroup = (g: { label: string; ids: string[] }) => {
      const base = game.pick === 'squads' ? [] : line;
      const free = g.ids.filter((id) => !base.includes(id) && !blocked(id));
      const next = [...base, ...free].slice(0, size);
      setLine(next);
      if (!free.length) notify({ ok: false, text: g.ids.every(blocked) ? `${g.label} has already shot this.` : `${g.label} is already on the line.` });
      else if (base.length + free.length > size) notify({ ok: false, text: `The line holds ${size}. Some of ${g.label} didn't fit.` });
    };
    const q = find.trim().toLowerCase();
    const hits = q ? pack.shooters.filter((s) => `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) && !isOn(s.id)).slice(0, 8) : [];
    const move = (i: number, by: number) => {
      const next = [...line];
      const [x] = next.splice(i, 1);
      next.splice(i + by, 0, x!);
      setLine(next);
    };
    return (
      <div className="stack">
        <div className="card stack">
          <span className="eyebrow">{game.name} · {targets} targets</span>
          <h2>Who’s on the line?</h2>
          <ol className="line-slots" aria-label="The line">
            {Array.from({ length: size }, (_, i) => (
              <li key={i} className={line[i] ? '' : 'empty'}>
                <span className="lab">Stand {i + 1}</span>
                <span className="nm">{line[i] ? name(line[i]) : 'Empty'}</span>
                {line[i] && (
                  <span className="line-move">
                    <button type="button" aria-label={`Move ${name(line[i])} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                    <button type="button" aria-label={`Move ${name(line[i])} down`} disabled={i === line.length - 1} onClick={() => move(i, 1)}>↓</button>
                    <button type="button" aria-label={`Take ${name(line[i])} off the line`} onClick={() => setLine(line.filter((x) => x !== line[i]))}>✕</button>
                  </span>
                )}
              </li>
            ))}
          </ol>
          {groups.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="lab muted small">{game.pick === 'squads' ? 'Pick a squad' : 'Fill from a squad'}</span>
              <div className="chips">
                {groups.map((g) => {
                  const shotAll = g.ids.length > 0 && g.ids.every((id) => shot(id) > 0);
                  return (
                    <button key={g.key} type="button" className="chip squad-chip" onClick={() => addGroup(g)}>
                      {g.label}{shotAll ? ' ✓' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {game.pick === 'any' && (
            <div className="stack" style={{ gap: 6 }}>
              <label className="field">
                <span>Or find a shooter</span>
                <input className="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Start typing a name" autoComplete="off" autoCorrect="off" />
              </label>
              {q && !hits.length && <p className="muted small" style={{ margin: 0 }}>No one by that name is registered. An organizer can add them on the Shooters tab.</p>}
              {hits.map((s) => (
                <button key={s.id} type="button" className="line-hit" disabled={line.length >= size || blocked(s.id)}
                  onClick={() => {
                    setLine([...line, s.id]);
                    setFind('');
                  }}>
                  <b>{displayName(s)}</b>
                  <span className="muted small">
                    {s.squadNumber ? `Squad ${s.squadNumber}` : 'No squad'}{shot(s.id) ? (game.reentry ? ` · shot ${shot(s.id)}×` : ' · already shot') : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
          <fieldset className="choice" aria-label="Shooting order">
            <legend className="small">Shooting order</legend>
            <label>
              <input type="radio" name="lineOrder" checked={order === 'turns'} onChange={() => setOrder('turns')} />
              <span><b>Down the line, by turn</b><small>Everyone’s single, then everyone’s first pair, then the second.</small></span>
            </label>
            <label>
              <input type="radio" name="lineOrder" checked={order === 'stand'} onChange={() => setOrder('stand')} />
              <span><b>One shooter at a time</b><small>Each shooter shoots their whole stand, then the next one.</small></span>
            </label>
          </fieldset>
          <button
            className="btn btn-clay btn-block"
            disabled={!line.length}
            onClick={() => {
              update({
                id: crypto.randomUUID(), gameId: game.id, scoreRound: pack.scoreRound, startedAt: new Date().toISOString(), order, rev: 0, rotation: 0, past: [],
                shooters: line.map((id, i) => ({ id, stand: i + 1, marks: {} })),
              });
              setLine([]);
              window.scrollTo(0, 0);
            }}
          >
            Start the round
          </button>
        </div>
        <div className="card stack">
          <span className="eyebrow">Rounds so far</span>
          <LineRoundsList api={rounds} gameId={game.id} stands={game.stands} names={names} canFix={canFix} refresh={finished} />
        </div>
        <button className="btn btn-line btn-sm" onClick={onLeave}>Score something else</button>
      </div>
    );
  }

  // ------------------------------------------------------------------ scoring
  const write = (shooters: LineShooter[]) => ({ ...round, shooters, past: [...round.past, round.shooters].slice(-40) });
  const score = (marks: string) => {
    if (!now) return;
    const next = write(setMarks(round.shooters, now.shooter, game.stands[now.stand]!, now.first, marks));
    if (navigator.vibrate) navigator.vibrate(30);
    const after = nextTurn(turns, game.stands, next.shooters);
    // The rotation is finished (or the round is): save it.
    if (after === -1 || turns[after]!.rotation > now.rotation) void send(next, 'running');
    else update(next);
  };
  const undo = () => {
    const before = round.past.at(-1);
    if (!before) return;
    const i = nextTurn(turns, game.stands, before);
    update({ ...round, shooters: before, past: round.past.slice(0, -1), rotation: i === -1 ? round.rotation : Math.min(round.rotation, turns[i]!.rotation) });
    setChecking(false);
  };
  const flip = (si: number, st: number, t: number) => {
    const stand = game.stands[st]!;
    update(write(setMarks(round.shooters, si, stand, t, standMarks(round.shooters[si]!, stand)[t - 1] === 'H' ? 'M' : 'H')));
  };
  const leaveLine = (i: number) => {
    const s = round.shooters[i]!;
    if (!s.left && !confirm(`${name(s.id)} is leaving the line? What they shot stays; the rest isn't scored.`)) return;
    update(write(round.shooters.map((x, k) => (k === i ? { ...x, left: !x.left } : x))));
  };
  const throwAway = async () => {
    if (!confirm('Throw this round away? Its scores are removed.')) return;
    if (round.rev > 0) await send(round, 'void');
    update(null);
    notify({ ok: true, text: 'Round thrown away.' });
  };
  const undoButton = (
    <button className="btn btn-line btn-sm" onClick={undo} disabled={!round.past.length}>↶ Undo last</button>
  );
  const sheet = (
    <div className="card stack">
      <LineSheet stands={game.stands} shooters={round.shooters} names={names} current={now && !moving ? { shooter: now.shooter, stand: now.stand } : null} onFlip={flip} onLeave={leaveLine} />
      <p className="muted small" style={{ margin: 0 }}>Tap a dot to switch it between hit and miss.</p>
    </div>
  );

  if (done && !checking) {
    const any = round.shooters.some((s) => lineThrown(s) > 0);
    return (
      <div className="stack">
        <div className="card stack">
          <span className="eyebrow">{game.name} · round finished</span>
          <h2>Check the totals</h2>
          <p className="muted" style={{ margin: 0 }}>Show the shooters this screen. Once it’s confirmed, only a referee or organizer can change it.</p>
          <div className="totals">
            {round.shooters.map((s) => (
              <div className="row" key={s.id}>
                <span style={{ fontWeight: 600 }}>{name(s.id)}{s.left && <span className="muted small"> · left early</span>}</span>
                <span><span className="big">{lineHits(s)}</span><span className="muted"> / {targets}</span></span>
              </div>
            ))}
          </div>
          {any && (
            <button
              className="btn btn-clay btn-block"
              onClick={async () => {
                await send(round, 'final');
                setShotHere((x) => ({ ...x, ...Object.fromEntries(round.shooters.map((s) => [s.id, shot(s.id) + 1])) }));
                update(null);
                setFinished((n) => n + 1);
                notify({ ok: true, text: 'Round confirmed. Ready for the next line.' });
                window.scrollTo(0, 0);
              }}
            >
              Confirm the round
            </button>
          )}
          <button className="btn btn-line btn-block" onClick={() => setChecking(true)}>Back to fix a target</button>
          <button className="btn btn-line btn-sm" onClick={() => void throwAway()}>Throw this round away</button>
        </div>
      </div>
    );
  }

  if (moving) {
    const r = now!.rotation;
    const by = round.shooters.map((s) => ({ s, stand: standAt(s.stand, r, size) })).filter((x) => !x.s.left).sort((a, b) => a.stand - b.stand);
    return (
      <div className="stack">
        <div className="card stack">
          <span className="eyebrow">{game.name} · rotation {r + 1} of {size}</span>
          <h2>Everyone move one stand to the right</h2>
          <p className="muted" style={{ margin: 0 }}>Guns open and empty. Stand {size} walks back to stand 1.</p>
          <ol className="line-slots" aria-label="New stands">
            {by.map(({ s, stand }) => (
              <li key={s.id}><span className="lab">Stand {stand + 1}</span><span className="nm">{name(s.id)}</span></li>
            ))}
          </ol>
          <button className="btn btn-clay btn-block" onClick={() => update({ ...round, rotation: r })}>Everyone’s set</button>
          {undoButton}
        </div>
        {sheet}
      </div>
    );
  }

  const stand = now ? game.stands[now.stand]! : null;
  const upcoming = now ? turns.slice(at + 1).find((t) => t.shooter !== now.shooter && !round.shooters[t.shooter]!.left && turnMarks(t, game.stands, round.shooters).includes('-')) : null;
  return (
    <div className="stack">
      {now && stand ? (
        <div className="card stack" aria-label="Score this turn" role="region">
          <div className="score-head">
            <span className="eyebrow">Stand {now.stand + 1} · {turnName(now.count, now.turn, stand.turns)}</span>
            <span className="lab muted">Rotation {now.rotation + 1} of {size}</span>
          </div>
          <p className="shooter-name">{name(round.shooters[now.shooter]!.id)}</p>
          {upcoming && <p className="up-next">Next: {name(round.shooters[upcoming.shooter]!.id)}{upcoming.rotation === now.rotation ? `, stand ${upcoming.stand + 1}` : ', after everyone moves'}</p>}
          {now.count === 1 ? (
            <div className="hm">
              <button className="hit" onClick={() => score('H')}>HIT</button>
              <button className="miss" onClick={() => score('M')}>MISS</button>
            </div>
          ) : now.count === 2 ? (
            <div className="pair4">
              <button className="hit" onClick={() => score('HH')}>Hit both</button>
              <button className="half" onClick={() => score('HM')}>1st only</button>
              <button className="half" onClick={() => score('MH')}>2nd only</button>
              <button className="miss" onClick={() => score('MM')}>Missed both</button>
            </div>
          ) : null}
          <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>No bird or gun trouble? Throw it again, then score it.</p>
          {undoButton}
        </div>
      ) : (
        <div className="card stack">
          <h2>Fix a target</h2>
          <p className="muted" style={{ margin: 0 }}>Tap any dot below to switch it, then go back to the totals.</p>
          <button className="btn btn-clay btn-block" onClick={() => setChecking(false)}>Back to the totals</button>
        </div>
      )}
      {sheet}
      <button className="btn btn-line btn-sm" onClick={onLeave}>Score something else (this round is kept)</button>
      <button className="btn btn-line btn-sm" onClick={() => void throwAway()}>Throw this round away</button>
    </div>
  );
}
