import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { Calculator, Plus, Send } from 'lucide-react';
import { useAction, useData, useNames, useTable } from '../data/context';
import { METRIC_LABEL, type Intervention, type Metric, type Scenario } from '../data/types';
import { annuityFactor, budgetSweep, diagnose, evaluate, netBenefit, solve, type PlanInputs, type SolveResult } from '../domain/planner';
import { fromDbSnapshot } from '../domain/snapshot';
import { isOffice } from '../domain/network';
import { Basis, Chip, Denied, Empty, ErrorState, Field, Loading, PageHeader, Section, Sheet, inr, num, when } from '../ui/ui';

interface Run { inputs: PlanInputs; hash: string; result: SolveResult; robust: SolveResult; paybackOnly: ReturnType<typeof evaluate>; npvOnly: SolveResult; at: number }

/** Shortest payback first within budget and staff, ignoring service floors (the common rule of thumb). */
function paybackOnly(inputs: PlanInputs) {
  const sc = inputs.scenario;
  const order = inputs.options.map((o) => ({ o, net: netBenefit(o, sc.benefit_factor) })).filter((x) => x.net > 0).sort((a, b) => a.o.capital / a.net - b.o.capital / b.net || a.o.id.localeCompare(b.o.id));
  const chosen: string[] = []; let cap = 0, staff = 0; const groups = new Set<string>();
  for (const { o } of order) {
    if ((sc.budget !== null && cap + o.capital > sc.budget) || (sc.staff_hours !== null && staff + o.staff > sc.staff_hours) || (o.group && groups.has(o.group))) continue;
    chosen.push(o.id); cap += o.capital; staff += o.staff; if (o.group) groups.add(o.group);
  }
  return evaluate(inputs, chosen);
}

export default function Invest() {
  const { backend, can } = useData();
  const scenarios = useTable('scenarios');
  const interventions = useTable('interventions');
  const units = useTable('units');
  const plans = useTable('plans');
  const names = useNames();
  const { run, busy } = useAction();
  const [scenarioId, setScenarioId] = useState('');
  const [state, setState] = useState<Run | null>(null);
  const [solving, setSolving] = useState(false);
  const [adding, setAdding] = useState(false);
  const scenario = scenarios.rows.find((s) => s.id === scenarioId) ?? scenarios.rows[0];
  if (!can('plan.create') && !can('plan.approve')) return <Denied what="The investment studio is for division managers, analysts and administrators. Finance and circle heads decide under Approvals." />;
  if (scenarios.loading || interventions.loading) return <Loading />;
  if (scenarios.error || interventions.error) return <ErrorState message={(scenarios.error || interventions.error)!} />;
  if (!scenario) return <Empty title="No investment scenarios">A division manager creates a scenario for their division with a budget and staff hours.</Empty>;
  const scopeUnit = units.rows.find((u) => u.id === scenario.scope_unit);
  const inScope = interventions.rows.filter((i) => { const u = units.rows.find((x) => x.id === i.unit_id); return !!u && !!scopeUnit && u.path.startsWith(scopeUnit.path); });

  const solveNow = async () => {
    setSolving(true);
    try {
      const snap = (await backend.rpc('planning_snapshot', { p_scenario: scenario.id })) as { inputs: unknown; hash: string };
      const inputs = backend.mode === 'cloud' ? fromDbSnapshot(snap.inputs as Record<string, unknown>) : (snap.inputs as PlanInputs);
      await new Promise((r) => setTimeout(r, 0));
      setState({ inputs, hash: snap.hash, result: solve(inputs, { timeLimitMs: 8000 }), robust: solve(inputs, { objective: 'robust', timeLimitMs: 8000 }), paybackOnly: paybackOnly(inputs), npvOnly: solve({ ...inputs, rules: [] }, { timeLimitMs: 4000 }), at: Date.now() });
    } catch (e) { setState(null); throw e; } finally { setSolving(false); }
  };

  return (
    <div className="fade-in">
      <PageHeader kicker="Investment studio" title="Invest without cutting rural service">
        Energy, fuel and resilience measures for a division, chosen so that no office falls below its service floors. The browser solves exactly; the database re-checks every constraint and the NPV before anyone can approve the plan. Demo figures are fictional.
      </PageHeader>
      <div className="grid gap-4 xl:grid-cols-[400px_1fr]">
        <div className="space-y-4">
          <Section title="Scenario">
            <Field label="Scenario" htmlFor="sc"><select id="sc" className="input" value={scenario.id} onChange={(e) => { setScenarioId(e.target.value); setState(null); }}>{scenarios.rows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <p className="mt-1 text-xs text-muted">Jurisdiction: {scopeUnit?.name ?? '—'}</p>
            <ScenarioEditor key={scenario.id} scenario={scenario} editable={can('plan.create')} onChanged={() => setState(null)} />
          </Section>
          <Section title={`Interventions (${inScope.length})`} aside={can('plan.create') && <button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />Add</button>}>
            <InterventionList rows={inScope} editable={can('plan.create')} onChanged={() => setState(null)} />
          </Section>
        </div>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-primary" disabled={solving || !can('plan.create')} onClick={() => run(solveNow)}><Calculator className="size-4" aria-hidden />{solving ? 'Solving…' : 'Find the best service-safe plan'}</button>
            {state && <span className="text-xs text-muted">Solved on input snapshot {state.hash.slice(0, 10)}… at {new Date(state.at).toLocaleTimeString('en-IN')}</span>}
          </div>
          {state ? <Result run={state} scenario={scenario} busy={busy} canSubmit={can('plan.create')} onSubmit={(r, which) => run(async () => {
            const res = which === 'robust' ? r.robust : r.result;
            await backend.rpc('submit_plan', { p_scenario: scenario.id, p_selected: res.ids, p_inputs_hash: r.hash, p_solver: `browser branch-and-bound v1 (${which === 'robust' ? 'downside-aware' : 'NPV'})`, p_solver_status: res.status === 'optimal' ? 'optimal' : 'feasible', p_claimed_npv: res.evaluation!.npv });
            setState(null);
          }, 'Submitted. The server re-checked the plan; an approver can now decide.')} />
            : <Empty title="No plan yet">Adjust the scenario or interventions, then solve. The result compares the service-safe plan with common rules of thumb.</Empty>}
          <Section title="Submitted plans">
            {plans.rows.length === 0 ? <p className="text-sm text-muted">None yet.</p> : (
              <ul className="divide-y divide-line text-sm">{plans.rows.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{scenarios.rows.find((s) => s.id === p.scenario_id)?.name ?? 'Scenario'} · {p.selected.length} measures · {inr(p.capital, { compact: true })} · NPV {inr(p.npv, { compact: true })}</span>
                  <span className="flex items-center gap-2 text-xs text-muted">{names(p.submitted_by)} · {when(p.created_at)}<Chip tone={p.status === 'approved' ? 'ok' : p.status === 'rejected' ? 'bad' : 'warn'}>{p.status}</Chip></span>
                </li>))}</ul>
            )}
          </Section>
        </div>
      </div>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add an intervention"><InterventionForm scopePath={scopeUnit?.path ?? ''} onDone={() => { setAdding(false); setState(null); }} /></Sheet>
    </div>
  );
}

function ScenarioEditor({ scenario, editable, onChanged }: { scenario: Scenario; editable: boolean; onChanged: () => void }) {
  const { backend } = useData();
  const { run, busy } = useAction();
  const init = { budget: Number(scenario.budget ?? 0), staff: Number(scenario.staff_hours ?? 0), years: scenario.years, rate: Number(scenario.discount_rate) * 100, bf: Number(scenario.benefit_factor) * 100, rules: scenario.include_service_rules };
  const [s, setS] = useState(init);
  const dirty = JSON.stringify(s) !== JSON.stringify(init);
  return (
    <div className="mt-3 grid grid-cols-2 gap-3">
      <Field label="Capital budget (₹)" htmlFor="s-b"><input id="s-b" type="number" min={0} step={5000} className="input num" disabled={!editable} value={s.budget} onChange={(e) => setS({ ...s, budget: Number(e.target.value) })} /></Field>
      <Field label="Staff hours" htmlFor="s-s"><input id="s-s" type="number" min={0} className="input num" disabled={!editable} value={s.staff} onChange={(e) => setS({ ...s, staff: Number(e.target.value) })} /></Field>
      <Field label="Years" htmlFor="s-y"><input id="s-y" type="number" min={1} max={60} className="input num" disabled={!editable} value={s.years} onChange={(e) => setS({ ...s, years: Number(e.target.value) })} /></Field>
      <Field label="Discount rate (%)" htmlFor="s-r"><input id="s-r" type="number" min={0} max={50} step={0.5} className="input num" disabled={!editable} value={s.rate} onChange={(e) => setS({ ...s, rate: Number(e.target.value) })} /></Field>
      <Field label="Savings realised (%)" htmlFor="s-f" hint="Stress test: 75 means savings 25% below projection."><input id="s-f" type="number" min={0} max={500} step={5} className="input num" disabled={!editable} value={s.bf} onChange={(e) => setS({ ...s, bf: Number(e.target.value) })} /></Field>
      <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" disabled={!editable} checked={s.rules} onChange={(e) => setS({ ...s, rules: e.target.checked })} />Enforce service floors</label>
      {editable && dirty && <div className="col-span-2 flex justify-end"><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(async () => {
        await backend.update('scenarios', scenario.id, { budget: s.budget, staff_hours: s.staff || null, years: s.years, discount_rate: s.rate / 100, benefit_factor: s.bf / 100, include_service_rules: s.rules });
        onChanged();
      }, 'Scenario saved.')}>Save scenario</button></div>}
    </div>
  );
}

function InterventionList({ rows, editable, onChanged }: { rows: Intervention[]; editable: boolean; onChanged: () => void }) {
  const { backend } = useData();
  const units = useTable('units');
  const { run } = useAction();
  const byOffice = new Map<string, Intervention[]>();
  for (const r of rows) byOffice.set(r.unit_id, [...(byOffice.get(r.unit_id) ?? []), r]);
  return (
    <div className="max-h-[560px] space-y-3 overflow-auto text-sm">
      {[...byOffice.entries()].map(([uid, list]) => (
        <div key={uid}>
          <div className="text-xs font-bold uppercase tracking-wide text-muted">{units.rows.find((u) => u.id === uid)?.name}</div>
          <ul className="divide-y divide-line">{list.map((c) => (
            <li key={c.id} className="py-1.5">
              <div className="flex items-start justify-between gap-2">
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={c.status === 'ready'} disabled={!editable} aria-label={`Include ${c.code} ${c.title} in planning`}
                    onChange={(e) => run(async () => { await backend.update('interventions', c.id, { status: e.target.checked ? 'ready' : 'draft' }); onChanged(); })} />
                  <span className={clsx(c.status !== 'ready' && 'text-muted line-through')}><span className="text-xs text-muted">{c.code}</span> {c.title}</span>
                </label>
                <span className="num shrink-0 text-xs text-muted">{inr(c.capital, { compact: true })}</span>
              </div>
              <div className="ml-6 mt-1 flex flex-wrap gap-1 text-[11px]">
                {Number(c.annual_benefit) > 0 && <Chip>{inr(c.annual_benefit)}/yr</Chip>}
                {Object.entries(c.service_effects).map(([k, v]) => <Chip key={k} tone={Number(v) < 0 ? 'bad' : 'ok'}>{Number(v) > 0 ? '+' : ''}{v} {METRIC_LABEL[k as Metric] ?? k}</Chip>)}
                {c.exclusive_group && <Chip tone="info">alternative: {c.exclusive_group}</Chip>}
                <Chip tone={c.evidence_status === 'estimated' ? 'warn' : 'neutral'}>{c.evidence_status}</Chip>
              </div>
            </li>))}</ul>
        </div>
      ))}
    </div>
  );
}

function InterventionForm({ scopePath, onDone }: { scopePath: string; onDone: () => void }) {
  const { backend, identity } = useData();
  const units = useTable('units');
  const { run, busy } = useAction();
  const [f, setF] = useState({ unit: '', code: '', title: '', category: 'energy', capital: 0, kwh: 0, litres: 0, om: 0, downside: 75, staff: 0, group: '', metric: '' as Metric | '', effect: 0 });
  const office = units.rows.find((u) => u.id === f.unit);
  const benefit = office ? f.kwh * Number(office.electricity_inr_per_kwh ?? 0) + f.litres * Number(office.diesel_inr_per_litre ?? 0) : 0;
  return (
    <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
      if (!office) throw new Error('Choose the office.');
      await backend.insert('interventions', { org_id: identity.orgId, unit_id: f.unit, code: f.code, title: f.title, category: f.category, exclusive_group: f.group, capital: f.capital, staff_hours: f.staff, kwh_year: f.kwh, litres_year: f.litres,
        annual_benefit: benefit, annual_om: f.om, downside_factor: f.downside / 100, service_effects: f.metric && f.effect ? { [f.metric]: f.effect } : {}, evidence_status: 'estimated', status: 'ready' });
      onDone();
    }, 'Intervention added.'); }}>
      <div className="grid grid-cols-[1fr_120px] gap-3">
        <Field label="Office" htmlFor="i-u"><select id="i-u" className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}><option value="">Choose…</option>{units.rows.filter((u) => isOffice(u) && u.path.startsWith(scopePath)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Code" htmlFor="i-c"><input id="i-c" className="input" maxLength={20} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
      </div>
      <Field label="Title" htmlFor="i-t"><input id="i-t" className="input" required minLength={3} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category" htmlFor="i-k"><select id="i-k" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{['energy', 'fleet', 'access', 'continuity', 'water', 'waste', 'maintenance', 'service_change', 'other'].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Capital (₹)" htmlFor="i-cap"><input id="i-cap" type="number" min={0} className="input num" value={f.capital} onChange={(e) => setF({ ...f, capital: Number(e.target.value) })} /></Field>
        <Field label="Electricity saved (kWh/yr)" htmlFor="i-kwh"><input id="i-kwh" type="number" min={0} className="input num" value={f.kwh} onChange={(e) => setF({ ...f, kwh: Number(e.target.value) })} /></Field>
        <Field label="Diesel saved (litres/yr)" htmlFor="i-l"><input id="i-l" type="number" min={0} className="input num" value={f.litres} onChange={(e) => setF({ ...f, litres: Number(e.target.value) })} /></Field>
        <Field label="Upkeep (₹/yr)" htmlFor="i-om"><input id="i-om" type="number" min={0} className="input num" value={f.om} onChange={(e) => setF({ ...f, om: Number(e.target.value) })} /></Field>
        <Field label="Saving in a bad year (%)" htmlFor="i-d"><input id="i-d" type="number" min={0} max={100} className="input num" value={f.downside} onChange={(e) => setF({ ...f, downside: Number(e.target.value) })} /></Field>
        <Field label="Staff hours" htmlFor="i-s"><input id="i-s" type="number" min={0} className="input num" value={f.staff} onChange={(e) => setF({ ...f, staff: Number(e.target.value) })} /></Field>
        <Field label="Alternative group" htmlFor="i-g" hint="At most one measure per group is chosen."><input id="i-g" className="input" value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} /></Field>
        <Field label="Effect on a service" htmlFor="i-m"><select id="i-m" className="input" value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value as Metric | '' })}><option value="">None</option>{(Object.keys(METRIC_LABEL) as Metric[]).map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}</select></Field>
        {f.metric && <Field label="Change (+ or −)" htmlFor="i-e"><input id="i-e" type="number" step="any" className="input num" value={f.effect} onChange={(e) => setF({ ...f, effect: Number(e.target.value) })} /></Field>}
      </div>
      <p className="text-xs text-muted">Annual saving at this office's tariffs: <b className="num">{inr(benefit)}</b>{office && office.electricity_inr_per_kwh === null && ' (no tariff recorded for this office)'}</p>
      <div className="flex justify-end"><button className="btn btn-primary" disabled={busy}>Add intervention</button></div>
    </form>
  );
}

function Result({ run, scenario, onSubmit, busy, canSubmit }: { run: Run; scenario: Scenario; onSubmit: (r: Run, which: 'npv' | 'robust') => void; busy: boolean; canSubmit: boolean }) {
  const { inputs, result } = run;
  const [sweep, setSweep] = useState<ReturnType<typeof budgetSweep> | null>(null);
  const ints = useTable('interventions');
  const opt = new Map(inputs.options.map((o) => [o.id, o]));
  const af = annuityFactor(inputs.scenario.rate, inputs.scenario.years);
  const diag = useMemo(() => (result.status === 'infeasible' ? diagnose(inputs) : null), [inputs, result.status]);
  if (result.status === 'infeasible' || result.status === 'stopped') {
    return (
      <Section title={result.status === 'infeasible' ? 'No plan keeps every office at its floors' : 'Search stopped before finding a plan'}>
        <p className="text-sm">{result.status === 'infeasible' ? 'Every combination was checked; none fits the budget and staff hours while keeping every service floor.' : 'The time limit was reached. Nothing is claimed about whether a plan exists.'}</p>
        {diag && (
          <div className="mt-3 space-y-2 text-sm">
            {diag.minimumBudget !== null && scenario.budget !== null && <p className="rounded-md bg-bad-soft p-3 text-bad">Keeping every floor needs at least <b>{inr(diag.minimumBudget)}</b>. This scenario is short by <b>{inr(diag.minimumBudget - Number(scenario.budget))}</b>.</p>}
            <div className="font-semibold">Relaxing one rule at a time</div>
            <ul className="space-y-1">{diag.groups.map((g) => <li key={g.group} className="flex justify-between gap-2"><span>{g.label}</span><Chip tone={g.fixes ? 'warn' : 'neutral'}>{g.fixes ? 'lifting this alone makes a plan possible' : 'not enough on its own'}</Chip></li>)}</ul>
            <p className="text-xs text-muted">Letting an office fall below its floor is a decision for people, recorded with reasons — not something the planner does by itself.</p>
          </div>
        )}
      </Section>
    );
  }
  const e = result.evaluation!;
  const rob = run.robust.evaluation;
  const npvOnly = run.npvOnly.evaluation;
  const gapsOf = (ids: string[]) => evaluate(inputs, ids).failures.filter((x) => x.startsWith('protected'));
  const rows: [string, ReturnType<typeof evaluate> | null, string[]][] = [
    ['Shortest payback first (services ignored)', run.paybackOnly, gapsOf(run.paybackOnly.ids)],
    ['Best NPV (services ignored)', npvOnly, npvOnly ? gapsOf(npvOnly.ids) : []],
    ['Best NPV, every floor kept', e, []],
    ['Downside-aware, every floor kept', rob, []],
  ];
  const label = (ids: string[]) => ids.map((id) => ints.rows.find((i) => i.id === id)?.code || opt.get(id)!.title).sort().join(' ');
  return (
    <div className="space-y-4">
      <Section title="Recommended plan" aside={<div className="flex gap-1">{result.status === 'optimal' ? <Chip tone="ok" title={`${num(result.nodes)} search nodes in ${result.ms} ms`}>optimal — search completed</Chip> : <Chip tone="warn">feasible — optimality not claimed</Chip>}<Basis kind="modelled" /></div>}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><div className="text-xs text-muted">Capital</div><div className="num text-xl font-semibold">{inr(e.capital, { compact: true })}</div><div className="text-xs text-muted">of {inr(inputs.scenario.budget, { compact: true })}</div></div>
          <div><div className="text-xs text-muted">NPV, {inputs.scenario.years} years</div><div className="num text-xl font-semibold">{inr(e.npv)}</div></div>
          <div><div className="text-xs text-muted">NPV if savings fall short</div><div className="num text-xl font-semibold">{inr(e.npv_downside)}</div></div>
          <div><div className="text-xs text-muted">Staff hours</div><div className="num text-xl font-semibold">{e.staff}{inputs.scenario.staff_hours !== null && <span className="text-sm text-muted"> / {inputs.scenario.staff_hours}</span>}</div></div>
        </div>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Recommended measures"><table className="grid-table mt-4 min-w-[560px]">
          <thead><tr><th>Measure</th><th className="text-right">Capital</th><th className="text-right">Own NPV</th><th>Why it is in the plan</th></tr></thead>
          <tbody>{e.ids.map((id) => {
            const o = opt.get(id)!;
            const own = af * netBenefit(o, inputs.scenario.benefit_factor) - o.capital;
            const svc = Object.entries(o.service).filter(([, v]) => v > 0).map(([k]) => inputs.rules.find((r) => r.id === k)?.name).filter(Boolean);
            return <tr key={id}><td>{o.title}</td><td className="num text-right">{inr(o.capital)}</td><td className={clsx('num text-right', own < 0 && 'text-bad')}>{inr(own)}</td><td className="text-xs">{svc.length ? `Keeps a floor: ${svc.join(', ')}` : own > 0 ? 'Pays back within the horizon and fits the remaining budget' : 'Enables another chosen measure'}</td></tr>;
          })}</tbody>
        </table></div>
        {inputs.rules.length > 0 && (
          <details className="mt-3"><summary className="cursor-pointer text-sm font-semibold">Service floors after this plan ({inputs.rules.length})</summary>
            <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">{inputs.rules.map((r) => { const s = e.service[r.id]; return <li key={r.id} className="flex justify-between gap-2"><span>{r.name}</span><span className="num text-ok">{num(s.achieved)} ≥ {num(s.required)}</span></li>; })}</ul>
          </details>
        )}
        {canSubmit && <div className="mt-4 flex flex-wrap justify-end gap-2">
          {rob && rob.ids.join() !== e.ids.join() && <button className="btn btn-ghost" disabled={busy} onClick={() => onSubmit(run, 'robust')}>Submit the downside-aware plan</button>}
          <button className="btn btn-primary" disabled={busy} onClick={() => onSubmit(run, 'npv')}><Send className="size-4" aria-hidden />Submit for approval</button>
        </div>}
      </Section>
      <Section title="Compared with rules of thumb">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Method comparison"><table className="grid-table min-w-[640px]">
          <thead><tr><th>Method</th><th>Measures</th><th className="text-right">Capital</th><th className="text-right">NPV</th><th className="text-right">Downside NPV</th><th>Service floors</th></tr></thead>
          <tbody>{rows.map(([name, ev, gaps]) => ev && <tr key={name}><td>{name}</td><td className="text-xs">{label(ev.ids)}</td><td className="num text-right">{inr(ev.capital, { compact: true })}</td><td className="num text-right">{inr(ev.npv)}</td><td className="num text-right">{inr(ev.npv_downside)}</td><td>{gaps.length ? <Chip tone="bad">{gaps.length} offices' floors broken</Chip> : <Chip tone="ok">all kept</Chip>}</td></tr>)}</tbody>
        </table></div>
        {npvOnly && npvOnly.npv > e.npv && <p className="mt-2 text-sm">Keeping every floor costs <b>{inr(npvOnly.npv - e.npv)}</b> of modelled NPV here. The higher-NPV plans get it partly by cutting counter hours or dispatch reliability.</p>}
      </Section>
      <Section title="Budget sensitivity">
        <button className="btn btn-ghost btn-sm" onClick={() => setSweep(budgetSweep(inputs))}>Run budget sweep</button>
        {sweep && <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Budget sweep"><table className="grid-table mt-3 min-w-[420px]"><thead><tr><th>Budget</th><th>Result</th><th className="text-right">NPV</th><th>Same plan?</th></tr></thead><tbody>
          {sweep.map((s) => <tr key={s.factor}><td className="num">{inr(s.budget, { compact: true })}</td><td>{s.status}</td><td className="num text-right">{inr(s.npv)}</td><td>{s.status === 'infeasible' ? '—' : s.ids.join() === e.ids.join() ? 'yes' : <Chip tone="warn">changes</Chip>}</td></tr>)}
        </tbody></table></div>}
      </Section>
    </div>
  );
}
