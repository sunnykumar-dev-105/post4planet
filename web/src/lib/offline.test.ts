import { beforeEach, describe, expect, it, vi } from "vitest";
import { setOrg } from "./api";
import { enqueue, flush, queue, removeItem } from "./offline";
import { human, lakh, monthsAgo, n, pct } from "./format";

describe("offline queue", () => {
  beforeEach(async () => {
    setOrg("test-org");
    for (const i of await queue()) await removeItem(i.client_uuid);
    document.cookie = "csrftoken=test";
  });

  it("persists items with a stable client UUID", async () => {
    const item = await enqueue({ kind: "issue", label: "Leak", payload: { title: "Leak" } });
    const [stored] = await queue();
    expect(stored.client_uuid).toBe(item.client_uuid);
    expect(stored.status).toBe("pending");
  });

  it("marks created and duplicate results as synced and keeps errors for retry", async () => {
    const a = await enqueue({ kind: "issue", label: "A", payload: {} });
    const b = await enqueue({ kind: "issue", label: "B", payload: {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [
      { client_uuid: a.client_uuid, status: "duplicate", id: 7 },
      { client_uuid: b.client_uuid, status: "error", detail: "Bad site" },
    ] }), { status: 200 })));
    expect(await flush()).toEqual({ synced: 1, failed: 1 });
    const items = await queue();
    expect(items.find((i) => i.client_uuid === a.client_uuid)?.status).toBe("synced");
    expect(items.find((i) => i.client_uuid === b.client_uuid)?.error).toBe("Bad site");
  });

  it("keeps items for retry when the network fails", async () => {
    await enqueue({ kind: "reading", label: "R", payload: {} });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await flush();
    expect((await queue())[0].status).toBe("error");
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
