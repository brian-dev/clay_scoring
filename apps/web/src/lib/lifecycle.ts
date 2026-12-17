/**
 * Archive and Trash for events and practices (a practice is an event underneath).
 * Archive: off the list, locked, read-only, undoable. Trash: "deleted", restorable for
 * TRASH_DAYS days, then removed for good by a nightly job (or right away on request).
 */
export const TRASH_DAYS = 30;

export interface Lifecycle {
  archivedAt: string | null;
  deletedAt: string | null;
}

export type LifecycleState = 'active' | 'archived' | 'trash';

export function lifecycleState(x: Lifecycle): LifecycleState {
  if (x.deletedAt) return 'trash';
  if (x.archivedAt) return 'archived';
  return 'active';
}

/** The day something in Trash is removed for good. */
export function purgeDate(deletedAt: string): Date {
  return new Date(new Date(deletedAt).getTime() + TRASH_DAYS * 86_400_000);
}

/** "Jan 15" (adds the year when it isn't this year's). */
export function fmtDay(d: Date, now = new Date()): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** Splits a list into what's on it, what's archived and what's in Trash. */
export function splitByLifecycle<T extends Lifecycle>(items: T[]): Record<LifecycleState, T[]> {
  const out: Record<LifecycleState, T[]> = { active: [], archived: [], trash: [] };
  for (const it of items) out[lifecycleState(it)].push(it);
  return out;
}

/** Same name ignoring case and extra spaces (what "type the name to confirm" accepts). */
export function sameName(typed: string, name: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  return norm(typed) === norm(name);
}

export interface LifecycleApi {
  /** Archives it and locks it (results final). */
  archive(id: string): Promise<void>;
  /** Back on the list; stays locked. */
  unarchive(id: string): Promise<void>;
  /** Moves it to Trash; returns the date it will be removed for good. */
  trash(id: string): Promise<Date>;
  /** Out of Trash. */
  restore(id: string): Promise<void>;
  /** From Trash only; `confirmName` must match its name. */
  purge(id: string, confirmName: string): Promise<void>;
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** The database functions behind archive, Trash and delete. */
export function supabaseLifecycle(rpc: Rpc, fail: (message: string) => Error): LifecycleApi {
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await rpc(fn, args);
    if (error) throw fail(error.message);
    return data;
  };
  return {
    async archive(id) {
      await call('archive_event', { p_event: id });
    },
    async unarchive(id) {
      await call('unarchive_event', { p_event: id });
    },
    async trash(id) {
      return new Date((await call('trash_event', { p_event: id })) as string);
    },
    async restore(id) {
      await call('restore_event', { p_event: id });
    },
    async purge(id, confirmName) {
      await call('purge_event', { p_event: id, p_confirm_name: confirmName });
    },
  };
}

/**
 * The same rules on in-browser records (demo mode). `remove` deletes the record for good;
 * it may throw to refuse.
 */
export function localLifecycle<T extends Lifecycle & { name: string; status?: string }>(
  find: (id: string) => T | undefined,
  save: () => void,
  remove: (id: string) => void,
  fail: (message: string) => Error,
): LifecycleApi {
  const get = (id: string) => {
    const it = find(id);
    if (!it) throw fail('Not found.');
    return it;
  };
  return {
    async archive(id) {
      const it = get(id);
      if (it.deletedAt) throw fail('This is in Trash. Restore it first.');
      it.archivedAt ??= new Date().toISOString();
      if ('status' in it) it.status = 'locked';
      save();
    },
    async unarchive(id) {
      get(id).archivedAt = null;
      save();
    },
    async trash(id) {
      const it = get(id);
      it.deletedAt ??= new Date().toISOString();
      save();
      return purgeDate(it.deletedAt);
    },
    async restore(id) {
      get(id).deletedAt = null;
      save();
    },
    async purge(id, confirmName) {
      const it = get(id);
      if (!it.deletedAt) throw fail('Move it to Trash first.');
      if (!sameName(confirmName, it.name)) throw fail('Type the name exactly as shown to confirm.');
      remove(id);
      save();
    },
  };
}
