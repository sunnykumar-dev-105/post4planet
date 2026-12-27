// Browser port of research/study.py (the SIH1754 extension study). The Python
// original uses Decimal; this port uses exact rational arithmetic (BigInt) and
// round-half-even to 2 places, so its output can be compared with the committed
// research/results.csv textually, cell by cell, with no tolerance.
import scenarioText from '@research/scenario.json?raw';
import resultsCsv from '@research/results.csv?raw';

// ---------------------------------------------------------------------------
// Exact rationals
// ---------------------------------------------------------------------------
const abs = (a: bigint) => (a < 0n ? -a : a);
const gcd = (a: bigint, b: bigint): bigint => { a = abs(a); b = abs(b); while (b) [a, b] = [b, a % b]; return a || 1n; };
export class Q {
  readonly n: bigint; readonly d: bigint;
  constructor(n: bigint, d: bigint = 1n) { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d); this.n = n / g; this.d = d / g; }
  static of(v: number | string): Q {
    const s = String(v);
    if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`not a plain decimal: ${s}`);
    const [i, f = ''] = s.split('.');
    return new Q(BigInt(i + f), 10n ** BigInt(f.length));
  }
  add(o: Q) { return new Q(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o: Q) { return new Q(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o: Q) { return new Q(this.n * o.n, this.d * o.d); }
  div(o: Q) { return new Q(this.n * o.d, this.d * o.n); }
  cmp(o: Q) { const l = this.n * o.d, r = o.n * this.d; return l < r ? -1 : l > r ? 1 : 0; }
  gt0() { return this.n > 0n; }
  /** Round half to even at 2 decimals, formatted like Python's str(round(Decimal, 2)). */
  fixed2() {
    const scaled = this.n * 100n, q = scaled / this.d, r = scaled % this.d;
    let v = q;
    const twice = 2n * abs(r);
    if (twice > this.d || (twice === this.d && abs(q) % 2n === 1n)) v += this.n < 0n ? -1n : 1n;
    const neg = v < 0n; const a = abs(v).toString().padStart(3, '0');
    return `${neg ? '-' : ''}${a.slice(0, -2)}.${a.slice(-2)}`;
  }
}

// ---------------------------------------------------------------------------
// The model (same structure and order as study.py)
// ---------------------------------------------------------------------------
export interface Site { id: string; type: string; electricity_inr_per_kwh: number; diesel_inr_per_litre: number; baseline: Record<string, number>; floor: Record<string, number> }
export interface Action { id: string; site: string; name: string; group: string; cost: number; staff: number; kwh: number; litres: number; om: number; down: number; service: Record<string, number> }
export interface Config { budget_inr: number; staff_hours: number; horizon_years: number; discount_rate: number; sites: Site[]; actions: Action[]; disclaimer: string }
export interface StudyPlan { ids: string[]; cost: number; staff: number; base_npv: Q; downside_npv: Q; base_saving: Q; downside_saving: Q; kwh: number; litres: number; service_gaps: string[] }

export const readScenario = (): Config => JSON.parse(scenarioText);

export function evaluate(config: Config, actions: Action[]): StudyPlan {
  const sites = new Map(config.sites.map((s) => [s.id, s]));
  const service = new Map(config.sites.map((s) => [s.id, { ...s.baseline }]));
  let base = new Q(0n), down = new Q(0n), kwh = 0, litres = 0;
  for (const a of actions) {
    const site = sites.get(a.site)!;
    const gross = Q.of(a.kwh * site.electricity_inr_per_kwh + a.litres * site.diesel_inr_per_litre);
    base = base.add(gross).sub(Q.of(a.om));
    down = down.add(gross.mul(Q.of(a.down))).sub(Q.of(a.om));
    kwh += a.kwh; litres += a.litres;
    for (const [k, delta] of Object.entries(a.service)) service.get(a.site)![k] += delta;
  }
  const gaps: string[] = [];
  for (const s of config.sites) for (const [k, value] of Object.entries(s.floor)) if (service.get(s.id)![k] < Math.max(value, s.baseline[k])) gaps.push(`${s.id}:${k}`);
  const onePlusR = new Q(1n).add(Q.of(config.discount_rate));
  let pv = new Q(0n), f = new Q(1n);
  for (let t = 1; t <= config.horizon_years; t++) { f = f.mul(onePlusR); pv = pv.add(new Q(1n).div(f)); }
  const cost = actions.reduce((x, a) => x + a.cost, 0);
  return {
    ids: actions.map((a) => a.id).sort(), cost, staff: actions.reduce((x, a) => x + a.staff, 0),
    base_npv: pv.mul(base).sub(Q.of(cost)), downside_npv: pv.mul(down).sub(Q.of(cost)), base_saving: base, downside_saving: down, kwh, litres, service_gaps: gaps,
  };
}

function* combinations<T>(items: T[], k: number, start = 0, acc: T[] = []): Generator<T[]> {
  if (acc.length === k) { yield acc.slice(); return; }
  for (let i = start; i < items.length; i++) { acc.push(items[i]); yield* combinations(items, k, i + 1, acc); acc.pop(); }
}

export function* enumeratePlans(config: Config): Generator<StudyPlan> {
  const actions = config.actions;
  for (let n = 0; n <= actions.length; n++) {
    for (const choice of combinations(actions, n)) {
      if (new Set(choice.map((a) => a.group)).size !== n) continue;
      if (choice.reduce((x, a) => x + a.cost, 0) > config.budget_inr) continue;
      if (choice.reduce((x, a) => x + a.staff, 0) > config.staff_hours) continue;
      yield evaluate(config, choice);
    }
  }
}

const cmpIds = (a: string[], b: string[]) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return a.length - b.length; };

export function scorecardGreedy(config: Config, safe = false): StudyPlan | null {
  let chosen: Action[] = [];
  if (safe) {
    const eligible = [...enumeratePlans(config)].filter((p) => p.service_gaps.length === 0);
    if (!eligible.length) return null;
    const reserve = eligible.reduce((m, p) => (p.cost < m.cost || (p.cost === m.cost && (p.staff < m.staff || (p.staff === m.staff && cmpIds(p.ids, m.ids) < 0)))) ? p : m);
    chosen = config.actions.filter((a) => reserve.ids.includes(a.id));
  }
  const payback = (a: Action): Q | null => { const cash = evaluate(config, [a]).base_saving; return cash.gt0() ? Q.of(a.cost).div(cash) : null; };
  const order = [...config.actions].sort((x, y) => {
    const px = payback(x), py = payback(y);
    if (px === null || py === null) { if (px === py) return x.id < y.id ? -1 : 1; return px === null ? 1 : -1; }
    return px.cmp(py) || (x.id < y.id ? -1 : 1);
  });
  for (const a of order) {
    if (payback(a) === null || chosen.some((x) => x.group === a.group)) continue;
    const plan = evaluate(config, [...chosen, a]);
    if (plan.cost <= config.budget_inr && plan.staff <= config.staff_hours && (!safe || plan.service_gaps.length === 0)) chosen.push(a);
  }
  return evaluate(config, chosen);
}

/** max by (f(p), -cost, -staff, ids) as in study.py's choose(). */
function choose(ps: StudyPlan[], f: (p: StudyPlan) => Q): StudyPlan | null {
  let best: StudyPlan | null = null;
  for (const p of ps) {
    if (!best) { best = p; continue; }
    const c = f(p).cmp(f(best));
    if (c > 0 || (c === 0 && (p.cost < best.cost || (p.cost === best.cost && (p.staff < best.staff || (p.staff === best.staff && cmpIds(p.ids, best.ids) > 0)))))) best = p;
  }
  return best;
}
const min = (a: Q, b: Q) => (a.cmp(b) <= 0 ? a : b);

export function analyze(config: Config) {
  const all = [...enumeratePlans(config)];
  const feasible = all.filter((p) => p.service_gaps.length === 0);
  return {
    total: all.length, feasible: feasible.length,
    plans: {
      payback_only: scorecardGreedy(config),
      npv_only: choose(all, (p) => p.base_npv),
      service_first_payback: scorecardGreedy(config, true),
      service_constrained_npv: choose(feasible, (p) => p.base_npv),
      service_constrained_downside: choose(feasible, (p) => min(p.base_npv, p.downside_npv)),
    } as Record<string, StudyPlan | null>,
  };
}

export const HEADER = ['method', 'projects', 'cost_inr', 'staff_hours', 'base_net_annual_inr', 'downside_net_annual_inr', 'base_npv_inr', 'downside_npv_inr', 'kwh_year', 'litres_year', 'service_gaps', 'status'];

export function rows(config: Config): string[][] {
  return Object.entries(analyze(config).plans).map(([method, p]) => p === null
    ? [method, '', '', '', '', '', '', '', '', '', '', 'INFEASIBLE']
    : [method, p.ids.join(' '), String(p.cost), String(p.staff), p.base_saving.fixed2(), p.downside_saving.fixed2(), p.base_npv.fixed2(), p.downside_npv.fixed2(),
       String(p.kwh), String(p.litres), p.service_gaps.join('; '), p.service_gaps.length ? 'SERVICE FAIL' : 'SERVICE PASS']);
}

export interface Cell { row: string; field: string; reference: string; computed: string; ok: boolean }
/** Every cell of research/results.csv against a fresh in-browser run. */
export function reproduce() {
  const t0 = performance.now();
  const config = readScenario();
  const reference = resultsCsv.replace(/\r/g, '').trim().split('\n').map((l) => l.split(','));
  const computed = rows(config);
  const cells: Cell[] = [];
  const header = reference[0];
  if (header.join() !== HEADER.join()) cells.push({ row: 'header', field: '', reference: header.join(), computed: HEADER.join(), ok: false });
  reference.slice(1).forEach((ref, i) => {
    const row = computed[i] ?? [];
    ref.forEach((v, j) => cells.push({ row: ref[0], field: header[j], reference: v, computed: row[j] ?? '(missing)', ok: v === row[j] }));
  });
  const { total, feasible } = analyze(config);
  return { cells, total, feasible, ms: Math.round(performance.now() - t0), config };
}
