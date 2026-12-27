// Planning inputs. buildInputs() mirrors the SQL function app.snapshot in
// 20261228000300_planning.sql: ready interventions and protected service floors of the
// offices inside the scenario's jurisdiction; each option's service effects are
// mapped onto the floors of the same office and metric. studyInputs() maps the
// research scenario (research/scenario.json) onto the same planner structure.
import type { Intervention, Scenario, ServiceFloor, Unit } from '../data/types';
import type { PlanInputs } from './planner';
import type { Config } from '../research/study';

const metricName = (m: string) => m.replace(/_/g, ' ');

export function buildInputs(scenario: Scenario, units: Unit[], interventions: Intervention[], floors: ServiceFloor[]): PlanInputs {
  const byId = new Map(units.map((u) => [u.id, u]));
  const scope = byId.get(scenario.scope_unit);
  if (!scope) throw new Error('scenario jurisdiction not found');
  const inside = (unitId: string) => { const u = byId.get(unitId); return !!u && u.org_id === scenario.org_id && u.path.startsWith(scope.path); };
  const rules = scenario.include_service_rules
    ? floors.filter((f) => f.org_id === scenario.org_id && f.protected && inside(f.unit_id)).sort((a, b) => (a.id < b.id ? -1 : 1))
    : [];
  const options = interventions
    .filter((i) => i.org_id === scenario.org_id && i.status === 'ready' && inside(i.unit_id))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((o) => {
      const service: Record<string, number> = {};
      for (const r of rules) if (r.unit_id === o.unit_id && o.service_effects[r.metric] !== undefined) service[r.id] = Number(o.service_effects[r.metric]);
      return {
        id: o.id, title: o.title, capital: Number(o.capital), annual_benefit: Number(o.annual_benefit), annual_om: Number(o.annual_om),
        downside_factor: Number(o.downside_factor), staff: o.staff_hours, group: o.exclusive_group, mandatory: false, depends_on: [],
        service, kwh: Number(o.kwh_year),
      };
    });
  return {
    scenario: {
      budget: scenario.budget === null ? null : Number(scenario.budget), staff_hours: scenario.staff_hours, max_projects: scenario.max_projects,
      rate: Number(scenario.discount_rate), years: scenario.years, benefit_factor: Number(scenario.benefit_factor), include_service_rules: scenario.include_service_rules,
    },
    options,
    rules: rules.map((r) => ({ id: r.id, name: `${byId.get(r.unit_id)!.code} ${metricName(r.metric)}`, baseline: Number(r.baseline), floor: Number(r.floor), unit: r.metric })),
  };
}

/** The research scenario on the product planner: annual benefit = kWh × tariff + litres × diesel price. */
export function studyInputs(config: Config): PlanInputs {
  const sites = new Map(config.sites.map((s) => [s.id, s]));
  return {
    scenario: { budget: config.budget_inr, staff_hours: config.staff_hours, max_projects: null, rate: config.discount_rate, years: config.horizon_years, benefit_factor: 1, include_service_rules: true },
    options: config.actions.map((a) => {
      const s = sites.get(a.site)!;
      const service: Record<string, number> = {};
      for (const [k, v] of Object.entries(a.service)) if (k in s.floor) service[`${a.site}:${k}`] = v;
      return {
        id: a.id, title: `${a.id} ${a.name}`, capital: a.cost, annual_benefit: a.kwh * s.electricity_inr_per_kwh + a.litres * s.diesel_inr_per_litre,
        annual_om: a.om, downside_factor: a.down, staff: a.staff, group: a.group, mandatory: false, depends_on: [], service, kwh: a.kwh,
      };
    }),
    rules: config.sites.flatMap((s) => Object.entries(s.floor).map(([k, floor]) => ({ id: `${s.id}:${k}`, name: `${s.id} ${metricName(k)}`, baseline: s.baseline[k], floor, unit: k }))),
  };
}

export async function sha256Hex(data: ArrayBuffer | string) {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The database returns numerics as strings; this normalises a server snapshot for the planner. */
export function fromDbSnapshot(raw: Record<string, any>): PlanInputs {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const sc = raw.scenario;
  return {
    scenario: { budget: n(sc.budget), staff_hours: n(sc.staff_hours), max_projects: n(sc.max_projects), rate: Number(sc.rate), years: Number(sc.years), benefit_factor: Number(sc.benefit_factor), include_service_rules: !!sc.include_service_rules },
    options: (raw.options ?? []).map((o: any) => ({
      id: o.id, title: o.title, capital: Number(o.capital), annual_benefit: Number(o.annual_benefit), annual_om: Number(o.annual_om),
      downside_factor: Number(o.downside_factor), staff: Number(o.staff), group: o.group ?? '', mandatory: !!o.mandatory,
      depends_on: o.depends_on ?? [], service: Object.fromEntries(Object.entries(o.service ?? {}).map(([k, v]) => [k, Number(v)])), kwh: Number(o.kwh ?? 0),
    })),
    rules: (raw.rules ?? []).map((r: any) => ({ id: r.id, name: r.name, baseline: Number(r.baseline), floor: Number(r.floor), unit: r.unit ?? '' })),
  };
}
