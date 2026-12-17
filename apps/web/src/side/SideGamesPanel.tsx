import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  buildSideGames,
  DISTANCE_RULES,
  formatSideScore,
  ordinal,
  SIDE_GAME_PRESETS,
  SIDE_KIND_LABELS,
  type SideEntryType,
  type SideGameKind,
  type SideGamePreset,
} from '@slayin/core';
import { useNotify } from '../lib/toast.tsx';
import {
  dollars,
  moneyTotals,
  PAY_METHODS,
  SideError,
  type PayMethod,
  type SideGameInput,
  type SideGamesApi,
  type SideGameState,
  type SidePlayerInput,
  type SideState,
} from './sideApi.ts';

const errText = (e: unknown) => (e instanceof SideError || e instanceof Error ? e.message : 'Something went wrong.');

type Run = (fn: () => Promise<unknown>, ok: string | null) => Promise<boolean>;

/**
 * Side games for one event or practice. Organizers (coaches at practice) set games up and see
 * money and tries; volunteers just run them.
 */
export function SideGamesPanel({ api, eventId, readOnly = false, onChange }: { api: SideGamesApi; eventId: string; readOnly?: boolean; onChange?: () => void }) {
  const notify = useNotify();
  const [state, setState] = useState<SideState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<SideGameState | 'new' | null>(null);

  const reload = useCallback(async () => {
    try {
      const s = await api.state(eventId);
      setState(s);
      setError(null);
      setOpenId((cur) => (cur && s.games.some((g) => g.id === cur) ? cur : s.games[0]?.id ?? null));
    } catch (e) {
      setError(errText(e));
    }
  }, [api, eventId]);
  useEffect(() => void reload(), [reload]);

  const run: Run = useCallback(
    async (fn, ok) => {
      try {
        await fn();
        await reload();
        onChange?.();
        if (ok) notify({ ok: true, text: ok });
        return true;
      } catch (e) {
        notify({ ok: false, text: errText(e) });
        await reload();
        return false;
      }
    },
    [notify, reload, onChange],
  );

  if (error) return <div className="error" role="alert">{error}</div>;
  if (!state) return <p className="muted">Loading side games…</p>;
  const game = state.games.find((g) => g.id === openId) ?? null;
  const canManage = state.organizer && !readOnly;

  return (
    <div className="stack side-games">
      <div className="card stack">
        <span className="eyebrow">Side games</span>
        <p className="muted" style={{ margin: 0 }}>
          Optional games anyone can join, like flurry, long bird, knockout or chips. They have their own results and never count toward the main event.
          {state.organizer ? ' Money and tries are visible to organizers only.' : ''}
        </p>
        {state.games.length > 0 && (
          <nav className="tabs side-tabs" aria-label="Side games">
            {state.games.map((g) => (
              <button key={g.id} type="button" className={g.id === openId ? 'on' : ''} aria-pressed={g.id === openId} onClick={() => setOpenId(g.id)}>
                {g.name}{g.status === 'closed' ? ' · closed' : ''}
              </button>
            ))}
          </nav>
        )}
        {state.games.length === 0 && <p style={{ margin: 0 }}>{canManage ? 'No side games yet.' : 'No side games yet. An organizer sets them up.'}</p>}
        {canManage && editing === null && (
          <div><button type="button" className="btn btn-ink btn-sm" onClick={() => setEditing('new')}>+ Add a side game</button></div>
        )}
      </div>

      {canManage && editing !== null && (
        <GameForm
          api={api}
          eventId={eventId}
          game={editing === 'new' ? null : editing}
          onDone={async (id) => {
            setEditing(null);
            await reload();
            if (id) setOpenId(id);
          }}
          notify={notify}
        />
      )}

      {game && editing === null && <GameView key={game.id} api={api} state={state} game={game} run={run} canManage={canManage} readOnly={readOnly} onEdit={() => setEditing(game)} />}
    </div>
  );
}

function GameForm({ api, eventId, game, onDone, notify }: {
  api: SideGamesApi;
  eventId: string;
  game: SideGameState | null;
  onDone: (id: string | null) => void | Promise<void>;
  notify: ReturnType<typeof useNotify>;
}) {
  const [preset, setPreset] = useState<SideGamePreset>(game?.preset ?? 'flurry');
  const presetInfo = SIDE_GAME_PRESETS.find((p) => p.id === preset)!;
  const [form, setForm] = useState<SideGameInput>(() =>
    game
      ? { name: game.name, kind: game.kind, preset: game.preset, entry_type: game.entry_type ?? 'individual', targets: game.targets ?? null, distance_rule: game.distance_rule ?? 'measured', strikes: game.strikes ?? 1 }
      : fromPreset('flurry'),
  );
  const [busy, setBusy] = useState(false);
  const hasScores = !!game && (game.rounds.length > 0 || game.players.some((p) => p.played));

  function fromPreset(id: SideGamePreset): SideGameInput {
    const p = SIDE_GAME_PRESETS.find((x) => x.id === id)!;
    return {
      name: id === 'custom' ? '' : p.name, kind: p.kind, preset: id, entry_type: p.entryType ?? 'individual',
      targets: p.targets ?? null, distance_rule: 'measured', strikes: p.strikes ?? 1,
    };
  }
  const set = <K extends keyof SideGameInput>(k: K, v: SideGameInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const id = await api.saveGame(eventId, game?.id ?? null, { ...form, preset });
      notify({ ok: true, text: `${form.name.trim()} ${game ? 'saved' : 'added'}.` });
      await onDone(id);
    } catch (err) {
      notify({ ok: false, text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card stack" onSubmit={(e) => void submit(e)} aria-label={game ? `Edit ${game.name}` : 'Add a side game'}>
      <span className="eyebrow">{game ? `Edit ${game.name}` : 'Add a side game'}</span>
      {!game && (
        <label className="field">
          <span>Game</span>
          <select className="text" value={preset} onChange={(e) => {
            const id = e.target.value as SideGamePreset;
            setPreset(id);
            setForm(fromPreset(id));
          }}>
            {SIDE_GAME_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <small className="muted">{presetInfo.description}</small>
        </label>
      )}
      <label className="field"><span>Name</span><input className="text" value={form.name} maxLength={40} onChange={(e) => set('name', e.target.value)} required /></label>
      <label className="field">
        <span>How it's scored</span>
        <select className="text" value={form.kind} disabled={hasScores} onChange={(e) => set('kind', e.target.value as SideGameKind)}>
          {(Object.keys(SIDE_KIND_LABELS) as SideGameKind[]).map((k) => <option key={k} value={k}>{SIDE_KIND_LABELS[k]}</option>)}
        </select>
        {hasScores && <small className="muted">Scores are in, so this can't change.</small>}
      </label>
      {form.kind === 'count' && (
        <div className="grid2">
          <label className="field">
            <span>Who can enter</span>
            <select className="text" value={form.entry_type} onChange={(e) => set('entry_type', e.target.value as SideEntryType)}>
              <option value="individual">Individuals</option>
              <option value="group">Groups (a team or any group)</option>
              <option value="either">Either, decided at entry</option>
            </select>
          </label>
          <label className="field">
            <span>Targets per try</span>
            <input className="text" type="number" min={1} max={500} value={form.targets ?? ''} placeholder="Not fixed"
              onChange={(e) => set('targets', e.target.value ? Number(e.target.value) : null)} />
          </label>
        </div>
      )}
      {form.kind === 'distance' && (
        <label className="field">
          <span>How distance is decided</span>
          <select className="text" value={form.distance_rule} onChange={(e) => set('distance_rule', e.target.value as SideGameInput['distance_rule'])}>
            {DISTANCE_RULES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
          <small className="muted">{DISTANCE_RULES.find((r) => r.id === form.distance_rule)?.help} Farthest break wins; equal distances share a place.</small>
        </label>
      )}
      {form.kind === 'elimination' && (
        <label className="field">
          <span>Strikes before you're out</span>
          <select className="text" value={form.strikes} onChange={(e) => set('strikes', Number(e.target.value))}>
            <option value={1}>1: out on the first</option>
            {[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}{n === 2 ? ': one "dirty" allowed' : ''}</option>)}
          </select>
        </label>
      )}
      <div className="lifecycle-btns">
        <button className="btn btn-clay" disabled={busy}>{game ? 'Save' : 'Add game'}</button>
        <button type="button" className="btn btn-line" onClick={() => void onDone(null)}>Cancel</button>
      </div>
    </form>
  );
}

function GameView({ api, state, game, run, canManage, readOnly, onEdit }: {
  api: SideGamesApi;
  state: SideState;
  game: SideGameState;
  run: Run;
  canManage: boolean;
  readOnly: boolean;
  onEdit: () => void;
}) {
  const board = useMemo(() => buildSideGames([game])[0]!, [game]);
  const open = game.status === 'open' && !readOnly;
  const running = game.rounds.find((r) => r.status === 'running');

  return (
    <>
      <div className="card stack" aria-label={game.name} role="region">
        <div className="side-head">
          <div>
            <span className="eyebrow">{SIDE_KIND_LABELS[game.kind]}</span>
            <h2 style={{ margin: 0 }}>{game.name}</h2>
            <small className="muted">
              {game.kind === 'count' && (game.targets ? `${game.targets} targets per try` : 'Targets not fixed')}
              {game.kind === 'count' && game.entry_type === 'group' && ' · groups'}
              {game.kind === 'count' && game.entry_type === 'either' && ' · individuals or groups'}
              {game.kind === 'distance' && DISTANCE_RULES.find((r) => r.id === game.distance_rule)?.label}
              {game.kind === 'elimination' && (game.strikes === 1 ? 'Out on the first strike' : `${game.strikes} strikes and you're out`)}
              {game.status === 'closed' && ' · closed'}
            </small>
          </div>
          {canManage && (
            <div className="lifecycle-btns">
              <button type="button" className="btn btn-line btn-sm" onClick={onEdit}>Edit</button>
              <button type="button" className="btn btn-line btn-sm" onClick={() => void run(() => api.setStatus(game.id, game.status === 'open' ? 'closed' : 'open'), game.status === 'open' ? `${game.name} closed.` : `${game.name} reopened.`)}>
                {game.status === 'open' ? 'Close game' : 'Reopen'}
              </button>
              <button type="button" className="btn btn-line btn-sm danger" onClick={() => confirm(`Delete ${game.name} and all its results${canManage ? ' and money records' : ''}? This can't be undone.`) && void run(() => api.deleteGame(game.id), `${game.name} deleted.`)}>
                Delete
              </button>
            </div>
          )}
        </div>
        {game.status === 'closed' && <div className="note">This game is closed. {canManage ? 'Reopen it to take more entries.' : 'An organizer can reopen it.'}</div>}
      </div>

      {open && game.kind !== 'elimination' && <TryForm api={api} state={state} game={game} run={run} />}
      {open && game.kind === 'elimination' && !running && <PlayerForm api={api} state={state} game={game} run={run} />}
      {open && game.kind === 'elimination' && !running && <StartRound api={api} game={game} run={run} />}
      {game.kind === 'elimination' && running && <RoundRunner api={api} game={game} roundId={running.id} run={run} board={board} canManage={canManage} />}

      {game.kind !== 'elimination' ? (
        <div className="card stack">
          <span className="eyebrow">Results · best try counts</span>
          {board.rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>No results yet.</p> : (
            <div className="scroll">
              <table className="tbl" aria-label={`${game.name} results`}>
                <thead><tr><th>Place</th><th>Name</th><th>Best</th>{canManage && <><th>Tries</th><th>Paid</th></>}</tr></thead>
                <tbody>
                  {board.rows.map((r) => {
                    const p = game.players.find((x) => x.id === r.playerId);
                    return (
                      <tr key={r.playerId}>
                        <td>{r.tied ? 'T' : ''}{ordinal(r.rank)}</td>
                        <td>{r.name}{r.members?.length ? <small className="muted"> · {r.members.join(', ')}</small> : null}</td>
                        <td className="mono">{formatSideScore(board, r.best)}</td>
                        {canManage && <><td>{p?.tries ?? 0}</td><td>{dollars(p?.paid ?? 0)}</td></>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {game.kind === 'distance' && game.players.some((p) => p.played && p.best == null) && (
            <small className="muted">Not shown: {game.players.filter((p) => p.played && p.best == null).map((p) => p.name).join(', ')} (no break yet).</small>
          )}
        </div>
      ) : (
        <EliminationResults board={board} canManage={canManage} game={game} api={api} run={run} />
      )}

      {canManage && <MoneyAndTries api={api} game={game} run={run} />}
    </>
  );
}

/** Pick a registered shooter, someone already in the game, a walk-up, or a group. */
function PlayerPicker({ state, game, value, onChange, allowNew = true }: {
  state: SideState;
  game: SideGameState;
  value: PickValue;
  onChange: (v: PickValue) => void;
  allowNew?: boolean;
}) {
  const groups = game.kind === 'count' && game.entry_type !== 'individual';
  const people = game.kind !== 'count' || game.entry_type !== 'group';
  const inGame = new Set(game.players.map((p) => p.shooter_id).filter(Boolean));
  const modes: [PickValue['mode'], string][] = [
    ...(game.players.length ? [['playing', 'Already playing'] as [PickValue['mode'], string]] : []),
    ...(people && state.roster.length ? [['registered', 'Registered shooter'] as [PickValue['mode'], string]] : []),
    ...(people && allowNew ? [['walkup', 'Walk-up'] as [PickValue['mode'], string]] : []),
    ...(groups && allowNew ? [['group', 'Group'] as [PickValue['mode'], string]] : []),
  ];
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="seg" role="radiogroup" aria-label="Who">
        {modes.map(([m, label]) => (
          <label key={m} className={value.mode === m ? 'on' : ''}>
            <input type="radio" name={`who-${game.id}`} checked={value.mode === m} onChange={() => onChange({ ...EMPTY_PICK, mode: m })} /> {label}
          </label>
        ))}
      </div>
      {value.mode === 'playing' && (
        <label className="field">
          <span>Which player</span>
          <select className="text" value={value.playerId} onChange={(e) => onChange({ ...value, playerId: e.target.value })} required>
            <option value="">Choose…</option>
            {[...game.players].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {value.mode === 'registered' && (
        <label className="field">
          <span>Which shooter</span>
          <select className="text" value={value.shooterId} onChange={(e) => onChange({ ...value, shooterId: e.target.value })} required>
            <option value="">Choose…</option>
            {state.roster.map((r) => <option key={r.id} value={r.id}>{r.name}{inGame.has(r.id) ? ' (playing)' : ''}</option>)}
          </select>
        </label>
      )}
      {value.mode === 'walkup' && (
        <div className="grid2">
          <label className="field"><span>First name</span><input className="text" value={value.first} maxLength={40} onChange={(e) => onChange({ ...value, first: e.target.value })} required /></label>
          <label className="field"><span>Last name</span><input className="text" value={value.last} maxLength={40} onChange={(e) => onChange({ ...value, last: e.target.value })} /></label>
        </div>
      )}
      {value.mode === 'group' && (
        <div className="grid2">
          <label className="field"><span>Group name</span><input className="text" value={value.group} maxLength={40} onChange={(e) => onChange({ ...value, group: e.target.value })} placeholder="Team or group" required /></label>
          <label className="field"><span>Who's in it (optional)</span><input className="text" value={value.members} onChange={(e) => onChange({ ...value, members: e.target.value })} placeholder="Names, separated by commas" /></label>
        </div>
      )}
    </div>
  );
}

interface PickValue {
  mode: 'playing' | 'registered' | 'walkup' | 'group';
  playerId: string;
  shooterId: string;
  first: string;
  last: string;
  group: string;
  members: string;
}
const EMPTY_PICK: PickValue = { mode: 'walkup', playerId: '', shooterId: '', first: '', last: '', group: '', members: '' };

function firstMode(state: SideState, game: SideGameState): PickValue['mode'] {
  if (game.kind === 'count' && game.entry_type === 'group') return 'group';
  return state.roster.length ? 'registered' : 'walkup';
}

/** Turns a pick into a player id (adding the player if needed). */
async function resolvePick(api: SideGamesApi, game: SideGameState, v: PickValue): Promise<string> {
  if (v.mode === 'playing') {
    if (!v.playerId) throw new SideError('Choose a player.');
    return v.playerId;
  }
  let input: SidePlayerInput;
  if (v.mode === 'registered') {
    if (!v.shooterId) throw new SideError('Choose a shooter.');
    input = { shooter_id: v.shooterId };
  } else if (v.mode === 'group') input = { group_name: v.group, members: v.members.split(',').map((m) => m.trim()).filter(Boolean) };
  else input = { first_name: v.first, last_name: v.last };
  return api.addPlayer(game.id, input);
}

function pickLabel(state: SideState, game: SideGameState, v: PickValue): string {
  if (v.mode === 'playing') return game.players.find((p) => p.id === v.playerId)?.name ?? 'Player';
  if (v.mode === 'registered') return state.roster.find((r) => r.id === v.shooterId)?.name ?? 'Shooter';
  if (v.mode === 'group') return v.group.trim();
  return `${v.first.trim()} ${v.last.trim()}`.trim();
}

function Payment({ value, onChange }: { value: { amount: string; method: PayMethod }; onChange: (v: { amount: string; method: PayMethod }) => void }) {
  return (
    <div className="pay-row">
      <label className="field"><span>Paid (optional)</span><input className="text" type="number" min={0} step="0.01" inputMode="decimal" value={value.amount} placeholder="$" onChange={(e) => onChange({ ...value, amount: e.target.value })} /></label>
      <label className="field">
        <span>How</span>
        <select className="text" value={value.method} onChange={(e) => onChange({ ...value, method: e.target.value as PayMethod })}>
          {PAY_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </label>
    </div>
  );
}

function TryForm({ api, state, game, run }: { api: SideGamesApi; state: SideState; game: SideGameState; run: Run }) {
  const [who, setWho] = useState<PickValue>({ ...EMPTY_PICK, mode: firstMode(state, game) });
  const [count, setCount] = useState(0);
  const [yards, setYards] = useState('');
  const [broke, setBroke] = useState(true);
  const [pay, setPay] = useState<{ amount: string; method: PayMethod }>({ amount: '', method: 'cash' });
  const [busy, setBusy] = useState(false);
  const max = game.targets ?? 500;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = pickLabel(state, game, who);
    const score = game.kind === 'count' ? count : broke ? Number(yards) : null;
    if (game.kind === 'distance' && broke && !(Number(yards) > 0)) {
      await run(async () => { throw new SideError('Enter the distance in yards, or mark the bird lost.'); }, null);
      return;
    }
    setBusy(true);
    const ok = await run(async () => {
      const pid = await resolvePick(api, game, who);
      if (pay.amount !== '') await api.recordPayment(game.id, pid, Number(pay.amount), pay.method);
      await api.recordTry(game.id, pid, score);
    }, `${name}: ${score == null ? 'lost' : formatSideScore({ kind: game.kind, targets: game.targets ?? null }, score)} saved.`);
    setBusy(false);
    if (ok) {
      setCount(0);
      setYards('');
      setBroke(true);
      setPay({ amount: '', method: 'cash' });
      setWho({ ...EMPTY_PICK, mode: who.mode });
    }
  };

  return (
    <form className="card stack" onSubmit={(e) => void submit(e)} aria-label="Record a try">
      <span className="eyebrow">Record a try</span>
      <PlayerPicker state={state} game={game} value={who} onChange={setWho} />
      {game.kind === 'count' ? (
        <div className="counter" aria-label="Targets broken">
          <button type="button" className="btn btn-line" aria-label="One fewer" onClick={() => setCount((c) => Math.max(0, c - 1))}>−</button>
          <label className="field counter-total">
            <span>Broken{game.targets ? ` of ${game.targets}` : ''}</span>
            <input className="text" type="number" min={0} max={max} inputMode="numeric" value={count} onChange={(e) => setCount(Math.max(0, Math.min(max, Math.floor(Number(e.target.value) || 0))))} />
          </label>
          <button type="button" className="btn btn-clay counter-plus" aria-label="One more break" onClick={() => setCount((c) => Math.min(max, c + 1))}>+1</button>
        </div>
      ) : (
        <div className="grid2">
          <div className="seg" role="radiogroup" aria-label="Result">
            <label className={broke ? 'on' : ''}><input type="radio" name="broke" checked={broke} onChange={() => setBroke(true)} /> Broke it</label>
            <label className={!broke ? 'on' : ''}><input type="radio" name="broke" checked={!broke} onChange={() => setBroke(false)} /> Lost</label>
          </div>
          {broke && (
            <label className="field"><span>{game.distance_rule === 'step_back' ? 'Farthest yardage broken' : 'Distance of the break (yards)'}</span>
              <input className="text" type="number" min={1} max={1000} step="0.5" inputMode="decimal" value={yards} onChange={(e) => setYards(e.target.value)} required />
            </label>
          )}
        </div>
      )}
      <Payment value={pay} onChange={setPay} />
      <div><button className="btn btn-clay" disabled={busy}>Save try</button></div>
    </form>
  );
}

function PlayerForm({ api, state, game, run }: { api: SideGamesApi; state: SideState; game: SideGameState; run: Run }) {
  const [who, setWho] = useState<PickValue>({ ...EMPTY_PICK, mode: firstMode(state, game) });
  const [pay, setPay] = useState<{ amount: string; method: PayMethod }>({ amount: '', method: 'cash' });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const name = pickLabel(state, game, who);
    const ok = await run(async () => {
      const pid = await resolvePick(api, game, who);
      if (pay.amount !== '') await api.recordPayment(game.id, pid, Number(pay.amount), pay.method);
    }, `${name} is in.`);
    setBusy(false);
    if (ok) {
      setWho({ ...EMPTY_PICK, mode: who.mode === 'playing' ? firstMode(state, game) : who.mode });
      setPay({ amount: '', method: 'cash' });
    }
  };
  return (
    <form className="card stack" onSubmit={(e) => void submit(e)} aria-label="Add a player">
      <span className="eyebrow">Players · {game.players.length}</span>
      {game.players.length > 0 && <p style={{ margin: 0 }}>{game.players.map((p) => p.name).join(', ')}</p>}
      <PlayerPicker state={state} game={game} value={who} onChange={setWho} />
      <Payment value={pay} onChange={setPay} />
      <div><button className="btn btn-ink" disabled={busy}>{who.mode === 'playing' ? 'Record payment' : 'Add player'}</button></div>
    </form>
  );
}

function StartRound({ api, game, run }: { api: SideGamesApi; game: SideGameState; run: Run }) {
  const [order, setOrder] = useState<string[]>(() => game.players.map((p) => p.id));
  const [on, setOn] = useState<Set<string>>(() => new Set(game.players.map((p) => p.id)));
  // New players join the line at the end, already ticked.
  useEffect(() => {
    setOrder((o) => [...o.filter((id) => game.players.some((p) => p.id === id)), ...game.players.map((p) => p.id).filter((id) => !o.includes(id))]);
    setOn((s) => {
      const next = new Set([...s].filter((id) => game.players.some((p) => p.id === id)));
      for (const p of game.players) if (!order.includes(p.id)) next.add(p.id);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.players]);
  const name = (id: string) => game.players.find((p) => p.id === id)?.name ?? '';
  const line = order.filter((id) => on.has(id));
  const move = (i: number, d: number) => setOrder((o) => {
    const n = [...o];
    const j = i + d;
    if (j < 0 || j >= n.length) return o;
    [n[i], n[j]] = [n[j]!, n[i]!];
    return n;
  });
  const shuffle = () => setOrder((o) => {
    const n = [...o];
    for (let i = n.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [n[i], n[j]] = [n[j]!, n[i]!];
    }
    return n;
  });
  if (game.players.length < 2) return <div className="card"><p className="muted" style={{ margin: 0 }}>Add at least two players to start a round.</p></div>;
  const next = Math.max(0, ...game.rounds.map((r) => r.no)) + 1;
  return (
    <div className="card stack" role="region" aria-label="Start a round">
      <span className="eyebrow">Round {next} · line order</span>
      <ol className="line-order">
        {order.map((id, i) => (
          <li key={id} className={on.has(id) ? '' : 'off'}>
            <label className="check-row"><input type="checkbox" checked={on.has(id)} onChange={(e) => setOn((s) => {
              const n = new Set(s);
              if (e.target.checked) n.add(id); else n.delete(id);
              return n;
            })} /> {name(id)}</label>
            <span>
              <button type="button" className="btn btn-line btn-sm" aria-label={`Move ${name(id)} up`} onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
              <button type="button" className="btn btn-line btn-sm" aria-label={`Move ${name(id)} down`} onClick={() => move(i, 1)} disabled={i === order.length - 1}>↓</button>
            </span>
          </li>
        ))}
      </ol>
      <div className="lifecycle-btns">
        <button type="button" className="btn btn-clay" disabled={line.length < 2} onClick={() => void run(() => api.startRound(game.id, line), `Round ${next} started with ${line.length} players.`)}>
          Start round {next}
        </button>
        <button type="button" className="btn btn-line btn-sm" onClick={shuffle}>Shuffle</button>
      </div>
    </div>
  );
}

function RoundRunner({ api, game, roundId, run, board, canManage }: {
  api: SideGamesApi;
  game: SideGameState;
  roundId: string;
  run: Run;
  board: ReturnType<typeof buildSideGames>[number];
  canManage: boolean;
}) {
  const raw = game.rounds.find((r) => r.id === roundId)!;
  const round = board.rounds.find((r) => r.no === raw.no)!;
  const strikes = game.strikes ?? 1;
  const left = round.results.filter((r) => !r.out).length;
  return (
    <div className="card stack round-live" role="region" aria-label={`Round ${raw.no}`}>
      <span className="eyebrow">Round {raw.no} · {left} left</span>
      <p className="muted" style={{ margin: 0 }}>Tap {strikes === 1 ? 'Out' : 'Strike'} when the referee or coach calls it. The round ends when one player is left.</p>
      <ul className="round-players">
        {round.results.map((r) => (
          <li key={r.playerId} className={r.out ? 'out' : ''}>
            <span className="rname">{r.name}</span>
            {strikes > 1 && !r.out && <span className="strikes" aria-label={`${r.strikes} of ${strikes} strikes`}>{'●'.repeat(r.strikes)}{'○'.repeat(Math.max(0, strikes - r.strikes))}</span>}
            {r.out ? (
              <span className="pill">Out · {ordinal(r.place!)}</span>
            ) : (
              <button type="button" className="btn btn-line btn-sm danger" aria-label={`${r.strikes + 1 >= strikes ? 'Out' : 'Strike'}: ${r.name}`}
                onClick={() => void run(() => api.markRound(roundId, r.playerId, 'strike'), r.strikes + 1 >= strikes ? (left === 2 ? `${r.name} is out. Round ${raw.no} is over.` : `${r.name} is out.`) : `Strike for ${r.name}.`)}>
                {r.strikes + 1 >= strikes ? 'Out' : 'Strike'}
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="lifecycle-btns">
        <button type="button" className="btn btn-line btn-sm" disabled={!raw.undo} onClick={() => void run(() => api.markRound(roundId, roundId, 'undo'), 'Last mark undone.')}>Undo last</button>
        {canManage && (
          <button type="button" className="btn btn-line btn-sm danger" onClick={() => confirm(`Delete round ${raw.no}?`) && void run(() => api.deleteRound(roundId), `Round ${raw.no} deleted.`)}>
            Delete round
          </button>
        )}
      </div>
    </div>
  );
}

function EliminationResults({ board, game, canManage, api, run }: {
  board: ReturnType<typeof buildSideGames>[number];
  game: SideGameState;
  canManage: boolean;
  api: SideGamesApi;
  run: Run;
}) {
  const done = board.rounds.filter((r) => r.status === 'done');
  const rawId = (no: number) => game.rounds.find((r) => r.no === no)?.id;
  return (
    <>
      <div className="card stack">
        <span className="eyebrow">Rounds won</span>
        {board.wins.length === 0 ? <p className="muted" style={{ margin: 0 }}>No finished rounds yet.</p> : (
          <table className="tbl" aria-label={`${game.name} rounds won`}>
            <thead><tr><th>Name</th><th>Won</th><th>Played</th></tr></thead>
            <tbody>{board.wins.map((w) => <tr key={w.playerId}><td>{w.name}</td><td>{w.won}</td><td>{w.played}</td></tr>)}</tbody>
          </table>
        )}
      </div>
      {done.length > 0 && (
        <div className="card stack">
          <span className="eyebrow">Each round</span>
          {done.map((r) => (
            <div key={r.no} className="round-result" aria-label={`Round ${r.no} result`}>
              <b>Round {r.no}:</b>{' '}
              {r.results.map((x) => `${ordinal(x.place!)} ${x.name}`).join(' · ')}
              {canManage && (
                <button type="button" className="link-btn" onClick={() => confirm(`Delete round ${r.no}?`) && void run(() => api.deleteRound(rawId(r.no)!), `Round ${r.no} deleted.`)}>Delete</button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function MoneyAndTries({ api, game, run }: { api: SideGamesApi; game: SideGameState; run: Run }) {
  const payments = game.payments ?? [];
  const tries = game.try_log ?? [];
  const totals = moneyTotals(payments);
  const name = (id: string | null) => (id ? game.players.find((p) => p.id === id)?.name ?? 'Removed player' : 'No player');
  const [show, setShow] = useState(false);
  return (
    <div className="card stack organizer-only" role="region" aria-label="Money and tries">
      <span className="eyebrow">Organizers only · money and tries</span>
      <p style={{ margin: 0 }}>
        <b>{dollars(totals.total)}</b> taken
        {totals.byMethod.size > 0 && ` (${[...totals.byMethod].map(([m, n]) => `${PAY_METHODS.find((x) => x.id === m)?.label ?? m} ${dollars(n)}`).join(', ')})`}
        {game.kind !== 'elimination' && ` · ${tries.length} ${tries.length === 1 ? 'try' : 'tries'}`}
        {` · ${game.players.length} ${game.players.length === 1 ? 'player' : 'players'}`}
      </p>
      <div><button type="button" className="btn btn-line btn-sm" aria-expanded={show} onClick={() => setShow(!show)}>{show ? 'Hide details' : 'Show details'}</button></div>
      {show && (
        <div className="scroll">
          {payments.length > 0 && (
            <table className="tbl" aria-label="Payments">
              <thead><tr><th>Paid</th><th>Who</th><th>How</th><th>When</th><th /></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td>{dollars(Number(p.amount))}</td><td>{name(p.player)}</td>
                    <td>{PAY_METHODS.find((m) => m.id === p.method)?.label}{p.note ? ` · ${p.note}` : ''}</td>
                    <td className="mono">{new Date(p.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</td>
                    <td className="actions"><button type="button" className="link-btn" onClick={() => confirm('Delete this payment record?') && void run(() => api.deletePayment(p.id), 'Payment deleted.')}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tries.length > 0 && (
            <table className="tbl" aria-label="Tries">
              <thead><tr><th>Try</th><th>Who</th><th>Score</th><th>When</th><th /></tr></thead>
              <tbody>
                {tries.map((t, i) => (
                  <tr key={t.id}>
                    <td>{i + 1}</td><td>{name(t.player)}</td>
                    <td className="mono">{t.score == null ? 'lost' : formatSideScore({ kind: game.kind, targets: game.targets ?? null }, Number(t.score))}</td>
                    <td className="mono">{new Date(t.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</td>
                    <td className="actions"><button type="button" className="link-btn" onClick={() => confirm('Delete this try?') && void run(() => api.deleteTry(t.id), 'Try deleted.')}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {payments.length === 0 && tries.length === 0 && <p className="muted" style={{ margin: 0 }}>Nothing recorded yet.</p>}
          {game.players.length > 0 && (
            <p className="muted small" style={{ margin: '8px 0 0' }}>
              Remove a player entered by mistake:{' '}
              {game.players.filter((p) => !game.rounds.some((r) => r.players.some((x) => x.player === p.id))).map((p) => (
                <button key={p.id} type="button" className="link-btn" onClick={() => confirm(`Remove ${p.name} and their tries?`) && void run(() => api.deletePlayer(p.id), `${p.name} removed.`)}>{p.name}</button>
              ))}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
