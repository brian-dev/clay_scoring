import {
  customStation,
  GAME_TYPES,
  gameType,
  roundTargetCount,
  standardLayout,
  validateLayout,
  type GameType,
  type PresentationKind,
  type RoundLayout,
} from '@slayin/core';
import { useState } from 'react';

/** Game types whose layout varies by club or course, so coaches can edit the stations. */
const EDITABLE = new Set<GameType>(['sporting', 'five_stand', 'fitasc', 'skeet_doubles', 'super_sporting', 'compak', 'clover_clays']);

const KIND_SHORT: Record<PresentationKind, string> = { single: 'S', report_pair: 'RP', true_pair: 'TP', following_pair: 'FP' };
const KIND_NAME: Record<PresentationKind, string> = { single: 'Single', report_pair: 'Report pair', true_pair: 'True pair', following_pair: 'Following pair' };

export function RoundBuilder({
  onAdd,
  onCancel,
  heading = 'Add a round',
  action = (name: string) => `Add ${name} round`,
  initial = 'trap_singles',
  cancelLabel = 'Cancel',
}: {
  onAdd: (layout: RoundLayout) => Promise<void>;
  onCancel: () => void;
  heading?: string;
  action?: (gameName: string) => string;
  initial?: GameType;
  cancelLabel?: string;
}) {
  const [type, setType] = useState<GameType>(initial);
  const [layout, setLayout] = useState<RoundLayout>(() => standardLayout(initial));
  const [busy, setBusy] = useState(false);
  const editable = EDITABLE.has(type);
  const errors = validateLayout(layout);

  const pick = (t: GameType) => {
    setType(t);
    setLayout(standardLayout(t));
  };
  const editStation = (i: number, name: string, kinds: PresentationKind[]) =>
    setLayout({ ...layout, stations: layout.stations.map((s, k) => (k === i ? customStation(s.number, name, kinds) : s)) });
  const renumber = (stations: RoundLayout['stations']) => stations.map((s, i) => ({ ...s, number: i + 1 }));

  return (
    <div className="card stack">
      <span className="eyebrow">{heading}</span>
      <label className="field">
        <span>Game</span>
        <select className="text" value={type} onChange={(e) => pick(e.target.value as GameType)}>
          {GAME_TYPES.map((g) => <option key={g.id} value={g.id}>{g.name} · {g.targets} targets</option>)}
        </select>
      </label>
      <p className="muted small" style={{ margin: 0 }}>
        {gameType(type).description}. <b>{roundTargetCount(layout)}</b> targets per shooter
        {layout.turnOrder === 'squad-rotation' ? ', shot in turn down the line.' : ', each shooter finishing a station before the next.'}
      </p>

      {editable ? (
        <div className="stack" style={{ gap: 8 }}>
          {layout.stations.map((s, i) => {
            const kinds = s.presentations.map((p) => p.kind);
            return (
              <div className="layout-st" key={i}>
                <div className="head">
                  <span className="lab">{s.number}</span>
                  <input className="text" value={s.name} aria-label={`Station ${s.number} name`} onChange={(e) => editStation(i, e.target.value, kinds)} />
                  <span className="progress">{s.targets.length} targets</span>
                  <button type="button" className="btn btn-line btn-sm" onClick={() => setLayout({ ...layout, stations: renumber(layout.stations.filter((_, k) => k !== i)) })}>Remove</button>
                </div>
                <div className="kinds" aria-label="Presentations">
                  {kinds.map((k, j) => <span className="kind" key={j} title={KIND_NAME[k]}>{KIND_SHORT[k]}</span>)}
                </div>
                <div className="row-form">
                  {(Object.keys(KIND_NAME) as PresentationKind[]).map((k) => (
                    <button key={k} type="button" className="btn btn-line btn-sm" onClick={() => editStation(i, s.name, [...kinds, k])}>+ {KIND_NAME[k]}</button>
                  ))}
                  <button type="button" className="btn btn-line btn-sm" disabled={kinds.length <= 1} onClick={() => editStation(i, s.name, kinds.slice(0, -1))}>Remove last</button>
                </div>
              </div>
            );
          })}
          <button
            type="button"
            className="btn btn-line btn-sm"
            onClick={() => {
              const n = layout.stations.length + 1;
              const label = type === 'five_stand' ? 'Stand' : type === 'fitasc' ? 'Peg' : 'Station';
              setLayout({ ...layout, stations: [...layout.stations, customStation(n, `${label} ${n}`, ['single', 'report_pair'])] });
            }}
          >
            + Add station
          </button>
        </div>
      ) : (
        <div className="kinds">
          {layout.stations.map((s) => <span className="kind" key={s.number}>{s.name}: {s.targets.length}</span>)}
        </div>
      )}

      {errors.length > 0 && (
        <ul className="problems" role="alert">{errors.map((e) => <li className="error" key={e}>{e}</li>)}</ul>
      )}
      <div className="row-form">
        <button
          className="btn btn-clay"
          disabled={busy || errors.length > 0}
          onClick={async () => {
            setBusy(true);
            try {
              await onAdd(layout);
            } finally {
              setBusy(false);
            }
          }}
        >
          {action(gameType(type).name)}
        </button>
        <button type="button" className="btn btn-line" onClick={onCancel}>{cancelLabel}</button>
      </div>
    </div>
  );
}
