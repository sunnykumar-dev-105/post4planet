/**
 * Offline drafts and the pending-upload queue, persisted in IndexedDB so nothing is lost on reload,
 * network failure or an interrupted submission.
 *
 * Isolation: every item and draft is bound to (server origin, organization, user). Only the signed-in user's
 * items for the current organization are listed or sent. Items saved under another identity stay on the device,
 * invisible, until that identity signs in again. Items from earlier versions without an owner are never sent
 * automatically; the user can claim them explicitly.
 *
 * Idempotency: every item carries a client UUID; the server's SyncReceipt ledger turns retries into "duplicate".
 * Dependencies: a record that references local photos is held until every photo has been acknowledged.
 */
import { createStore, del, entries, get, set } from "idb-keyval";
import { ApiError, api, getOrg } from "./api";

export type QueueStatus = "pending" | "syncing" | "synced" | "error" | "conflict" | "blocked";
export type QueueItem = {
  client_uuid: string;
  kind: "reading" | "issue" | "contribution" | "inspection_result" | "maintenance" | "evidence" | "fuel_log";
  org: string;
  user?: number;
  server?: string;
  label: string;
  payload: any;
  file?: { name: string; type: string; data: Blob; fields: Record<string, string> };
  status: QueueStatus;
  attempts: number;
  error?: string;
  server_id?: string | number;
  created_at: string;
  updated_at: string;
};

const DB = "p4p";
const store = typeof indexedDB !== "undefined" ? createStore(`${DB}-offline`, "queue") : undefined;
const draftStore = typeof indexedDB !== "undefined" ? createStore(`${DB}-drafts`, "drafts") : undefined;
const STALE_SYNCING_MS = 2 * 60_000;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

let currentUser: number | null = null;
/** Called by the auth layer on sign-in, sign-out and account switch. */
export const setIdentity = (user: number | null) => {
  currentUser = user;
  emit();
};
const server = () => (typeof location !== "undefined" ? location.origin : "test");
const mine = (i: QueueItem) => i.user !== undefined && i.user === currentUser && i.org === (getOrg() ?? "") && (i.server ?? server()) === server();

export const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (Math.random() * 16) >> (+c / 4)).toString(16));

export async function enqueue(item: Omit<QueueItem, "status" | "attempts" | "created_at" | "updated_at" | "org" | "client_uuid" | "user" | "server"> & { client_uuid?: string }) {
  if (currentUser === null) throw new Error("Sign in before saving offline work.");
  const now = new Date().toISOString();
  const full: QueueItem = { ...item, client_uuid: item.client_uuid ?? uuid(), org: getOrg() ?? "", user: currentUser, server: server(), status: "pending", attempts: 0, created_at: now, updated_at: now };
  await set(full.client_uuid, full, store);
  emit();
  return full;
}

async function everything(): Promise<QueueItem[]> {
  if (!store) return [];
  return (await entries<string, QueueItem>(store)).map(([, v]) => v);
}

/** The signed-in user's items for the current organization and server. */
export async function queue(): Promise<QueueItem[]> {
  return (await everything()).filter(mine).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Items from earlier app versions that have no owner. Counted only; never sent unless claimed. */
export async function unclaimed(): Promise<number> {
  return (await everything()).filter((i) => i.user === undefined && i.org === (getOrg() ?? "")).length;
}

export async function claimUnowned(): Promise<number> {
  if (currentUser === null) return 0;
  let n = 0;
  for (const i of await everything()) {
    if (i.user === undefined && i.org === (getOrg() ?? "")) {
      await set(i.client_uuid, { ...i, user: currentUser, server: server(), status: i.status === "syncing" ? "pending" : i.status }, store);
      n++;
    }
  }
  emit();
  return n;
}

export async function removeItem(id: string) {
  const item = (await queue()).find((i) => i.client_uuid === id);
  if (!item) return; // Never remove another identity's item.
  await del(id, store);
  emit();
}

async function update(item: QueueItem, patch: Partial<QueueItem>) {
  const next = { ...item, ...patch, updated_at: new Date().toISOString() };
  await set(item.client_uuid, next, store);
  return next;
}

/** Items stuck in "syncing" after a crash or reload go back to pending; the server de-duplicates any that arrived. */
export async function recoverInterrupted(now = Date.now()) {
  let n = 0;
  for (const i of await queue()) {
    if (i.status === "syncing" && now - new Date(i.updated_at).getTime() > STALE_SYNCING_MS) {
      await update(i, { status: "pending", error: "Interrupted; will retry." });
      n++;
    }
  }
  if (n) emit();
  return n;
}

let running = false;

async function withLock<T>(fn: () => Promise<T>, idle: T): Promise<T> {
  const locks = (typeof navigator !== "undefined" && (navigator as any).locks) || null;
  if (!locks) return fn();
  // One tab syncs at a time; other tabs skip this round instead of racing.
  return locks.request(`${DB}-sync`, { ifAvailable: true }, (lock: unknown) => (lock ? fn() : idle));
}

/** Push this identity's items. Photos first; a dependent record waits until all its photos are acknowledged. */
export async function flush(): Promise<{ synced: number; failed: number }> {
  const idle = { synced: 0, failed: 0 };
  if (running || currentUser === null || (typeof navigator !== "undefined" && !navigator.onLine)) return idle;
  return withLock(async () => {
    running = true;
    let synced = 0;
    let failed = 0;
    try {
      await recoverInterrupted();
      const items = (await queue()).filter((i) => ["pending", "error", "blocked"].includes(i.status));
      let unauthorized = false;
      for (const item of items.filter((i) => i.kind === "evidence")) {
        const cur = await update(item, { status: "syncing", attempts: item.attempts + 1 });
        try {
          const form = new FormData();
          for (const [k, v] of Object.entries(cur.file!.fields)) form.append(k, v);
          form.append("client_uuid", cur.client_uuid);
          form.append("source", "sync");
          form.append("file", new File([cur.file!.data], cur.file!.name, { type: cur.file!.type }));
          const res = await api<any>("/evidence/", { form });
          await update(cur, { status: "synced", server_id: res.id, error: undefined });
          synced++;
        } catch (e) {
          const status = (e as ApiError).status;
          await update(cur, { status: status === 0 || status === 401 ? "pending" : "error", error: (e as Error).message });
          failed++;
          if (status === 0 || status === 401) {
            unauthorized = status === 401;
            break; // Offline or signed out: stop and keep everything for later.
          }
        }
      }
      if (unauthorized) return { synced, failed };
      const all = await queue();
      const byUuid = Object.fromEntries(all.map((i) => [i.client_uuid, i]));
      const ready: { item: QueueItem; payload: any }[] = [];
      for (const i of items.filter((x) => x.kind !== "evidence")) {
        const payload = { ...i.payload };
        const refs: string[] = Array.isArray(payload.evidence_refs) ? payload.evidence_refs : [];
        if (refs.length) {
          const photos = refs.map((r) => byUuid[r]);
          if (photos.some((p) => !p)) {
            await update(i, { status: "blocked", error: "A photo for this record is missing on this device. Remove the photo reference or delete the record." });
            failed++;
            continue;
          }
          const failedPhoto = photos.find((p) => p!.status === "error" || p!.status === "conflict");
          if (failedPhoto) {
            await update(i, { status: "blocked", error: `Waiting for its photo, which the server refused: ${failedPhoto.error ?? "unknown error"}` });
            failed++;
            continue;
          }
          if (photos.some((p) => p!.status !== "synced")) {
            await update(i, { status: "pending", error: "Waiting for its photo to upload." });
            continue;
          }
          payload.evidence = photos.map((p) => p!.server_id);
          delete payload.evidence_refs;
        }
        ready.push({ item: i, payload });
      }
      if (!ready.length) return { synced, failed };
      for (const r of ready) await update(r.item, { status: "syncing", attempts: r.item.attempts + 1 });
      try {
        const res = await api<{ results: any[] }>("/sync/", {
          body: { items: ready.map(({ item, payload }) => ({ client_uuid: item.client_uuid, kind: item.kind, payload, target_id: item.payload?.target_id, base_version: item.payload?.base_version })) },
        });
        for (const r of res.results) {
          const item = (await queue()).find((q) => q.client_uuid === r.client_uuid);
          if (!item) continue;
          if (r.status === "created" || r.status === "duplicate") {
            await update(item, { status: "synced", server_id: r.id, error: undefined });
            synced++;
          } else {
            await update(item, { status: r.status === "conflict" ? "conflict" : "error", error: typeof r.detail === "string" ? r.detail : JSON.stringify(r.detail) });
            failed++;
          }
        }
      } catch (e) {
        const status = (e as ApiError).status;
        for (const { item } of ready) {
          const cur = (await queue()).find((q) => q.client_uuid === item.client_uuid) ?? item;
          await update(cur, { status: status === 0 || status === 401 ? "pending" : "error", error: e instanceof ApiError ? e.message : "Network error; will retry." });
        }
        failed += ready.length;
      }
      return { synced, failed };
    } finally {
      running = false;
      emit();
    }
  }, idle);
}

export async function clearSynced() {
  for (const i of await queue()) if (i.status === "synced") await del(i.client_uuid, store);
  emit();
}

let backoff = 5000;
export function startAutoSync() {
  const tick = async () => {
    const r = await flush().catch(() => ({ synced: 0, failed: 1 }));
    backoff = r.failed ? Math.min(backoff * 2, 5 * 60_000) : 15_000;
    setTimeout(tick, backoff);
  };
  window.addEventListener("online", () => flush());
  setTimeout(tick, 2000);
}

/** Form drafts: survive reloads, keyed per server, organization, user and form. */
const draftKey = (key: string) => `${server()}|${getOrg()}|${currentUser ?? "anon"}|${key}`;
export async function saveDraft(key: string, value: unknown) {
  if (draftStore && currentUser !== null) await set(draftKey(key), { value, at: new Date().toISOString() }, draftStore);
}
export async function loadDraft<T>(key: string): Promise<T | undefined> {
  if (!draftStore || currentUser === null) return undefined;
  return ((await get(draftKey(key), draftStore)) as any)?.value;
}
export async function clearDraft(key: string) {
  if (draftStore) await del(draftKey(key), draftStore);
}
