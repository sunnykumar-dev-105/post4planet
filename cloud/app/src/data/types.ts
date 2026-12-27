// Row shapes as returned by the database (snake_case, as in the migrations).

export type Role = 'admin' | 'circle_head' | 'division_manager' | 'postmaster' | 'field_staff' | 'fleet_manager' | 'finance' | 'verifier' | 'analyst';

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Network administrator', circle_head: 'Circle / region head', division_manager: 'Division manager', postmaster: 'Postmaster',
  field_staff: 'Field staff', fleet_manager: 'Fleet manager', finance: 'Finance officer', verifier: 'Independent verifier', analyst: 'Analyst',
};

/** Mirrors app.role_capabilities in 20261228000100_core.sql. */
export const CAPABILITIES: Record<Role, string[]> = {
  admin: ['org.manage', 'member.manage', 'unit.manage', 'service.manage', 'disruption.assign', 'evidence.upload', 'evidence.confirm', 'indicator.submit', 'plan.create', 'plan.approve', 'budget.manage', 'project.manage', 'fleet.manage', 'audit.read', 'research.run'],
  circle_head: ['unit.manage', 'service.manage', 'disruption.assign', 'plan.approve', 'audit.read', 'research.run'],
  division_manager: ['unit.manage', 'service.manage', 'disruption.assign', 'disruption.resolve', 'evidence.upload', 'evidence.confirm', 'indicator.submit', 'plan.create', 'project.manage', 'fleet.manage', 'research.run'],
  postmaster: ['service.report', 'disruption.report', 'disruption.resolve', 'evidence.upload', 'evidence.confirm', 'indicator.submit', 'fuel.log', 'project.complete'],
  field_staff: ['service.report', 'disruption.report', 'evidence.upload', 'fuel.log'],
  fleet_manager: ['fleet.manage', 'fuel.log', 'evidence.upload', 'evidence.confirm'],
  finance: ['plan.approve', 'budget.manage', 'audit.read'],
  verifier: ['evidence.verify', 'indicator.verify', 'service.verify', 'disruption.verify', 'project.verify', 'audit.read'],
  analyst: ['plan.create', 'research.run'],
};

export interface Organization { id: string; name: string; kind: string; is_demo: boolean; evidence_quota: number }
export interface Membership { org_id: string; user_id: string; roles: Role[]; scope_unit: string | null; scope_path: string | null; display_name: string; active: boolean }

export type UnitKind = 'circle' | 'region' | 'division' | 'head_office' | 'sub_office' | 'branch_office' | 'sorting_hub' | 'mail_office';
export const OFFICE_KINDS: UnitKind[] = ['head_office', 'sub_office', 'branch_office', 'sorting_hub', 'mail_office'];
export const KIND_LABEL: Record<UnitKind, string> = {
  circle: 'Circle', region: 'Region', division: 'Division', head_office: 'Head office', sub_office: 'Sub office',
  branch_office: 'Branch office', sorting_hub: 'Sorting hub', mail_office: 'Mail office',
};
export interface Unit {
  id: string; org_id: string; parent_id: string | null; kind: UnitKind; name: string; code: string; path: string; rural: boolean;
  rented: boolean | null; accessible: boolean | null; weekly_hours: number | null; staff_count: number | null;
  electricity_inr_per_kwh: number | null; diesel_inr_per_litre: number | null; x: number | null; y: number | null;
  attrs: Record<string, unknown>; active: boolean;
}

export type Metric = 'available_hours' | 'on_time_pct' | 'accessible' | 'counter_days';
export const METRIC_LABEL: Record<Metric, string> = { available_hours: 'Power / service hours per day', on_time_pct: 'On-time dispatch %', accessible: 'Step-free access', counter_days: 'Counter days per week' };
export interface ServiceFloor { id: string; org_id: string; unit_id: string; metric: Metric; baseline: number; floor: number; protected: boolean; source: string }
export interface ServiceReport {
  id: string; org_id: string; unit_id: string; week_start: string; available_hours: number | null; on_time_pct: number | null; counter_days: number | null;
  accessible: boolean | null; note: string; status: 'submitted' | 'verified' | 'rejected'; submitted_by: string; verified_by: string | null; created_at: string;
}

export type DisruptionKind = 'power' | 'flood' | 'heat' | 'staff' | 'connectivity' | 'vehicle' | 'building' | 'other';
export interface Disruption {
  id: string; org_id: string; unit_id: string; kind: DisruptionKind; severity: 'minor' | 'partial' | 'closed'; started_at: string; ended_at: string | null;
  description: string; status: 'reported' | 'resolved' | 'verified' | 'reopened'; photo_id: string | null; reported_by: string; resolved_by: string | null;
  resolution_note: string; verified_by: string | null; created_at: string;
}

export interface Evidence {
  id: string; org_id: string; unit_id: string | null; kind: 'bill' | 'photo' | 'meter' | 'fuel_receipt' | 'document' | 'certificate';
  storage_path: string; sha256: string; bytes: number; mime: string; status: 'uploaded' | 'confirmed' | 'verified' | 'rejected';
  ocr: Record<string, unknown>; fields: Record<string, unknown>; note: string; submitted_by: string; confirmed_by: string | null; verified_by: string | null; created_at: string;
}

export interface Indicator { code: string; principle: string; name: string; unit: string; kind: 'numeric' | 'percent' | 'boolean'; applies_to: UnitKind[]; level: 'office' | 'division' }
export interface IndicatorValue {
  id: string; org_id: string; unit_id: string; indicator: string; period: string; value: number | null; quality: 'measured' | 'estimated' | 'unavailable';
  evidence_id: string | null; note: string; status: 'submitted' | 'verified' | 'rejected'; submitted_by: string; verified_by: string | null; created_at: string;
}

export interface Vehicle { id: string; org_id: string; unit_id: string; label: string; kind: 'two_wheeler' | 'van' | 'truck' | 'electric_van' | 'other'; fuel: 'diesel' | 'petrol' | 'cng' | 'electric'; active: boolean }
export interface FuelLog {
  id: string; org_id: string; vehicle_id: string; unit_id: string; filled_on: string; litres: number; cost_inr: number | null; odometer_km: number;
  distance_km: number | null; km_per_litre: number | null; flagged: boolean; flag_reason: string; evidence_id: string | null; submitted_by: string; created_at: string;
}

export interface Intervention {
  id: string; org_id: string; unit_id: string; code: string; title: string; category: string; exclusive_group: string; capital: number; staff_hours: number;
  kwh_year: number; litres_year: number; annual_benefit: number; annual_om: number; downside_factor: number; service_effects: Partial<Record<Metric, number>>;
  evidence_status: 'estimated' | 'quoted' | 'measured' | 'verified'; status: 'draft' | 'ready' | 'retired'; created_by: string;
}
export interface Scenario {
  id: string; org_id: string; scope_unit: string; name: string; budget: number | null; staff_hours: number | null; max_projects: number | null;
  discount_rate: number; years: number; benefit_factor: number; include_service_rules: boolean; created_by: string;
}
export interface Budget { id: string; org_id: string; scope_unit: string; name: string; fiscal_year: string; amount: number }
export interface Reservation { id: string; org_id: string; budget_id: string; plan_id: string; amount: number }
export interface Plan {
  id: string; org_id: string; scenario_id: string; scope_path: string; inputs_hash: string; selected: string[]; solver: string;
  solver_status: 'optimal' | 'feasible' | 'enumerated'; capital: number; staff_hours: number; npv: number; npv_downside: number;
  checks: Record<string, unknown>; status: 'submitted' | 'approved' | 'rejected'; submitted_by: string; decided_by: string | null; decision_note: string;
  budget_id: string | null; created_at: string;
}
export type ProjectStatus = 'planned' | 'in_progress' | 'completed' | 'verified' | 'returned';
export interface Project {
  id: string; org_id: string; plan_id: string | null; intervention_id: string | null; unit_id: string; title: string; category: string; budget_amount: number;
  projected: Record<string, unknown>; status: ProjectStatus; owner: string | null; start_on: string | null; due_on: string | null;
  completion_note: string; completed_by: string | null; verified_by: string | null; verification_note: string;
}
export interface AuditRow { id: number; org_id: string; unit_path: string | null; actor: string | null; action: string; object_type: string; object_id: string; summary: string; at: string }

export interface Tables {
  organizations: Organization; memberships: Membership; units: Unit; service_floors: ServiceFloor; service_reports: ServiceReport;
  disruptions: Disruption; evidence: Evidence; indicators: Indicator; indicator_values: IndicatorValue; vehicles: Vehicle; fuel_logs: FuelLog;
  interventions: Intervention; scenarios: Scenario; budgets: Budget; budget_reservations: Reservation; plans: Plan; projects: Project; audit_log: AuditRow;
}
export type TableName = keyof Tables;

export interface Inserts {
  service_reports: { id: string; org_id: string; unit_id: string; week_start: string; available_hours?: number | null; on_time_pct?: number | null; counter_days?: number | null; accessible?: boolean | null; note?: string };
  disruptions: { id: string; org_id: string; unit_id: string; kind: DisruptionKind; severity: Disruption['severity']; started_at: string; description?: string; photo_id?: string | null };
  evidence: { id: string; org_id: string; unit_id?: string | null; kind: Evidence['kind']; storage_path: string; sha256: string; bytes: number; mime: string; ocr?: Record<string, unknown> };
  indicator_values: { id: string; org_id: string; unit_id: string; indicator: string; period: string; value: number | null; quality: IndicatorValue['quality']; evidence_id?: string | null; note?: string };
  fuel_logs: { id: string; org_id: string; vehicle_id: string; filled_on: string; litres: number; cost_inr?: number | null; odometer_km: number; evidence_id?: string | null };
  vehicles: { org_id: string; unit_id: string; label: string; kind: Vehicle['kind']; fuel: Vehicle['fuel'] };
  service_floors: { org_id: string; unit_id: string; metric: Metric; baseline: number; floor: number; source?: string };
  interventions: Omit<Intervention, 'id' | 'created_by'> & { id?: string };
  scenarios: Omit<Scenario, 'id' | 'created_by'> & { id?: string };
  budgets: Omit<Budget, 'id'> & { id?: string };
}
export type UpdatableTable = 'interventions' | 'scenarios' | 'budgets' | 'service_floors' | 'units' | 'vehicles';

export interface Rpcs {
  resolve_disruption: { p_disruption: string; p_note: string; p_ended_at?: string | null };
  verify_disruption: { p_disruption: string; p_accept: boolean; p_note?: string };
  verify_service_report: { p_report: string; p_accept: boolean; p_note?: string };
  confirm_evidence: { p_evidence: string; p_fields: Record<string, unknown>; p_unit?: string | null };
  verify_evidence: { p_evidence: string; p_accept: boolean; p_note?: string };
  verify_indicator_value: { p_value: string; p_accept: boolean; p_note?: string };
  planning_snapshot: { p_scenario: string };
  submit_plan: { p_scenario: string; p_selected: string[]; p_inputs_hash: string; p_solver: string; p_solver_status: Plan['solver_status']; p_claimed_npv: number };
  decide_plan: { p_plan: string; p_approve: boolean; p_budget: string | null; p_note: string };
  update_project: { p_project: string; p_status: 'planned' | 'in_progress'; p_start: string | null; p_due: string | null; p_owner?: string | null };
  complete_project: { p_project: string; p_note: string };
  verify_project: { p_project: string; p_accept: boolean; p_note: string };
  create_organization: { p_name: string; p_kind?: string; p_display_name?: string };
  create_invitation: { p_org: string; p_email: string; p_roles: Role[]; p_scope?: string | null };
  accept_invitation: { p_token: string; p_display_name?: string };
  set_member_roles: { p_org: string; p_user: string; p_roles: Role[]; p_scope?: string | null; p_active?: boolean };
}
export type RpcName = keyof Rpcs;

export interface Identity { userId: string; orgId: string; roles: Role[]; displayName: string; email: string | null; scopeUnit: string | null; scopePath: string }

export function can(roles: Role[], cap: string) {
  return roles.some((r) => CAPABILITIES[r].includes(cap));
}
/** Mirrors app.in_scope: '' scope covers the whole network. */
export const inScope = (scopePath: string, unitPath: string | null | undefined) => scopePath === '' || (!!unitPath && unitPath.startsWith(scopePath));
/** Mirrors app.is_ancestor: units above the caller's scope (names only, for navigation). */
export const isAncestor = (scopePath: string, unitPath: string) => scopePath !== '' && scopePath.startsWith(unitPath);
