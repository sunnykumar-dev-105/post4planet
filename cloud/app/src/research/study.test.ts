import { describe, expect, it } from 'vitest';
import { Q, analyze, readScenario, reproduce, rows } from './study';
import { diagnose, solve } from '../domain/planner';
import { studyInputs } from '../domain/snapshot';

describe('Research 01 (SIH1754 extension study) reproduced in the browser', () => {
  it('matches every cell of research/results.csv exactly', () => {
    const r = reproduce();
    expect(r.cells.filter((c) => !c.ok)).toEqual([]);
    expect(r.cells.length).toBe(5 * 12);
  });
  it('finds 307 portfolios within the limits and 61 that meet every service floor', () => {
    const { total, feasible } = analyze(readScenario());
    expect([total, feasible]).toEqual([307, 61]);
  });
  it('rounds half to even like Python Decimal', () => {
    expect(new Q(1n, 8n).fixed2()).toBe('0.12');
    expect(new Q(3n, 8n).fixed2()).toBe('0.38');
    expect(new Q(-1n, 8n).fixed2()).toBe('-0.12');
    expect(Q.of('241200').fixed2()).toBe('241200.00');
  });
  it('responds to the CLI limits the same way (budget 0 leaves only the empty plan)', () => {
    const c = readScenario(); c.budget_inr = 0;
    expect(rows(c).find((r) => r[0] === 'service_constrained_npv')![11]).toBe('INFEASIBLE');
  });
});

describe('the product planner agrees with the study', () => {
  const inputs = studyInputs(readScenario());
  it('branch-and-bound finds the service-constrained optimum (₹8,23,731.92)', () => {
    const r = solve(inputs, { objective: 'npv' });
    expect(r.status).toBe('optimal');
    expect(r.evaluation!.npv).toBeCloseTo(823731.92, 2);
    expect(r.ids.map((id) => inputs.options.find((o) => o.id === id)!.title.split(' ')[0]).sort().join(' ')).toBe('H1A R1A R2A U1A U2A');
  });
  it('downside-aware objective gives ₹5,33,992.32', () => {
    expect(solve(inputs, { objective: 'robust' }).evaluation!.npv).toBeCloseTo(533992.32, 2);
  });
  it('the minimum protecting budget is ₹1,85,000', () => {
    const tight = { ...inputs, scenario: { ...inputs.scenario, budget: 184999 } };
    expect(solve(tight).status).toBe('infeasible');
    expect(diagnose(tight).minimumBudget).toBe(185000);
  });
});
