// Workflow rules: segregation of duties, missing ≠ zero, fuel checks, and the
// service-constrained plan check reproducing research/results.csv on the server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, rejects, uuid } from './harness.mjs';
import { network, loadStudy, evidenceRow, monday } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const results = Object.fromEntries(fs.readFileSync(path.join(here, '../../../research/results.csv'), 'utf8').trim().split(/\r?\n/).slice(1)
  .map((l) => l.split(',')).map((c) => [c[0], { projects: c[1], cost: c[2], npv: c[6], downside: c[7], status: c.at(-1) }]));

let t, N, S;
before(async () => { t = await freshDb(); N = await network(t, 'W'); S = await loadStudy(t, N); });
after(async () => { await t.close(); });

const snap = async (who = N.u.managerA) => (await t.q(who, 'select public.planning_snapshot($1) as s', [S.scenario]))[0].s;
const submit = (who, ids, hash, npv, status = 'optimal') =>
  t.q(who, 'select public.submit_plan($1, $2, $3, $4, $5, $6) as id', [S.scenario, ids, hash, 'test', status, npv]);
const idsOf = (codes) => codes.split(' ').map((c) => S.ids[c]);

test('the server evaluates the study plans exactly as research/results.csv', async () => {
  const s = await snap();
  assert.equal(s.inputs.options.length, 11);
  assert.equal(s.inputs.rules.length, 15);
  for (const key of ['service_constrained_npv', 'service_constrained_downside']) {
    const ref = results[key];
    const [{ e }] = await t.admin('select app.evaluate($1, $2) as e', [s.inputs, idsOf(ref.projects)]);
    assert.equal(e.feasible, true, `${key} should be feasible`);
    assert.equal(Number(e.capital), Number(ref.cost));
    assert.equal(Number(e.npv).toFixed(2), Number(ref.npv).toFixed(2), `${key} NPV`);
    assert.equal(Number(e.npv_downside).toFixed(2), Number(ref.downside).toFixed(2), `${key} downside NPV`);
  }
  // The NPV-only and payback-only plans breach service floors, as in the study.
  for (const key of ['npv_only', 'payback_only']) {
    const [{ e }] = await t.admin('select app.evaluate($1, $2) as e', [s.inputs, idsOf(results[key].projects)]);
    assert.equal(e.feasible, false, `${key} must fail the service floors`);
    assert.ok(e.failures.some((f) => f.includes('falls below its floor')));
  }
});

test('submit: stale inputs, infeasible plans and wrong NPV are refused; author is not the approver', async () => {
  const s = await snap();
  const best = results.service_constrained_npv;
  await rejects(submit(N.u.managerA, idsOf(best.projects), 'stale', Number(best.npv)), /changed after you solved/);
  await rejects(submit(N.u.managerA, idsOf(results.npv_only.projects), s.hash, Number(results.npv_only.npv)), /rejected by server check/);
  await rejects(submit(N.u.managerA, idsOf(best.projects), s.hash, Number(best.npv) + 50), /does not match/);
  await rejects(submit(N.u.managerB, idsOf(best.projects), s.hash, Number(best.npv)), /outside your jurisdiction/);
  const [{ id: plan }] = await submit(N.u.managerA, idsOf(best.projects), s.hash, Number(best.npv));

  const budget = uuid();
  await rejects(t.q(N.u.managerA, `insert into public.budgets(id, org_id, scope_unit, name, fiscal_year, amount) values ($1,$2,$3,'x','2026-27',600000)`, [budget, N.org, N.n.divA]), /row-level security/);
  await t.q(N.u.finance, `insert into public.budgets(id, org_id, scope_unit, name, fiscal_year, amount) values ($1,$2,$3,'Region capital 2026-27','2026-27',600000)`, [budget, N.org, N.n.region]);
  await rejects(t.q(N.u.managerA, 'select public.decide_plan($1, true, $2, $3)', [plan, budget, 'Approving my own plan']), /plan.approve/);
  await rejects(t.q(N.u.finance, 'select public.decide_plan($1, true, $2, $3)', [plan, budget, 'ok']), /reason/);
  await t.q(N.u.finance, 'select public.decide_plan($1, true, $2, $3)', [plan, budget, 'Protects rural hours and access within budget.']);
  const [{ sum }] = await t.admin('select sum(amount)::numeric as sum from public.budget_reservations where plan_id = $1', [plan]);
  assert.equal(Number(sum), Number(best.cost));
  const projects = await t.q(N.u.managerA, 'select title, unit_id from public.projects where plan_id = $1', [plan]);
  assert.equal(projects.length, 5);
  // A postmaster sees only their own office's project.
  const pm = await t.q(N.u.postmasterR1, 'select unit_id from public.projects');
  assert.ok(pm.length === 1 && pm[0].unit_id === N.n.R1);
  // The plan (which holds every office's inputs) is not visible to an office-scoped user.
  assert.equal((await t.q(N.u.postmasterR1, 'select * from public.plans')).length, 0);
});

test('a second plan cannot overspend the reserved budget; changing a floor makes a pending plan stale', async () => {
  const s = await snap();
  const alt = results.service_constrained_downside;
  const [{ id: plan2 }] = await submit(N.u.analystA, idsOf(alt.projects), s.hash, Number(alt.npv));
  const [{ id: budget }] = await t.admin(`select id from public.budgets where org_id = $1`, [N.org]);
  await rejects(t.q(N.u.finance, 'select public.decide_plan($1, true, $2, $3)', [plan2, budget, 'Second plan this year']), /available; the plan needs/);
  await t.q(N.u.managerA, `update public.service_floors set floor = floor + 1 where unit_id = $1 and metric = 'available_hours'`, [N.n.U2]);
  const big = uuid();
  await t.q(N.u.finance, `insert into public.budgets(id, org_id, scope_unit, name, fiscal_year, amount) values ($1,$2,$3,'Top-up','2026-27',900000)`, [big, N.org, N.n.region]);
  await rejects(t.q(N.u.finance, 'select public.decide_plan($1, true, $2, $3)', [plan2, big, 'With the top-up budget']), /stale/);
  await t.q(N.u.managerA, `update public.service_floors set floor = floor - 1 where unit_id = $1 and metric = 'available_hours'`, [N.n.U2]);
});

test('minimum protecting budget: ₹1,85,000 is feasible and ₹1,84,999 is not', async () => {
  const s = await snap();
  const minimal = idsOf('R1A R2A');
  const inputs = structuredClone(s.inputs);
  inputs.scenario.budget = 185000;
  assert.equal((await t.admin('select app.evaluate($1, $2) as e', [inputs, minimal]))[0].e.feasible, true);
  inputs.scenario.budget = 184999;
  const [{ e }] = await t.admin('select app.evaluate($1, $2) as e', [inputs, minimal]);
  assert.equal(e.feasible, false);
  assert.deepEqual(e.failures, ['capital exceeds budget']);
});

test('disruptions: resolved by the office or division, verified by someone independent', async () => {
  const id = uuid();
  await t.q(N.u.staffR1, `insert into public.disruptions(id, org_id, unit_id, kind, severity, started_at, description) values ($1,$2,$3,'power','closed',now() - interval '5 hours','No power since morning')`, [id, N.org, N.n.R1]);
  await rejects(t.q(N.u.staffR1, 'select public.resolve_disruption($1, $2)', [id, 'Generator repaired and tested']), /disruption.resolve/);
  await rejects(t.q(N.u.managerB, 'select public.resolve_disruption($1, $2)', [id, 'Generator repaired and tested']), /outside your jurisdiction/);
  await rejects(t.q(N.u.postmasterR1, 'select public.resolve_disruption($1, $2)', [id, 'fixed']), /at least 10/);
  await t.q(N.u.postmasterR1, 'select public.resolve_disruption($1, $2)', [id, 'Generator repaired and tested']);
  await rejects(t.q(N.u.verifierB, 'select public.verify_disruption($1, true)', [id]), /outside your jurisdiction/);
  await t.q(N.u.verifierA, 'select public.verify_disruption($1, false, $2)', [id, 'Still failing in the afternoon']);
  assert.equal((await t.admin('select status from public.disruptions where id = $1', [id]))[0].status, 'reopened');
  await t.q(N.u.managerA, 'select public.resolve_disruption($1, $2)', [id, 'Replaced the battery bank as well']);
  await t.q(N.u.verifierA, 'select public.verify_disruption($1, true)', [id]);
  assert.equal((await t.admin('select status from public.disruptions where id = $1', [id]))[0].status, 'verified');
});

test('service reports: one per office per week, no future weeks, verifier is not the submitter', async () => {
  const id = uuid();
  await t.q(N.u.staffR1, 'insert into public.service_reports(id, org_id, unit_id, week_start, available_hours, on_time_pct) values ($1,$2,$3,$4,20,93.5)', [id, N.org, N.n.R1, monday(2)]);
  await rejects(t.q(N.u.postmasterR1, 'insert into public.service_reports(id, org_id, unit_id, week_start, available_hours) values ($1,$2,$3,$4,24)', [uuid(), N.org, N.n.R1, monday(2)]), /duplicate key|unique/);
  const future = new Date(Date.now() + 14 * 864e5); future.setUTCDate(future.getUTCDate() - ((future.getUTCDay() + 6) % 7));
  await rejects(t.q(N.u.staffR1, 'insert into public.service_reports(id, org_id, unit_id, week_start) values ($1,$2,$3,$4)', [uuid(), N.org, N.n.R1, future.toISOString().slice(0, 10)]), /future week/);
  await rejects(t.q(N.u.staffR1, 'insert into public.service_reports(id, org_id, unit_id, week_start) values ($1,$2,$3,$4)', [uuid(), N.org, N.n.R1, '2026-12-23']), /check constraint|isodow/);
  // Idempotent retry of the same client id is a no-op, not a duplicate.
  await t.q(N.u.staffR1, 'insert into public.service_reports(id, org_id, unit_id, week_start, available_hours) values ($1,$2,$3,$4,20) on conflict (id) do nothing', [id, N.org, N.n.R1, monday(2)]);
  await t.q(N.u.verifierA, 'select public.verify_service_report($1, true)', [id]);
  assert.equal((await t.admin('select status from public.service_reports where id = $1', [id]))[0].status, 'verified');
});

test('indicators: missing is not zero, applicability is enforced, evidence is verified first', async () => {
  const base = [N.org, N.n.U1, 'P6-E1', 'FY2025-26'];
  await rejects(t.q(N.u.managerA, `insert into public.indicator_values(id, org_id, unit_id, indicator, period, value, quality) values ($1,$2,$3,$4,$5,0,'unavailable')`, [uuid(), ...base]), /check constraint/);
  await rejects(t.q(N.u.managerA, `insert into public.indicator_values(id, org_id, unit_id, indicator, period, value) values ($1,$2,$3,'P6-F2',$4,10)`, [uuid(), N.org, N.n.R1, 'FY2025-26']), /does not apply/);
  await rejects(t.q(N.u.managerA, `insert into public.indicator_values(id, org_id, unit_id, indicator, period, value) values ($1,$2,$3,'P9-C2',$4,140)`, [uuid(), N.org, N.n.U1, 'FY2025-26']), /cannot exceed 100/);
  const ev = await evidenceRow(t, N.u.managerA, N.org, { kind: 'bill', unit: N.n.U1 });
  const vid = uuid();
  await t.q(N.u.managerA, `insert into public.indicator_values(id, org_id, unit_id, indicator, period, value, evidence_id) values ($1,$2,$3,$4,$5,48120,$6)`, [vid, ...base, ev.id]);
  await rejects(t.q(N.u.managerA, 'select public.verify_indicator_value($1, true)', [vid]), /indicator.verify/);
  await rejects(t.q(N.u.verifierA, 'select public.verify_indicator_value($1, true)', [vid]), /verify the supporting evidence first/);
  await t.q(N.u.managerA, `select public.confirm_evidence($1, '{"kwh": 48120}'::jsonb)`, [ev.id]);
  await rejects(t.q(N.u.managerA, 'select public.verify_evidence($1, true)', [ev.id]), /evidence.verify/);
  await t.q(N.u.verifierA, 'select public.verify_evidence($1, true)', [ev.id]);
  await t.q(N.u.verifierA, 'select public.verify_indicator_value($1, true)', [vid]);
  const missing = uuid();
  await t.q(N.u.managerA, `insert into public.indicator_values(id, org_id, unit_id, indicator, period, value, quality) values ($1,$2,$3,'P6-W1','FY2025-26',null,'unavailable')`, [missing, N.org, N.n.U1]);
  assert.equal((await t.admin('select value from public.indicator_values where id = $1', [missing]))[0].value, null);
});

test('evidence visibility follows jurisdiction and role', async () => {
  const ev = await evidenceRow(t, N.u.staffR1, N.org, { unit: N.n.R1 });
  assert.equal((await t.q(N.u.staffR1, 'select id from public.evidence where id = $1', [ev.id])).length, 1);
  assert.equal((await t.q(N.u.verifierA, 'select id from public.evidence where id = $1', [ev.id])).length, 1);
  assert.equal((await t.q(N.u.verifierB, 'select id from public.evidence where id = $1', [ev.id])).length, 0);
  assert.equal((await t.q(N.u.analystA, 'select id from public.evidence where id = $1', [ev.id])).length, 0);
  assert.equal((await t.q(N.u.verifierB, 'select * from storage.objects where name = $1', [ev.path])).length, 0);
  await rejects(t.q(N.u.verifierB, 'select public.verify_evidence($1, true)', [ev.id]), /outside your jurisdiction/);
});

test('fuel: odometer must increase, unusual efficiency is flagged, other divisions cannot log', async () => {
  const v = uuid();
  await rejects(t.q(N.u.managerB, `insert into public.vehicles(id, org_id, unit_id, label, kind, fuel) values ($1,$2,$3,'MV-01','van','diesel')`, [v, N.org, N.n.H1]), /row-level security/);
  await t.q(N.u.fleetA, `insert into public.vehicles(id, org_id, unit_id, label, kind, fuel) values ($1,$2,$3,'MV-01','van','diesel')`, [v, N.org, N.n.H1]);
  const log = (who, day, litres, odo) => t.q(who, 'insert into public.fuel_logs(id, org_id, vehicle_id, filled_on, litres, odometer_km) values ($1,$2,$3,$4,$5,$6)', [uuid(), N.org, v, day, litres, odo]);
  await log(N.u.fleetA, '2026-11-01', 40, 10000);
  await log(N.u.fleetA, '2026-11-08', 40, 10480);
  await log(N.u.fleetA, '2026-11-15', 40, 10960);
  await rejects(log(N.u.fleetA, '2026-11-22', 40, 10900), /must be higher/);
  await log(N.u.fleetA, '2026-11-22', 40, 11100);
  const rows = await t.q(N.u.fleetA, 'select km_per_litre, flagged, flag_reason from public.fuel_logs where vehicle_id = $1 order by odometer_km', [v]);
  assert.equal(rows.at(-1).flagged, true);
  assert.match(rows.at(-1).flag_reason, /usual 12/);
  assert.equal(rows[1].flagged, false);
  await rejects(log(N.u.staffR1, '2026-11-29', 30, 11500), /row-level security/);
  await rejects(log(N.u.postmasterB1, '2026-11-29', 30, 11500), /row-level security/);
});

test('the audit log is scoped by jurisdiction', async () => {
  const rows = await t.q(N.u.verifierB, 'select unit_path from public.audit_log');
  assert.ok(rows.every((r) => r.unit_path === null ? false : r.unit_path.startsWith('CIR/REG/DIVB/')), 'verifier B saw audit entries outside division B');
  assert.ok((await t.q(N.u.verifierA, 'select * from public.audit_log')).length > 0);
});
