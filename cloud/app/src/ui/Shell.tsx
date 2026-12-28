import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import {
  Activity, BarChart3, ClipboardCheck, CloudUpload, FileCheck, FlaskConical, Gauge, LayoutGrid, Menu, Network, Settings, ShieldCheck, Stamp, Truck, Wifi, WifiOff, Zap,
  ListChecks, Smartphone,
} from 'lucide-react';
import { useData, useTable } from '../data/context';
import { ROLE_LABEL, type Role } from '../data/types';
import { LocalBackend } from '../data/local/localBackend';
import { SupabaseBackend } from '../data/cloud/supabaseBackend';
import { listQueue } from '../data/offlineQueue';
import { ancestry } from '../domain/network';
import { Sheet } from './ui';
import { InstallLinks } from './install';

export const NAV = {
  network: { to: '/', label: 'Network', icon: Network, group: 'Network' },
  field: { to: '/field', label: 'Field', icon: Smartphone, group: 'Operations' },
  continuity: { to: '/continuity', label: 'Continuity', icon: Activity, group: 'Operations' },
  fleet: { to: '/fleet', label: 'Fleet and fuel', icon: Truck, group: 'Operations' },
  evidence: { to: '/evidence', label: 'Evidence', icon: FileCheck, group: 'Operations' },
  reporting: { to: '/reporting', label: 'Reporting', icon: LayoutGrid, group: 'Network' },
  benchmark: { to: '/benchmark', label: 'Benchmark', icon: BarChart3, group: 'Network' },
  invest: { to: '/invest', label: 'Investment studio', icon: Zap, group: 'Planning' },
  approvals: { to: '/approvals', label: 'Approvals', icon: Stamp, group: 'Planning' },
  projects: { to: '/projects', label: 'Projects', icon: ListChecks, group: 'Planning' },
  verify: { to: '/verify', label: 'Verification', icon: ShieldCheck, group: 'Assurance' },
  lab: { to: '/lab', label: 'Research lab', icon: FlaskConical, group: 'Assurance' },
  workspace: { to: '/workspace', label: 'Workspace', icon: Settings, group: 'Assurance' },
} as const;
export type NavKey = keyof typeof NAV;

export const ROLE_NAV: Record<Role, NavKey[]> = {
  admin: ['network', 'continuity', 'reporting', 'invest', 'projects', 'benchmark', 'fleet', 'evidence', 'verify', 'field', 'lab', 'workspace'],
  circle_head: ['network', 'approvals', 'benchmark', 'continuity', 'reporting', 'projects', 'lab', 'workspace'],
  division_manager: ['network', 'continuity', 'invest', 'projects', 'reporting', 'fleet', 'benchmark', 'evidence', 'field', 'lab', 'workspace'],
  postmaster: ['field', 'network', 'continuity', 'reporting', 'evidence', 'projects', 'workspace'],
  field_staff: ['field', 'continuity', 'network', 'workspace'],
  fleet_manager: ['fleet', 'field', 'network', 'evidence', 'workspace'],
  finance: ['approvals', 'network', 'projects', 'benchmark', 'workspace'],
  verifier: ['verify', 'network', 'continuity', 'reporting', 'projects', 'workspace'],
  analyst: ['invest', 'benchmark', 'lab', 'network', 'reporting', 'workspace'],
};
const GROUPS = ['Network', 'Operations', 'Planning', 'Assurance'] as const;

export function navFor(roles: Role[]): NavKey[] {
  const out: NavKey[] = [];
  for (const r of roles) for (const k of ROLE_NAV[r]) if (!out.includes(k)) out.push(k);
  return out;
}

function useOnline() {
  const [on, setOn] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    addEventListener('online', a); addEventListener('offline', b);
    return () => { removeEventListener('online', a); removeEventListener('offline', b); };
  }, []);
  return on;
}

/** Where the signed-in person sits in the network: their jurisdiction. */
function Jurisdiction() {
  const { identity } = useData();
  const units = useTable('units');
  const scope = units.rows.find((u) => u.id === identity.scopeUnit) ?? null;
  const chain = scope ? ancestry(units.rows, scope) : [];
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs" aria-label="Your jurisdiction">
      <Gauge className="size-3.5 shrink-0 text-steel" aria-hidden />
      <span className="shrink-0 font-semibold uppercase tracking-wide text-muted">Jurisdiction</span>
      <span className="truncate">{identity.scopeUnit === null ? 'Whole network' : chain.length ? chain.map((u) => u.name).join(' › ') : '…'}</span>
    </div>
  );
}

function WorkspaceBadge() {
  const { backend, identity, version } = useData();
  const online = useOnline();
  const [queued, setQueued] = useState(0);
  useEffect(() => {
    if (!(backend instanceof SupabaseBackend)) return;
    const s = backend.scope();
    if (!s) return;
    let live = true;
    const tick = async () => { if (online) await backend.sync().catch(() => undefined); const q = await listQueue(s); if (live) setQueued(q.length); };
    tick();
    const t = setInterval(tick, 20000);
    return () => { live = false; clearInterval(t); };
  }, [backend, online, version]);
  if (backend instanceof LocalBackend) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="chip bg-copper-soft text-copper" title="Everything you do here is stored only in this browser. Nothing is sent to a server.">Demo network · this browser only · fictional</span>
        {!online && <span className="chip bg-paper-2 text-muted"><WifiOff className="size-3" aria-hidden />offline — demo still works</span>}
        <a className="chip bg-paper-2 text-ink underline-offset-2 hover:underline" href={`${import.meta.env.BASE_URL}?signin`}>Sign in to a real workspace</a>
        <InstallLinks />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="chip bg-mist text-navy">Cloud · {(backend as SupabaseBackend).memberships.find((m) => m.org_id === identity.orgId)?.org_name}</span>
      {online ? <span className="chip bg-ok-soft text-ok"><Wifi className="size-3" aria-hidden />connected</span> : <span className="chip bg-amber-soft text-amber"><WifiOff className="size-3" aria-hidden />offline — field entries are kept on this device</span>}
      {queued > 0 && <NavLink to="/workspace" className="chip bg-amber-soft text-amber"><CloudUpload className="size-3" aria-hidden />{queued} not yet synced</NavLink>}
      <InstallLinks />
    </div>
  );
}

function PersonaSwitch() {
  const { backend, identity } = useData();
  if (!(backend instanceof LocalBackend)) return <span className="text-sm font-semibold">{identity.displayName} <span className="font-normal text-muted">· {identity.roles.map((r) => ROLE_LABEL[r]).join(', ')}</span></span>;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted">Act as</span>
      <select className="input !w-auto !py-1" value={identity.userId} onChange={(e) => backend.setPersona(e.target.value)} aria-label="Act as a demo person">
        {backend.personas().map((p) => <option key={p.id} value={p.id}>{p.name} — {ROLE_LABEL[p.roles[0]]}</option>)}
      </select>
    </label>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { identity } = useData();
  const keys = navFor(identity.roles);
  const [more, setMore] = useState(false);
  const loc = useLocation();
  useEffect(() => setMore(false), [loc.pathname]);
  const primary = keys.slice(0, 4);
  return (
    <div className="min-h-full md:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:p-2">Skip to content</a>
      <aside className="hidden w-56 shrink-0 flex-col bg-navy text-white md:flex" aria-label="Main navigation">
        <a href="/" className="flex items-center gap-2 px-4 py-4 text-base font-bold text-white no-underline" title="Project website">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-7" />
          Post4Planet
        </a>
        <nav className="flex-1 space-y-4 px-2 pb-4">
          {GROUPS.map((g) => {
            const items = keys.filter((k) => NAV[k].group === g);
            if (!items.length) return null;
            return (
              <div key={g}>
                <div className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[.14em] text-white/60">{g}</div>
                {items.map((k) => {
                  const { to, label, icon: Icon } = NAV[k];
                  return (
                    <NavLink key={k} to={to} end={to === '/'} className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm', isActive ? 'bg-white font-semibold text-navy' : 'text-white/90 hover:bg-navy-2')}>
                      <Icon className="size-4" aria-hidden />{label}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <p className="px-4 py-3 text-[11px] leading-snug text-white/70">Research software, v0.3 preview. Not an India Post system. Modelled results are labelled.</p>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 border-b border-line bg-card/95 px-4 py-2 backdrop-blur md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <WorkspaceBadge />
            <PersonaSwitch />
          </div>
          <div className="mt-1"><Jurisdiction /></div>
        </header>
        <main id="main" className="mx-auto max-w-7xl px-4 pb-28 pt-4 md:px-6 md:pb-12">{children}</main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t-2 border-copper bg-navy text-white md:hidden" aria-label="Main navigation">
        {primary.map((k) => {
          const { to, label, icon: Icon } = NAV[k];
          return (
            <NavLink key={k} to={to} end={to === '/'} className={({ isActive }) => clsx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold', isActive ? 'bg-white text-navy' : 'text-white/85')}>
              <Icon className="size-5" aria-hidden /><span className="truncate">{label.split(' ')[0]}</span>
            </NavLink>
          );
        })}
        <button className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold text-white/85" onClick={() => setMore(true)} aria-haspopup="dialog">
          <Menu className="size-5" aria-hidden />More
        </button>
      </nav>
      <Sheet open={more} onClose={() => setMore(false)} title="More">
        <div className="grid grid-cols-2 gap-2">
          {keys.slice(4).map((k) => {
            const { to, label, icon: Icon } = NAV[k];
            return <NavLink key={k} to={to} className="card flex items-center gap-2 p-3 text-sm font-medium"><Icon className="size-4" aria-hidden />{label}</NavLink>;
          })}
          <a href="/" className="card flex items-center gap-2 p-3 text-sm font-medium"><ClipboardCheck className="size-4" aria-hidden />Project website</a>
        </div>
      </Sheet>
    </div>
  );
}
