// Cloud backend: Supabase with the publishable key only. Every read and write is
// decided by the database's RLS policies and SECURITY DEFINER functions, including
// jurisdiction scoping; nothing in this file is trusted for authorisation. Field
// writes that may happen offline go through the scoped offline queue.
import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';
import { Backend, BackendError } from '../backend';
import type { Evidence, Identity, Inserts, Membership, Role, RpcName, Rpcs, TableName, Tables, UpdatableTable } from '../types';
import { enqueue, flush, listQueue, type QueueItem, type Scope } from '../offlineQueue';

export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? '';
export const cloudConfigured = () => !!SUPABASE_URL && !!SUPABASE_KEY;

const QUEUED = new Set(['service_reports', 'disruptions', 'evidence', 'indicator_values', 'fuel_logs']);
const ORG_KEY = 'post4planet-cloud-org';

export function isNetworkError(e: unknown) {
  const m = String((e as Error)?.message ?? e);
  return /Failed to fetch|NetworkError|Load failed|fetch failed|network|timeout|ECONN/i.test(m) || (typeof navigator !== 'undefined' && !navigator.onLine);
}

function toError(e: { message: string; code?: string } | null): never {
  throw new BackendError(e?.message ?? 'Unknown error', e?.code ?? 'error');
}

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  if (!client) client = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'post4planet-auth' } });
  return client;
}

export class SupabaseBackend implements Backend {
  readonly mode = 'cloud' as const;
  private ident: Identity | null = null;
  private listeners = new Set<() => void>();
  memberships: (Membership & { org_name: string })[] = [];

  constructor(private sb: SupabaseClient, private session: Session) {}

  static async open(session: Session): Promise<SupabaseBackend> {
    const b = new SupabaseBackend(supabase(), session);
    await b.loadMemberships();
    return b;
  }

  async loadMemberships() {
    const { data, error } = await this.sb.from('memberships')
      .select('org_id, user_id, roles, scope_unit, scope_path, display_name, active, organizations(name)')
      .eq('user_id', this.session.user.id).eq('active', true);
    if (error) toError(error);
    this.memberships = (data ?? []).map((m: any) => ({ ...m, org_name: m.organizations?.name ?? '' }));
    const stored = localStorage.getItem(ORG_KEY);
    const m = this.memberships.find((x) => x.org_id === stored) ?? this.memberships[0];
    this.ident = m ? {
      userId: this.session.user.id, orgId: m.org_id, roles: m.roles as Role[], displayName: m.display_name || this.session.user.email || '',
      email: this.session.user.email ?? null, scopeUnit: m.scope_unit, scopePath: m.scope_path ?? '',
    } : null;
  }
  switchOrg(orgId: string) { localStorage.setItem(ORG_KEY, orgId); return this.loadMemberships().then(() => this.emit()); }
  identity() { return this.ident; }
  get user() { return this.session.user; }
  scope(): Scope | null { return this.ident ? { server: SUPABASE_URL, user: this.ident.userId, org: this.ident.orgId } : null; }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit() { this.listeners.forEach((f) => f()); }

  async select<T extends TableName>(table: T): Promise<Tables[T][]> {
    if (!this.ident) return [];
    let q = this.sb.from(table).select('*');
    if (table !== 'organizations' && table !== 'indicators') q = q.eq('org_id', this.ident.orgId);
    if (table === 'audit_log') q = q.order('at', { ascending: false }).limit(300);
    if (table === 'service_reports') q = q.order('week_start', { ascending: false }).limit(5000);
    if (table === 'fuel_logs') q = q.order('filled_on', { ascending: true }).limit(5000);
    const { data, error } = await q;
    if (error) toError(error);
    const rows = (data ?? []) as Tables[T][];
    // Show this device's unsent disruption reports, clearly marked.
    if (table === 'disruptions') {
      const s = this.scope();
      const queued = s ? (await listQueue(s)).filter((x) => x.table === 'disruptions') : [];
      return [...queued.map((x) => ({ ...(x.row as any), status: 'reported', reported_by: this.ident!.userId, created_at: new Date(x.createdAt).toISOString(), _queued: x.status })), ...rows] as Tables[T][];
    }
    return rows;
  }

  async insert<T extends keyof Inserts>(table: T, row: Inserts[T]): Promise<void> {
    const r = row as Record<string, unknown>;
    if (QUEUED.has(table) && r.id) {
      const s = this.scope();
      if (!s) throw new BackendError('Choose a workspace first.');
      const needs = [r.photo_id, r.evidence_id].filter(Boolean) as string[];
      const file = table === 'evidence' ? this.pendingFiles.get(String(r.storage_path)) : undefined;
      if (table === 'evidence' && !file) throw new BackendError('Attach the file before saving the evidence.');
      await enqueue({ id: String(r.id), table: table as QueueItem['table'], row: r, needs, label: String(r.description ?? r.indicator ?? r.week_start ?? r.kind ?? table), scope: s, file });
      this.pendingFiles.delete(String(r.storage_path));
      await this.sync();
      this.emit();
      return;
    }
    const { error } = await this.sb.from(table).insert(r);
    if (error) toError(error);
    this.emit();
  }

  /** Sends pending items for the current identity. Safe to call at any time. */
  async sync() {
    const s = this.scope();
    if (!s) return { sent: 0, blocked: 0, pending: 0, offline: false };
    const res = await flush(s, {
      upload: async (path, file) => {
        const { error } = await this.sb.storage.from('evidence').upload(path, file, { upsert: false, contentType: file.type || undefined });
        if (error && !/already exists|Duplicate/i.test(error.message)) throw new Error(error.message);
      },
      insert: async (table, row) => {
        const clean = Object.fromEntries(Object.entries(row).filter(([k]) => !k.startsWith('_')));
        const { error } = await this.sb.from(table).upsert(clean, { onConflict: 'id', ignoreDuplicates: true });
        if (error) throw new Error(error.message);
      },
    }, isNetworkError);
    if (res.sent) this.emit();
    return res;
  }

  async update(table: UpdatableTable, id: string, patch: Record<string, unknown>) {
    const { error } = await this.sb.from(table).update(patch).eq('id', id);
    if (error) toError(error);
    this.emit();
  }

  async rpc<N extends RpcName>(name: N, args: Rpcs[N]) {
    const { data, error } = await this.sb.rpc(name, args as Record<string, unknown>);
    if (error) toError(error);
    this.emit();
    return data;
  }

  private pendingFiles = new Map<string, Blob>();
  /** Holds the file until its evidence row is queued; the queue uploads both together. */
  async storeFile(path: string, file: Blob) { this.pendingFiles.set(path, file); }

  async fileUrl(ev: Evidence) {
    const { data, error } = await this.sb.storage.from('evidence').createSignedUrl(ev.storage_path, 300);
    if (error) return null;
    return data.signedUrl;
  }
}
