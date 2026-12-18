import { displayName, lineHits, standMarks, type LineShooter, type LineStand } from '@slayin/core';

export interface LineName {
  firstName: string;
  lastName: string;
}

/** The round's score sheet: a row per shooter, a block of dots per stand. Tap a dot to fix it. */
export function LineSheet({
  stands,
  shooters,
  names,
  current,
  onFlip,
  onLeave,
}: {
  stands: readonly LineStand[];
  shooters: readonly LineShooter[];
  names: ReadonlyMap<string, LineName>;
  /** Who is up, and where. */
  current?: { shooter: number; stand: number } | null;
  onFlip?: (shooter: number, stand: number, target: number) => void;
  onLeave?: (shooter: number) => void;
}) {
  const name = (id: string) => {
    const n = names.get(id);
    return n ? displayName({ ...n, isMinor: false }) : 'Removed shooter';
  };
  return (
    <div className="line-sheet">
      {shooters.map((s, i) => (
        <div key={s.id} className={['line-row', current?.shooter === i ? 'current' : '', s.left ? 'left' : ''].join(' ')} role="group" aria-label={name(s.id)}>
          <div className="line-who">
            <span className="nm">{name(s.id)}</span>
            {s.left && <span className="pill">Left early</span>}
            {onLeave && (
              <button type="button" className="link-btn" onClick={() => onLeave(i)} aria-label={s.left ? `${name(s.id)} is back on the line` : `${name(s.id)} is leaving the line`}>
                {s.left ? 'Back on' : 'Leaving?'}
              </button>
            )}
            <span className="tally">{lineHits(s)}</span>
          </div>
          <div className="line-stands">
            {stands.map((st, si) => (
              <div key={st.id} className={`line-stand${current?.shooter === i && current.stand === si ? ' on' : ''}`}>
                <span className="lab" aria-hidden="true">{si + 1}</span>
                <span className="line-dots">
                  {[...standMarks(s, st)].map((m, t) => {
                    const label = `${name(s.id)}, stand ${si + 1}, target ${t + 1}: ${m === 'H' ? 'hit' : m === 'M' ? 'miss' : 'not scored'}`;
                    const cls = `ldot ${m === 'H' ? 'h' : m === 'M' ? 'm' : ''}`;
                    return onFlip && m !== '-' ? (
                      <button key={t} type="button" className={cls} aria-label={label} title="Tap to change" onClick={() => onFlip(i, si, t + 1)} />
                    ) : (
                      <i key={t} className={cls} role="img" aria-label={label} />
                    );
                  })}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
