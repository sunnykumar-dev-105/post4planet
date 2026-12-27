// Local demonstration backend: the fictional network lives in this browser's
// IndexedDB. It applies the same rules as the database — jurisdiction scoping
// (app.in_scope / app.is_ancestor), insert guards, capability checks, segregation of
// duties, plan re-evaluation and budget reservation — so the demo behaves like the
// cloud edition. Nothing here is ever sent to a server.
import { get, set, del, keys } from 'idb-keyval';
import { Backend, BackendError } from '../backend';
import { can, inScope, isAncestor, type Evidence, type Identity, type Inserts, type Role, type RpcName, type Rpcs, type TableName, type Tables, type UpdatableTable, type Unit } from '../types';
import { PERSONAS, ORG, seedState, type LocalState, type Persona } from './seed';
import { buildInputs, sha256Hex } from '../../domain/snapshot';
import { evaluate } from '../../domain/planner';

const STATE_KEY = 'post4planet-demo-state-v1';
const PERSONA_KEY = 'post4planet-demo-persona';
const FILE_PREFIX = 'post4planet-demo-file:';

const fail = (msg: string, code = '22023'): never => { throw new BackendError(msg, code); };
const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);

export class LocalBackend implements Backend {
  readonly mode = 'demo' as const;
  private s!: LocalState;
  private persona: Persona = PERSONAS[0];
  private listeners = new Set<() => void>();

  static async open(): Promise<LocalBackend> {
    const b = new LocalBackend();
    b.s = (await get<LocalState>(STATE_KEY)) ?? seedState();
    const pid = await get<string>(PERSONA_KEY);
    b.persona = PERSONAS.find((p) => p.id === pid) ?? PERSONAS[0];
    await b.save();
    return b;
  }

  personas() { return PERSONAS; }
  currentPersona() { return this.persona; }
  async setPersona(id: string) {
    this.persona = PERSONAS.find((p) => p.id === id) ?? PERSONAS[0];
    await set(PERSONA_KEY, this.persona.id);
    this.emit();
  }
  async reset() {
    for (const k of await keys()) if (String(k).startsWith(FILE_PREFIX)) await del(k);
    this.s = seedState();
    await this.save();
    this.emit();
  }
  exportJson() { return JSON.stringify({ format: 'post4planet-demo', exportedAt: now(), state: this.s }, null, 1); }
  async importJson(text: string) {
    const data = JSON.parse(text);
    if (data?.format !== 'post4planet-demo' || !data.state?.organizations || !data.state?.units) fail('This file is not a Post4Planet demo export.');
    this.s = data.state;
    await this.save();
    this.emit();
  }
  seededAt() { return this.s.seededAt; }

  identity(): Identity {
    const scopePath = this.persona.scope ? this.unit(this.persona.scope)?.path ?? '' : '';
    return { userId: this.persona.id, orgId: ORG, roles: this.persona.roles, displayName: this.persona.name, email: null, scopeUnit: this.persona.scope, scopePath };
  }
  private get uid() { return this.persona.id; }
  private get roles(): Role[] { return this.persona.roles; }
  private get scope() { return this.identity().scopePath; }
  private unit(id: string | null | undefined): Unit | undefined { return id ? this.s.units.find((u) => u.id === id) : undefined; }
  private pathOf(id: string | null | undefined) { return this.unit(id)?.path ?? null; }
  private inS(path: string | null) { return inScope(this.scope, path); }
  private canAt(path: string | null, cap: string) { return can(this.roles, cap) && this.inS(path); }
  private require(cap: string) { if (!can(this.roles, cap)) fail(`permission denied: ${cap} required`, '42501'); }
  private requireAt(path: string | null, cap: string) {
    this.require(cap);
    if (!this.inS(path)) fail('outside your jurisdiction', '42501');
  }
  private officeOrFail(id: string) { return this.unit(id) ?? fail('office belongs to another organisation', '42501'); }
  private async save() { await set(STATE_KEY, this.s); }
  private emit() { this.listeners.forEach((f) => f()); }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private async commit() { await this.save(); this.emit(); }
  private audit(path: string | null, action: string, type: string, id: string, summary: string) {
    this.s.audit_log.unshift({ id: ++this.s.seq, org_id: ORG, unit_path: path, actor: this.uid, action, object_type: type, object_id: id, summary, at: now() });
  }

  async select<T extends TableName>(table: T): Promise<Tables[T][]> {
    const s = this.s;
    const byUnit = <R extends { unit_id: string | null }>(rows: R[]) => rows.filter((r) => this.inS(this.pathOf(r.unit_id)));
    let out: unknown[];
    switch (table) {
      case 'organizations': out = s.organizations; break;
      case 'indicators': out = s.indicators; break;
      case 'memberships': out = s.memberships.filter((m) => m.user_id === this.uid || this.inS(m.scope_path ?? '')); break;
      case 'units': out = s.units.filter((u) => this.inS(u.path) || isAncestor(this.scope, u.path)); break;
      case 'service_floors': out = byUnit(s.service_floors); break;
      case 'service_reports': out = byUnit(s.service_reports); break;
      case 'disruptions': out = byUnit(s.disruptions); break;
      case 'indicator_values': out = byUnit(s.indicator_values); break;
      case 'vehicles': out = byUnit(s.vehicles); break;
      case 'fuel_logs': out = byUnit(s.fuel_logs); break;
      case 'interventions': out = byUnit(s.interventions); break;
      case 'projects': out = byUnit(s.projects); break;
      case 'scenarios': out = s.scenarios.filter((x) => this.inS(this.pathOf(x.scope_unit))); break;
      case 'budgets': out = s.budgets.filter((b) => { const p = this.pathOf(b.scope_unit)!; return this.inS(p) || isAncestor(this.scope, p); }); break;
      case 'plans': out = s.plans.filter((p) => this.inS(p.scope_path)); break;
      case 'budget_reservations': out = s.budget_reservations.filter((r) => { const p = s.plans.find((x) => x.id === r.plan_id); return !!p && this.inS(p.scope_path); }); break;
      case 'evidence': {
        const checker = can(this.roles, 'evidence.confirm') || can(this.roles, 'evidence.verify');
        out = s.evidence.filter((e) => e.submitted_by === this.uid || (checker && this.inS(this.pathOf(e.unit_id) ?? this.scope)));
        break;
      }
      case 'audit_log': out = can(this.roles, 'audit.read') ? s.audit_log.filter((a) => this.inS(a.unit_path ?? '')) : []; break;
      default: out = [];
    }
    return structuredClone(out) as Tables[T][];
  }

  async insert<T extends keyof Inserts>(table: T, row: Inserts[T]): Promise<void> {
    const s = this.s;
    const r = row as Record<string, any>;
    const exists = (arr: { id: string }[]) => !!r.id && arr.some((x) => x.id === r.id);
    switch (table) {
      case 'service_reports': {
        if (exists(s.service_reports)) return; // idempotent retry
        const u = this.officeOrFail(r.unit_id);
        this.requireAt(u.path, 'service.report');
        if (new Date(r.week_start + 'T00:00:00Z').getUTCDay() !== 1) fail('a weekly report starts on a Monday');
        if (r.week_start > today()) fail('a report cannot be for a future week');
        const range = (v: unknown, lo: number, hi: number, label: string) => { if (v !== null && v !== undefined && (Number(v) < lo || Number(v) > hi)) fail(`${label} must be between ${lo} and ${hi}`); };
        range(r.available_hours, 0, 168, 'service hours'); range(r.on_time_pct, 0, 100, 'on-time %'); range(r.counter_days, 0, 7, 'counter days');
        if (s.service_reports.some((x) => x.unit_id === r.unit_id && x.week_start === r.week_start && x.status !== 'rejected')) fail('This office already has a report for that week.', '23505');
        s.service_reports.unshift({ id: r.id, org_id: ORG, unit_id: r.unit_id, week_start: r.week_start, available_hours: r.available_hours ?? null, on_time_pct: r.on_time_pct ?? null,
          counter_days: r.counter_days ?? null, accessible: r.accessible ?? null, note: r.note ?? '', status: 'submitted', submitted_by: this.uid, verified_by: null, created_at: now() });
        break;
      }
      case 'disruptions': {
        if (exists(s.disruptions)) return;
        const u = this.officeOrFail(r.unit_id);
        this.requireAt(u.path, 'disruption.report');
        if (r.photo_id && !s.evidence.some((e) => e.id === r.photo_id)) fail('photo has not synced yet', '23503');
        if (Date.parse(r.started_at) > Date.now() + 3600e3) fail('a disruption cannot start in the future');
        s.disruptions.unshift({ id: r.id, org_id: ORG, unit_id: r.unit_id, kind: r.kind, severity: r.severity, started_at: r.started_at, ended_at: null, description: r.description ?? '',
          status: 'reported', photo_id: r.photo_id ?? null, reported_by: this.uid, resolved_by: null, resolution_note: '', verified_by: null, created_at: now() });
        break;
      }
      case 'evidence': {
        this.require('evidence.upload');
        if (exists(s.evidence)) return;
        const parts = String(r.storage_path).split('/');
        if (parts.length !== 3 || parts[0] !== ORG || parts[1] !== r.id || !/^[A-Za-z0-9._-]{1,100}$/.test(parts[2])) fail('storage path must be <org>/<evidence id>/<file name>');
        if (r.unit_id) { const u = this.officeOrFail(r.unit_id); if (!this.inS(u.path)) fail('outside your jurisdiction', '42501'); }
        if (s.evidence.some((e) => e.sha256 === r.sha256)) fail('This exact file has already been uploaded (duplicate).', '23505');
        if (s.evidence.length >= s.organizations[0].evidence_quota) fail('evidence quota for this workspace is used up', '54000');
        if (r.bytes > 5242880) fail('Files must be 5 MB or smaller.');
        s.evidence.unshift({ id: r.id, org_id: ORG, unit_id: r.unit_id ?? null, kind: r.kind, storage_path: r.storage_path, sha256: r.sha256, bytes: r.bytes, mime: r.mime,
          status: 'uploaded', ocr: r.ocr ?? {}, fields: {}, note: '', submitted_by: this.uid, confirmed_by: null, verified_by: null, created_at: now() });
        break;
      }
      case 'indicator_values': {
        if (exists(s.indicator_values)) return;
        const u = this.officeOrFail(r.unit_id);
        this.requireAt(u.path, 'indicator.submit');
        const ind = s.indicators.find((i) => i.code === r.indicator) ?? fail('unknown indicator');
        if (!ind.applies_to.includes(u.kind)) fail(`indicator ${ind.code} does not apply to a ${u.kind.replace('_', ' ')}`);
        if (!/^FY\d{4}-\d{2}$/.test(r.period)) fail('period must look like FY2025-26');
        if ((r.quality === 'unavailable') !== (r.value === null)) fail('An unavailable value has no number; a measured or estimated value needs one.');
        if (r.value !== null && r.value < 0) fail('Values cannot be negative.');
        if (ind.kind === 'percent' && r.value > 100) fail('a percentage cannot exceed 100');
        if (ind.kind === 'boolean' && r.value !== null && ![0, 1].includes(r.value)) fail('use 1 for yes and 0 for no');
        if (r.evidence_id && !s.evidence.some((e) => e.id === r.evidence_id)) fail('evidence has not synced yet', '23503');
        if (s.indicator_values.some((x) => x.unit_id === r.unit_id && x.indicator === r.indicator && x.period === r.period && x.status !== 'rejected')) fail('There is already a value for this office, indicator and period.', '23505');
        s.indicator_values.push({ id: r.id, org_id: ORG, unit_id: r.unit_id, indicator: r.indicator, period: r.period, value: r.value, quality: r.quality, evidence_id: r.evidence_id ?? null,
          note: r.note ?? '', status: 'submitted', submitted_by: this.uid, verified_by: null, created_at: now() });
        break;
      }
      case 'fuel_logs': {
        if (exists(s.fuel_logs)) return;
        const v = s.vehicles.find((x) => x.id === r.vehicle_id) ?? fail('vehicle belongs to another organisation', '42501');
        this.require('fuel.log');
        if (!this.inS(this.pathOf(v.unit_id))) fail('outside your jurisdiction', '42501');
        if (v.fuel === 'electric') fail('electric vehicles are logged as electricity, not fuel');
        if (r.filled_on > today()) fail('a fill cannot be in the future');
        if (!(r.litres > 0 && r.litres <= 400)) fail('litres must be between 0 and 400');
        if (r.evidence_id && !s.evidence.some((e) => e.id === r.evidence_id)) fail('receipt photo has not synced yet', '23503');
        const earlier = s.fuel_logs.filter((x) => x.vehicle_id === v.id && x.filled_on <= r.filled_on);
        const prev = earlier.length ? Math.max(...earlier.map((x) => x.odometer_km)) : null;
        if (prev !== null && r.odometer_km <= prev) fail(`odometer reading must be higher than the previous fill (${prev} km)`);
        let distance: number | null = null, kmpl: number | null = null, flagged = false, reason = '';
        if (prev !== null) {
          distance = Math.round((r.odometer_km - prev) * 10) / 10;
          kmpl = Math.round((distance / r.litres) * 100) / 100;
          const hist = s.fuel_logs.filter((x) => x.vehicle_id === v.id && x.km_per_litre !== null).map((x) => x.km_per_litre!).sort((a, b) => a - b);
          if (hist.length) {
            const med = hist.length % 2 ? hist[(hist.length - 1) / 2] : (hist[hist.length / 2 - 1] + hist[hist.length / 2]) / 2;
            if (kmpl < med * 0.6 || kmpl > med * 1.6) { flagged = true; reason = `${kmpl} km/l against this vehicle's usual ${med.toFixed(1)} km/l`; }
          }
        }
        s.fuel_logs.push({ id: r.id, org_id: ORG, vehicle_id: v.id, unit_id: v.unit_id, filled_on: r.filled_on, litres: r.litres, cost_inr: r.cost_inr ?? null, odometer_km: r.odometer_km,
          distance_km: distance, km_per_litre: kmpl, flagged, flag_reason: reason, evidence_id: r.evidence_id ?? null, submitted_by: this.uid, created_at: now() });
        break;
      }
      case 'vehicles': {
        const u = this.officeOrFail(r.unit_id);
        this.requireAt(u.path, 'fleet.manage');
        if (s.vehicles.some((x) => x.label === r.label)) fail('A vehicle with that label already exists.', '23505');
        s.vehicles.push({ id: crypto.randomUUID(), org_id: ORG, unit_id: r.unit_id, label: r.label, kind: r.kind, fuel: r.fuel, active: true });
        break;
      }
      case 'service_floors': {
        const u = this.officeOrFail(r.unit_id);
        this.requireAt(u.path, 'service.manage');
        if (s.service_floors.some((x) => x.unit_id === r.unit_id && x.metric === r.metric)) fail('This office already has a floor for that metric.', '23505');
        s.service_floors.push({ id: crypto.randomUUID(), org_id: ORG, unit_id: r.unit_id, metric: r.metric, baseline: r.baseline, floor: r.floor, protected: true, source: r.source ?? '' });
        break;
      }
      case 'interventions': {
        const u = this.officeOrFail(r.unit_id);
        this.requireAt(u.path, 'plan.create');
        if (r.capital < 0 || r.annual_benefit < 0 || r.annual_om < 0) fail('Amounts cannot be negative.');
        if (r.downside_factor < 0 || r.downside_factor > 1) fail('The downside factor must be between 0 and 1.');
        for (const k of Object.keys(r.service_effects ?? {})) if (!['available_hours', 'on_time_pct', 'accessible', 'counter_days'].includes(k)) fail(`unknown service metric ${k}`);
        s.interventions.push({ ...(r as any), id: r.id ?? crypto.randomUUID(), org_id: ORG, created_by: this.uid });
        break;
      }
      case 'scenarios': {
        const u = this.unit(r.scope_unit) ?? fail('unit belongs to another organisation', '42501');
        this.requireAt(u.path, 'plan.create');
        s.scenarios.push({ ...(r as any), id: r.id ?? crypto.randomUUID(), org_id: ORG, created_by: this.uid });
        break;
      }
      case 'budgets': {
        const u = this.unit(r.scope_unit) ?? fail('unit belongs to another organisation', '42501');
        this.requireAt(u.path, 'budget.manage');
        s.budgets.push({ ...(r as any), id: r.id ?? crypto.randomUUID(), org_id: ORG });
        break;
      }
    }
    await this.commit();
  }

  async update(table: UpdatableTable, id: string, patch: Record<string, unknown>) {
    const s = this.s;
    const find = <R extends { id: string }>(arr: R[]) => arr.find((x) => x.id === id) ?? fail('not found', 'P0002');
    switch (table) {
      case 'budgets': {
        const b = find(s.budgets);
        this.requireAt(this.pathOf(b.scope_unit), 'budget.manage');
        if ('scope_unit' in patch && patch.scope_unit !== b.scope_unit) fail('a budget cannot move to another workspace or jurisdiction', '42501');
        const reserved = s.budget_reservations.filter((x) => x.budget_id === id).reduce((a, x) => a + x.amount, 0);
        if (patch.amount !== undefined && Number(patch.amount) < reserved) fail(`budget cannot be reduced below the ${reserved} already reserved`);
        Object.assign(b, patch);
        break;
      }
      case 'interventions': { const x = find(s.interventions); this.requireAt(this.pathOf(x.unit_id), 'plan.create'); Object.assign(x, patch); break; }
      case 'scenarios': { const x = find(s.scenarios); this.requireAt(this.pathOf(x.scope_unit), 'plan.create'); Object.assign(x, patch); break; }
      case 'service_floors': { const x = find(s.service_floors); this.requireAt(this.pathOf(x.unit_id), 'service.manage'); Object.assign(x, patch); break; }
      case 'vehicles': { const x = find(s.vehicles); this.requireAt(this.pathOf(x.unit_id), 'fleet.manage'); Object.assign(x, patch); break; }
      case 'units': {
        const x = find(s.units);
        this.requireAt(x.path, 'unit.manage');
        const { parent_id: _p, path: _q, code: _c, org_id: _o, ...rest } = patch;
        Object.assign(x, rest);
        break;
      }
    }
    await this.commit();
  }

  async storeFile(path: string, file: Blob) { await set(FILE_PREFIX + path, file); }
  async fileUrl(ev: Evidence) {
    const blob = await get<Blob>(FILE_PREFIX + ev.storage_path);
    return blob ? URL.createObjectURL(blob) : null;
  }

  async rpc<N extends RpcName>(name: N, args: Rpcs[N]): Promise<unknown> {
    const s = this.s;
    const a = args as Record<string, any>;
    let result: unknown = null;
    switch (name) {
      case 'resolve_disruption': {
        const d = s.disruptions.find((x) => x.id === a.p_disruption) ?? fail('disruption not found', 'P0002');
        const p = this.pathOf(d.unit_id);
        this.requireAt(p, 'disruption.resolve');
        if (!['reported', 'reopened'].includes(d.status)) fail(`disruption is ${d.status}`);
        if ((a.p_note ?? '').trim().length < 10) fail('describe how service was restored (at least 10 characters)');
        const ended = a.p_ended_at ?? now();
        if (Date.parse(ended) < Date.parse(d.started_at)) fail('service cannot be restored before the disruption started');
        Object.assign(d, { status: 'resolved', resolved_by: this.uid, resolution_note: a.p_note, ended_at: ended });
        this.audit(p, 'disruption.resolve', 'disruption', d.id, a.p_note.slice(0, 300));
        break;
      }
      case 'verify_disruption': {
        const d = s.disruptions.find((x) => x.id === a.p_disruption) ?? fail('disruption not found', 'P0002');
        const p = this.pathOf(d.unit_id);
        this.requireAt(p, 'disruption.verify');
        if (d.status !== 'resolved') fail('only resolved disruptions can be verified');
        if ([d.resolved_by, d.reported_by].includes(this.uid)) fail('verification must be independent of the reporter and the resolver', '42501');
        if (a.p_accept) Object.assign(d, { status: 'verified', verified_by: this.uid });
        else Object.assign(d, { status: 'reopened', resolved_by: null, ended_at: null });
        this.audit(p, a.p_accept ? 'disruption.verify' : 'disruption.reopen', 'disruption', d.id, a.p_note ?? '');
        break;
      }
      case 'verify_service_report': {
        const r = s.service_reports.find((x) => x.id === a.p_report) ?? fail('report not found', 'P0002');
        const p = this.pathOf(r.unit_id);
        this.requireAt(p, 'service.verify');
        if (r.status !== 'submitted') fail(`report is already ${r.status}`);
        if (r.submitted_by === this.uid) fail('you cannot verify your own report', '42501');
        Object.assign(r, { status: a.p_accept ? 'verified' : 'rejected', verified_by: this.uid });
        this.audit(p, a.p_accept ? 'service.verify' : 'service.reject', 'service_report', r.id, a.p_note ?? '');
        break;
      }
      case 'confirm_evidence': {
        const e = s.evidence.find((x) => x.id === a.p_evidence) ?? fail('evidence not found', 'P0002');
        const unitId = a.p_unit ?? e.unit_id;
        if (a.p_unit) this.officeOrFail(a.p_unit);
        const p = this.pathOf(unitId);
        if (unitId) this.requireAt(p, 'evidence.confirm'); else this.require('evidence.confirm');
        if (!['uploaded', 'confirmed'].includes(e.status)) fail(`evidence is ${e.status}`);
        if (typeof a.p_fields !== 'object' || a.p_fields === null || Array.isArray(a.p_fields)) fail('fields must be a small JSON object');
        Object.assign(e, { fields: a.p_fields, status: 'confirmed', confirmed_by: this.uid, unit_id: unitId ?? null });
        this.audit(p, 'evidence.confirm', 'evidence', e.id, 'Fields confirmed by a person');
        break;
      }
      case 'verify_evidence': {
        const e = s.evidence.find((x) => x.id === a.p_evidence) ?? fail('evidence not found', 'P0002');
        const p = this.pathOf(e.unit_id);
        if (e.unit_id) this.requireAt(p, 'evidence.verify'); else this.require('evidence.verify');
        if (e.status !== 'confirmed') fail('only confirmed evidence can be verified');
        if ([e.submitted_by, e.confirmed_by].includes(this.uid)) fail('verification must be independent of the submitter and the confirmer', '42501');
        Object.assign(e, { status: a.p_accept ? 'verified' : 'rejected', verified_by: this.uid, note: (a.p_note ?? '').slice(0, 1000) });
        this.audit(p, a.p_accept ? 'evidence.verify' : 'evidence.reject', 'evidence', e.id, a.p_note ?? '');
        break;
      }
      case 'verify_indicator_value': {
        const v = s.indicator_values.find((x) => x.id === a.p_value) ?? fail('value not found', 'P0002');
        const p = this.pathOf(v.unit_id);
        this.requireAt(p, 'indicator.verify');
        if (v.status !== 'submitted') fail(`value is already ${v.status}`);
        if (v.submitted_by === this.uid) fail('you cannot verify a value you submitted', '42501');
        if (a.p_accept && v.quality !== 'unavailable' && v.evidence_id && s.evidence.find((e) => e.id === v.evidence_id)?.status !== 'verified') fail('verify the supporting evidence first');
        Object.assign(v, { status: a.p_accept ? 'verified' : 'rejected', verified_by: this.uid });
        this.audit(p, a.p_accept ? 'indicator.verify' : 'indicator.reject', 'indicator_value', v.id, a.p_note ?? '');
        break;
      }
      case 'planning_snapshot': {
        const sc = s.scenarios.find((x) => x.id === a.p_scenario) ?? fail('scenario not found', 'P0002');
        this.requireAt(this.pathOf(sc.scope_unit), 'plan.create');
        result = await this.snapshot(a.p_scenario);
        break;
      }
      case 'submit_plan': {
        const sc = s.scenarios.find((x) => x.id === a.p_scenario) ?? fail('scenario not found', 'P0002');
        const path = this.pathOf(sc.scope_unit)!;
        this.requireAt(path, 'plan.create');
        if (!['optimal', 'feasible', 'enumerated'].includes(a.p_solver_status)) fail('unknown solver status');
        const snap = await this.snapshot(a.p_scenario);
        if (snap.hash !== a.p_inputs_hash) fail('the interventions, floors or scenario changed after you solved; solve again', '40001');
        const ev = evaluate(snap.inputs, a.p_selected);
        if (!ev.feasible) fail(`plan rejected by server check: ${ev.failures.join('; ')}`, '23514');
        if (Math.abs(ev.npv - a.p_claimed_npv) > 1) fail(`claimed NPV ${a.p_claimed_npv} does not match the check's ${ev.npv}`, '23514');
        const id = crypto.randomUUID();
        const optimality = a.p_solver_status === 'optimal' ? 'claimed optimal by the browser solver; not re-proved by the check'
          : a.p_solver_status === 'enumerated' ? 'best of all feasible portfolios enumerated in the browser; not re-proved by the check' : 'feasible; optimality not claimed';
        s.plans.unshift({ id, org_id: ORG, scenario_id: sc.id, scope_path: path, inputs_hash: snap.hash, selected: a.p_selected, solver: String(a.p_solver).slice(0, 60), solver_status: a.p_solver_status,
          capital: ev.capital, staff_hours: ev.staff, npv: ev.npv, npv_downside: ev.npv_downside, checks: { ...ev, optimality }, inputs: snap.inputs,
          status: 'submitted', submitted_by: this.uid, decided_by: null, decision_note: '', budget_id: null, created_at: now() });
        this.audit(path, 'plan.submit', 'plan', id, 'Plan submitted for approval');
        result = id;
        break;
      }
      case 'decide_plan': {
        const p = s.plans.find((x) => x.id === a.p_plan) ?? fail('plan not found', 'P0002');
        this.requireAt(p.scope_path, 'plan.approve');
        if (p.status !== 'submitted') fail(`plan is already ${p.status}`);
        if (p.submitted_by === this.uid) fail('the author of a plan cannot decide on it', '42501');
        if ((a.p_note ?? '').trim().length < 5) fail('record the reason for the decision');
        if (!a.p_approve) {
          Object.assign(p, { status: 'rejected', decided_by: this.uid, decision_note: a.p_note });
          this.audit(p.scope_path, 'plan.reject', 'plan', p.id, a.p_note);
          break;
        }
        const snap = await this.snapshot(p.scenario_id);
        if (snap.hash !== p.inputs_hash) fail('inputs changed since submission; the plan is stale', '40001');
        const b = s.budgets.find((x) => x.id === a.p_budget) ?? fail('budget not found in this workspace', 'P0002');
        const bPath = this.pathOf(b.scope_unit)!;
        if (!p.scope_path.startsWith(bPath)) fail("this budget does not cover the plan's jurisdiction", '42501');
        const reserved = s.budget_reservations.filter((x) => x.budget_id === b.id).reduce((t, x) => t + x.amount, 0);
        if (b.amount - reserved < p.capital) fail(`budget has ${b.amount - reserved} available; the plan needs ${p.capital}`, '23514');
        s.budget_reservations.push({ id: crypto.randomUUID(), org_id: ORG, budget_id: b.id, plan_id: p.id, amount: p.capital });
        Object.assign(p, { status: 'approved', decided_by: this.uid, decision_note: a.p_note, budget_id: b.id });
        for (const iid of p.selected) {
          const i = s.interventions.find((x) => x.id === iid)!;
          s.projects.push({ id: crypto.randomUUID(), org_id: ORG, plan_id: p.id, intervention_id: i.id, unit_id: i.unit_id, title: i.title, category: i.category, budget_amount: i.capital,
            projected: { annual_benefit: i.annual_benefit, kwh: i.kwh_year, litres: i.litres_year, basis: 'projection at approval' },
            status: 'planned', owner: null, start_on: null, due_on: null, completion_note: '', completed_by: null, verified_by: null, verification_note: '' });
        }
        this.audit(p.scope_path, 'plan.approve', 'plan', p.id, a.p_note);
        break;
      }
      case 'update_project': {
        const k = s.projects.find((x) => x.id === a.p_project) ?? fail('project not found', 'P0002');
        this.requireAt(this.pathOf(k.unit_id), 'project.manage');
        if (!['planned', 'in_progress'].includes(a.p_status)) fail('use complete_project / verify_project for that status');
        if (['completed', 'verified'].includes(k.status)) fail(`project is ${k.status}`);
        if (a.p_start && a.p_due && a.p_due < a.p_start) fail('The due date must be after the start date.');
        if (a.p_owner && !s.memberships.some((m) => m.user_id === a.p_owner && m.active)) fail('owner must be a member');
        Object.assign(k, { status: a.p_status, start_on: a.p_start, due_on: a.p_due, owner: a.p_owner ?? k.owner });
        break;
      }
      case 'complete_project': {
        const k = s.projects.find((x) => x.id === a.p_project) ?? fail('project not found', 'P0002');
        const p = this.pathOf(k.unit_id);
        if (!(this.canAt(p, 'project.complete') || this.canAt(p, 'project.manage') || k.owner === this.uid)) fail('permission denied: project.complete required', '42501');
        if (!['in_progress', 'returned'].includes(k.status)) fail('only projects in progress can be completed');
        if ((a.p_note ?? '').trim().length < 10) fail('describe the completed work');
        Object.assign(k, { status: 'completed', completed_by: this.uid, completion_note: a.p_note });
        this.audit(p, 'project.complete', 'project', k.id, a.p_note);
        break;
      }
      case 'verify_project': {
        const k = s.projects.find((x) => x.id === a.p_project) ?? fail('project not found', 'P0002');
        const p = this.pathOf(k.unit_id);
        this.requireAt(p, 'project.verify');
        if (k.status !== 'completed') fail('only completed projects can be verified');
        if ([k.completed_by, k.owner].includes(this.uid)) fail('verification must be independent of the owner and completer', '42501');
        Object.assign(k, { status: a.p_accept ? 'verified' : 'returned', verified_by: this.uid, verification_note: a.p_note ?? '' });
        this.audit(p, a.p_accept ? 'project.verify' : 'project.return', 'project', k.id, a.p_note ?? '');
        break;
      }
      default:
        fail(`${name} is available only in a cloud workspace`, '0A000');
    }
    await this.commit();
    return result;
  }

  private async snapshot(scenarioId: string) {
    const sc = this.s.scenarios.find((x) => x.id === scenarioId) ?? fail('scenario not found', 'P0002');
    const inputs = buildInputs(sc, this.s.units, this.s.interventions, this.s.service_floors);
    return { inputs, hash: await sha256Hex(JSON.stringify(inputs)) };
  }
}
