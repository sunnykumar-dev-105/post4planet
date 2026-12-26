export class ApiError extends Error {
  status: number;
  data: any;
  constructor(status: number, data: any) {
    super(messageFrom(data) || `Request failed (${status})`);
    this.status = status;
    this.data = data;
  }
  get fieldErrors(): Record<string, string> {
    const errs = this.data?.errors ?? (typeof this.data === "object" ? this.data : {});
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(errs ?? {})) out[k] = Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : JSON.stringify(v);
    return out;
  }
}

function messageFrom(data: any): string {
  if (!data) return "";
  if (typeof data === "string") return data.slice(0, 300);
  if (data.detail && typeof data.detail === "string") {
    const extra = data.errors ? Object.values(data.errors).flat().filter((x) => typeof x === "string") : [];
    return extra.length && data.detail.startsWith("Please correct") ? String(extra[0]) : data.detail;
  }
  const first = Object.values(data).flat()[0];
  return typeof first === "string" ? first : "";
}

let currentOrg: string | null = null;
export const setOrg = (slug: string | null) => {
  currentOrg = slug;
  try {
    slug ? localStorage.setItem("p4p-org", slug) : localStorage.removeItem("p4p-org");
  } catch {
    /* storage unavailable */
  }
};
export const getOrg = () => currentOrg;

function csrf(): string {
  const m = document.cookie.match(/(?:^|; )csrftoken=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

export async function ensureCsrf() {
  if (!csrf()) await fetch("/api/auth/csrf/", { credentials: "same-origin" });
}

type Opts = { method?: string; body?: any; form?: FormData; signal?: AbortSignal; raw?: boolean };

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const method = opts.method ?? (opts.body || opts.form ? "POST" : "GET");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (currentOrg) headers["X-Organization"] = currentOrg;
  if (method !== "GET") {
    await ensureCsrf();
    headers["X-CSRFToken"] = csrf();
  }
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(path.startsWith("/api") ? path : `/api${path}`, { method, headers, body, credentials: "same-origin", signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, { detail: "You appear to be offline. Your work is kept on this device." });
  }
  if (opts.raw) {
    if (!res.ok) throw new ApiError(res.status, await res.text());
    return res as unknown as T;
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

function safeJson(t: string) {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

export const list = async <T = any>(path: string): Promise<T[]> => {
  const d = await api<any>(path);
  return Array.isArray(d) ? d : d?.results ?? [];
};

export function download(path: string) {
  const url = `/api${path}${path.includes("?") ? "&" : "?"}org=${encodeURIComponent(currentOrg ?? "")}`;
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const fileUrl = (evidenceId: number, inline = true) =>
  `/api/evidence/${evidenceId}/download/?org=${encodeURIComponent(currentOrg ?? "")}${inline ? "&inline=1" : ""}`;
