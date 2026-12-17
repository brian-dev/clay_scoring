import { useState, type ReactNode } from 'react';
import { fmtDay, lifecycleState, purgeDate, sameName, type Lifecycle, type LifecycleApi } from '../lib/lifecycle.ts';
import { useNotify } from '../lib/toast.tsx';

/** Archive / Trash / delete buttons, banners and list sections, shared by events and practices. */
export type LifecycleKind = 'event' | 'practice';

export interface LifecycleItem extends Lifecycle {
  id: string;
  name: string;
  /** Where it stands now; archiving locks it. */
  status?: 'setup' | 'live' | 'locked';
}

export interface LifecycleActions {
  archive(item: LifecycleItem): Promise<boolean>;
  unarchive(item: LifecycleItem): Promise<boolean>;
  trash(item: LifecycleItem): Promise<boolean>;
  restore(item: LifecycleItem): Promise<boolean>;
  purge(item: LifecycleItem): Promise<boolean>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The confirm text before archiving, or null when no warning is needed (already locked). */
export function archiveWarning(kind: LifecycleKind, item: LifecycleItem): string | null {
  if (item.status === 'locked') return null;
  if (kind === 'practice') return `Archiving locks ${item.name}, so its scores can't change. Archive it?`;
  const where = item.status === 'live' ? 'is still live, and volunteers may still be scoring' : 'is still being set up';
  return `${item.name} ${where}. Archiving locks it: results become final and nobody can score or join. Archive it?`;
}

/** Runs each action with its confirmation and a message at the bottom of the screen. Returns true when it happened. */
export function useLifecycleActions(
  kind: LifecycleKind,
  api: LifecycleApi,
  onChange: () => void | Promise<void>,
  /** Called instead of onChange after "delete forever" (e.g. to leave its page). */
  onPurged?: () => void,
): LifecycleActions {
  const notify = useNotify();
  const run = async (fn: () => Promise<string>, after: () => void | Promise<void> = onChange) => {
    notify(null);
    try {
      const text = await fn();
      await after();
      notify({ ok: true, text });
      return true;
    } catch (e) {
      notify({ ok: false, text: errText(e) });
      return false;
    }
  };
  return {
    async archive(item) {
      const warning = archiveWarning(kind, item);
      if (warning && !confirm(warning)) return false;
      return run(async () => {
        await api.archive(item.id);
        return kind === 'event'
          ? `${item.name} archived and locked. Its leaderboard still shows the final results.`
          : `${item.name} archived and locked. It still counts in season stats.`;
      });
    },
    unarchive(item) {
      return run(async () => {
        await api.unarchive(item.id);
        return kind === 'event'
          ? `${item.name} is back on your list, still locked. To score again, set its status on the Event tab.`
          : `${item.name} is back on your list, still locked. Unlock it to change scores.`;
      });
    },
    async trash(item) {
      const lose =
        kind === 'event'
          ? 'Its public leaderboard goes offline right away.'
          : 'It drops out of season stats while it’s in Trash.';
      const until = fmtDay(purgeDate(new Date().toISOString()));
      if (!confirm(`Move ${item.name} to Trash? ${lose} You can restore it until ${until}; after that it's removed for good.`)) return false;
      return run(async () => {
        const at = await api.trash(item.id);
        return `${item.name} moved to Trash. It will be removed for good on ${fmtDay(at)}.`;
      });
    },
    restore(item) {
      return run(async () => {
        await api.restore(item.id);
        return `${item.name} restored from Trash.`;
      });
    },
    async purge(item) {
      const typed = prompt(
        `Delete ${item.name} forever? Every score, squad and setting goes with it. This can't be undone.\n\nType the name to confirm:`,
      );
      if (typed === null) return false;
      if (!sameName(typed, item.name)) {
        notify({ ok: false, text: `The name didn't match "${item.name}", so nothing was deleted.` });
        return false;
      }
      return run(async () => {
        await api.purge(item.id, typed);
        return `${item.name} deleted for good.`;
      }, onPurged ?? onChange);
    },
  };
}

/** Banner on an archived or deleted event or practice; nothing when it's active. */
export function LifecycleBanner({ kind, item, actions, extra }: { kind: LifecycleKind; item: LifecycleItem; actions: LifecycleActions; extra?: ReactNode }) {
  const state = lifecycleState(item);
  if (state === 'active') return null;
  const what = kind === 'event' ? 'event' : 'practice';
  return (
    <div className={`lifecycle-banner ${state}`} role="region" aria-label={state === 'trash' ? 'In Trash' : 'Archived'}>
      {state === 'archived' ? (
        <p>
          <b>Archived</b> on {fmtDay(new Date(item.archivedAt!))}. This {what} is locked and read-only
          {kind === 'event' ? '; its leaderboard still shows the final results.' : '; it still counts in season stats.'}
        </p>
      ) : (
        <p>
          <b>In Trash.</b> This {what} will be removed for good on {fmtDay(purgeDate(item.deletedAt!))}
          {kind === 'event' ? '. Its public leaderboard is offline until it’s restored.' : '. Until then it’s left out of season stats.'}
        </p>
      )}
      <div className="lifecycle-btns">
        {state === 'archived' ? (
          <>
            <button type="button" className="btn btn-clay btn-sm" onClick={() => void actions.unarchive(item)}>Restore to my list</button>
            <button type="button" className="btn btn-line btn-sm" onClick={() => void actions.trash(item)}>Move to Trash</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-clay btn-sm" onClick={() => void actions.restore(item)}>Restore from Trash</button>
            <button type="button" className="btn btn-line btn-sm danger" onClick={() => void actions.purge(item)}>Delete forever now</button>
          </>
        )}
        {extra}
      </div>
    </div>
  );
}

/** "Archive or delete" card for an active event or practice. */
export function LifecycleCard({ kind, item, actions }: { kind: LifecycleKind; item: LifecycleItem; actions: LifecycleActions }) {
  if (lifecycleState(item) !== 'active') return null;
  return (
    <div className="card stack">
      <span className="eyebrow">Archive or delete</span>
      <p className="muted small" style={{ margin: 0 }}>
        <b>Archive</b> when it’s over: it leaves your list, locks so nothing changes, and stays viewable
        {kind === 'event' ? ' (its leaderboard keeps the final results)' : ' (it still counts in season stats)'}. You can restore it any time.
        <br />
        <b>Move to Trash</b> to delete it. You can restore it for 30 days; then it’s removed for good.
      </p>
      <div className="lifecycle-btns">
        <button type="button" className="btn btn-ink btn-sm" onClick={() => void actions.archive(item)}>Archive {kind === 'event' ? 'event' : 'practice'}</button>
        <button type="button" className="btn btn-line btn-sm" onClick={() => void actions.trash(item)}>Move to Trash</button>
      </div>
    </div>
  );
}

/** "Show archived" and "Trash" sections under a list. `open` renders a link to open one. */
export function ArchivedAndTrash<T extends LifecycleItem>({
  archived,
  trash,
  actions,
  open,
  describe,
}: {
  archived: T[];
  trash: T[];
  actions: LifecycleActions;
  open: (item: T) => ReactNode;
  describe?: (item: T) => ReactNode;
}) {
  const [showArchived, setShowArchived] = useState(false);
  if (!archived.length && !trash.length) return null;
  return (
    <>
      {archived.length > 0 && (
        <div className="card stack">
          <button type="button" className="btn btn-line btn-sm lifecycle-toggle" aria-expanded={showArchived} onClick={() => setShowArchived((s) => !s)}>
            {showArchived ? 'Hide archived' : `Show archived (${archived.length})`}
          </button>
          {showArchived && (
            <ul className="lifecycle-list" aria-label="Archived">
              {archived.map((it) => (
                <li key={it.id}>
                  <div>
                    <b>{it.name}</b>
                    <div className="progress">{describe?.(it)}{describe ? ' · ' : ''}Archived {fmtDay(new Date(it.archivedAt!))}</div>
                  </div>
                  <div className="lifecycle-btns">
                    {open(it)}
                    <button type="button" className="btn btn-line btn-sm" onClick={() => void actions.unarchive(it)}>Restore</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {trash.length > 0 && (
        <div className="card stack">
          <span className="eyebrow">Trash</span>
          <p className="muted small" style={{ margin: 0 }}>Removed for good 30 days after it was deleted. Restore anything you need before then.</p>
          <ul className="lifecycle-list" aria-label="Trash">
            {trash.map((it) => (
              <li key={it.id}>
                <div>
                  <b>{it.name}</b>
                  <div className="progress">{describe?.(it)}{describe ? ' · ' : ''}Removed for good on {fmtDay(purgeDate(it.deletedAt!))}</div>
                </div>
                <div className="lifecycle-btns">
                  <button type="button" className="btn btn-clay btn-sm" onClick={() => void actions.restore(it)}>Restore</button>
                  <button type="button" className="btn btn-line btn-sm danger" onClick={() => void actions.purge(it)}>Delete forever</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
