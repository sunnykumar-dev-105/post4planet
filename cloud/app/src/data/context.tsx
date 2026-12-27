import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Backend } from './backend';
import { explain } from './backend';
import type { Identity, TableName, Tables } from './types';
import { can as canRole } from './types';

interface Ctx {
  backend: Backend;
  identity: Identity;
  version: number;
  can: (cap: string) => boolean;
  toast: (msg: string, kind?: 'ok' | 'error' | 'info') => void;
}
const DataCtx = createContext<Ctx | null>(null);

export function DataProvider({ backend, children }: { backend: Backend; children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const n = useRef(0);
  useEffect(() => backend.subscribe(() => setVersion((v) => v + 1)), [backend]);
  const identity = backend.identity()!;
  const toast = useCallback((msg: string, kind: 'ok' | 'error' | 'info' = 'ok') => {
    const id = ++n.current;
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 4000);
  }, []);
  const value = useMemo(() => ({ backend, identity, version, can: (c: string) => canRole(identity.roles, c), toast }), [backend, identity, version, toast]);
  return (
    <DataCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.msg}</div>)}
      </div>
    </DataCtx.Provider>
  );
}

export function useData() {
  const c = useContext(DataCtx);
  if (!c) throw new Error('useData outside DataProvider');
  return c;
}

export interface Loaded<T> { rows: T[]; loading: boolean; error: string | null; reload: () => void }

/** Reads a table; re-reads after any write through the backend. */
export function useTable<T extends TableName>(table: T): Loaded<Tables[T]> {
  const { backend, version, identity } = useData();
  const [state, setState] = useState<{ rows: Tables[T][]; loading: boolean; error: string | null }>({ rows: [], loading: true, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: s.rows.length === 0, error: null }));
    backend.select(table).then(
      (rows) => live && setState({ rows, loading: false, error: null }),
      (e) => live && setState((s) => ({ rows: s.rows, loading: false, error: explain(e) })),
    );
    return () => { live = false; };
  }, [backend, table, version, tick, identity.userId, identity.orgId]);
  return { ...state, reload: () => setTick((x) => x + 1) };
}

/** Runs a write and reports the result; returns true on success. */
export function useAction() {
  const { toast } = useData();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast(ok, 'ok'); return true; }
    catch (e) { toast(explain(e), 'error'); return false; }
    finally { setBusy(false); }
  }, [toast]);
  return { run, busy };
}

export function useNames() {
  const { rows } = useTable('memberships');
  return useMemo(() => {
    const m = new Map(rows.map((r) => [r.user_id, r.display_name || 'Member']));
    return (id: string | null | undefined) => (id ? m.get(id) ?? 'Member' : '—');
  }, [rows]);
}
