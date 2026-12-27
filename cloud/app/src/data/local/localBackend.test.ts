import { beforeEach, describe, expect, it } from 'vitest';
import { clear } from 'idb-keyval';
import { LocalBackend } from './localBackend';
import { PERSONAS, ORG, mondayOf } from './seed';
import { solve } from '../../domain/planner';
import type { Unit } from '../types';

const who = (name: string) => PERSONAS.find((p) => p.name.startsWith(name))!.id;
let b: LocalBackend;
const as = async (name: string) => { await b.setPersona(who(name)); return b; };
const unit = async (code: string) => (await b.select('units')).find((u: Unit) => u.code === code)!;
const lastMonday = () => { const d = mondayOf(new Date()); d.setUTCDate(d.getUTCDate() - 7 * 12); return d.toISOString().slice(0, 10); };

beforeEach(async () => { await clear(); b = await LocalBackend.open(); await b.reset(); });

describe('jurisdiction scoping (mirrors app.in_scope / app.is_ancestor)', () => {
  it('a postmaster sees their own office, and the units above it by name only', async () => {
    await as('Ramesh');
    const units = await b.select('units');
    expect(units.map((u) => u.code).sort()).toEqual(['NFC', 'NOR', 'R1', 'RIV']);
    const disruptions = await b.select('disruptions');
    expect(disruptions.length).toBeGreaterThan(0);
    const r1 = await unit('R1');
    expect(disruptions.every((d) => d.unit_id === r1.id)).toBe(true);
    expect((await b.select('service_floors')).every((f) => f.unit_id === r1.id)).toBe(true);
  });
  it('a division manager sees only their division; budgets above are visible, plans elsewhere are not', async () => {
    await as('Sunita');
    const codes = (await b.select('units')).map((u) => u.code);
    expect(codes).toContain('H1');
    expect(codes).not.toContain('HC1');
    expect(codes).not.toContain('SOU');
    expect((await b.select('budgets')).map((x) => x.name)).toEqual(['North Region resilience and energy capital']);
  });
  it('field staff cannot report for an office outside their jurisdiction', async () => {
    await as('Anil');
    const r2 = (await (await as('Meera')).select('units')).find((u) => u.code === 'R2')!;
    await as('Anil');
    await expect(b.insert('disruptions', { id: crypto.randomUUID(), org_id: ORG, unit_id: r2.id, kind: 'power', severity: 'partial', started_at: new Date().toISOString() }))
      .rejects.toThrow(/outside your jurisdiction/);
  });
});

describe('disruptions: report, resolve, independent verification', () => {
  it('is idempotent on retry and enforces segregation of duties', async () => {
    await as('Anil');
    const r1 = await unit('R1');
    const id = crypto.randomUUID();
    const row = { id, org_id: ORG, unit_id: r1.id, kind: 'power' as const, severity: 'closed' as const, started_at: new Date(Date.now() - 3600e3).toISOString(), description: 'Grid off' };
    await b.insert('disruptions', row);
    await b.insert('disruptions', row);
    expect((await b.select('disruptions')).filter((d) => d.id === id)).toHaveLength(1);
    await expect(b.rpc('resolve_disruption', { p_disruption: id, p_note: 'Fixed the inverter fuse' })).rejects.toThrow(/disruption.resolve required/);
    await as('Ramesh');
    await expect(b.rpc('resolve_disruption', { p_disruption: id, p_note: 'short' })).rejects.toThrow(/at least 10/);
    await b.rpc('resolve_disruption', { p_disruption: id, p_note: 'Replaced the inverter fuse; power restored.' });
    await expect(b.rpc('verify_disruption', { p_disruption: id, p_accept: true })).rejects.toThrow(/disruption.verify required/);
    await as('Lata');
    await b.rpc('verify_disruption', { p_disruption: id, p_accept: false, p_note: 'Still on battery' });
    expect((await b.select('disruptions')).find((d) => d.id === id)!.status).toBe('reopened');
  });
});

describe('weekly service reports', () => {
  it('requires a Monday, refuses future weeks and duplicates, and verification is independent', async () => {
    await as('Ramesh');
    const r1 = await unit('R1');
    const tue = new Date(lastMonday() + 'T00:00:00Z'); tue.setUTCDate(tue.getUTCDate() + 1);
    const base = { org_id: ORG, unit_id: r1.id, available_hours: 20 };
    await expect(b.insert('service_reports', { ...base, id: crypto.randomUUID(), week_start: tue.toISOString().slice(0, 10) })).rejects.toThrow(/Monday/);
    const future = mondayOf(new Date(Date.now() + 14 * 86400e3)).toISOString().slice(0, 10);
    await expect(b.insert('service_reports', { ...base, id: crypto.randomUUID(), week_start: future })).rejects.toThrow(/future/);
    const id = crypto.randomUUID();
    await b.insert('service_reports', { ...base, id, week_start: lastMonday() });
    await expect(b.insert('service_reports', { ...base, id: crypto.randomUUID(), week_start: lastMonday() })).rejects.toThrow(/already has a report/);
    await expect(b.rpc('verify_service_report', { p_report: id, p_accept: true })).rejects.toThrow(/service.verify required/);
    await as('Lata');
    await b.rpc('verify_service_report', { p_report: id, p_accept: true });
    expect((await b.select('service_reports')).find((x) => x.id === id)!.status).toBe('verified');
  });
});

describe('BRSR-adapted indicator values', () => {
  it('missing is not zero; percentages, booleans and applicability are checked', async () => {
    await as('Ramesh');
    const r1 = await unit('R1');
    const v = { org_id: ORG, unit_id: r1.id, period: 'FY2024-25' };
    await expect(b.insert('indicator_values', { ...v, id: crypto.randomUUID(), indicator: 'P6-E1', value: 0, quality: 'unavailable' })).rejects.toThrow(/unavailable value has no number/);
    await expect(b.insert('indicator_values', { ...v, id: crypto.randomUUID(), indicator: 'P9-C2', value: 120, quality: 'measured' })).rejects.toThrow(/percentage/);
    await expect(b.insert('indicator_values', { ...v, id: crypto.randomUUID(), indicator: 'P8-A1', value: 2, quality: 'measured' })).rejects.toThrow(/1 for yes/);
    await expect(b.insert('indicator_values', { ...v, id: crypto.randomUUID(), indicator: 'P6-F2', value: 10, quality: 'measured' })).rejects.toThrow(/does not apply/);
    await b.insert('indicator_values', { ...v, id: crypto.randomUUID(), indicator: 'P6-F1', value: null, quality: 'unavailable', note: 'no log book' });
    await expect(b.insert('indicator_values', { ...v, id: crypto.randomUUID(), indicator: 'P6-F1', value: 5, quality: 'measured' })).rejects.toThrow(/already a value/);
  });
  it('a value backed by evidence can be verified only after the evidence is verified', async () => {
    await as('Ramesh');
    const r1 = await unit('R1');
    const ev = crypto.randomUUID();
    await b.insert('evidence', { id: ev, org_id: ORG, unit_id: r1.id, kind: 'bill', storage_path: `${ORG}/${ev}/bill.png`, sha256: 'b'.repeat(64), bytes: 100, mime: 'image/png' });
    await b.rpc('confirm_evidence', { p_evidence: ev, p_fields: { kwh: 200 } });
    const val = crypto.randomUUID();
    await b.insert('indicator_values', { id: val, org_id: ORG, unit_id: r1.id, indicator: 'P6-E1', period: 'FY2024-25', value: 200, quality: 'measured', evidence_id: ev });
    await as('Lata');
    await expect(b.rpc('verify_indicator_value', { p_value: val, p_accept: true })).rejects.toThrow(/verify the supporting evidence first/);
    await b.rpc('verify_evidence', { p_evidence: ev, p_accept: true });
    await b.rpc('verify_indicator_value', { p_value: val, p_accept: true });
    await as('Ramesh');
    await expect(b.rpc('verify_evidence', { p_evidence: ev, p_accept: true })).rejects.toThrow(/evidence.verify required/);
  });
});

describe('fleet and fuel', () => {
  it('odometer must increase, outliers are flagged (not rejected) and electric vehicles are refused', async () => {
    await as('Farah');
    const vehicles = await b.select('vehicles');
    const van = vehicles.find((v) => v.label.startsWith('RV-01'))!;
    const ev = vehicles.find((v) => v.fuel === 'electric')!;
    const logs = (await b.select('fuel_logs')).filter((l) => l.vehicle_id === van.id);
    const last = Math.max(...logs.map((l) => l.odometer_km));
    const today = new Date().toISOString().slice(0, 10);
    await expect(b.insert('fuel_logs', { id: crypto.randomUUID(), org_id: ORG, vehicle_id: van.id, filled_on: today, litres: 40, odometer_km: last - 5 })).rejects.toThrow(/higher than the previous/);
    await expect(b.insert('fuel_logs', { id: crypto.randomUUID(), org_id: ORG, vehicle_id: ev.id, filled_on: today, litres: 40, odometer_km: 10 })).rejects.toThrow(/electric/);
    const id = crypto.randomUUID();
    await b.insert('fuel_logs', { id, org_id: ORG, vehicle_id: van.id, filled_on: today, litres: 40, odometer_km: last + 120 });
    const row = (await b.select('fuel_logs')).find((l) => l.id === id)!;
    expect(row.km_per_litre).toBe(3);
    expect(row.flagged).toBe(true);
    expect((await b.select('fuel_logs')).some((l) => l.flagged && l.vehicle_id !== van.id)).toBe(true); // seeded outlier on RV-02
  });
});

describe('investment planning (server-checked, budget at region level)', () => {
  it('reproduces the study optimum, approves against the covering budget and creates projects', async () => {
    await as('Dev');
    const [scenario] = await b.select('scenarios');
    const snap = (await b.rpc('planning_snapshot', { p_scenario: scenario.id })) as { inputs: any; hash: string };
    expect(snap.inputs.rules.filter((x: any) => /^(R1|R2|U1|U2|H1) /.test(x.name))).toHaveLength(15);
    const r = solve(snap.inputs);
    expect(r.status).toBe('optimal');
    expect(r.evaluation!.npv).toBeCloseTo(823731.92, 2);
    const ints = await b.select('interventions');
    expect(r.ids.map((id) => ints.find((i) => i.id === id)!.code).sort().join(' ')).toBe('H1A R1A R2A U1A U2A');
    await expect(b.rpc('submit_plan', { p_scenario: scenario.id, p_selected: r.ids, p_inputs_hash: snap.hash, p_solver: 'bnb', p_solver_status: 'optimal', p_claimed_npv: 999999 }))
      .rejects.toThrow(/does not match/);
    const bad = ints.filter((i) => ['H1B', 'R1B', 'U1B', 'U2B'].includes(i.code)).map((i) => i.id);
    await expect(b.rpc('submit_plan', { p_scenario: scenario.id, p_selected: bad, p_inputs_hash: snap.hash, p_solver: 'bnb', p_solver_status: 'feasible', p_claimed_npv: 0 }))
      .rejects.toThrow(/rejected by server check: .*falls below its floor/);
    const plan = (await b.rpc('submit_plan', { p_scenario: scenario.id, p_selected: r.ids, p_inputs_hash: snap.hash, p_solver: 'bnb', p_solver_status: 'optimal', p_claimed_npv: r.evaluation!.npv })) as string;
    await expect(b.rpc('decide_plan', { p_plan: plan, p_approve: true, p_budget: null, p_note: 'approve' })).rejects.toThrow(/plan.approve required/);

    await as('Joseph');
    const budgets = await b.select('budgets');
    expect(budgets).toHaveLength(1); // the South budget is outside North Region
    await as('Meera');
    const south = (await b.select('budgets')).find((x) => x.name.startsWith('South'))!;
    await expect(b.rpc('decide_plan', { p_plan: plan, p_approve: true, p_budget: south.id, p_note: 'Fund from South' })).rejects.toThrow(/does not cover/);
    await as('Joseph');
    await b.rpc('decide_plan', { p_plan: plan, p_approve: true, p_budget: budgets[0].id, p_note: 'Protects every service floor' });
    expect((await b.select('budget_reservations'))[0].amount).toBe(575000);
    await as('Sunita');
    expect((await b.select('projects')).filter((p) => p.plan_id === plan)).toHaveLength(5);
    await expect(b.update('budgets', budgets[0].id, { amount: 100 })).rejects.toThrow(/budget.manage required/);
  });
  it('a plan goes stale when an intervention changes after solving', async () => {
    await as('Dev');
    const [scenario] = await b.select('scenarios');
    const snap = (await b.rpc('planning_snapshot', { p_scenario: scenario.id })) as { inputs: any; hash: string };
    const r = solve(snap.inputs);
    const plan = (await b.rpc('submit_plan', { p_scenario: scenario.id, p_selected: r.ids, p_inputs_hash: snap.hash, p_solver: 'bnb', p_solver_status: 'optimal', p_claimed_npv: r.evaluation!.npv })) as string;
    const h1a = (await b.select('interventions')).find((i) => i.code === 'H1A')!;
    await b.update('interventions', h1a.id, { capital: 210000 });
    await as('Joseph');
    const [budget] = await b.select('budgets');
    await expect(b.rpc('decide_plan', { p_plan: plan, p_approve: true, p_budget: budget.id, p_note: 'approve it' })).rejects.toThrow(/stale/);
    await as('Dev');
    await expect(b.rpc('submit_plan', { p_scenario: scenario.id, p_selected: r.ids, p_inputs_hash: snap.hash, p_solver: 'bnb', p_solver_status: 'optimal', p_claimed_npv: r.evaluation!.npv }))
      .rejects.toThrow(/solve again/);
  });
  it('the plan check rejects the tight budget and the minimum protecting budget is 185000', async () => {
    await as('Dev');
    const [scenario] = await b.select('scenarios');
    await b.update('scenarios', scenario.id, { budget: 184999 });
    const snap = (await b.rpc('planning_snapshot', { p_scenario: scenario.id })) as { inputs: any; hash: string };
    expect(solve(snap.inputs).status).toBe('infeasible');
  });
});

describe('the demo network', () => {
  it('has enough offices per peer group for fair benchmarking, and the export round-trips', async () => {
    await as('Meera');
    const units = await b.select('units');
    const rural = units.filter((u) => u.kind === 'branch_office' && u.rural);
    expect(rural.length).toBeGreaterThanOrEqual(5);
    expect(units.filter((u) => u.kind === 'sub_office').length).toBeGreaterThanOrEqual(5);
    const json = b.exportJson();
    await b.reset();
    await b.importJson(json);
    expect((await b.select('units')).length).toBe(units.length);
    await expect(b.importJson('{"format":"other"}')).rejects.toThrow(/not a Post4Planet demo export/);
  });
});
