// Offline queue for the cloud workspace.
//
// - Every item is bound to (server URL, user, organisation). It is only ever sent by
//   that same identity; other identities on the same device never see it.
// - Items carry client-generated UUIDs, so a retry after a lost response is a no-op
//   on the server (insert ... on conflict (id) do nothing).
// - An item that references a photo or document waits until that evidence has synced.
// - A server rejection marks the item "blocked" with the reason; it is never dropped
//   silently. Network failures leave it "pending" for the next attempt.
// - Items stuck in "sending" (tab closed mid-request) are retried after two minutes.
import { createStore, get, set } from 'idb-keyval';

export interface Scope { server: string; user: string; org: string }
export type QueueStatus = 'pending' | 'sending' | 'blocked';
export interface QueueItem {
  id: string;
  table: 'service_reports' | 'disruptions' | 'evidence' | 'indicator_values' | 'fuel_logs';
  row: Record<string, unknown>;
  /** Evidence ids this item depends on (photo_id, evidence_id). */
  needs: string[];
  /** For evidence items: the file to upload before the row. */
  file?: Blob;
  label: string;
  scope: Scope;
  status: QueueStatus;
  attempts: number;
  error: string | null;
  createdAt: number;
  sendingSince: number | null;
}

export interface Sender {
  upload(path: string, file: Blob): Promise<void>;
  insert(table: QueueItem['table'], row: Record<string, unknown>): Promise<void>;
}

export class PermanentError extends Error {}

const store = typeof indexedDB !== 'undefined' ? createStore('post4planet-queue', 'items') : undefined;
const KEY = 'queue-v1';
const STALE_MS = 2 * 60 * 1000;
const sameScope = (a: Scope, b: Scope) => a.server === b.server && a.user === b.user && a.org === b.org;

async function load(): Promise<QueueItem[]> { return (await get<QueueItem[]>(KEY, store)) ?? []; }
async function save(items: QueueItem[]) { await set(KEY, items, store); }

async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks ? locks.request('post4planet-queue', fn) : fn();
}

export async function enqueue(item: Omit<QueueItem, 'status' | 'attempts' | 'error' | 'createdAt' | 'sendingSince'>) {
  await withLock(async () => {
    const items = await load();
    if (!items.some((x) => x.id === item.id)) items.push({ ...item, status: 'pending', attempts: 0, error: null, createdAt: Date.now(), sendingSince: null });
    await save(items);
  });
}

export async function listQueue(scope: Scope): Promise<QueueItem[]> {
  return (await load()).filter((x) => sameScope(x.scope, scope));
}

export async function discard(scope: Scope, id: string) {
  await withLock(async () => save((await load()).filter((x) => !(x.id === id && sameScope(x.scope, scope)))));
}

export interface FlushResult { sent: number; blocked: number; pending: number; offline: boolean }

export async function flush(scope: Scope, sender: Sender, isNetworkError: (e: unknown) => boolean): Promise<FlushResult> {
  return withLock(async () => {
    let items = await load();
    const now = Date.now();
    for (const it of items) if (it.status === 'sending' && it.sendingSince && now - it.sendingSince > STALE_MS) { it.status = 'pending'; it.sendingSince = null; }
    let sent = 0, offline = false;
    const mine = items.filter((x) => sameScope(x.scope, scope) && x.status === 'pending').sort((a, b) => a.createdAt - b.createdAt);
    for (const it of mine) {
      const waiting = it.needs.filter((dep) => items.some((x) => x.id === dep && sameScope(x.scope, scope)));
      if (waiting.length) {
        const blockedDep = items.find((x) => waiting.includes(x.id) && x.status === 'blocked');
        if (blockedDep) { it.status = 'blocked'; it.error = `Waiting for "${blockedDep.label}", which the server refused.`; await save(items); }
        continue;
      }
      it.status = 'sending'; it.sendingSince = Date.now(); it.attempts++;
      await save(items);
      try {
        if (it.table === 'evidence' && it.file) await sender.upload(String(it.row.storage_path), it.file);
        await sender.insert(it.table, it.row);
        items = items.filter((x) => x.id !== it.id);
        sent++;
      } catch (e) {
        if (isNetworkError(e) && !(e instanceof PermanentError)) { it.status = 'pending'; it.sendingSince = null; it.error = 'Not sent yet: no connection.'; offline = true; await save(items); break; }
        it.status = 'blocked'; it.sendingSince = null; it.error = (e as Error).message || String(e);
      }
      await save(items);
    }
    const left = items.filter((x) => sameScope(x.scope, scope));
    return { sent, blocked: left.filter((x) => x.status === 'blocked').length, pending: left.filter((x) => x.status !== 'blocked').length, offline };
  });
}

/** Put a blocked item (and anything waiting for it) back in line for another attempt. */
export async function retry(scope: Scope, id: string) {
  await withLock(async () => {
    const items = await load();
    for (const x of items) if (sameScope(x.scope, scope) && (x.id === id || x.needs.includes(id)) && x.status === 'blocked') { x.status = 'pending'; x.error = null; }
    await save(items);
  });
}
