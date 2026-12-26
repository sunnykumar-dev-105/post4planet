/**
 * Offline drafts and the pending-upload queue, persisted in IndexedDB so nothing is lost on reload,
 * network failure or an interrupted submission.
 *
 * Every queued item carries a client UUID. The server's SyncReceipt ledger makes retries idempotent:
 * a retried item that already reached the server returns "duplicate" with the original id.
 */
import { createStore, del, entries, get, set } from "idb-keyval";
import { ApiError, api, getOrg } from "./api";

export type QueueStatus = "pending" | "syncing" | "synced" | "error" | "conflict";
export type QueueItem = {
  client_uuid: string;
  kind: "reading" | "issue" | "contribution" | "inspection_result" | "maintenance" | "evidence";
  org: string;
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

const store = typeof indexedDB !== "undefined" ? createStore("p4p-offline", "queue") : undefined;
const draftStore = typeof indexedDB !== "undefined" ? createStore("p4p-drafts", "drafts") : undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (Math.random() * 16) >> (+c / 4)).toString(16));

export async function enqueue(item: Omit<QueueItem, "status" | "attempts" | "created_at" | "updated_at" | "org" | "client_uuid"> & { client_uuid?: string }) {
  const now = new Date().toISOString();
  const full: QueueItem = { ...item, client_uuid: item.client_uuid ?? uuid(), org: getOrg() ?? "", status: "pending", attempts: 0, created_at: now, updated_at: now };
  await set(full.client_uuid, full, store);
  emit();
  return full;
}

export async function queue(): Promise<QueueItem[]> {
  if (!store) return [];
  const all = (await entries<string, QueueItem>(store)).map(([, v]) => v);
  return all.filter((i) => i.org === (getOrg() ?? "")).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function removeItem(id: string) {
  await del(id, store);
  emit();
}

async function update(item: QueueItem, patch: Partial<QueueItem>) {
  const next = { ...item, ...patch, updated_at: new Date().toISOString() };
  await set(item.client_uuid, next, store);
  return next;
}

let running = false;

/** Push pending items. Evidence files go first so later items can reference their server ids. */
export async function flush(): Promise<{ synced: number; failed: number }> {
  if (running || (typeof navigator !== "undefined" && !navigator.onLine)) return { synced: 0, failed: 0 };
  running = true;
  let synced = 0;
  let failed = 0;
  try {
    const items = (await queue()).filter((i) => i.status === "pending" || i.status === "error");
    const evidenceIds: Record<string, string | number> = {};
    for (const item of items.filter((i) => i.kind === "evidence")) {
      const cur = await update(item, { status: "syncing", attempts: item.attempts + 1 });
      try {
        const form = new FormData();
        for (const [k, v] of Object.entries(cur.file!.fields)) form.append(k, v);
        form.append("client_uuid", cur.client_uuid);
        form.append("source", "sync");
        form.append("file", new File([cur.file!.data], cur.file!.name, { type: cur.file!.type }));
        const res = await api<any>("/evidence/", { form });
        evidenceIds[cur.client_uuid] = res.id;
        await update(cur, { status: "synced", server_id: res.id, error: undefined });
        synced++;
      } catch (e) {
        await update(cur, { status: "error", error: (e as Error).message });
        failed++;
      }
    }
    const rest = items.filter((i) => i.kind !== "evidence");
    if (rest.length) {
      const all = await queue();
      const byUuid = Object.fromEntries(all.map((i) => [i.client_uuid, i]));
      const batch = rest.map((i) => {
        const payload = { ...i.payload };
        if (Array.isArray(payload.evidence_refs)) {
          // Swap local photo references for their server ids once uploaded.
          payload.evidence = payload.evidence_refs.map((ref: string) => evidenceIds[ref] ?? byUuid[ref]?.server_id).filter(Boolean);
          delete payload.evidence_refs;
        }
        return { client_uuid: i.client_uuid, kind: i.kind, payload, target_id: i.payload?.target_id, base_version: i.payload?.base_version };
      });
      for (const i of rest) await update(i, { status: "syncing", attempts: i.attempts + 1 });
      try {
        const res = await api<{ results: any[] }>("/sync/", { body: { items: batch } });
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
        for (const i of rest) await update(i, { status: "error", error: e instanceof ApiError ? e.message : "Network error; will retry." });
        failed += rest.length;
      }
    }
  } finally {
    running = false;
    emit();
  }
  return { synced, failed };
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

/** Form drafts: survive reloads, keyed per organization and form. */
export async function saveDraft(key: string, value: unknown) {
  if (draftStore) await set(`${getOrg()}:${key}`, { value, at: new Date().toISOString() }, draftStore);
}
export async function loadDraft<T>(key: string): Promise<T | undefined> {
  if (!draftStore) return undefined;
  return ((await get(`${getOrg()}:${key}`, draftStore)) as any)?.value;
}
export async function clearDraft(key: string) {
  if (draftStore) await del(`${getOrg()}:${key}`, draftStore);
}
