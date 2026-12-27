import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAction, useData, useNames, useTable } from '../data/context';
import { Chip, Denied, Loading, PageHeader, Section, dateOnly, num, when } from '../ui/ui';

type Tab = 'reports' | 'evidence' | 'values' | 'other' | 'audit';

export default function Verify() {
  const { can, identity } = useData();
  const reports = useTable('service_reports');
  const evidence = useTable('evidence');
  const values = useTable('indicator_values');
  const disruptions = useTable('disruptions');
  const projects = useTable('projects');
  const units = useTable('units');
  const audit = useTable('audit_log');
  const names = useNames();
  const [tab, setTab] = useState<Tab>('reports');
  if (!can('evidence.verify') && !can('audit.read')) return <Denied what="Verification is done by independent verifiers; administrators, circle heads and finance can read the audit log." />;
  if (reports.loading || evidence.loading || values.loading) return <Loading />;
  const unit = (id: string | null) => units.rows.find((u) => u.id === id)?.name ?? '—';
  const r = reports.rows.filter((x) => x.status === 'submitted');
  const e = evidence.rows.filter((x) => x.status === 'confirmed');
  const v = values.rows.filter((x) => x.status === 'submitted');
  const other = disruptions.rows.filter((d) => d.status === 'resolved').length + projects.rows.filter((p) => p.status === 'completed').length;
  const tabs: [Tab, string, number | null][] = [['reports', 'Service reports', r.length], ['evidence', 'Evidence', e.length], ['values', 'Indicator values', v.length], ['other', 'Disruptions and projects', other], ['audit', 'Audit log', null]];
  const verifier = can('evidence.verify');
  return (
    <div className="fade-in">
      <PageHeader kicker="Assurance" title="Independent verification">
        Each item can be verified only by someone in whose jurisdiction it lies and who did not submit, confirm or complete it. The server enforces this; items you cannot verify say why.
      </PageHeader>
      <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label="Queues">
        {tabs.filter(([k]) => verifier || k === 'audit').map(([k, label, n]) => <button key={k} role="tab" aria-selected={tab === k} className={`btn btn-sm ${tab === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab(k)}>{label}{n !== null && <span className="num"> ({n})</span>}</button>)}
      </div>
      {verifier && tab === 'reports' && <Queue empty="No weekly reports are waiting.">{r.map((x) => (
        <Item key={x.id} title={`${unit(x.unit_id)} · week of ${dateOnly(x.week_start)}`} meta={`${num(x.available_hours, 1)} h · ${x.on_time_pct === null ? 'on-time not measured' : `${x.on_time_pct}% on time`} · by ${names(x.submitted_by)}`}
          blocked={x.submitted_by === identity.userId ? 'You submitted this report.' : null}
          onDecide={(accept, note) => ({ rpc: 'verify_service_report', args: { p_report: x.id, p_accept: accept, p_note: note } })} />
      ))}</Queue>}
      {verifier && tab === 'evidence' && <Queue empty="No confirmed evidence is waiting.">{e.map((x) => (
        <Item key={x.id} title={`${x.kind.replace('_', ' ')} · ${unit(x.unit_id)}`} meta={<>fields {JSON.stringify(Object.fromEntries(Object.entries(x.fields).filter(([k]) => k !== 'ocr_suggested')))} · captured by {names(x.submitted_by)}, confirmed by {names(x.confirmed_by)} · <Link to="/evidence" className="underline">open file</Link></>}
          blocked={[x.submitted_by, x.confirmed_by].includes(identity.userId) ? 'You captured or confirmed this evidence.' : null}
          onDecide={(accept, note) => ({ rpc: 'verify_evidence', args: { p_evidence: x.id, p_accept: accept, p_note: note } })} />
      ))}</Queue>}
      {verifier && tab === 'values' && <Queue empty="No indicator values are waiting.">{v.map((x) => {
        const ev = evidence.rows.find((y) => y.id === x.evidence_id);
        return <Item key={x.id} title={`${x.indicator} · ${unit(x.unit_id)} · ${x.period}`} meta={`${x.value === null ? 'declared unavailable' : num(Number(x.value))} · ${x.quality}${x.note ? ` · ${x.note}` : ''} · by ${names(x.submitted_by)}${ev ? ` · evidence ${ev.status}` : ''}`}
          blocked={x.submitted_by === identity.userId ? 'You submitted this value.' : ev && ev.status !== 'verified' && x.quality !== 'unavailable' ? 'Verify its supporting evidence first.' : null}
          onDecide={(accept, note) => ({ rpc: 'verify_indicator_value', args: { p_value: x.id, p_accept: accept, p_note: note } })} />;
      })}</Queue>}
      {verifier && tab === 'other' && <Section title="Elsewhere">
        <p className="text-sm">Restored disruptions waiting: <b>{disruptions.rows.filter((d) => d.status === 'resolved').length}</b> — <Link to="/continuity" className="underline">Continuity</Link>. Completed projects waiting: <b>{projects.rows.filter((p) => p.status === 'completed').length}</b> — <Link to="/projects" className="underline">Projects</Link>.</p>
      </Section>}
      {tab === 'audit' && <Section title="Audit log">
        {!can('audit.read') ? <p className="text-sm text-muted">Your role does not read the audit log.</p> : audit.rows.length === 0 ? <p className="text-sm text-muted">Nothing recorded in your jurisdiction yet.</p> : (
          <ul className="divide-y divide-line text-sm">{audit.rows.slice(0, 200).map((a) => <li key={a.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span><span className="font-mono text-xs">{a.action}</span> {a.summary}</span><span className="text-xs text-muted">{names(a.actor)} · {when(a.at)}</span></li>)}</ul>
        )}
      </Section>}
    </div>
  );
}

function Queue({ children, empty }: { children: ReactNode[]; empty: string }) {
  return <Section>{children.length === 0 ? <p className="text-sm text-muted">{empty}</p> : <ul className="divide-y divide-line">{children}</ul>}</Section>;
}

function Item({ title, meta, blocked, onDecide }: { title: string; meta: ReactNode; blocked: string | null; onDecide: (accept: boolean, note: string) => { rpc: string; args: Record<string, unknown> } }) {
  const { backend } = useData();
  const { run, busy } = useAction();
  const [note, setNote] = useState('');
  const go = (accept: boolean) => { const { rpc, args } = onDecide(accept, note); return run(() => backend.rpc(rpc as 'verify_evidence', args as never), accept ? 'Verified.' : 'Rejected.'); };
  return (
    <li className="py-2 text-sm">
      <div className="font-medium capitalize">{title}</div>
      <div className="text-xs text-muted">{meta}</div>
      {blocked ? <div className="mt-1"><Chip>{blocked}</Chip></div> : (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input className="input !w-56 !py-1" aria-label={`Note for ${title}`} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => go(true)}>Verify</button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => go(false)}>Reject</button>
        </div>
      )}
    </li>
  );
}
