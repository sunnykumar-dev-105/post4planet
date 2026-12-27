import { useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell, BookOpenCheck, Boxes, Building2, ClipboardCheck, FileText, Truck, Umbrella, CloudOff, Coins, FileStack, FlaskConical, Gauge, HandHeart, Home, Landmark, Leaf, LogOut,
  Map, Menu, Moon, Scale, Search, Settings, ShieldCheck, Sun, Target, Users, Wrench, X, RefreshCw, MessageCircleQuestion,
} from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { claimUnowned, flush, queue, subscribe, unclaimed, type QueueItem } from "../lib/offline";
import { ago } from "../lib/format";
import { CommandPalette } from "./CommandPalette";
import { Assistant } from "./Assistant";
import { cx } from "./ui";

export type NavItem = { to: string; label: string; icon: any; cap?: string | string[]; group: string; mobile?: boolean };
export const NAV: NavItem[] = [
  { to: "/", label: "Network Command Centre", icon: Home, group: "Overview", mobile: true },
  { to: "/network", label: "Network Explorer", icon: Map, cap: "sites.view", group: "Overview" },
  { to: "/branches", label: "Branch Intelligence", icon: Building2, cap: "readings.view", group: "Overview" },
  { to: "/evidence", label: "Evidence Hub", icon: FileStack, cap: "evidence.submit", group: "Evidence", mobile: true },
  { to: "/assets", label: "Asset Registry", icon: Boxes, cap: "assets.view", group: "Evidence" },
  { to: "/brsr", label: "BRSR Studio", icon: BookOpenCheck, cap: "brsr.view", group: "Report" },
  { to: "/environment", label: "Environmental Operations", icon: Leaf, cap: "readings.view", group: "Operations" },
  { to: "/fleet", label: "Fleet & Logistics", icon: Truck, cap: "fleet.log", group: "Operations" },
  { to: "/care", label: "Field Operations", icon: Wrench, cap: "care.report", group: "Operations", mobile: true },
  { to: "/social", label: "Social Inclusion", icon: HandHeart, cap: "esg.view", group: "Intelligence" },
  { to: "/governance", label: "Governance", icon: Landmark, cap: "esg.view", group: "Intelligence" },
  { to: "/finance", label: "Economics", icon: Coins, cap: "finance.view", group: "Intelligence" },
  { to: "/resilience", label: "Resilience Centre", icon: Umbrella, cap: "resilience.view", group: "Intelligence" },
  { to: "/services", label: "Service Protection", icon: ShieldCheck, cap: "services.view", group: "Decide" },
  { to: "/decisions", label: "Network Decision Studio", icon: Scale, cap: "decisions.view", group: "Decide" },
  { to: "/projects", label: "Projects & Tasks", icon: ClipboardCheck, cap: "tasks.work", group: "Deliver", mobile: true },
  { to: "/impact", label: "Impact Centre", icon: Target, cap: "impact.view", group: "Deliver" },
  { to: "/research", label: "Research Lab", icon: FlaskConical, cap: "research.view", group: "Learn" },
  { to: "/reports", label: "Reporting", icon: FileText, cap: "reports.view", group: "Learn" },
  { to: "/admin", label: "Administration", icon: Users, cap: "members.view", group: "Settings" },
];

export function allowed(item: NavItem, can: (c: string) => boolean) {
  if (!item.cap) return true;
  return (Array.isArray(item.cap) ? item.cap : [item.cap]).some(can);
}

function useQueueState() {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [legacy, setLegacy] = useState(0);
  useEffect(() => {
    const load = () => {
      queue().then(setItems).catch(() => setItems([]));
      unclaimed().then(setLegacy).catch(() => setLegacy(0));
    };
    load();
    return subscribe(load) as unknown as () => void;
  }, []);
  return { items, legacy };
}

function useOnline() {
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    // Connectivity events are not delivered reliably everywhere; re-check periodically.
    const t = setInterval(() => setOnline(navigator.onLine), 3000);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

function SyncIndicator() {
  const { items, legacy } = useQueueState();
  const online = useOnline();
  const qc = useQueryClient();
  const pending = items.filter((i) => i.status !== "synced");
  if (online && !pending.length && !legacy) return null;
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={online ? `${pending.length} to sync` : "Offline"} className={cx("inline-flex items-center gap-1.5 rounded-xl px-2.5 h-9 text-[13px] font-medium", online ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-mist-200 text-mist-800 dark:bg-mist-800 dark:text-mist-100")}>
        {online ? <RefreshCw size={14} /> : <CloudOff size={14} />}
        <span className="hidden sm:inline">{online ? `${pending.length} to sync` : "Offline"}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-80 surface p-4 text-sm">
          <div className="font-semibold mb-1">{online ? "Waiting to sync" : "You are offline"}</div>
          <p className="text-muted text-[13px] mb-3">Drafts are saved on this device and sent automatically when you reconnect. Retries never create duplicates.</p>
          <ul className="space-y-2 max-h-60 overflow-auto">
            {pending.map((i) => (
              <li key={i.client_uuid} className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate">{i.label}</div>
                  <div className="text-[12px] text-muted">{i.status}{i.error ? ` · ${i.error}` : ""} · {ago(i.updated_at)}</div>
                </div>
              </li>
            ))}
            {!pending.length && <li className="text-muted">Nothing waiting.</li>}
          </ul>
          {legacy > 0 && (
            <div className="mt-3 rounded-xl border border-line p-3 text-[13px]">
              {legacy} item(s) were saved on this device by an earlier version without an owner. They are not sent unless you confirm they are yours.
              <button className="mt-2 block underline" onClick={() => claimUnowned().then(() => flush())}>They are mine · send them</button>
            </div>
          )}
          {online && pending.length > 0 && (
            <button className="mt-3 w-full rounded-xl bg-[var(--brand)] text-[var(--brand-ink)] h-9 text-sm font-medium" onClick={async () => { await flush(); qc.invalidateQueries(); }}>
              Sync now
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Notifications() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ["notifications"], queryFn: () => api<any>("/notifications/"), refetchInterval: 60_000 });
  return (
    <Popover.Root onOpenChange={(o) => { if (!o && data?.unread) api("/notifications/read/", { body: {} }).then(() => qc.invalidateQueries({ queryKey: ["notifications"] })); }}>
      <Popover.Trigger className="relative grid h-9 w-9 place-items-center rounded-xl hover:bg-[var(--surface-2)]" aria-label={`Notifications${data?.unread ? `, ${data.unread} unread` : ""}`}>
        <Bell size={18} />
        {data?.unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-clay" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(92vw,360px)] surface p-2 text-sm max-h-[70vh] overflow-auto">
          <div className="px-2 py-1.5 font-semibold">Notifications</div>
          {(data?.items ?? []).length === 0 && <div className="px-2 py-6 text-center text-muted">You are all caught up.</div>}
          {(data?.items ?? []).map((n: any) => (
            <button key={n.id} onClick={() => n.link && nav(n.link)} className={cx("w-full text-left rounded-lg px-2 py-2 hover:bg-[var(--surface-2)]", !n.read_at && "bg-navy-50/60 dark:bg-navy-900/30")}>
              <div className="font-medium">{n.title}</div>
              {n.body && <div className="text-[12px] text-muted line-clamp-2">{n.body}</div>}
              <div className="text-[11px] text-muted mt-0.5">{ago(n.created_at)}</div>
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can, membership } = useAuth();
  const items = NAV.filter((i) => allowed(i, can));
  const groups = [...new Set(items.map((i) => i.group))];
  return (
    <nav aria-label="Workspaces" className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 pt-5 pb-4">
        <img src="/icon.svg" alt="" className="h-9 w-9" />
        <div className="leading-tight">
          <div className="font-display text-[17px] font-bold tracking-tight">Post4<span className="text-[var(--accent)]">Planet</span></div>
          <div className="text-[11px] text-muted truncate max-w-[160px]">{membership?.organization.name}</div>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto scrollbar-thin px-2 pb-4">
        {groups.map((g) => (
          <div key={g} className="mt-3">
            {groups.length > 3 && <div className="px-3 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted">{g}</div>}
            {items.filter((i) => i.group === g).map((i) => (
              <NavLink key={i.to} to={i.to} end={i.to === "/"} onClick={onNavigate}
                className={({ isActive }) => cx("relative flex items-center gap-3 rounded-xl px-3 py-2 text-[14px] transition-colors", isActive ? "bg-navy-800 text-white shadow-[inset_3px_0_0_var(--accent)] dark:bg-navy-700/60" : "hover:bg-[var(--surface-2)] text-[var(--ink)]")}>
                <i.icon size={17} aria-hidden /> {i.label}
              </NavLink>
            ))}
          </div>
        ))}
      </div>
    </nav>
  );
}

function UserMenu() {
  const { me, membership, logout, switchOrg } = useAuth();
  const nav = useNavigate();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="flex items-center gap-2 rounded-xl pl-1 pr-2 h-9 hover:bg-[var(--surface-2)]" aria-label="Account menu">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-navy-100 text-navy-800 dark:bg-navy-800 dark:text-navy-100 text-[12px] font-semibold">
          {(me?.display_name ?? "").split(" ").filter((w) => /^[\p{L}]/u.test(w)).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
        </span>
        <span className="hidden lg:block text-[13px] max-w-[150px] truncate">{me?.display_name}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className="z-50 min-w-[240px] surface p-1.5 text-sm">
          <div className="px-2.5 py-2">
            <div className="font-medium">{me?.display_name}</div>
            <div className="text-[12px] text-muted">{membership?.roles.map((r) => r.replace(/_/g, " ")).join(", ")}</div>
          </div>
          {me && me.memberships.length > 1 && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-[var(--line)]" />
              <DropdownMenu.Label className="px-2.5 py-1 text-[11px] uppercase tracking-wide text-muted">Switch workspace</DropdownMenu.Label>
              {me.memberships.map((m) => (
                <DropdownMenu.Item key={m.organization.slug} onSelect={() => { switchOrg(m.organization.slug); nav("/"); }}
                  className={cx("rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[var(--surface-2)] cursor-pointer", m.organization.slug === membership?.organization.slug && "font-medium")}>
                  {m.organization.name}
                </DropdownMenu.Item>
              ))}
            </>
          )}
          <DropdownMenu.Separator className="my-1 h-px bg-[var(--line)]" />
          <DropdownMenu.Item onSelect={() => nav("/account")} className="flex items-center gap-2 rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[var(--surface-2)] cursor-pointer"><Settings size={15} /> Account & privacy</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={async () => { await logout(); nav("/login"); }} className="flex items-center gap-2 rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-[var(--surface-2)] cursor-pointer"><LogOut size={15} /> Sign out</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function AppShell({ children }: { children?: ReactNode }) {
  const { dark, toggle } = useTheme();
  const { can, membership } = useAuth();
  const [menu, setMenu] = useState(false);
  const [palette, setPalette] = useState(false);
  const [assistant, setAssistant] = useState(false);
  const location = useLocation();
  const mobileItems = NAV.filter((i) => i.mobile && allowed(i, can)).slice(0, 4);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="min-h-full md:grid md:grid-cols-[256px_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] surface px-3 py-2">Skip to content</a>
      <aside className="hidden md:block sticky top-0 h-screen border-r border-line bg-[var(--surface-2)]"><Sidebar /></aside>
      <AnimatePresence>
        {menu && (
          <motion.div className="fixed inset-0 z-40 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/40" onClick={() => setMenu(false)} />
            <motion.div className="absolute inset-y-0 left-0 w-[82vw] max-w-[300px] bg-surface shadow-2xl" initial={{ x: -320 }} animate={{ x: 0 }} exit={{ x: -320 }} transition={{ type: "spring", damping: 30, stiffness: 300 }}>
              <button className="absolute right-3 top-4 p-2" onClick={() => setMenu(false)} aria-label="Close menu"><X size={18} /></button>
              <Sidebar onNavigate={() => setMenu(false)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="min-w-0 flex flex-col">
        {membership?.organization.is_demo && (
          <div className="bg-navy-800 text-navy-50 text-[12.5px] px-4 py-1.5 text-center">{membership.organization.read_only
              ? <><span className="sm:hidden">Sample workspace · fictional · read-only</span><span className="hidden sm:inline">Public sample workspace · every office, person and figure here is fictional · not India Post data · read-only: create your own workspace to save work.</span></>
              : <><span className="sm:hidden">Shared sample · fictional · visible to others, erased at reset</span><span className="hidden sm:inline">Shared sample workspace · fictional data, not India Post data · anything you add is visible to other visitors and erased at the next reset. Do not upload personal documents.</span></>}</div>
        )}
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-[color-mix(in_oklab,var(--bg)_88%,transparent)] backdrop-blur px-3 sm:px-5 h-14">
          <button className="md:hidden p-2 -ml-1" onClick={() => setMenu(true)} aria-label="Open menu"><Menu size={20} /></button>
          <button onClick={() => setPalette(true)} className="flex-1 min-w-0 max-w-md flex items-center gap-2 rounded-xl border border-line bg-surface px-3 h-9 text-[13px] text-muted hover:border-navy-300" aria-label="Search and commands">
            <Search size={15} className="shrink-0" /> <span className="truncate">Search sites, evidence, projects…</span>
            <kbd className="ml-auto hidden sm:inline rounded border border-line px-1.5 text-[11px]">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            <SyncIndicator />
            <button className="grid h-9 w-9 place-items-center rounded-xl hover:bg-[var(--surface-2)]" onClick={() => setAssistant(true)} aria-label="Open assistant"><MessageCircleQuestion size={18} /></button>
            <button className="grid h-9 w-9 place-items-center rounded-xl hover:bg-[var(--surface-2)]" onClick={toggle} aria-label={dark ? "Use light theme" : "Use dark theme"}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
            <Notifications />
            <UserMenu />
          </div>
        </header>
        <main id="main" className="flex-1 px-3 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24 md:pb-10 max-w-[1440px] w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div key={location.pathname} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
              {children ?? <Outlet />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <nav aria-label="Quick navigation" className="md:hidden fixed bottom-0 inset-x-0 z-30 grid border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]" style={{ gridTemplateColumns: `repeat(${mobileItems.length + 1}, 1fr)` }}>
        {mobileItems.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === "/"} className={({ isActive }) => cx("flex flex-col items-center gap-0.5 py-2 text-[11px]", isActive ? "text-navy-700 dark:text-navy-300 font-medium" : "text-muted")}>
            <i.icon size={20} aria-hidden /> {i.label.split(" ")[0]}
          </NavLink>
        ))}
        <button onClick={() => setMenu(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] text-muted"><Gauge size={20} aria-hidden /> More</button>
      </nav>
      <CommandPalette open={palette} onOpenChange={setPalette} />
      <Assistant open={assistant} onOpenChange={setAssistant} />
    </div>
  );
}
