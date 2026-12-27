// Fictional demonstration network. Every office, person, reading, amount and
// coordinate here is invented for the demo and stored only in the visitor's browser.
// It is not India Post data. Riverside Division holds the five facilities of the
// published study (research/scenario.json) so the demo's planner can be checked
// against research/results.csv.
import scenarioJson from '@research/scenario.json';
import type {
  AuditRow, Budget, Disruption, DisruptionKind, Evidence, FuelLog, Indicator, IndicatorValue, Intervention, Membership, Metric,
  Organization, Plan, Project, Reservation, Role, Scenario, ServiceFloor, ServiceReport, Unit, UnitKind, Vehicle,
} from '../types';
import type { Config } from '../../research/study';

export interface Persona { id: string; name: string; roles: Role[]; scope: string | null; blurb: string }
export interface LocalState {
  version: number;
  seededAt: string;
  organizations: Organization[];
  memberships: Membership[];
  units: Unit[];
  service_floors: ServiceFloor[];
  service_reports: ServiceReport[];
  disruptions: Disruption[];
  evidence: Evidence[];
  indicators: Indicator[];
  indicator_values: IndicatorValue[];
  vehicles: Vehicle[];
  fuel_logs: FuelLog[];
  interventions: Intervention[];
  scenarios: Scenario[];
  budgets: Budget[];
  budget_reservations: Reservation[];
  plans: (Plan & { inputs?: unknown })[];
  projects: Project[];
  audit_log: AuditRow[];
  seq: number;
}

export const ORG = '00000000-0000-4000-8000-0000000f0de1';
const uid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const U = (n: number) => uid(0x1000 + n);

/** Mirrors the indicator registry in 20261228000200_network.sql. */
const OFFICES: UnitKind[] = ['head_office', 'sub_office', 'branch_office', 'sorting_hub', 'mail_office'];
export const INDICATORS: Indicator[] = [
  { code: 'P6-E1', principle: 'P6', name: 'Electricity consumed', unit: 'kWh', kind: 'numeric', applies_to: OFFICES, level: 'office' },
  { code: 'P6-E2', principle: 'P6', name: 'Electricity from renewable sources', unit: 'kWh', kind: 'numeric', applies_to: OFFICES, level: 'office' },
  { code: 'P6-F1', principle: 'P6', name: 'Diesel used in generators', unit: 'litres', kind: 'numeric', applies_to: OFFICES, level: 'office' },
  { code: 'P6-F2', principle: 'P6', name: 'Fuel used by mail vehicles', unit: 'litres', kind: 'numeric', applies_to: ['head_office', 'sorting_hub', 'mail_office'], level: 'office' },
  { code: 'P6-W1', principle: 'P6', name: 'Water withdrawn', unit: 'kL', kind: 'numeric', applies_to: ['head_office', 'sub_office', 'sorting_hub', 'mail_office'], level: 'office' },
  { code: 'P6-WS1', principle: 'P6', name: 'Paper and packaging waste sent for recycling', unit: 'kg', kind: 'numeric', applies_to: ['head_office', 'sorting_hub', 'mail_office'], level: 'office' },
  { code: 'P3-S1', principle: 'P3', name: 'Staff in position', unit: 'people', kind: 'numeric', applies_to: OFFICES, level: 'office' },
  { code: 'P3-S2', principle: 'P3', name: 'Workplace safety incidents', unit: 'count', kind: 'numeric', applies_to: OFFICES, level: 'office' },
  { code: 'P8-A1', principle: 'P8', name: 'Step-free public access', unit: '', kind: 'boolean', applies_to: ['head_office', 'sub_office', 'branch_office'], level: 'office' },
  { code: 'P8-A2', principle: 'P8', name: 'Counter hours available to the public', unit: 'hours/week', kind: 'numeric', applies_to: ['head_office', 'sub_office', 'branch_office'], level: 'office' },
  { code: 'P9-C1', principle: 'P9', name: 'Public grievances received', unit: 'count', kind: 'numeric', applies_to: ['head_office', 'sub_office', 'branch_office'], level: 'office' },
  { code: 'P9-C2', principle: 'P9', name: 'Grievances resolved within the service standard', unit: '%', kind: 'percent', applies_to: ['head_office', 'sub_office', 'branch_office'], level: 'office' },
];

// Unit numbers used below (and by tests and e2e journeys).
export const N = { circle: 0, north: 1, south: 2, riverside: 3, hillcrest: 4, coastal: 5, plains: 6 } as const;

export const PERSONAS: Persona[] = [
  { id: uid(1), name: 'Meera Iyer', roles: ['admin'], scope: null, blurb: 'Network administrator. Manages people, offices and jurisdictions.' },
  { id: uid(2), name: 'Vikram Rao', roles: ['circle_head'], scope: U(N.circle), blurb: 'Circle head. Sees the whole circle; approves plans.' },
  { id: uid(3), name: 'Sunita Bose', roles: ['division_manager'], scope: U(N.riverside), blurb: 'Riverside Division manager. Plans investment, assigns and resolves disruptions.' },
  { id: uid(4), name: 'Ramesh Yadav', roles: ['postmaster'], scope: U(101), blurb: 'Postmaster of Kesar Branch Office (R1). Reports service, logs bills and fuel.' },
  { id: uid(5), name: 'Anil Kumar', roles: ['field_staff'], scope: U(101), blurb: 'Field staff at Kesar Branch Office. Reports disruptions from the field, often offline.' },
  { id: uid(6), name: 'Farah Khan', roles: ['fleet_manager'], scope: U(N.riverside), blurb: 'Fleet manager for Riverside Division. Reviews fuel logs and vehicle efficiency.' },
  { id: uid(7), name: 'Joseph Mathew', roles: ['finance'], scope: U(N.north), blurb: 'Finance officer for North Region. Holds the capital budget and approves plans.' },
  { id: uid(8), name: 'Lata Menon', roles: ['verifier'], scope: U(N.north), blurb: 'Independent verifier for North Region. Checks evidence, reports and completed work.' },
  { id: uid(9), name: 'Dev Patel', roles: ['analyst'], scope: U(N.riverside), blurb: 'Analyst in Riverside Division. Prepares scenarios and runs the research checks.' },
];

/** Small deterministic generator so every fresh demo is identical. */
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const study = scenarioJson as unknown as Config;
const STUDY_KIND: Record<string, UnitKind> = { 'Rural branch': 'branch_office', 'Urban head': 'head_office', 'Urban sub': 'sub_office', 'Sorting hub': 'sorting_hub' };
const STUDY_NAME: Record<string, string> = { R1: 'Kesar Branch Office', R2: 'Talwadi Branch Office', U1: 'Riverside Head Office', U2: 'Market Road Sub Office', H1: 'Riverside Sorting Hub' };
const STUDY_XY: Record<string, [number, number]> = { R1: [18, 30], R2: [30, 18], U1: [26, 38], U2: [34, 42], H1: [22, 46] };

/** Monday of the week containing d (UTC dates). */
export function mondayOf(d: Date) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Fiscal year label (April–March) for a date: FY2025-26. */
export function fiscalYear(d: Date) {
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `FY${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

export function seedState(today = new Date()): LocalState {
  const r = rng(1754);
  const at = today.toISOString();
  const units: Unit[] = [];
  const add = (n: number, parent: number | null, kind: UnitKind, name: string, code: string, extra: Partial<Unit> = {}) => {
    const p = parent === null ? null : units.find((u) => u.id === U(parent))!;
    units.push({
      id: U(n), org_id: ORG, parent_id: p?.id ?? null, kind, name, code, path: (p?.path ?? '') + code + '/', rural: false, rented: null, accessible: null,
      weekly_hours: null, staff_count: null, electricity_inr_per_kwh: null, diesel_inr_per_litre: null, x: null, y: null, attrs: {}, active: true, ...extra,
    });
  };
  add(N.circle, null, 'circle', 'Northfield Circle (fictional)', 'NFC');
  add(N.north, N.circle, 'region', 'North Region', 'NOR', { x: 30, y: 30 });
  add(N.south, N.circle, 'region', 'South Region', 'SOU', { x: 65, y: 70 });
  add(N.riverside, N.north, 'division', 'Riverside Division', 'RIV', { x: 26, y: 36 });
  add(N.hillcrest, N.north, 'division', 'Hillcrest Division', 'HIL', { x: 55, y: 22 });
  add(N.coastal, N.south, 'division', 'Coastal Division', 'CST', { x: 80, y: 72 });
  add(N.plains, N.south, 'division', 'Plains Division', 'PLN', { x: 45, y: 74 });

  const floors: ServiceFloor[] = [];
  let fseq = 0;
  const floor = (unit: number, metric: Metric, baseline: number, fl: number, source: string) =>
    floors.push({ id: uid(0x5000 + ++fseq), org_id: ORG, unit_id: U(unit), metric, baseline, floor: fl, protected: true, source });

  // Riverside Division: the five study facilities, with the study's floors and tariffs.
  study.sites.forEach((s, i) => {
    const n = 101 + i;
    const kind = STUDY_KIND[s.type];
    add(n, N.riverside, kind, STUDY_NAME[s.id], s.id, {
      rural: s.type.startsWith('Rural'), accessible: s.baseline.accessible === 1, rented: kind === 'branch_office', weekly_hours: s.baseline.available_hours,
      staff_count: { branch_office: 2, head_office: 24, sub_office: 8, sorting_hub: 30 }[kind as 'branch_office'] ?? 4,
      electricity_inr_per_kwh: s.electricity_inr_per_kwh, diesel_inr_per_litre: s.diesel_inr_per_litre, x: STUDY_XY[s.id][0], y: STUDY_XY[s.id][1],
      attrs: { study_site: s.id },
    });
    for (const [m, f] of Object.entries(s.floor)) floor(n, m as Metric, s.baseline[m], f, 'research/scenario.json (fictional)');
  });

  // The rest of the network (fictional). Enough offices per peer group for fair benchmarking.
  type Spec = [UnitKind, boolean, string, string];
  const OTHER: Record<number, Spec[]> = {
    [N.riverside]: [['branch_office', true, 'Dhanpur Branch Office', 'R3'], ['branch_office', true, 'Mirgaon Branch Office', 'R4'], ['branch_office', true, 'Sonkhed Branch Office', 'R5'], ['sub_office', false, 'Station Road Sub Office', 'U3']],
    [N.hillcrest]: [['head_office', false, 'Hillcrest Head Office', 'HC1'], ['sub_office', false, 'Upper Bazaar Sub Office', 'HC2'], ['sub_office', false, 'College Hill Sub Office', 'HC3'], ['branch_office', true, 'Pinewadi Branch Office', 'HC4'], ['branch_office', true, 'Ghatmal Branch Office', 'HC5'], ['branch_office', true, 'Kolsar Branch Office', 'HC6'], ['mail_office', false, 'Hillcrest Mail Office', 'HC7']],
    [N.coastal]: [['head_office', false, 'Coastal Head Office', 'CS1'], ['sorting_hub', false, 'Harbour Sorting Hub', 'CS2'], ['sub_office', false, 'Fort Lane Sub Office', 'CS3'], ['sub_office', false, 'Lighthouse Sub Office', 'CS4'], ['branch_office', true, 'Machhiwada Branch Office', 'CS5'], ['branch_office', true, 'Retibandar Branch Office', 'CS6'], ['branch_office', true, 'Narali Branch Office', 'CS7']],
    [N.plains]: [['head_office', false, 'Plains Head Office', 'PL1'], ['sorting_hub', false, 'Junction Sorting Hub', 'PL2'], ['sub_office', false, 'Canal Road Sub Office', 'PL3'], ['branch_office', true, 'Bhusawali Branch Office', 'PL4'], ['branch_office', true, 'Kharkheda Branch Office', 'PL5'], ['mail_office', false, 'Plains Mail Office', 'PL6']],
  };
  const centre: Record<number, [number, number]> = { [N.riverside]: [26, 36], [N.hillcrest]: [56, 22], [N.coastal]: [80, 70], [N.plains]: [44, 74] };
  const HOURS: Record<string, number> = { branch_office: 24, sub_office: 36, head_office: 42, sorting_hub: 48, mail_office: 48 };
  const STAFF: Record<string, number> = { branch_office: 2, sub_office: 8, head_office: 24, sorting_hub: 30, mail_office: 18 };
  let n = 120;
  for (const [div, specs] of Object.entries(OTHER)) {
    for (const [kind, rural, name, code] of specs) {
      n++;
      const [cx, cy] = centre[Number(div)];
      // Riverside's other offices already meet their floors, so the division's planning round is exactly the study's.
      const meets = Number(div) === N.riverside;
      const accessible = r() > (rural ? 0.45 : 0.2) || meets;
      const hours = HOURS[kind] - (rural && r() < 0.3 && !meets ? 6 : 0);
      add(n, Number(div), kind, name, code, {
        rural, accessible, rented: rural ? r() < 0.7 : r() < 0.3, weekly_hours: hours, staff_count: STAFF[kind] + Math.round((r() - 0.5) * STAFF[kind] * 0.3),
        electricity_inr_per_kwh: 8 + Math.round(r() * 2), diesel_inr_per_litre: 90, x: Math.round(cx + (r() - 0.5) * 22), y: Math.round(cy + (r() - 0.5) * 18),
      });
      floor(n, 'available_hours', hours, HOURS[kind], 'network standard (fictional)');
      if (kind !== 'sorting_hub' && kind !== 'mail_office') floor(n, 'accessible', accessible ? 1 : 0, 1, 'access policy (fictional)');
      if (kind === 'sorting_hub' || kind === 'mail_office' || kind === 'head_office') floor(n, 'on_time_pct', 95 + Math.round(r() * 2), 95, 'dispatch standard (fictional)');
    }
  }
  const offices = units.filter((u) => OFFICES.includes(u.kind));
  const unitByCode = (code: string) => units.find((u) => u.code === code)!;

  // Weekly service reports for the last 10 weeks. Some weeks are missing (not zero).
  const reports: ServiceReport[] = [];
  const thisMonday = mondayOf(today);
  let rs = 0;
  const reporterOf = (u: Unit) => (u.code === 'R1' ? PERSONAS[3].id : PERSONAS[0].id);
  for (const u of offices) {
    for (let w = 10; w >= 1; w--) {
      if (r() < 0.12) continue; // not reported
      const week = new Date(thisMonday); week.setUTCDate(week.getUTCDate() - 7 * w);
      const base = u.weekly_hours ?? 24;
      const dip = r() < 0.15 ? Math.round(4 + r() * 10) : 0;
      const hub = u.kind === 'sorting_hub' || u.kind === 'mail_office' || u.kind === 'head_office';
      reports.push({
        id: uid(0x10000 + ++rs), org_id: ORG, unit_id: u.id, week_start: iso(week), available_hours: Math.max(0, base - dip),
        on_time_pct: hub ? Math.round((93 + r() * 5) * 10) / 10 : null, counter_days: u.kind === 'sorting_hub' || u.kind === 'mail_office' ? null : (dip > 8 ? 5 : 6),
        accessible: u.accessible, note: dip ? 'Reduced hours: power cut or staff absence (fictional).' : '', status: w > 3 ? 'verified' : 'submitted',
        submitted_by: reporterOf(u), verified_by: w > 3 ? PERSONAS[7].id : null, created_at: new Date(week.getTime() + 6 * 86400e3).toISOString(),
      });
    }
  }

  // Disruptions in several states.
  const ago = (h: number) => new Date(today.getTime() - h * 3600e3).toISOString();
  let ds = 0;
  const disruption = (code: string, kind: DisruptionKind, severity: Disruption['severity'], hoursAgo: number, description: string, extra: Partial<Disruption> = {}): Disruption => ({
    id: uid(0x20000 + ++ds), org_id: ORG, unit_id: unitByCode(code).id, kind, severity, started_at: ago(hoursAgo), ended_at: null, description, status: 'reported', photo_id: null,
    reported_by: PERSONAS[4].id, resolved_by: null, resolution_note: '', verified_by: null, created_at: ago(hoursAgo), ...extra,
  });
  const disruptions: Disruption[] = [
    disruption('R1', 'power', 'partial', 5, 'Grid supply off since morning; inverter battery lasted two hours. Counter running on paper receipts.'),
    disruption('R2', 'building', 'minor', 30, 'Ramp handrail loose; customers using the side entrance.', { reported_by: PERSONAS[0].id }),
    disruption('H1', 'vehicle', 'partial', 52, 'Mail van RV-02 broke down on the northern route; dispatch delayed by one cycle.', { status: 'resolved', resolved_by: PERSONAS[2].id, ended_at: ago(40), resolution_note: 'Hired a replacement vehicle for two days; van repaired at the depot.', reported_by: PERSONAS[5].id }),
    disruption('U1', 'connectivity', 'minor', 120, 'Network link down for four hours; savings counter offline.', { status: 'verified', resolved_by: PERSONAS[2].id, ended_at: ago(116), resolution_note: 'Service provider replaced the router; link restored.', verified_by: PERSONAS[7].id, reported_by: PERSONAS[0].id }),
    disruption('HC5', 'flood', 'closed', 72, 'Approach road flooded; office closed for the day.', { reported_by: PERSONAS[0].id }),
    disruption('CS6', 'heat', 'partial', 26, 'Counter hours shortened in the afternoon due to heat.', { reported_by: PERSONAS[0].id }),
    disruption('PL4', 'staff', 'partial', 10, 'Branch postmaster on leave; mail delivery only.', { reported_by: PERSONAS[0].id }),
  ];

  // Indicator values for the current fiscal year: some measured, some estimated, some
  // explicitly unavailable, and many simply missing (the completeness view shows the gaps).
  const period = fiscalYear(today);
  const values: IndicatorValue[] = [];
  let vs = 0;
  const value = (u: Unit, code: string, v: number | null, quality: IndicatorValue['quality'], verified: boolean, note = '') => values.push({
    id: uid(0x30000 + ++vs), org_id: ORG, unit_id: u.id, indicator: code, period, value: v, quality, evidence_id: null, note,
    status: verified ? 'verified' : 'submitted', submitted_by: reporterOf(u), verified_by: verified ? PERSONAS[7].id : null, created_at: at,
  });
  const kwhBase: Record<string, number> = { branch_office: 2400, sub_office: 9000, head_office: 38000, sorting_hub: 52000, mail_office: 30000 };
  for (const u of offices) {
    const applicable = INDICATORS.filter((i) => i.applies_to.includes(u.kind));
    for (const ind of applicable) {
      const roll = r();
      if (roll < 0.22) continue; // missing: never reported
      const verified = roll > 0.55;
      const size = (u.staff_count ?? 4) / STAFF[u.kind];
      switch (ind.code) {
        case 'P6-E1': value(u, ind.code, Math.round(kwhBase[u.kind] * size * (0.75 + r() * 0.6)), roll < 0.3 ? 'estimated' : 'measured', verified); break;
        case 'P6-E2': value(u, ind.code, r() < 0.7 ? 0 : Math.round(kwhBase[u.kind] * 0.15), 'measured', verified, 'No rooftop solar unless stated (fictional).'); break;
        case 'P6-F1': if (r() < 0.25) value(u, ind.code, null, 'unavailable', false, 'Generator log book not kept this year.'); else value(u, ind.code, Math.round(40 + r() * 400), 'estimated', verified); break;
        case 'P6-F2': value(u, ind.code, Math.round(1500 + r() * 6000), 'measured', verified); break;
        case 'P6-W1': value(u, ind.code, Math.round(80 + r() * 900), r() < 0.5 ? 'estimated' : 'measured', verified); break;
        case 'P6-WS1': value(u, ind.code, Math.round(200 + r() * 2500), 'estimated', verified); break;
        case 'P3-S1': value(u, ind.code, u.staff_count, 'measured', verified); break;
        case 'P3-S2': value(u, ind.code, Math.round(r() * 2), 'measured', verified); break;
        case 'P8-A1': value(u, ind.code, u.accessible ? 1 : 0, 'measured', verified); break;
        case 'P8-A2': value(u, ind.code, u.weekly_hours, 'measured', verified); break;
        case 'P9-C1': value(u, ind.code, Math.round(r() * 40), 'measured', verified); break;
        case 'P9-C2': value(u, ind.code, Math.round(70 + r() * 30), 'measured', verified); break;
      }
    }
  }

  // Evidence records (seeded metadata only: no file is stored for these examples).
  const evidence: Evidence[] = [
    { id: uid(0x40001), org_id: ORG, unit_id: U(101), kind: 'bill', storage_path: `${ORG}/${uid(0x40001)}/electricity-bill-example.png`, sha256: 'a'.repeat(64), bytes: 182000, mime: 'image/png',
      status: 'confirmed', ocr: { text: '(seeded example, no file)' }, fields: { kwh: 212, amount_inr: 1830, period_start: '2026-10-01' }, note: '', submitted_by: PERSONAS[3].id, confirmed_by: PERSONAS[3].id, verified_by: null, created_at: ago(70) },
  ];

  // Fleet: vehicles at hubs and head offices; fuel logs with one efficiency outlier.
  const vehicles: Vehicle[] = [];
  const fuel: FuelLog[] = [];
  const fleet: [string, string, Vehicle['kind'], Vehicle['fuel'], number][] = [
    ['H1', 'RV-01 mail van', 'van', 'diesel', 10.5], ['H1', 'RV-02 mail van', 'van', 'diesel', 10], ['U1', 'RV-03 two-wheeler', 'two_wheeler', 'petrol', 42],
    ['H1', 'RV-04 electric van', 'electric_van', 'electric', 0], ['CS2', 'CV-01 mail truck', 'truck', 'diesel', 6], ['PL2', 'PV-01 mail van', 'van', 'cng', 12], ['HC1', 'HV-01 mail van', 'van', 'diesel', 9.5],
  ];
  let fs = 0;
  fleet.forEach(([code, label, kind, f, kmpl], i) => {
    const v: Vehicle = { id: uid(0x50000 + i + 1), org_id: ORG, unit_id: unitByCode(code).id, label, kind, fuel: f, active: true };
    vehicles.push(v);
    if (f === 'electric') return;
    let odo = 20000 + Math.round(r() * 30000);
    const tank = kind === 'two_wheeler' ? 8 : kind === 'truck' ? 120 : 45;
    for (let k = 7; k >= 0; k--) {
      const d = new Date(today); d.setUTCDate(d.getUTCDate() - k * 9 - 1);
      const litres = Math.round(tank * (0.7 + r() * 0.3) * 100) / 100;
      const eff = label.startsWith('RV-02') && k === 1 ? kmpl * 0.5 : kmpl * (0.9 + r() * 0.2);
      const distance = k === 7 ? null : Math.round(litres * eff * 10) / 10;
      odo = distance === null ? odo : Math.round((odo + distance) * 10) / 10;
      fuel.push({ id: uid(0x60000 + ++fs), org_id: ORG, vehicle_id: v.id, unit_id: v.unit_id, filled_on: iso(d), litres, cost_inr: Math.round(litres * (f === 'petrol' ? 104 : f === 'cng' ? 80 : 90)),
        odometer_km: odo, distance_km: distance, km_per_litre: distance === null ? null : Math.round((distance / litres) * 100) / 100, flagged: false, flag_reason: '', evidence_id: null,
        submitted_by: code === 'H1' ? PERSONAS[5].id : PERSONAS[0].id, created_at: d.toISOString() });
    }
  });
  // Flag outliers the same way the database trigger does (0.6–1.6 × the vehicle's median).
  for (const v of vehicles) {
    const logs = fuel.filter((x) => x.vehicle_id === v.id && x.km_per_litre !== null);
    logs.forEach((l, i) => {
      const prior = logs.slice(0, i).map((x) => x.km_per_litre!).sort((a, b) => a - b);
      if (!prior.length) return;
      const med = prior.length % 2 ? prior[(prior.length - 1) / 2] : (prior[prior.length / 2 - 1] + prior[prior.length / 2]) / 2;
      if (l.km_per_litre! < med * 0.6 || l.km_per_litre! > med * 1.6) Object.assign(l, { flagged: true, flag_reason: `${l.km_per_litre} km/l against this vehicle's usual ${med.toFixed(1)} km/l` });
    });
  }

  // The study's interventions at the Riverside offices (ready), plus drafts elsewhere.
  const sites = new Map(study.sites.map((s) => [s.id, s]));
  const interventions: Intervention[] = study.actions.map((a, i) => {
    const s = sites.get(a.site)!;
    const cat = a.group.includes('access') ? 'access' : a.group.includes('hub') ? 'fleet' : a.group.includes('power') ? 'continuity' : a.id === 'U2B' ? 'service_change' : 'energy';
    return {
      id: uid(0x70000 + i + 1), org_id: ORG, unit_id: unitByCode(a.site).id, code: a.id, title: a.name, category: cat, exclusive_group: a.group, capital: a.cost, staff_hours: a.staff,
      kwh_year: a.kwh, litres_year: a.litres, annual_benefit: a.kwh * s.electricity_inr_per_kwh + a.litres * s.diesel_inr_per_litre, annual_om: a.om, downside_factor: a.down,
      service_effects: a.service as Intervention['service_effects'], evidence_status: 'estimated', status: 'ready', created_by: PERSONAS[2].id,
    };
  });
  interventions.push({
    id: uid(0x70100), org_id: ORG, unit_id: unitByCode('HC4').id, code: 'HC4A', title: 'Rooftop solar with battery backup', category: 'continuity', exclusive_group: 'hc4-power', capital: 240000,
    staff_hours: 30, kwh_year: 5200, litres_year: 90, annual_benefit: 5200 * 9 + 90 * 90, annual_om: 7000, downside_factor: 0.7, service_effects: { available_hours: 6 }, evidence_status: 'quoted', status: 'draft', created_by: PERSONAS[0].id,
  });

  const scenarios: Scenario[] = [{
    id: uid(0x80001), org_id: ORG, scope_unit: U(N.riverside), name: 'Riverside FY investment round (study scenario)', budget: study.budget_inr, staff_hours: study.staff_hours,
    max_projects: null, discount_rate: study.discount_rate, years: study.horizon_years, benefit_factor: 1, include_service_rules: true, created_by: PERSONAS[2].id,
  }];
  const nextFy = fiscalYear(new Date(Date.UTC(today.getUTCFullYear() + (today.getUTCMonth() >= 3 ? 1 : 0), 4, 1)));
  const budgets: Budget[] = [
    { id: uid(0x90001), org_id: ORG, scope_unit: U(N.north), name: 'North Region resilience and energy capital', fiscal_year: nextFy.slice(2), amount: 900000 },
    { id: uid(0x90002), org_id: ORG, scope_unit: U(N.south), name: 'South Region capital', fiscal_year: nextFy.slice(2), amount: 500000 },
  ];
  const projects: Project[] = [{
    id: uid(0xa0001), org_id: ORG, plan_id: null, intervention_id: null, unit_id: unitByCode('HC2').id, title: 'Replace failed inverter battery', category: 'continuity', budget_amount: 38000,
    projected: { basis: 'approved before this workspace was set up (fictional)' }, status: 'completed', owner: null, start_on: iso(new Date(today.getTime() - 40 * 86400e3)),
    due_on: iso(new Date(today.getTime() - 10 * 86400e3)), completion_note: 'Battery bank replaced and backup tested for three hours.', completed_by: PERSONAS[0].id, verified_by: null, verification_note: '',
  }];

  const memberships: Membership[] = PERSONAS.map((p) => ({
    org_id: ORG, user_id: p.id, roles: p.roles, scope_unit: p.scope, scope_path: p.scope ? units.find((u) => u.id === p.scope)!.path : null, display_name: p.name, active: true,
  }));

  return {
    version: 1, seededAt: at,
    organizations: [{ id: ORG, name: 'Northfield Postal Circle (fictional demo)', kind: 'postal_network', is_demo: true, evidence_quota: 200 }],
    memberships, units, service_floors: floors, service_reports: reports, disruptions, evidence, indicators: INDICATORS, indicator_values: values,
    vehicles, fuel_logs: fuel, interventions, scenarios, budgets, budget_reservations: [], plans: [], projects,
    audit_log: [{ id: 1, org_id: ORG, unit_path: null, actor: PERSONAS[0].id, action: 'workspace.seed', object_type: 'organization', object_id: ORG, summary: 'Fictional demo network created in this browser', at }],
    seq: 1,
  };
}
