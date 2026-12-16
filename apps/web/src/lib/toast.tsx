import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

/**
 * On-screen messages ("Saved.", errors) pinned to the bottom of the screen, so they show
 * wherever the person is on the page, not in a box at the top they've scrolled away from.
 * Success messages fade out on their own; errors stay until closed or replaced.
 */
export type ToastKind = 'ok' | 'error';

export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

export interface ToastApi {
  /** Shows a message; returns its id. */
  show(kind: ToastKind, text: string): number;
  dismiss(id: number): void;
}

const noop: ToastApi = { show: () => 0, dismiss: () => {} };
const Ctx = createContext<ToastApi>(noop);
export const useToasts = () => useContext(Ctx);

/** How long a success message stays: longer messages get more reading time. */
export function okDuration(text: string): number {
  return Math.min(10_000, Math.max(4_000, text.length * 60));
}

const MAX = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setToasts((all) => all.filter((x) => x.id !== id));
  }, []);

  const show = useCallback(
    (kind: ToastKind, text: string) => {
      const id = nextId.current++;
      setToasts((all) => [...all.filter((x) => x.text !== text), { id, kind, text }].slice(-MAX));
      if (kind === 'ok') timers.current.set(id, setTimeout(() => dismiss(id), okDuration(text)));
      return id;
    },
    [dismiss],
  );

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <Toasts toasts={toasts} onClose={dismiss} />
    </Ctx.Provider>
  );
}

function Toasts({ toasts, onClose }: { toasts: Toast[]; onClose: (id: number) => void }) {
  // Two live regions that are always in the page, so screen readers announce what's added.
  const errs = toasts.filter((t) => t.kind === 'error');
  const oks = toasts.filter((t) => t.kind === 'ok');
  return (
    <div className="toasts" aria-label="Messages">
      <div role="alert" className="toast-list">
        {errs.map((t) => <ToastItem key={t.id} toast={t} onClose={onClose} />)}
      </div>
      <div role="status" className="toast-list">
        {oks.map((t) => <ToastItem key={t.id} toast={t} onClose={onClose} />)}
      </div>
    </div>
  );
}

function ToastItem({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
  const ok = toast.kind === 'ok';
  return (
    <div className={`toast toast-${toast.kind}`} data-testid="toast">
      <span className="toast-icon" aria-hidden="true">{ok ? '✓' : '!'}</span>
      <span className="toast-text">
        <span className="sr-only">{ok ? 'Done: ' : 'Problem: '}</span>
        {toast.text}
      </span>
      <button type="button" className="toast-close" onClick={() => onClose(toast.id)} aria-label="Close message">
        ×
      </button>
    </div>
  );
}

export type Msg = { ok: boolean; text: string } | null;

/**
 * Drop-in for a page's old `msg` state: `setMsg({ ok, text })` shows a message at the
 * bottom of the screen; `setMsg(null)` (e.g. before trying again) closes the messages
 * this page showed.
 */
export function useNotify(): (m: Msg) => void {
  const { show, dismiss } = useToasts();
  const mine = useRef<number[]>([]);
  return useCallback(
    (m: Msg) => {
      if (!m) {
        mine.current.forEach(dismiss);
        mine.current = [];
        return;
      }
      // A new message replaces this page's earlier error, so a fixed problem doesn't linger.
      mine.current.forEach(dismiss);
      mine.current = [show(m.ok ? 'ok' : 'error', m.text)];
    },
    [show, dismiss],
  );
}
