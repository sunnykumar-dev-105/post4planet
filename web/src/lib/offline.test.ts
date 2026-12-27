import { beforeEach, describe, expect, it, vi } from "vitest";
import { setOrg } from "./api";
import { claimUnowned, enqueue, flush, loadDraft, queue, recoverInterrupted, removeItem, saveDraft, setIdentity, unclaimed } from "./offline";
import { human, lakh, monthsAgo, n, pct } from "./format";

const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status });

async function reset() {
  for (const user of [1, 2]) for (const org of ["org-a", "org-b"]) {
    setIdentity(user);
    setOrg(org);
    for (const i of await queue()) await removeItem(i.client_uuid);
  }
}

describe("offline queue isolation and reliability", () => {
  beforeEach(async () => {
    document.cookie = "csrftoken=test";
    vi.unstubAllGlobals();
    await reset();
    setIdentity(1);
    setOrg("org-a");
  });

  it("persists items with a stable client UUID bound to the user and organization", async () => {
    const item = await enqueue({ kind: "issue", label: "Leak", payload: { title: "Leak" } });
    const [stored] = await queue();
    expect(stored.client_uuid).toBe(item.client_uuid);
    expect([stored.user, stored.org, stored.status]).toEqual([1, "org-a", "pending"]);
  });

  it("never shows or sends another user's items", async () => {
    await enqueue({ kind: "issue", label: "User 1 report", payload: {} });
    setIdentity(2);
    expect(await queue()).toHaveLength(0);
    const fetchMock = vi.fn(async () => json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps organizations apart for the same user", async () => {
    await enqueue({ kind: "reading", label: "A", payload: {} });
    setOrg("org-b");
    expect(await queue()).toHaveLength(0);
    setOrg("org-a");
    expect(await queue()).toHaveLength(1);
  });

  it("scopes drafts per user", async () => {
    await saveDraft("care-report", { title: "mine" });
    setIdentity(2);
    expect(await loadDraft("care-report")).toBeUndefined();
    setIdentity(1);
    expect(await loadDraft<any>("care-report")).toEqual({ title: "mine" });
  });

  it("holds a dependent report until its photo is acknowledged, then sends the server id", async () => {
    const photo = await enqueue({ kind: "evidence", label: "photo", payload: {}, file: { name: "p.jpg", type: "image/jpeg", data: new Blob(["x"]), fields: { kind: "issue_photo" } } });
    const report = await enqueue({ kind: "issue", label: "report", payload: { title: "Leak", evidence_refs: [photo.client_uuid] } });
    // First round: the upload fails offline, so the report must not be sent.
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await flush();
    let items = await queue();
    expect(items.find((i) => i.client_uuid === report.client_uuid)?.status).toBe("pending");
    // Second round: photo uploads (id 42), then the report goes with evidence [42].
    const sent: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (url.includes("/evidence/")) return json({ id: 42 }, 201);
      const body = JSON.parse(init.body);
      sent.push(...body.items);
      return json({ results: body.items.map((i: any) => ({ client_uuid: i.client_uuid, status: "created", id: 7 })) });
    }));
    expect(await flush()).toEqual({ synced: 2, failed: 0 });
    expect(sent[0].payload.evidence).toEqual([42]);
    expect(sent[0].payload.evidence_refs).toBeUndefined();
    items = await queue();
    expect(items.every((i) => i.status === "synced")).toBe(true);
  });

  it("blocks a report whose photo the server refused instead of sending it without evidence", async () => {
    const photo = await enqueue({ kind: "evidence", label: "photo", payload: {}, file: { name: "p.exe", type: "x", data: new Blob(["x"]), fields: {} } });
    await enqueue({ kind: "issue", label: "report", payload: { evidence_refs: [photo.client_uuid] } });
    const fetchMock = vi.fn(async () => json({ detail: "File type .exe is not accepted." }, 400));
    vi.stubGlobal("fetch", fetchMock);
    await flush();
    const report = (await queue()).find((i) => i.kind === "issue")!;
    expect(report.status).toBe("blocked");
    expect(report.error).toMatch(/refused/);
    expect(fetchMock.mock.calls.some(([u]: any) => String(u).includes("/sync/"))).toBe(false);
  });

  it("recovers items left syncing by a crash or reload", async () => {
    const item = await enqueue({ kind: "reading", label: "R", payload: {} });
    const { set, createStore } = await import("idb-keyval");
    const st = createStore("p4p-offline", "queue");
    await set(item.client_uuid, { ...item, status: "syncing", updated_at: new Date(Date.now() - 10 * 60_000).toISOString() }, st);
    expect(await recoverInterrupted()).toBe(1);
    expect((await queue())[0].status).toBe("pending");
  });

  it("stops on 401 and keeps everything pending; server duplicates count as synced", async () => {
    const a = await enqueue({ kind: "issue", label: "A", payload: {} });
    vi.stubGlobal("fetch", vi.fn(async () => json({ detail: "Invalid token" }, 401)));
    await flush();
    expect((await queue())[0].status).toBe("pending");
    vi.stubGlobal("fetch", vi.fn(async () => json({ results: [{ client_uuid: a.client_uuid, status: "duplicate", id: 3 }] })));
    expect(await flush()).toEqual({ synced: 1, failed: 0 });
  });

  it("reports per-item server errors and authorization refusals without losing the item", async () => {
    const a = await enqueue({ kind: "issue", label: "A", payload: {} });
    vi.stubGlobal("fetch", vi.fn(async () => json({ results: [{ client_uuid: a.client_uuid, status: "error", detail: "Your role cannot submit readings." }] })));
    await flush();
    const it0 = (await queue())[0];
    expect(it0.status).toBe("error");
    expect(it0.error).toMatch(/role/);
  });

  it("does not send ownerless items from earlier versions until claimed", async () => {
    const { set, createStore } = await import("idb-keyval");
    const st = createStore("p4p-offline", "queue");
    await set("legacy-1", { client_uuid: "legacy-1", kind: "issue", org: "org-a", label: "old", payload: {}, status: "pending", attempts: 0, created_at: "2026-01-01", updated_at: "2026-01-01" }, st);
    expect(await unclaimed()).toBe(1);
    expect(await queue()).toHaveLength(0);
    expect(await claimUnowned()).toBe(1);
    expect((await queue()).map((i) => i.client_uuid)).toContain("legacy-1");
  });

  it("refuses to save offline work when nobody is signed in", async () => {
    setIdentity(null);
    await expect(enqueue({ kind: "issue", label: "x", payload: {} })).rejects.toThrow(/Sign in/);
  });
});

describe("format", () => {
  it("formats Indian amounts and shows missing values as missing", () => {
    expect(lakh(980000)).toBe("₹9.8 L");
    expect(n(null)).toBe("—");
    expect(pct(0.256)).toBe("26%");
    expect(pct(undefined)).toBe("—");
    expect(human("water_leak")).toBe("Water leak");
    expect(monthsAgo(0).endsWith("-01")).toBe(true);
  });
});
