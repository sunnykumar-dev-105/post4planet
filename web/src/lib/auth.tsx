import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, setOrg } from "./api";
import { setIdentity } from "./offline";

export type Membership = {
  organization: { id: number; name: string; slug: string; kind: string; is_demo: boolean; read_only?: boolean; currency: string };
  roles: string[];
  title: string;
  scope_site: { id: number; name: string; path: string } | null;
  capabilities: string[];
};
export type Me = { id: number; email: string; display_name: string; preferred_language: string; memberships: Membership[] };

type AuthState = {
  me: Me | null;
  loading: boolean;
  membership: Membership | null;
  can: (cap: string) => boolean;
  hasRole: (...roles: string[]) => boolean;
  setMe: (me: Me | null) => void;
  switchOrg: (slug: string) => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMeState] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [slug, setSlug] = useState<string | null>(() => {
    try {
      return localStorage.getItem("p4p-org");
    } catch {
      return null;
    }
  });
  const qc = useQueryClient();

  const membership = useMemo(() => {
    if (!me) return null;
    return me.memberships.find((m) => m.organization.slug === slug) ?? me.memberships[0] ?? null;
  }, [me, slug]);

  useEffect(() => {
    setOrg(membership?.organization.slug ?? null);
    // Offline queue and drafts are bound to this user and organization.
    setIdentity(me?.id ?? null);
  }, [membership, me]);

  const setMe = useCallback((m: Me | null) => {
    setMeState(m);
    if (m && m.memberships.length) {
      const keep = m.memberships.find((x) => x.organization.slug === slug);
      const chosen = (keep ?? m.memberships[0]).organization.slug;
      setOrg(chosen);
      setSlug(chosen);
    }
  }, [slug]);

  const refresh = useCallback(async () => {
    try {
      const data = await api<Me | null>("/auth/me/");
      if (data) setMe(data);
      else setMeState(null);
    } catch {
      setMeState(null);
    } finally {
      setLoading(false);
    }
  }, [setMe]);

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value: AuthState = {
    me,
    loading,
    membership,
    can: (cap) => !!membership?.capabilities.includes(cap),
    hasRole: (...roles) => !!membership?.roles.some((r) => roles.includes(r)),
    setMe,
    switchOrg: (s) => {
      setOrg(s);
      setSlug(s);
      qc.clear();
    },
    logout: async () => {
      await api("/auth/logout/", { method: "POST" }).catch(() => undefined);
      setOrg(null);
      setMeState(null);
      qc.clear();
    },
    refresh,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside provider");
  return v;
}
