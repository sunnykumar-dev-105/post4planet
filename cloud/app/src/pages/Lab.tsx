import { useState } from 'react';
import { Play } from 'lucide-react';
import { useData } from '../data/context';
import { Chip, Denied, PageHeader, Section, inr, num } from '../ui/ui';

type Repro = Awaited<ReturnType<typeof runAll>>;
async function runAll() {
  const [study, planner, snap] = await Promise.all([import('../research/study'), import('../domain/planner'), import('../domain/snapshot')]);
  const r = study.reproduce();
  const inputs = snap.studyInputs(r.config);
  const t0 = performance.now();
  const npv = planner.solve(inputs, { objective: 'npv' });
  const robust = planner.solve(inputs, { objective: 'robust' });
  const tight = planner.diagnose({ ...inputs, scenario: { ...inputs.scenario, budget: 0 } });
  const code = (ids: string[]) => ids.sort().join(' ');
  return {
    ...r,
    rows: study.rows(r.config),
    planner: [
      { name: 'Service-constrained NPV', ids: code(npv.ids), npv: npv.evaluation?.npv ?? null, ref: r.cells.find((c) => c.row === 'service_constrained_npv' && c.field === 'projects')!.reference, status: npv.status },
      { name: 'Downside-aware', ids: code(robust.ids), npv: robust.evaluation ? Math.min(robust.evaluation.npv, robust.evaluation.npv_downside) : null, ref: r.cells.find((c) => c.row === 'service_constrained_downside' && c.field === 'projects')!.reference, status: robust.status },
    ],
    minBudget: tight.minimumBudget,
    plannerMs: Math.round(performance.now() - t0),
  };
}

export default function Lab() {
  const { can } = useData();
  const [r, setR] = useState<Repro | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  if (!can('research.run')) return <Denied what="The research lab is for analysts, division managers, circle heads and administrators." />;
  const go = async () => { setRunning(true); setErr(null); try { setR(await runAll()); } catch (e) { setErr(String((e as Error).message ?? e)); } finally { setRunning(false); } };
  const ok = r ? r.cells.filter((c) => c.ok).length : 0;
  return (
    <div className="fade-in">
      <PageHeader kicker="Research lab" title="Reproduce the study in this browser" actions={<button className="btn btn-primary" disabled={running} onClick={go}><Play className="size-4" aria-hidden />{running ? 'Running…' : 'Run reproduction'}</button>}>
        The SIH1754 extension study (research/study.py) is re-run here from research/scenario.json with exact rational arithmetic and compared cell by cell with the committed research/results.csv. The product planner is then checked against the same answers. All study figures are fictional.
      </PageHeader>
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}
      {!r ? <Section><p className="text-sm text-muted" role="status">Enumerates every portfolio (well under a second).</p></Section> : (
        <div className="space-y-4">
          <Section title="Study reproduction" aside={<Chip tone={ok === r.cells.length ? 'ok' : 'bad'}>{ok} of {r.cells.length} cells match</Chip>}>
            <p className="text-sm" role="status">{num(r.total)} portfolios fit the cost and staff limits; {num(r.feasible)} meet every service requirement. Computed in {r.ms} ms.</p>
            {ok < r.cells.length && <details open className="mt-2"><summary>Differences (shown, never hidden)</summary><ul className="text-xs">{r.cells.filter((c) => !c.ok).map((c, i) => <li key={i}>{c.row} {c.field}: reference {c.reference}, computed {c.computed}</li>)}</ul></details>}
            <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Study results">
              <table className="grid-table min-w-[820px]"><thead><tr><th>Method</th><th>Projects</th><th className="text-right">Cost</th><th className="text-right">Base NPV</th><th className="text-right">Downside NPV</th><th>Service gaps</th><th>Status</th></tr></thead>
                <tbody>{r.rows.map((row) => <tr key={row[0]}><td>{row[0].replace(/_/g, ' ')}</td><td className="num text-xs">{row[1]}</td><td className="num text-right">{inr(Number(row[2]))}</td><td className="num text-right">{row[6]}</td><td className="num text-right">{row[7]}</td><td className="text-xs">{row[10] || '—'}</td><td><Chip tone={row[11] === 'SERVICE PASS' ? 'ok' : 'bad'}>{row[11].toLowerCase()}</Chip></td></tr>)}</tbody>
              </table>
            </div>
          </Section>
          <Section title="Product planner against the study">
            <ul className="space-y-1 text-sm">
              {r.planner.map((p) => <li key={p.name} className="flex flex-wrap justify-between gap-2"><span>{p.name}: <span className="num">{p.ids}</span> ({p.status})</span><Chip tone={p.ids === p.ref ? 'ok' : 'bad'}>{p.ids === p.ref ? 'same portfolio as the study' : `study chose ${p.ref}`}</Chip></li>)}
              <li className="flex flex-wrap justify-between gap-2"><span>Minimum budget that keeps every floor</span><span className="num">{inr(r.minBudget)}</span></li>
            </ul>
            <p className="mt-2 text-xs text-muted">Planner time {r.plannerMs} ms. The database's plan check (app.evaluate) reproduces the same NPVs; see cloud/supabase/tests/workflows.test.mjs.</p>
          </Section>
        </div>
      )}
      <p className="mt-4 text-xs text-muted">The Python reference edition remains the authority for these methods. Nothing here is field-validated or official India Post data.</p>
    </div>
  );
}
