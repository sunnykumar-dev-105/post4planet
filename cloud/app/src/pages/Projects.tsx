import { useState } from 'react';
import { useAction, useData, useNames, useTable } from '../data/context';
import type { Project, ProjectStatus } from '../data/types';
import { Gantt } from '../ui/charts';
import { Chip, Empty, ErrorState, Field, Loading, PageHeader, Section, Sheet, inr, dateOnly, type Tone } from '../ui/ui';

const BAR: Record<ProjectStatus, string> = { planned: 'bg-steel', in_progress: 'bg-navy', completed: 'bg-amber', verified: 'bg-ok', returned: 'bg-bad' };
const TONE: Record<ProjectStatus, Tone> = { planned: 'neutral', in_progress: 'info', completed: 'warn', verified: 'ok', returned: 'bad' };

export default function Projects() {
  const projects = useTable('projects');
  const units = useTable('units');
  const [open, setOpen] = useState<string | null>(null);
  if (projects.loading) return <Loading />;
  if (projects.error) return <ErrorState message={projects.error} onRetry={projects.reload} />;
  const unit = (id: string) => units.rows.find((u) => u.id === id)?.name ?? '—';
  const dated = projects.rows.filter((p) => p.start_on && p.due_on);
  const from = dated.length ? new Date(Math.min(...dated.map((p) => Date.parse(p.start_on!)))) : new Date();
  const to = dated.length ? new Date(Math.max(...dated.map((p) => Date.parse(p.due_on!)))) : new Date();
  const current = projects.rows.find((p) => p.id === open);
  return (
    <div className="fade-in">
      <PageHeader kicker="Projects" title="Approved work, from plan to verified completion">
        Projects are created only by approving a plan (or recorded before the workspace existed). Completion is verified by someone who neither owned nor completed the work. Projected savings stay labelled as projections until measured.
      </PageHeader>
      {projects.rows.length === 0 ? <Empty title="No projects yet">Approve a plan under Approvals to create projects.</Empty> : <>
        {dated.length > 0 && <Section title="Timeline" className="mb-4"><Gantt from={from} to={new Date(to.getTime() + 7 * 86400e3)} rows={dated.map((p) => ({ id: p.id, label: p.title, start: p.start_on, end: p.due_on, status: p.status, tone: BAR[p.status] }))} /></Section>}
        <Section title="All projects">
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Projects"><table className="grid-table min-w-[620px]">
            <thead><tr><th>Project</th><th>Office</th><th className="text-right">Budget</th><th>Dates</th><th>Status</th></tr></thead>
            <tbody>{projects.rows.map((p) => <tr key={p.id}><td><button className="text-left font-medium underline" onClick={() => setOpen(p.id)}>{p.title}</button></td><td>{unit(p.unit_id)}</td><td className="num text-right">{inr(p.budget_amount)}</td><td className="text-xs">{dateOnly(p.start_on)} → {dateOnly(p.due_on)}</td><td><Chip tone={TONE[p.status]}>{p.status.replace('_', ' ')}</Chip></td></tr>)}</tbody>
          </table></div>
        </Section>
      </>}
      <Sheet open={!!current} onClose={() => setOpen(null)} title={current?.title ?? ''}>{current && <Detail p={current} onDone={() => setOpen(null)} />}</Sheet>
    </div>
  );
}

function Detail({ p, onDone }: { p: Project; onDone: () => void }) {
  const { backend, can, identity } = useData();
  const names = useNames();
  const { run, busy } = useAction();
  const [d, setD] = useState<{ status: ProjectStatus; start: string; due: string; note: string }>({ status: p.status === 'planned' ? 'in_progress' : p.status, start: p.start_on ?? '', due: p.due_on ?? '', note: '' });
  const projected = p.projected as { annual_benefit?: number; kwh?: number; litres?: number; basis?: string };
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2"><Chip tone={TONE[p.status]}>{p.status.replace('_', ' ')}</Chip><Chip tone="warn">projection: {inr(projected.annual_benefit ?? null)}/yr</Chip></div>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        <div><dt className="text-muted">Budget</dt><dd>{inr(p.budget_amount)}</dd></div><div><dt className="text-muted">Projected</dt><dd>{projected.kwh ? `${projected.kwh} kWh/yr ` : ''}{projected.litres ? `${projected.litres} L/yr` : ''} {projected.basis}</dd></div>
        <div><dt className="text-muted">Completed by</dt><dd>{names(p.completed_by)}</dd></div><div><dt className="text-muted">Verified by</dt><dd>{names(p.verified_by)}</dd></div>
        {p.completion_note && <div className="col-span-2"><dt className="text-muted">Completion note</dt><dd>{p.completion_note}</dd></div>}
        {p.verification_note && <div className="col-span-2"><dt className="text-muted">Verification note</dt><dd>{p.verification_note}</dd></div>}
      </dl>
      {can('project.manage') && ['planned', 'in_progress', 'returned'].includes(p.status) && (
        <div className="grid grid-cols-3 gap-2 border-t border-line pt-3">
          <Field label="Status" htmlFor="p-s"><select id="p-s" className="input" value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as ProjectStatus })}><option value="planned">Planned</option><option value="in_progress">In progress</option></select></Field>
          <Field label="Start" htmlFor="p-a"><input id="p-a" type="date" className="input" value={d.start} onChange={(e) => setD({ ...d, start: e.target.value })} /></Field>
          <Field label="Due" htmlFor="p-b"><input id="p-b" type="date" className="input" value={d.due} onChange={(e) => setD({ ...d, due: e.target.value })} /></Field>
          <div className="col-span-3 flex justify-end"><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => backend.rpc('update_project', { p_project: p.id, p_status: d.status as 'planned' | 'in_progress', p_start: d.start || null, p_due: d.due || null }), 'Project updated.')}>Save schedule</button></div>
        </div>
      )}
      {(can('project.complete') || can('project.manage') || p.owner === identity.userId) && ['in_progress', 'returned'].includes(p.status) && (
        <div className="space-y-2 border-t border-line pt-3">
          <Field label="What was done" htmlFor="p-n"><textarea id="p-n" rows={2} className="input" value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} /></Field>
          <button className="btn btn-primary" disabled={busy} onClick={() => run(async () => { await backend.rpc('complete_project', { p_project: p.id, p_note: d.note }); onDone(); }, 'Marked complete. An independent verifier checks it next.')}>Mark complete</button>
        </div>
      )}
      {can('project.verify') && p.status === 'completed' && (
        [p.completed_by, p.owner].includes(identity.userId) ? <p className="text-muted">You completed or own this project, so someone else must verify it.</p> : (
          <div className="space-y-2 border-t border-line pt-3">
            <Field label="Verification note" htmlFor="p-v"><input id="p-v" className="input" value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} /></Field>
            <div className="flex gap-2">
              <button className="btn btn-primary" disabled={busy} onClick={() => run(async () => { await backend.rpc('verify_project', { p_project: p.id, p_accept: true, p_note: d.note }); onDone(); }, 'Verified.')}>Verify completion</button>
              <button className="btn btn-ghost" disabled={busy} onClick={() => run(async () => { await backend.rpc('verify_project', { p_project: p.id, p_accept: false, p_note: d.note }); onDone(); }, 'Returned for more work.')}>Return</button>
            </div>
          </div>
        )
      )}
    </div>
  );
}
