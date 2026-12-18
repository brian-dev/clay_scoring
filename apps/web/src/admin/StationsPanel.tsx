import { GAME_TYPES, gameType, type RoundLayout } from '@slayin/core';
import { useNotify } from '../lib/toast.tsx';
import { useState } from 'react';
import { RoundBuilder } from '../practice/RoundBuilder.tsx';
import { getAdminApi } from '../lib/env.ts';
import { LineRoundsList } from '../line/LineRoundsList.tsx';
import { canRunLine, type AdminGame, type AdminStation, type EventSetup, type GameSettings, type PresentationKind, type StationInput } from './adminApi.ts';
import { errText } from './AdminApp.tsx';

const KINDS: [PresentationKind, string][] = [
  ['report_pair', 'Report pairs'],
  ['true_pair', 'True pairs'],
  ['following_pair', 'Following pairs'],
  ['single', 'Singles'],
];

function StationRow({ station, onSave, onDelete }: { station: StationInput; onSave: (s: StationInput) => Promise<void>; onDelete?: () => Promise<void> }) {
  const [s, setS] = useState(station);
  const dirty = JSON.stringify(s) !== JSON.stringify(station);
  return (
    <tr>
      <td><input className="text tiny" type="number" min={1} value={s.number} onChange={(e) => setS({ ...s, number: Number(e.target.value) })} aria-label="Station number" /></td>
      <td><input className="text" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} placeholder="Springing teal" aria-label="Station name" /></td>
      <td><input className="text tiny" type="number" min={1} max={50} value={s.targetCount} onChange={(e) => setS({ ...s, targetCount: Number(e.target.value) })} aria-label="Targets" /></td>
      <td>
        <select className="text" value={s.presentation} onChange={(e) => setS({ ...s, presentation: e.target.value as PresentationKind })} aria-label="Presentation">
          {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </td>
      <td className="actions">
        <button className="btn btn-clay btn-sm" disabled={!dirty && !!station.id} onClick={() => void onSave(s)}>{station.id ? 'Save' : 'Add'}</button>
        {onDelete && <button className="btn btn-line btn-sm" onClick={() => void onDelete()}>Remove</button>}
      </td>
    </tr>
  );
}

function GameName({ game, onRename }: { game: AdminGame; onRename: (name: string) => Promise<void> }) {
  const [name, setName] = useState(game.name);
  return (
    <div className="game-name">
      <input className="text" value={name} onChange={(e) => setName(e.target.value)} aria-label="Game name" maxLength={60} />
      {name.trim() !== game.name && <button className="btn btn-ink btn-sm" onClick={() => void onRename(name)}>Rename</button>}
    </div>
  );
}

const shooterNames = (setup: EventSetup) =>
  new Map([...setup.squads.flatMap((q) => q.members), ...setup.unsquadded].map((s) => [s.shooterId, { firstName: s.firstName, lastName: s.lastName }]));

/** How a game counts and, for 5-Stand and Compak, how it's run. Each change is saved right away. */
function GameSettingsFields({ game: g, several, onChange }: { game: AdminGame; several: boolean; onChange: (patch: Partial<GameSettings>, ok: string) => void }) {
  if (!several && !canRunLine(g)) return null;
  return (
    <div className="game-settings" role="group" aria-label={`${g.name} settings`}>
      {several && (
        <label className="check">
          <input type="checkbox" checked={g.countsOverall} onChange={(e) => onChange({ countsOverall: e.target.checked }, e.target.checked ? `${g.name} counts toward High Overall.` : `${g.name} has its own results only.`)} />
          <span><b>Counts toward High Overall</b><small>Off: it has its own results on the Games tab, and stays out of High Overall, divisions and teams.</small></span>
        </label>
      )}
      {canRunLine(g) && (
        <label className="check">
          <input type="checkbox" checked={g.oneScorer} onChange={(e) => onChange({ oneScorer: e.target.checked }, e.target.checked ? `One scorer runs ${g.name}. Print its new sign.` : `${g.name} is scored stand by stand. Print its station signs.`)} />
          <span><b>One scorer runs the whole line</b><small>Off: a scorer at each stand, scanning each squad card.</small></span>
        </label>
      )}
      {canRunLine(g) && g.oneScorer && (
        <>
          <label className="check">
            <input type="checkbox" checked={g.reentry} onChange={(e) => onChange({ reentry: e.target.checked }, e.target.checked ? `Shooters can shoot ${g.name} again; the best round counts.` : `One round of ${g.name} each.`)} />
            <span><b>Shooters can shoot it again</b><small>Their best round counts. Off: one round each.</small></span>
          </label>
          <div className="two">
            <label className="field">
              <span>Who shoots</span>
              <select className="text" value={g.linePick} onChange={(e) => onChange({ linePick: e.target.value as AdminGame['linePick'] }, 'Saved.')}>
                <option value="any">Any registered shooters</option>
                <option value="squads">Event squads only</option>
              </select>
            </label>
            <label className="field">
              <span>Usual shooting order</span>
              <select className="text" value={g.lineOrder} onChange={(e) => onChange({ lineOrder: e.target.value as AdminGame['lineOrder'] }, 'Saved.')}>
                <option value="turns">Down the line, by turn</option>
                <option value="stand">One shooter at a time</option>
              </select>
            </label>
          </div>
          <p className="muted small" style={{ margin: 0 }}>The scorer can switch the order when a round starts.</p>
        </>
      )}
    </div>
  );
}

/** Organizer console → Games & stations: the event's custom course plus games added from templates. */
export function StationsPanel({ setup, onChange }: { setup: EventSetup; onChange: () => Promise<void> }) {
  const api = getAdminApi();
  const setMsg = useNotify();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  /** The game whose type is being picked, and one whose empty list the organizer chose to fill by hand. */
  const [changing, setChanging] = useState<string | null>(null);
  const [byHand, setByHand] = useState<string | null>(null);
  const total = setup.stations.reduce((n, s) => n + s.targetCount, 0);
  const nextNumber = Math.max(0, ...setup.stations.map((s) => s.number)) + 1;
  const withStations = setup.games.filter((g) => setup.stations.some((s) => s.gameId === g.id));

  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      await onChange();
      setMsg({ ok: true, text: ok });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
      return false;
    }
  };
  const save = (gameId: string, v: StationInput, ok: string) => {
    if (setup.stations.some((s) => s.number === v.number && s.id !== v.id)) {
      setMsg({ ok: false, text: `Station ${v.number} is already used in this event. Station numbers run across all games.` });
      return Promise.resolve();
    }
    return run(() => api.saveStation(setup.event.id, gameId, v), ok).then(() => {});
  };

  const toInput = (s: AdminStation): StationInput => ({ id: s.id, number: s.number, name: s.name, targetCount: s.targetCount, presentation: s.presentation });
  const addGame = async (layout: RoundLayout) => {
    const name = newName.trim() || gameType(layout.gameType).name;
    if (await run(() => api.addGame(setup.event.id, name, layout), `${name} added with ${layout.stations.length} stations.`)) {
      setAdding(false);
      setNewName('');
    }
  };

  /** Picks or changes a game's type. A name the organizer chose is kept; a standard one follows the game. */
  const changeGame = async (g: AdminGame, layout: RoundLayout | null) => {
    const count = setup.stations.filter((s) => s.gameId === g.id).length;
    const what = layout ? gameType(layout.gameType).name : 'your own stations';
    if (layout && count > 0 && !confirm(`Change ${g.name} to ${what}? Its ${count} station${count === 1 ? ' is' : 's are'} replaced, so print new signs. Squads starting there lose their start station.`)) return;
    const standard = g.name === 'Main course' || GAME_TYPES.some((x) => x.name === g.name);
    const name = !standard ? g.name : layout ? gameType(layout.gameType).name : 'Main course';
    if (await run(() => api.setGame(g.id, name, layout), layout ? `${name} is set up with ${layout.stations.length} stations.` : `${name} now has your own stations. Edit them below.`)) {
      setChanging(null);
      setByHand(null);
    }
  };

  return (
    <div className="stack">
      <div className="card stack">
        <div className="divhead">
          <span className="eyebrow">Games</span>
          <span className="muted small"><b>{withStations.length || 1}</b> {withStations.length <= 1 ? 'game' : 'games'} · <b>{setup.stations.length}</b> stations · <b>{total}</b> targets per shooter</span>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Run one game or several (trap, skeet, sporting, 5-Stand, Whizbang…). Pick a game, or set up your own stations; you can change it until it has scores. With two or more, each game gets its own leaderboard and the
          High Overall adds up the ones you count. Every station gets its own QR sign (Squads &amp; printing tab), except 5-Stand with one scorer, which
          has one sign for the whole line. Station numbers run across all games.
        </p>
      </div>

      {setup.games.map((g) => {
        const stations = setup.stations.filter((s) => s.gameId === g.id);
        const targets = stations.reduce((n, s) => n + s.targetCount, 0);
        const custom = g.gameType === null;
        // A new event starts with an empty game: pick what it is first.
        if (changing === g.id || (custom && stations.length === 0 && byHand !== g.id)) {
          const fresh = changing !== g.id;
          return (
            <section className="stack" key={g.id} aria-label={g.name}>
              <RoundBuilder
                heading={fresh ? 'Pick your game' : `Change ${g.name}`}
                action={(n) => `Use ${n}`}
                initial={g.gameType ?? 'sporting'}
                onAdd={(layout) => changeGame(g, layout)}
                onCancel={() => (fresh ? setByHand(g.id) : setChanging(null))}
                cancelLabel={fresh ? 'Set up my own stations' : 'Cancel'}
              />
              {!fresh && !custom && (
                <button className="btn btn-line btn-sm" onClick={() => void changeGame(g, null)}>Keep these stations and edit them one by one</button>
              )}
            </section>
          );
        }
        return (
          <section className="card stack game" key={g.id} aria-label={g.name}>
            <div className="divhead">
              <GameName key={g.name} game={g} onRename={(name) => run(() => api.renameGame(g.id, name), `Renamed to ${name.trim()}.`).then(() => {})} />
              <span className="muted small">
                {custom ? 'Your own stations' : gameType(g.gameType!).name} · <b>{stations.length}</b> stations · <b>{targets}</b> targets
              </span>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              {g.oneScorer
                ? 'One scorer runs the whole line: up to one shooter per stand, everyone moving over a stand after each rotation.'
                : g.turnOrder === 'squad-rotation'
                ? 'The squad takes turns down the line; the scorer follows the shooting order shot by shot.'
                : 'Shooters take turns by the event’s turn order (Event tab).'}
            </p>
            {custom ? (
              <>
                <p className="muted small" style={{ margin: 0 }}>Pairs need an even number of targets; odd counts are scored as singles.</p>
                <table className="tbl stations-edit">
                  <thead><tr><th>#</th><th>Name</th><th>Targets</th><th>Presentation</th><th /></tr></thead>
                  <tbody>
                    {stations.map((s) => (
                      <StationRow
                        key={`${s.id}-${s.number}-${s.targetCount}-${s.name}-${s.presentation}`}
                        station={toInput(s)}
                        onSave={(v) => save(g.id, v, `Station ${v.number} saved.`)}
                        onDelete={() =>
                          confirm(`Remove station ${s.number}? Any scores already recorded there are deleted too.`)
                            ? run(() => api.deleteStation(s.id), `Station ${s.number} removed.`).then(() => {})
                            : Promise.resolve()
                        }
                      />
                    ))}
                    <StationRow
                      key={`new-${nextNumber}`}
                      station={{ number: nextNumber, name: '', targetCount: 10, presentation: 'report_pair' }}
                      onSave={(v) => save(g.id, v, `Station ${v.number} added.`)}
                    />
                  </tbody>
                </table>
              </>
            ) : (
              <table className="tbl">
                <thead><tr><th>#</th><th>Name</th><th>Targets</th><th>Thrown as</th></tr></thead>
                <tbody>
                  {stations.map((s) => (
                    <tr key={s.id}><td>{s.number}</td><td>{s.name}</td><td>{s.targetCount}</td><td className="muted">{s.presentationSummary}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            <GameSettingsFields game={g} several={withStations.length > 1} onChange={(patch, ok) => void run(() => api.updateGame(g.id, patch), ok)} />
            {g.oneScorer && (
              <details className="pick-list">
                <summary>Rounds shot so far</summary>
                <LineRoundsList api={api.lineRounds} gameId={g.id} canFix names={shooterNames(setup)}
                  stands={stations.map((s) => ({ id: s.id, name: s.name, targetCount: s.targetCount, turns: [] }))} />
              </details>
            )}
            <div className="row-form">
              <button className="btn btn-line btn-sm" onClick={() => setChanging(g.id)}>{custom && stations.length === 0 ? 'Pick a game instead' : 'Change the game'}</button>
            {setup.games.length > 1 && (
                <button
                  className="btn btn-line btn-sm"
                  onClick={() =>
                    confirm(`Remove ${g.name} and its ${stations.length} stations? This isn't allowed once it has scores.`) &&
                    void run(() => api.deleteGame(g.id), `${g.name} removed.`)
                  }
                >
                  Remove {g.name}
                </button>
            )}
            </div>
          </section>
        );
      })}

      {adding ? (
        <div className="stack">
          <label className="field">
            <span>Name for this game (optional)</span>
            <input className="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Trap · Field 2" maxLength={60} />
          </label>
          <RoundBuilder heading="Add a game" action={(n) => `Add ${n}`} onAdd={addGame} onCancel={() => setAdding(false)} />
        </div>
      ) : setup.stations.length > 0 ? (
        <button className="btn btn-clay" onClick={() => setAdding(true)}>+ Add a game</button>
      ) : null}
    </div>
  );
}
