import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAction, useData, useNames, useTable } from '../data/context';
import type { Disruption } from '../data/types';
import { Chip, Empty, ErrorState, Field, Loading, PageHeader, Section, Sheet, Stat, num, when, type Tone } from '../ui/ui';

const TONE: Record<Disruption['status'], Tone> = { reported: 'warn', reopened: 'bad', resolved: 'info', verified: 'ok' };
const SEV: Record<Disruption['severity'], string> = { minor: 'Minor', partial: 'Partial service', closed: 'Office closed' };

export default function Continuity() {
  const d = useTable('disruptions');
  const units = useTable('units');
  const names = useNames();
  const [filter, setFilter] = useState<'open' | 'review' | 'all'>('open');
  const [open, setOpen] = useState<string | null>(null);
  if (d.loading) return <Loading />;
  if (d.error) return <ErrorState message={d.error} onRetry={d.reload} />;
  const unit = (id: string) => units.rows.find((u) => u.id === id);
  const rows = d.rows.filter((x) => filter === 'all' || (filter === 'open' ? ['reported', 'reopened'].includes(x.status) : x.status === 'resolved'));
  const restored = d.rows.filter((x) => x.ended_at);
  const hours = restored.map((x) => (Date.parse(x.ended_at!) - Date.parse(x.started_at)) / 3600e3);
  const current = d.rows.find((x) => x.id === open);
  return (
    <div className="fade-in">
      <PageHeader kicker="Continuity" title="Disruptions and how service was restored">
        Reported from the field, resolved by the office or division, then verified by someone who neither reported nor resolved it.
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open" value={num(d.rows.filter((x) => ['reported', 'reopened'].includes(x.status)).length)} tone="warn" />
        <Stat label="Offices closed now" value={num(d.rows.filter((x) => x.severity === 'closed' && !x.ended_at).length)} tone="bad" />
        <Stat label="Awaiting verification" value={num(d.rows.filter((x) => x.status === 'resolved').length)} />
        <Stat label="Median time to restore" value={hours.length ? `${num(hours.sort((a, b) => a - b)[Math.floor(hours.length / 2)], 1)} h` : '—'} sub={`${restored.length} restored`} />
      </div>
      <Section className="mt-4" title="Disruptions" aside={
        <div className="flex gap-1" role="group" aria-label="Filter">
          {(['open', 'review', 'all'] as const).map((k) => <button key={k} className={`btn btn-sm ${filter === k ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{k === 'open' ? 'Open' : k === 'review' ? 'To verify' : 'All'}</button>)}
        </div>}>
        {rows.length === 0 ? <Empty title="Nothing here">No disruptions match this filter.</Empty> : (
          <ul className="divide-y divide-line text-sm">
            {rows.map((x) => (
              <li key={x.id}><button className="flex w-full flex-wrap items-center justify-between gap-2 py-2 text-left hover:bg-mist" onClick={() => setOpen(x.id)}>
                <span><span className="font-medium capitalize">{x.kind}</span> · {unit(x.unit_id)?.name ?? '—'} <span className="text-xs text-muted">· {SEV[x.severity]} · since {when(x.started_at)} · {names(x.reported_by)}</span></span>
                <span className="flex gap-1">{(x as { _queued?: string })._queued && <Chip tone="warn">not yet synced</Chip>}<Chip tone={TONE[x.status]}>{x.status}</Chip></span>
              </button></li>
            ))}
          </ul>
        )}
      </Section>
      <Sheet open={!!current} onClose={() => setOpen(null)} title={current ? `${current.kind[0].toUpperCase()}${current.kind.slice(1)} at ${unit(current.unit_id)?.name ?? 'office'}` : ''}>
        {current && <Detail d={current} onDone={() => setOpen(null)} />}
      </Sheet>
    </div>
  );
}

function Detail({ d, onDone }: { d: Disruption; onDone: () => void }) {
  const { backend, can, identity } = useData();
  const names = useNames();
  const { run, busy } = useAction();
  const [note, setNote] = useState('');
  const queued = !!(d as { _queued?: string })._queued;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2"><Chip tone={TONE[d.status]}>{d.status}</Chip><Chip>{SEV[d.severity]}</Chip></div>
      <p>{d.description || <span className="text-muted">No description.</span>}</p>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        <div><dt className="text-muted">Started</dt><dd>{when(d.started_at)}</dd></div><div><dt className="text-muted">Restored</dt><dd>{when(d.ended_at)}</dd></div>
        <div><dt className="text-muted">Reported by</dt><dd>{names(d.reported_by)}</dd></div><div><dt className="text-muted">Resolved by</dt><dd>{names(d.resolved_by)}</dd></div>
        {d.resolution_note && <div className="col-span-2"><dt className="text-muted">How service was restored</dt><dd>{d.resolution_note}</dd></div>}
        {d.photo_id && <div><dt className="text-muted">Photo</dt><dd><Link to="/evidence" className="underline">in Evidence</Link></dd></div>}
      </dl>
      {queued && <p className="text-amber">This report is still on this device and has not reached the server.</p>}
      {!queued && can('disruption.resolve') && ['reported', 'reopened'].includes(d.status) && (
        <div className="space-y-2 border-t border-line pt-3">
          <Field label="How was service restored?" htmlFor="r-n"><textarea id="r-n" rows={3} className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <button className="btn btn-primary" disabled={busy} onClick={() => run(async () => { await backend.rpc('resolve_disruption', { p_disruption: d.id, p_note: note }); onDone(); }, 'Marked as restored. An independent verifier checks it next.')}>Mark service restored</button>
        </div>
      )}
      {can('disruption.verify') && d.status === 'resolved' && (
        <div className="space-y-2 border-t border-line pt-3">
          {[d.reported_by, d.resolved_by].includes(identity.userId) ? <p className="text-muted">You reported or resolved this, so someone else must verify it.</p> : <>
            <Field label="Verification note" htmlFor="v-n"><input id="v-n" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <div className="flex gap-2">
              <button className="btn btn-primary" disabled={busy} onClick={() => run(async () => { await backend.rpc('verify_disruption', { p_disruption: d.id, p_accept: true, p_note: note }); onDone(); }, 'Verified.')}>Verify restoration</button>
              <button className="btn btn-ghost" disabled={busy} onClick={() => run(async () => { await backend.rpc('verify_disruption', { p_disruption: d.id, p_accept: false, p_note: note }); onDone(); }, 'Reopened.')}>Reopen</button>
            </div></>}
        </div>
      )}
    </div>
  );
}
