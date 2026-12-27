import { useState } from 'react';
import { useAction, useData, useNames, useTable } from '../data/context';
import type { Plan } from '../data/types';
import { Basis, Chip, Denied, Empty, ErrorState, Field, Loading, PageHeader, Section, inr, when } from '../ui/ui';

export default function Approvals() {
  const { can } = useData();
  const plans = useTable('plans');
  const budgets = useTable('budgets');
  const reservations = useTable('budget_reservations');
  const units = useTable('units');
  if (!can('plan.approve')) return <Denied what="Plans are approved by finance officers, circle heads and administrators." />;
  if (plans.loading || budgets.loading) return <Loading />;
  if (plans.error) return <ErrorState message={plans.error} onRetry={plans.reload} />;
  const pending = plans.rows.filter((p) => p.status === 'submitted');
  const decided = plans.rows.filter((p) => p.status !== 'submitted');
  return (
    <div className="fade-in">
      <PageHeader kicker="Approvals" title="Decide on submitted investment plans">
        Every plan here was re-checked by the server against the inputs it was solved on. Approval reserves the amount from a budget that covers the plan's jurisdiction and creates the projects. You cannot decide on a plan you submitted.
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          {pending.length === 0 ? <Empty title="Nothing to decide">Submitted plans appear here.</Empty> : pending.map((p) => <PlanCard key={p.id} plan={p} />)}
          {decided.length > 0 && <Section title="Decided">
            <ul className="divide-y divide-line text-sm">{decided.map((p) => <li key={p.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{p.selected.length} measures · {inr(p.capital)} · {p.decision_note}</span><Chip tone={p.status === 'approved' ? 'ok' : 'bad'}>{p.status}</Chip></li>)}</ul>
          </Section>}
        </div>
        <Section title="Budgets you can see">
          {budgets.rows.length === 0 ? <p className="text-sm text-muted">No budgets.</p> : (
            <ul className="space-y-3 text-sm">{budgets.rows.map((b) => {
              const used = reservations.rows.filter((r) => r.budget_id === b.id).reduce((a, r) => a + Number(r.amount), 0);
              return <li key={b.id}><div className="font-medium">{b.name}</div><div className="text-xs text-muted">{units.rows.find((u) => u.id === b.scope_unit)?.name} · FY {b.fiscal_year}</div>
                <div className="num text-xs">{inr(Number(b.amount) - used)} available of {inr(b.amount)}</div></li>;
            })}</ul>
          )}
          <p className="mt-2 text-xs text-muted">Reservations made under plans outside your jurisdiction are not visible to you, but the server always counts them.</p>
        </Section>
      </div>
    </div>
  );
}

function PlanCard({ plan }: { plan: Plan }) {
  const { backend, identity } = useData();
  const budgets = useTable('budgets');
  const interventions = useTable('interventions');
  const scenarios = useTable('scenarios');
  const units = useTable('units');
  const names = useNames();
  const { run, busy } = useAction();
  const covering = budgets.rows.filter((b) => { const u = units.rows.find((x) => x.id === b.scope_unit); return !!u && plan.scope_path.startsWith(u.path); });
  const [budget, setBudget] = useState('');
  const [note, setNote] = useState('');
  const own = plan.submitted_by === identity.userId;
  const checks = plan.checks as { optimality?: string; service?: Record<string, { achieved: number; required: number }> };
  const chosenBudget = budget || covering[0]?.id || '';
  return (
    <Section title={scenarios.rows.find((s) => s.id === plan.scenario_id)?.name ?? 'Plan'} aside={<div className="flex gap-1"><Chip tone="warn">submitted</Chip><Basis kind="modelled" /></div>}>
      <p className="text-xs text-muted">Submitted by {names(plan.submitted_by)} · {when(plan.created_at)} · {plan.solver} · {checks.optimality}</p>
      <div className="mt-2 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><div className="text-xs text-muted">Capital</div><div className="num font-semibold">{inr(plan.capital)}</div></div>
        <div><div className="text-xs text-muted">NPV</div><div className="num font-semibold">{inr(plan.npv)}</div></div>
        <div><div className="text-xs text-muted">Downside NPV</div><div className="num font-semibold">{inr(plan.npv_downside)}</div></div>
        <div><div className="text-xs text-muted">Service floors</div><div className="font-semibold text-ok">{checks.service ? `${Object.keys(checks.service).length} kept` : 'checked'}</div></div>
      </div>
      <ul className="mt-3 text-sm">{plan.selected.map((id) => { const i = interventions.rows.find((x) => x.id === id); return <li key={id}>· {i ? `${i.code} ${i.title} — ${units.rows.find((u) => u.id === i.unit_id)?.name}` : 'measure outside your view'}</li>; })}</ul>
      {own ? <p className="mt-3 text-sm text-muted">You submitted this plan, so someone else must decide on it.</p> : (
        <div className="mt-3 grid gap-2 border-t border-line pt-3 sm:grid-cols-2">
          <Field label="Fund from" htmlFor={`b-${plan.id}`}><select id={`b-${plan.id}`} className="input" value={chosenBudget} onChange={(e) => setBudget(e.target.value)}>{covering.length === 0 && <option value="">No budget covers this jurisdiction</option>}{covering.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Reason for the decision" htmlFor={`n-${plan.id}`}><input id={`n-${plan.id}`} className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="flex gap-2 sm:col-span-2 sm:justify-end">
            <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => backend.rpc('decide_plan', { p_plan: plan.id, p_approve: false, p_budget: null, p_note: note }), 'Plan rejected.')}>Reject</button>
            <button className="btn btn-primary" disabled={busy || !chosenBudget} onClick={() => run(() => backend.rpc('decide_plan', { p_plan: plan.id, p_approve: true, p_budget: chosenBudget, p_note: note }), 'Approved. The budget is reserved and projects were created.')}>Approve and reserve budget</button>
          </div>
        </div>
      )}
    </Section>
  );
}
