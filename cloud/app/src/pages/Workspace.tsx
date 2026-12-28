import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, LogOut, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useAction, useData, useTable } from '../data/context';
import { LocalBackend } from '../data/local/localBackend';
import { SupabaseBackend, supabase } from '../data/cloud/supabaseBackend';
import { discard, listQueue, retry, type QueueItem } from '../data/offlineQueue';
import { KIND_LABEL, ROLE_LABEL, type Membership, type Role, type UnitKind } from '../data/types';
import { Chip, Field, PageHeader, Section, when } from '../ui/ui';

export default function Workspace() {
  const { backend } = useData();
  return (
    <div className="fade-in">
      <PageHeader kicker="Workspace" title={backend instanceof LocalBackend ? 'Demo network' : 'Cloud workspace'}>
        {backend instanceof LocalBackend
          ? 'The demo keeps everything in this browser (IndexedDB). Nothing is sent anywhere. Reset it at any time.'
          : 'Your organisation’s data lives in its Supabase project. The database decides, row by row, what each person can see and do in their jurisdiction.'}
      </PageHeader>
      {backend instanceof LocalBackend ? <Demo backend={backend} /> : <Cloud backend={backend as SupabaseBackend} />}
      <Section title="About" className="mt-4">
        <p className="text-sm text-muted">Post4Planet v0.3 preview: research software extending SIH1754 (2024, Department of Posts problem statement). It is not an India Post or government system and is not endorsed by one. The BRSR-adapted indicators are not the official format. Modelled results and projections are estimates; the demo network is fictional.</p>
      </Section>
    </div>
  );
}

function Demo({ backend }: { backend: LocalBackend }) {
  const { identity, toast } = useData();
  const units = useTable('units');
  const { run, busy } = useAction();
  const file = useRef<HTMLInputElement>(null);
  const exportNow = () => {
    const url = URL.createObjectURL(new Blob([backend.exportJson()], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `post4planet-demo-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Exported (photos and files are not included).', 'info');
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Section title="People in the demo">
        <ul className="divide-y divide-line text-sm">
          {backend.personas().map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 py-2">
              <span><b>{p.name}</b> <span className="text-xs text-muted">· {p.roles.map((r) => ROLE_LABEL[r]).join(', ')} · {p.scope ? units.rows.find((u) => u.id === p.scope)?.name ?? 'part of the network' : 'whole network'}</span><br /><span className="text-xs text-muted">{p.blurb}</span></span>
              {p.id === identity.userId ? <Chip tone="ok">you</Chip> : <button className="btn btn-ghost btn-sm" onClick={() => backend.setPersona(p.id)}>Act as</button>}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Data in this browser">
        <p className="mb-3 text-sm text-muted">Started {when(backend.seededAt())}. Everything you change is stored only here.</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost" onClick={exportNow}><Download className="size-4" aria-hidden />Export</button>
          <button className="btn btn-ghost" onClick={() => file.current?.click()}><Upload className="size-4" aria-hidden />Import</button>
          <input ref={file} type="file" accept="application/json" className="hidden" aria-label="Import a demo export" onChange={(e) => { const f = e.target.files?.[0]; if (f) run(async () => backend.importJson(await f.text()), 'Imported.'); e.target.value = ''; }} />
          <button className="btn btn-danger" disabled={busy} onClick={() => { if (confirm('Reset the demo network? Your changes in this browser will be lost.')) run(() => backend.reset(), 'Demo network reset.'); }}><RotateCcw className="size-4" aria-hidden />Reset demo</button>
        </div>
        <a className="btn btn-ghost btn-sm mt-3" href={`${import.meta.env.BASE_URL}?signin`}>Sign in to a real workspace</a>
      </Section>
    </div>
  );
}

const ROLES = Object.keys(ROLE_LABEL) as Role[];

function ScopeSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const units = useTable('units');
  const { identity } = useData();
  const options = units.rows.filter((u) => identity.scopePath === '' || u.path.startsWith(identity.scopePath)).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {identity.scopePath === '' && <option value="">Whole network</option>}
      {options.map((u) => <option key={u.id} value={u.id}>{'· '.repeat(Math.max(0, u.path.split('/').length - 2))}{u.name} ({KIND_LABEL[u.kind as UnitKind]})</option>)}
    </select>
  );
}

function Cloud({ backend }: { backend: SupabaseBackend }) {
  const { identity, can } = useData();
  const members = useTable('memberships');
  const { run, busy } = useAction();
  const [inv, setInv] = useState({ email: '', roles: ['field_staff'] as Role[], scope: identity.scopeUnit ?? '' });
  const [link, setLink] = useState<string | null>(null);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Section title="You">
        <p className="text-sm"><b>{identity.displayName}</b> · {identity.email}</p>
        <p className="text-xs text-muted">{identity.roles.map((r) => ROLE_LABEL[r]).join(', ')}</p>
        {backend.memberships.length > 1 && <Field label="Organisation" htmlFor="ws-org"><select id="ws-org" className="input" value={identity.orgId} onChange={(e) => backend.switchOrg(e.target.value)}>{backend.memberships.map((m) => <option key={m.org_id} value={m.org_id}>{m.org_name}</option>)}</select></Field>}
        <button className="btn btn-ghost mt-3" onClick={async () => { await supabase().auth.signOut(); location.assign(import.meta.env.BASE_URL); }}><LogOut className="size-4" aria-hidden />Sign out</button>
        <p className="mt-2 text-xs text-muted">Signing out keeps unsent field entries on this device; they are sent only after you sign in again as the same person in the same organisation.</p>
      </Section>
      <Queue backend={backend} />
      {can('member.manage') && <Section title="Members and jurisdictions" className="lg:col-span-2">
        <ul className="divide-y divide-line text-sm">{members.rows.map((m) => <MemberRow key={m.user_id} m={m} self={m.user_id === identity.userId} />)}</ul>
        <form className="mt-4 space-y-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
          const token = await backend.rpc('create_invitation', { p_org: identity.orgId, p_email: inv.email.trim().toLowerCase(), p_roles: inv.roles, p_scope: inv.scope || null }) as string;
          setLink(`${location.origin}${import.meta.env.BASE_URL}?invite=${encodeURIComponent(token)}`);
          setInv({ ...inv, email: '' });
        }, 'Invitation created. Send the link to that person.'); }}>
          <h3 className="font-semibold">Invite someone</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Their email (they must sign in with it)" htmlFor="iv-e"><input id="iv-e" type="email" required className="input" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></Field>
            <Field label="Jurisdiction" htmlFor="iv-s"><ScopeSelect id="iv-s" value={inv.scope} onChange={(v) => setInv({ ...inv, scope: v })} /></Field>
          </div>
          <fieldset className="flex flex-wrap gap-2 text-xs"><legend className="label">Roles</legend>
            {ROLES.map((r) => <label key={r} className="flex items-center gap-1"><input type="checkbox" checked={inv.roles.includes(r)} onChange={(e) => setInv({ ...inv, roles: e.target.checked ? [...inv.roles, r] : inv.roles.filter((x) => x !== r) })} />{ROLE_LABEL[r]}</label>)}
          </fieldset>
          <button className="btn btn-primary" disabled={busy || inv.roles.length === 0}>Create invitation</button>
          {link && <div className="rounded-md bg-mist p-2 text-xs"><div className="font-semibold">Single-use link (shown once)</div><code className="break-all">{link}</code></div>}
        </form>
      </Section>}
    </div>
  );
}

function MemberRow({ m, self }: { m: Membership; self: boolean }) {
  const { backend } = useData();
  const units = useTable('units');
  const { run, busy } = useAction();
  const [roles, setRoles] = useState<Role[]>(m.roles);
  const [scope, setScope] = useState(m.scope_unit ?? '');
  const changed = roles.join() !== m.roles.join() || scope !== (m.scope_unit ?? '');
  return (
    <li className="py-2">
      <div className="flex justify-between"><b>{m.display_name || 'Member'}{self && ' (you)'}</b><span className="text-xs text-muted">{m.scope_unit ? units.rows.find((u) => u.id === m.scope_unit)?.name : 'whole network'}</span>{!m.active && <Chip tone="bad">inactive</Chip>}</div>
      <div className="mt-1 flex flex-wrap gap-2 text-xs">{ROLES.map((r) => <label key={r} className="flex items-center gap-1"><input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))} />{ROLE_LABEL[r]}</label>)}</div>
      <div className="mt-1 max-w-sm"><Field label="Jurisdiction" htmlFor={`ms-${m.user_id}`}><ScopeSelect id={`ms-${m.user_id}`} value={scope} onChange={setScope} /></Field></div>
      <div className="mt-1 flex gap-2">
        {changed && <button className="btn btn-primary btn-sm" disabled={busy || roles.length === 0} onClick={() => run(() => backend.rpc('set_member_roles', { p_org: m.org_id, p_user: m.user_id, p_roles: roles, p_scope: scope || null, p_active: true }), 'Member updated.')}>Save</button>}
        {!self && m.active && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => backend.rpc('set_member_roles', { p_org: m.org_id, p_user: m.user_id, p_roles: m.roles, p_scope: m.scope_unit, p_active: false }), 'Access removed.')}>Remove access</button>}
      </div>
    </li>
  );
}

function Queue({ backend }: { backend: SupabaseBackend }) {
  const { version } = useData();
  const { run, busy } = useAction();
  const [items, setItems] = useState<QueueItem[]>([]);
  const scope = backend.scope();
  const load = useCallback(async () => { if (scope) setItems(await listQueue(scope)); }, [scope?.org, scope?.user]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load, version]);
  return (
    <Section title="Not yet synced from this device" aside={<button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(async () => { const r = await backend.sync(); await load(); if (r.offline) throw new Error('Still offline. Items stay on this device.'); }, 'Sync finished.')}><RefreshCw className="size-4" aria-hidden />Sync now</button>}>
      {items.length === 0 ? <p className="text-sm text-muted">Everything from this device has been sent.</p> : (
        <ul className="divide-y divide-line text-sm">{items.map((it) => (
          <li key={it.id} className="py-2">
            <div className="flex flex-wrap justify-between gap-2"><span>{it.table.replace('_', ' ')}: {it.label}</span><Chip tone={it.status === 'blocked' ? 'bad' : 'warn'}>{it.status}</Chip></div>
            <div className="text-xs text-muted">saved {when(new Date(it.createdAt).toISOString())} · {it.attempts} attempts{it.error && <> · <span className="text-bad">{it.error}</span></>}</div>
            {it.status === 'blocked' && scope && <div className="mt-1 flex gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => run(async () => { await retry(scope, it.id); await backend.sync(); await load(); })}>Try again</button>
              <button className="btn btn-ghost btn-sm" onClick={() => { if (confirm('Discard this item? It has not reached the server and will be lost.')) run(async () => { await discard(scope, it.id); await load(); }, 'Discarded.'); }}><Trash2 className="size-4" aria-hidden />Discard</button>
            </div>}
          </li>))}</ul>
      )}
    </Section>
  );
}
