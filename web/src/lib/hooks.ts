import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { api, list } from "./api";
import { useToast } from "../components/ui";

export const useGet = <T = any>(path: string | null, opts: { enabled?: boolean; refetchInterval?: number } = {}) =>
  useQuery<T>({ queryKey: [path], queryFn: () => api<T>(path!), enabled: !!path && opts.enabled !== false, refetchInterval: opts.refetchInterval });

export const useList = <T = any>(path: string | null, opts: { enabled?: boolean } = {}) =>
  useQuery<T[]>({ queryKey: [path], queryFn: () => list<T>(path!), enabled: !!path && opts.enabled !== false });

/** Mutation with success toast and cache invalidation. Errors are shown to the user, never swallowed. */
export function useAct<V = any, R = any>(fn: (v: V) => Promise<R>, opts: { success?: string | ((r: R) => string); invalidate?: QueryKey[]; onSuccess?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (opts.success) toast(typeof opts.success === "function" ? opts.success(r) : opts.success);
      // Prefix match: invalidating "/evidence" also refreshes "/evidence/9/" and "/evidence/?status=…". No key = refresh all.
      (opts.invalidate ?? [[]]).forEach((k) => qc.invalidateQueries(k.length ? { predicate: (q) => String(q.queryKey[0] ?? "").startsWith(String(k[0])) } : undefined));
      opts.onSuccess?.(r);
    },
    onError: (e: Error) => toast(e.message, "bad"),
  });
}

export const post = (path: string, body?: any) => api(path, { method: "POST", body: body ?? {} });
export const patch = (path: string, body: any) => api(path, { method: "PATCH", body });
