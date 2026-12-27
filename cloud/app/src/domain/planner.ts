// Portfolio planner that runs in the browser.
//
// evaluate() mirrors the database function app.evaluate (and the Python reference
// optimizer.evaluate): the server re-runs it on submission, so both must agree.
// solve() is an exact depth-first branch and bound. It reports "optimal" only when
// the search finished; if the node or time limit stops it, the best plan found is
// reported as "feasible" and nothing is claimed about optimality.

export interface PlanOption {
  id: string;
  title: string;
  capital: number;
  annual_benefit: number;
  annual_om: number;
  downside_factor: number;
  staff: number;
  group: string;
  mandatory: boolean;
  depends_on: string[];
  service: Record<string, number>;
  kwh?: number;
  water?: number;
}
export interface PlanRule { id: string; name: string; baseline: number; floor: number; unit?: string }
export interface PlanScenario {
  budget: number | null;
  staff_hours: number | null;
  max_projects: number | null;
  rate: number;
  years: number;
  benefit_factor: number;
  include_service_rules: boolean;
}
export interface PlanInputs { scenario: PlanScenario; options: PlanOption[]; rules: PlanRule[] }

export type Objective = 'npv' | 'npv_downside' | 'robust' | 'min_cost';

export interface Evaluation {
  ids: string[];
  capital: number;
  staff: number;
  npv: number;
  npv_downside: number;
  service: Record<string, { achieved: number; required: number; pass: boolean }>;
  failures: string[];
  feasible: boolean;
}

export interface SolveResult {
  status: 'optimal' | 'feasible' | 'infeasible' | 'stopped';
  ids: string[];
  evaluation: Evaluation | null;
  nodes: number;
  ms: number;
  objective: Objective;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function annuityFactor(rate: number, years: number) {
  return rate === 0 ? years : (1 - Math.pow(1 + rate, -years)) / rate;
}

export function netBenefit(o: PlanOption, bf: number, downside = false) {
  return o.annual_benefit * bf * (downside ? o.downside_factor : 1) - o.annual_om;
}

export function evaluate(inputs: PlanInputs, ids: string[]): Evaluation {
  const sc = inputs.scenario;
  const af = annuityFactor(sc.rate, sc.years);
  const sel = new Set(ids);
  const failures: string[] = [];
  if (sel.size !== ids.length) failures.push('duplicate measure in selection');
  let capital = 0, staff = 0, base = 0, down = 0;
  const groups = new Set<string>();
  const chosen: PlanOption[] = [];
  for (const o of inputs.options) {
    if (sel.has(o.id)) {
      chosen.push(o);
      capital += o.capital;
      staff += o.staff;
      base += netBenefit(o, sc.benefit_factor);
      down += netBenefit(o, sc.benefit_factor, true);
      if (o.group) {
        if (groups.has(o.group)) failures.push(`two alternatives from group ${o.group}`);
        groups.add(o.group);
      }
      for (const d of o.depends_on) if (!sel.has(d)) failures.push(`"${o.title}" needs a measure that is not selected`);
    } else if (o.mandatory) {
      failures.push(`mandatory measure "${o.title}" is missing`);
    }
  }
  if (chosen.length !== sel.size) failures.push('selection contains measures that are not ready in this scenario');
  if (sc.budget !== null && capital > sc.budget) failures.push('capital exceeds budget');
  if (sc.staff_hours !== null && staff > sc.staff_hours) failures.push('staff hours exceed capacity');
  if (sc.max_projects !== null && chosen.length > sc.max_projects) failures.push('too many measures');
  const service: Evaluation['service'] = {};
  for (const r of inputs.rules) {
    const achieved = r.baseline + chosen.reduce((s, o) => s + (o.service[r.id] ?? 0), 0);
    const required = Math.max(r.floor, r.baseline);
    service[r.id] = { achieved, required, pass: achieved >= required };
    if (achieved < required) failures.push(`protected service "${r.name}" falls below its floor`);
  }
  return {
    ids: chosen.map((o) => o.id).sort(),
    capital, staff,
    npv: round2(af * base - capital),
    npv_downside: round2(af * down - capital),
    service, failures, feasible: failures.length === 0,
  };
}

function score(e: Evaluation, objective: Objective) {
  switch (objective) {
    case 'npv': return e.npv;
    case 'npv_downside': return e.npv_downside;
    case 'robust': return Math.min(e.npv, e.npv_downside);
    case 'min_cost': return -e.capital;
  }
}

/** Deterministic preference: higher objective, then lower capital, then lexicographic ids. */
function better(a: Evaluation, b: Evaluation | null, objective: Objective) {
  if (!b) return true;
  const sa = score(a, objective), sb = score(b, objective);
  if (Math.abs(sa - sb) > 0.005) return sa > sb;
  if (a.capital !== b.capital) return a.capital < b.capital;
  return a.ids.join(',') < b.ids.join(',');
}

export interface SolveOptions {
  objective?: Objective;
  nodeLimit?: number;
  timeLimitMs?: number;
  /** Constraint groups to ignore (for infeasibility diagnosis). */
  relax?: Set<string>;
}

export function solve(inputs: PlanInputs, opts: SolveOptions = {}): SolveResult {
  const objective = opts.objective ?? 'npv';
  const relax = opts.relax ?? new Set<string>();
  const t0 = performance.now();
  const nodeLimit = opts.nodeLimit ?? 5_000_000;
  const timeLimit = opts.timeLimitMs ?? 8000;
  const sc = inputs.scenario;
  const af = annuityFactor(sc.rate, sc.years);
  const scenario: PlanScenario = {
    ...sc,
    budget: relax.has('budget') ? null : sc.budget,
    staff_hours: relax.has('staff') ? null : sc.staff_hours,
    max_projects: relax.has('max_projects') ? null : sc.max_projects,
  };
  const rules = inputs.rules.filter((r) => !relax.has(`service:${r.id}`));
  const options = inputs.options.map((o) => ({ ...o, mandatory: o.mandatory && !relax.has(`mandatory:${o.id}`) }));
  const relaxed: PlanInputs = { scenario, options, rules };

  const coefA = (o: PlanOption) => (objective === 'min_cost' ? -o.capital : af * netBenefit(o, sc.benefit_factor, objective === 'npv_downside') - o.capital);
  const coefB = (o: PlanOption) => af * netBenefit(o, sc.benefit_factor, true) - o.capital;
  const order = [...options].sort((x, y) => coefA(y) - coefA(x) || x.id.localeCompare(y.id));
  const n = order.length;
  // Suffix sums of positive coefficients give an optimistic bound for the rest of the search.
  const remA = new Array(n + 1).fill(0), remB = new Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    remA[i] = remA[i + 1] + Math.max(0, coefA(order[i]));
    remB[i] = remB[i + 1] + Math.max(0, coefB(order[i]));
  }
  const required = rules.map((r) => Math.max(r.floor, r.baseline));
  const remService = rules.map((r) => {
    const arr = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) arr[i] = arr[i + 1] + Math.max(0, order[i].service[r.id] ?? 0);
    return arr;
  });

  let best: Evaluation | null = null;
  let nodes = 0;
  let stopped = false;
  const chosen: string[] = [];
  const groups = new Set<string>();
  const ach = rules.map((r) => r.baseline);

  const dfs = (i: number, cap: number, staff: number, a: number, b: number) => {
    if (stopped) return;
    if (++nodes > nodeLimit || (nodes % 4096 === 0 && performance.now() - t0 > timeLimit)) { stopped = true; return; }
    for (let k = 0; k < rules.length; k++) if (ach[k] + remService[k][i] < required[k] - 1e-9) return;
    if (best && objective !== 'robust') {
      const bound = a + remA[i];
      if (bound < score(best, objective) - 0.005) return;
    } else if (best) {
      const bound = Math.min(a + remA[i], b + remB[i]);
      if (bound < score(best, objective) - 0.005) return;
    }
    if (i === n) {
      const e = evaluate(relaxed, [...chosen]);
      if (e.feasible && better(e, best, objective)) best = e;
      return;
    }
    const o = order[i];
    const canTake = (scenario.budget === null || cap + o.capital <= scenario.budget)
      && (scenario.staff_hours === null || staff + o.staff <= scenario.staff_hours)
      && (scenario.max_projects === null || chosen.length < scenario.max_projects)
      && (!o.group || !groups.has(o.group));
    const take = () => {
      chosen.push(o.id); if (o.group) groups.add(o.group);
      rules.forEach((r, k) => { ach[k] += o.service[r.id] ?? 0; });
      dfs(i + 1, cap + o.capital, staff + o.staff, a + coefA(o), b + coefB(o));
      rules.forEach((r, k) => { ach[k] -= o.service[r.id] ?? 0; });
      chosen.pop(); if (o.group) groups.delete(o.group);
    };
    if (canTake) take();
    if (!o.mandatory) dfs(i + 1, cap, staff, a, b);
  };
  dfs(0, 0, 0, 0, 0);
  const ms = Math.round(performance.now() - t0);
  const evaluation = best ? evaluate(inputs, (best as Evaluation).ids) : null;
  return {
    status: stopped ? (best ? 'feasible' : 'stopped') : best ? 'optimal' : 'infeasible',
    ids: evaluation?.ids ?? [],
    evaluation, nodes, ms, objective,
  };
}

export interface Diagnosis {
  group: string;
  label: string;
  fixes: boolean;
}

/** For an infeasible problem: which single constraint, if lifted, makes it feasible. */
export function diagnose(inputs: PlanInputs): { groups: Diagnosis[]; minimumBudget: number | null } {
  const groups: { group: string; label: string }[] = [];
  if (inputs.scenario.budget !== null) groups.push({ group: 'budget', label: 'Capital budget' });
  if (inputs.scenario.staff_hours !== null) groups.push({ group: 'staff', label: 'Staff hours' });
  if (inputs.scenario.max_projects !== null) groups.push({ group: 'max_projects', label: 'Maximum number of measures' });
  for (const o of inputs.options) if (o.mandatory) groups.push({ group: `mandatory:${o.id}`, label: `Mandatory: ${o.title}` });
  for (const r of inputs.rules) groups.push({ group: `service:${r.id}`, label: `Protected service: ${r.name}` });
  const result = groups.map((g) => ({ ...g, fixes: solve(inputs, { relax: new Set([g.group]), timeLimitMs: 2000 }).status === 'optimal' }));
  const cheapest = solve(inputs, { relax: new Set(['budget']), objective: 'min_cost', timeLimitMs: 3000 });
  return { groups: result, minimumBudget: cheapest.status === 'optimal' ? cheapest.evaluation!.capital : null };
}

/** Budget sweep: the optimal plan at several budget levels. */
export function budgetSweep(inputs: PlanInputs, factors = [0.6, 0.8, 0.9, 1, 1.1, 1.25, 1.5]) {
  const budget = inputs.scenario.budget;
  if (budget === null) return [];
  return factors.map((f) => {
    const r = solve({ ...inputs, scenario: { ...inputs.scenario, budget: Math.round(budget * f) } }, { timeLimitMs: 2000 });
    return { factor: f, budget: Math.round(budget * f), status: r.status, ids: r.ids, npv: r.evaluation?.npv ?? null };
  });
}

/**
 * Switching point for one chosen measure: the smallest fraction of its projected
 * benefit at which it still belongs to the optimal plan. Below it, the plan changes.
 * Returns null if the measure stays chosen even with no benefit (e.g. mandatory or
 * needed for a protected service).
 */
export function switchingPoint(inputs: PlanInputs, optionId: string, tolerance = 0.0005): number | null {
  const withFactor = (f: number) => ({
    ...inputs,
    options: inputs.options.map((o) => (o.id === optionId ? { ...o, annual_benefit: o.annual_benefit * f } : o)),
  });
  const chosenAt = (f: number) => solve(withFactor(f), { timeLimitMs: 1500 }).ids.includes(optionId);
  if (!chosenAt(1)) return 1;
  if (chosenAt(0)) return null;
  let lo = 0, hi = 1;
  while (hi - lo > tolerance) {
    const mid = (lo + hi) / 2;
    if (chosenAt(mid)) hi = mid; else lo = mid;
  }
  return Math.round(hi * 10000) / 10000;
}
