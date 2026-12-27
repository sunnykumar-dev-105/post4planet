// Network-level views computed from rows the caller is allowed to read. Missing data
// stays missing: nothing here turns an unreported week or value into zero.
import { OFFICE_KINDS, type Disruption, type Indicator, type IndicatorValue, type ServiceFloor, type ServiceReport, type Unit, type UnitKind } from '../data/types';

export const isOffice = (u: Unit) => OFFICE_KINDS.includes(u.kind);
export const childrenOf = (units: Unit[], id: string | null) => units.filter((u) => u.parent_id === id).sort((a, b) => a.name.localeCompare(b.name));
export const officesUnder = (units: Unit[], u: Unit | null) => units.filter((x) => isOffice(x) && (!u || x.path.startsWith(u.path)));
export function ancestry(units: Unit[], u: Unit | null): Unit[] {
  const out: Unit[] = [];
  let cur = u;
  while (cur) { out.unshift(cur); cur = units.find((x) => x.id === cur!.parent_id) ?? null; }
  return out;
}
/** The highest units the caller can read fully (their jurisdiction roots). */
export function roots(units: Unit[], scopePath: string) {
  const mine = units.filter((u) => scopePath === '' || u.path.startsWith(scopePath));
  return mine.filter((u) => !mine.some((p) => p.id === u.parent_id));
}

export function recentMondays(today: Date, n: number) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return Array.from({ length: n }, (_, i) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() - 7 * (i + 1)); return x.toISOString().slice(0, 10); }).reverse();
}

export type OfficeState = 'below_floor' | 'disrupted' | 'not_reported' | 'ok';
export interface OfficeStatus {
  unit: Unit; state: OfficeState; latest: ServiceReport | null; missingWeeks: number; reportedLastWeek: boolean; open: Disruption[];
  gaps: { metric: string; achieved: number | null; required: number }[];
}
export const STATE_LABEL: Record<OfficeState, string> = { below_floor: 'Below a service floor', disrupted: 'Open disruption', not_reported: 'Last week not reported', ok: 'Meeting floors' };

/** Service position of one office: last reported week against its floors, open disruptions, unreported weeks. */
export function officeStatus(u: Unit, floors: ServiceFloor[], reports: ServiceReport[], disruptions: Disruption[], weeks: string[]): OfficeStatus {
  const mine = reports.filter((r) => r.unit_id === u.id && r.status !== 'rejected').sort((a, b) => (a.week_start < b.week_start ? 1 : -1));
  const latest = mine[0] ?? null;
  const reported = new Set(mine.map((r) => r.week_start));
  const missingWeeks = weeks.filter((w) => !reported.has(w)).length;
  const open = disruptions.filter((d) => d.unit_id === u.id && ['reported', 'reopened'].includes(d.status));
  const gaps: OfficeStatus['gaps'] = [];
  for (const f of floors.filter((x) => x.unit_id === u.id && x.protected)) {
    const required = Number(f.floor); // operating standard; plans additionally keep max(baseline, floor)
    let achieved: number | null = null;
    if (f.metric === 'accessible') achieved = u.accessible === null ? null : u.accessible ? 1 : 0;
    else if (latest) achieved = latest[f.metric as 'available_hours' | 'on_time_pct' | 'counter_days'];
    if (achieved !== null && achieved < required) gaps.push({ metric: f.metric, achieved, required });
  }
  const lastWeek = weeks[weeks.length - 1];
  const state: OfficeState = gaps.length ? 'below_floor' : open.length ? 'disrupted' : !reported.has(lastWeek) ? 'not_reported' : 'ok';
  return { unit: u, state, latest, missingWeeks, reportedLastWeek: reported.has(lastWeek), open, gaps };
}

// ---------------------------------------------------------------------------
// Reporting completeness (BRSR-adapted indicators)
// ---------------------------------------------------------------------------
export type CellState = 'verified' | 'submitted' | 'unavailable' | 'missing' | 'not_applicable';
export const CELL_LABEL: Record<CellState, string> = { verified: 'Verified', submitted: 'Submitted, not yet verified', unavailable: 'Declared unavailable', missing: 'Missing', not_applicable: 'Does not apply' };

export function cellState(u: Unit, ind: Indicator, values: IndicatorValue[], period: string): { state: CellState; value: IndicatorValue | null } {
  if (!ind.applies_to.includes(u.kind)) return { state: 'not_applicable', value: null };
  const v = values.find((x) => x.unit_id === u.id && x.indicator === ind.code && x.period === period && x.status !== 'rejected') ?? null;
  if (!v) return { state: 'missing', value: null };
  if (v.quality === 'unavailable') return { state: 'unavailable', value: v };
  return { state: v.status === 'verified' ? 'verified' : 'submitted', value: v };
}

export function completeness(offices: Unit[], indicators: Indicator[], values: IndicatorValue[], period: string) {
  const counts: Record<CellState, number> = { verified: 0, submitted: 0, unavailable: 0, missing: 0, not_applicable: 0 };
  for (const u of offices) for (const i of indicators) counts[cellState(u, i, values, period).state]++;
  const applicable = counts.verified + counts.submitted + counts.unavailable + counts.missing;
  return { counts, applicable, reportedPct: applicable ? ((counts.verified + counts.submitted) / applicable) * 100 : null, verifiedPct: applicable ? (counts.verified / applicable) * 100 : null };
}

/** Sum of an indicator over offices, with how many offices it covers. Missing values are not zero. */
export function totalOf(code: string, offices: Unit[], values: IndicatorValue[], period: string) {
  const ids = new Set(offices.map((o) => o.id));
  const rows = values.filter((v) => v.indicator === code && v.period === period && ids.has(v.unit_id) && v.status !== 'rejected' && v.value !== null);
  return { total: rows.reduce((a, v) => a + Number(v.value), 0), covered: new Set(rows.map((r) => r.unit_id)).size };
}

export function toCsv(rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => { const s = v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// Fair benchmarking: compare an office only with offices of the same kind and
// setting (urban/rural), normalised per staff member. A naive network-wide ranking
// mostly ranks offices by size and function.
// ---------------------------------------------------------------------------
export const MIN_PEERS = 5;
export interface BenchRow { unit: Unit; group: string; kwh: number; perStaff: number; naiveRank: number; naiveOf: number; peerMedian: number | null; peerRatio: number | null; peers: number; flag: 'high' | 'low' | 'typical' | 'too_few_peers' }

const KIND_SHORT: Record<UnitKind, string> = { circle: 'circle', region: 'region', division: 'division', head_office: 'head offices', sub_office: 'sub offices', branch_office: 'branch offices', sorting_hub: 'sorting hubs', mail_office: 'mail offices' };
export const peerGroup = (u: Unit) => `${u.rural ? 'rural' : 'urban'} ${KIND_SHORT[u.kind]}`;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function benchmark(offices: Unit[], values: IndicatorValue[], period: string) {
  const withData: { unit: Unit; kwh: number; perStaff: number }[] = [];
  const excluded: { unit: Unit; reason: string }[] = [];
  for (const u of offices) {
    const v = values.find((x) => x.unit_id === u.id && x.indicator === 'P6-E1' && x.period === period && x.status !== 'rejected');
    if (!v || v.value === null) { excluded.push({ unit: u, reason: v ? 'declared unavailable' : 'not reported' }); continue; }
    if (!u.staff_count) { excluded.push({ unit: u, reason: 'staff count unknown' }); continue; }
    withData.push({ unit: u, kwh: Number(v.value), perStaff: Number(v.value) / u.staff_count });
  }
  const naive = [...withData].sort((a, b) => b.kwh - a.kwh);
  const rows: BenchRow[] = withData.map((d) => {
    const group = peerGroup(d.unit);
    const peers = withData.filter((x) => peerGroup(x.unit) === group);
    const med = peers.length >= MIN_PEERS ? median(peers.map((p) => p.perStaff)) : null;
    const ratio = med ? d.perStaff / med : null;
    return {
      unit: d.unit, group, kwh: d.kwh, perStaff: d.perStaff, naiveRank: naive.indexOf(d) + 1, naiveOf: naive.length, peerMedian: med, peerRatio: ratio, peers: peers.length,
      flag: ratio === null ? 'too_few_peers' : ratio > 1.25 ? 'high' : ratio < 0.8 ? 'low' : 'typical',
    };
  });
  return { rows: rows.sort((a, b) => a.naiveRank - b.naiveRank), excluded };
}
