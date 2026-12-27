-- Post4Planet cloud edition: service-constrained investment planning.
-- A scenario belongs to a jurisdiction (usually a division). Its snapshot holds the
-- ready interventions and protected service floors of the offices inside it. The
-- browser solves; the database re-checks the same inputs, every constraint and the
-- NPV before a plan can be approved. Optimality is recorded as the solver's claim.

create table public.interventions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  code text not null default '' check (char_length(code) <= 20),
  title text not null check (char_length(title) between 3 and 200),
  category text not null default 'energy' check (category in ('energy', 'fleet', 'access', 'continuity', 'water', 'waste', 'maintenance', 'service_change', 'other')),
  exclusive_group text not null default '' check (char_length(exclusive_group) <= 60),
  capital numeric(14,2) not null check (capital >= 0 and capital <= 1e11),
  staff_hours int not null default 0 check (staff_hours between 0 and 100000),
  kwh_year numeric(14,2) not null default 0,
  litres_year numeric(14,2) not null default 0,
  annual_benefit numeric(14,2) not null default 0 check (annual_benefit >= 0),
  annual_om numeric(14,2) not null default 0 check (annual_om >= 0),
  downside_factor numeric(5,3) not null default 1 check (downside_factor between 0 and 1),
  service_effects jsonb not null default '{}'::jsonb,
  evidence_status text not null default 'estimated' check (evidence_status in ('estimated', 'quoted', 'measured', 'verified')),
  status text not null default 'draft' check (status in ('draft', 'ready', 'retired')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  check (jsonb_typeof(service_effects) = 'object')
);

create or replace function app.intervention_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not exists (select 1 from public.units where id = new.unit_id and org_id = new.org_id) then
    raise exception 'office belongs to another organisation' using errcode = '42501';
  end if;
  for k in select jsonb_object_keys(new.service_effects) loop
    if k not in ('available_hours', 'on_time_pct', 'accessible', 'counter_days') then raise exception 'unknown service metric %', k using errcode = '22023'; end if;
    if jsonb_typeof(new.service_effects -> k) <> 'number' then raise exception 'service effects must be numbers' using errcode = '22023'; end if;
  end loop;
  if tg_op = 'INSERT' then new.created_by := auth.uid(); end if;
  return new;
end $$;
create trigger interventions_guard before insert or update on public.interventions for each row execute function app.intervention_guard();

create table public.scenarios (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  scope_unit uuid not null references public.units(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 160),
  budget numeric(14,2) check (budget is null or budget >= 0),
  staff_hours int check (staff_hours is null or staff_hours >= 0),
  max_projects int check (max_projects is null or max_projects between 1 and 200),
  discount_rate numeric(6,4) not null default 0.08 check (discount_rate between 0 and 0.5),
  years int not null default 8 check (years between 1 and 60),
  benefit_factor numeric(5,3) not null default 1 check (benefit_factor between 0 and 5),
  include_service_rules boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  scope_unit uuid not null references public.units(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 160),
  fiscal_year text not null check (fiscal_year ~ '^[0-9]{4}-[0-9]{2}$'),
  amount numeric(14,2) not null check (amount >= 0),
  created_at timestamptz not null default now()
);

create or replace function app.scoped_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.units where id = new.scope_unit and org_id = new.org_id) then
    raise exception 'unit belongs to another organisation' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.org_id <> old.org_id then raise exception 'cannot move workspace' using errcode = '42501'; end if;
  return new;
end $$;
create trigger scenarios_guard before insert or update on public.scenarios for each row execute function app.scoped_guard();

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  scenario_id uuid not null references public.scenarios(id) on delete cascade,
  scope_path text not null,
  inputs jsonb not null,
  inputs_hash text not null,
  selected uuid[] not null,
  solver text not null check (char_length(solver) <= 60),
  solver_status text not null check (solver_status in ('optimal', 'feasible', 'enumerated')),
  capital numeric(14,2) not null,
  staff_hours int not null,
  npv numeric(16,2) not null,
  npv_downside numeric(16,2) not null,
  checks jsonb not null,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  submitted_by uuid not null references auth.users(id),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text not null default '',
  budget_id uuid references public.budgets(id),
  created_at timestamptz not null default now()
);

create table public.budget_reservations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  budget_id uuid not null references public.budgets(id) on delete restrict,
  plan_id uuid not null unique references public.plans(id) on delete restrict,
  amount numeric(14,2) not null check (amount >= 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create or replace function app.budget_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_reserved numeric;
begin
  perform app.scoped_guard_check(new.org_id, new.scope_unit);
  select coalesce(sum(amount), 0) into v_reserved from public.budget_reservations where budget_id = new.id;
  if new.amount < v_reserved then raise exception 'budget cannot be reduced below the % already reserved', v_reserved using errcode = '22023'; end if;
  if tg_op = 'UPDATE' and (new.org_id <> old.org_id or new.scope_unit <> old.scope_unit) then
    raise exception 'a budget cannot move to another workspace or jurisdiction' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function app.scoped_guard_check(p_org uuid, p_unit uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.units where id = p_unit and org_id = p_org) then
    raise exception 'unit belongs to another organisation' using errcode = '42501';
  end if;
end $$;
create trigger budgets_guard before insert or update on public.budgets for each row execute function app.budget_guard();

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  plan_id uuid references public.plans(id) on delete set null,
  intervention_id uuid references public.interventions(id) on delete set null,
  unit_id uuid not null references public.units(id) on delete cascade,
  title text not null,
  category text not null default 'other',
  budget_amount numeric(14,2) not null default 0,
  projected jsonb not null default '{}'::jsonb,
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'completed', 'verified', 'returned')),
  owner uuid references auth.users(id),
  start_on date,
  due_on date,
  completion_note text not null default '',
  completed_by uuid references auth.users(id),
  verified_by uuid references auth.users(id),
  verification_note text not null default '',
  created_at timestamptz not null default now(),
  check (due_on is null or start_on is null or due_on >= start_on)
);

-- ---------------------------------------------------------------------------
-- Snapshot: options are ready interventions at offices inside the scenario's
-- jurisdiction; rules are those offices' protected service floors. An option's
-- service effect on a metric applies to the floor of the same office and metric.
-- ---------------------------------------------------------------------------
create or replace function app.snapshot(p_scenario uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with s as (select sc.*, u.path as scope_path from public.scenarios sc join public.units u on u.id = sc.scope_unit where sc.id = p_scenario),
  opts as (
    select i.* from public.interventions i join public.units u on u.id = i.unit_id, s
     where i.org_id = s.org_id and i.status = 'ready' and left(u.path, char_length(s.scope_path)) = s.scope_path),
  rules as (
    select f.*, u.code as unit_code from public.service_floors f join public.units u on u.id = f.unit_id, s
     where f.org_id = s.org_id and f.protected and s.include_service_rules and left(u.path, char_length(s.scope_path)) = s.scope_path)
  select jsonb_build_object(
    'scenario', jsonb_build_object('id', s.id, 'budget', s.budget, 'staff_hours', s.staff_hours, 'max_projects', s.max_projects,
                                   'rate', s.discount_rate, 'years', s.years, 'benefit_factor', s.benefit_factor,
                                   'include_service_rules', s.include_service_rules),
    'options', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'title', o.title, 'capital', o.capital, 'annual_benefit', o.annual_benefit, 'annual_om', o.annual_om,
        'downside_factor', o.downside_factor, 'staff', o.staff_hours, 'group', o.exclusive_group, 'mandatory', false,
        'depends_on', '[]'::jsonb, 'kwh', o.kwh_year, 'litres', o.litres_year, 'unit', o.unit_id,
        'service', coalesce((select jsonb_object_agg(r.id::text, (o.service_effects ->> r.metric)::numeric)
                               from rules r where r.unit_id = o.unit_id and o.service_effects ? r.metric), '{}'::jsonb)) order by o.id)
      from opts o), '[]'::jsonb),
    'rules', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.unit_code || ' ' || replace(r.metric, '_', ' '),
                                                           'baseline', r.baseline, 'floor', r.floor, 'unit', r.metric) order by r.id)
      from rules r), '[]'::jsonb))
  from s
$$;

create or replace function public.planning_snapshot(p_scenario uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.scenarios; v jsonb;
begin
  select * into s from public.scenarios where id = p_scenario;
  if not found then raise exception 'scenario not found' using errcode = 'P0002'; end if;
  perform app.require_at(s.org_id, app.unit_path_of(s.scope_unit), 'plan.create');
  v := app.snapshot(p_scenario);
  return jsonb_build_object('inputs', v, 'hash', encode(sha256(convert_to(v::text, 'UTF8')), 'hex'));
end $$;

-- Exact server-side evaluation (mirrors the browser planner and research/study.py).
create or replace function app.evaluate(p_inputs jsonb, p_selected uuid[]) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  sc jsonb := p_inputs -> 'scenario';
  r numeric := (sc ->> 'rate')::numeric;
  n int := (sc ->> 'years')::int;
  bf numeric := (sc ->> 'benefit_factor')::numeric;
  af numeric; o jsonb; rule jsonb;
  v_cap numeric := 0; v_staff int := 0; v_base numeric := 0; v_down numeric := 0;
  v_ids uuid[] := '{}'; v_groups text[] := '{}'; v_fail text[] := '{}';
  achieved numeric; required numeric; v_service jsonb := '{}'::jsonb;
begin
  af := case when r = 0 then n else (1 - power(1 + r, -n)) / r end;
  if (select count(*) from unnest(p_selected)) <> (select count(distinct x) from unnest(p_selected) x) then v_fail := v_fail || 'duplicate intervention in selection'::text; end if;
  for o in select value from jsonb_array_elements(p_inputs -> 'options') loop
    if (o ->> 'id')::uuid = any (p_selected) then
      v_ids := v_ids || (o ->> 'id')::uuid;
      v_cap := v_cap + (o ->> 'capital')::numeric;
      v_staff := v_staff + (o ->> 'staff')::int;
      v_base := v_base + (o ->> 'annual_benefit')::numeric * bf - (o ->> 'annual_om')::numeric;
      v_down := v_down + (o ->> 'annual_benefit')::numeric * bf * (o ->> 'downside_factor')::numeric - (o ->> 'annual_om')::numeric;
      if (o ->> 'group') <> '' then
        if (o ->> 'group') = any (v_groups) then v_fail := v_fail || ('two alternatives from group ' || (o ->> 'group')); end if;
        v_groups := v_groups || (o ->> 'group');
      end if;
    end if;
  end loop;
  if cardinality(v_ids) <> cardinality(p_selected) then v_fail := v_fail || 'selection contains interventions that are not ready in this jurisdiction'::text; end if;
  if (sc ->> 'budget') is not null and v_cap > (sc ->> 'budget')::numeric then v_fail := v_fail || 'capital exceeds budget'::text; end if;
  if (sc ->> 'staff_hours') is not null and v_staff > (sc ->> 'staff_hours')::int then v_fail := v_fail || 'staff hours exceed capacity'::text; end if;
  if (sc ->> 'max_projects') is not null and cardinality(v_ids) > (sc ->> 'max_projects')::int then v_fail := v_fail || 'too many interventions'::text; end if;
  for rule in select value from jsonb_array_elements(p_inputs -> 'rules') loop
    achieved := (rule ->> 'baseline')::numeric + coalesce((
      select sum(coalesce((op -> 'service' ->> (rule ->> 'id'))::numeric, 0))
        from jsonb_array_elements(p_inputs -> 'options') op where (op ->> 'id')::uuid = any (p_selected)), 0);
    required := greatest((rule ->> 'floor')::numeric, (rule ->> 'baseline')::numeric);
    v_service := v_service || jsonb_build_object(rule ->> 'id', jsonb_build_object('achieved', achieved, 'required', required, 'pass', achieved >= required));
    if achieved < required then v_fail := v_fail || ('protected service "' || (rule ->> 'name') || '" falls below its floor'); end if;
  end loop;
  return jsonb_build_object('capital', v_cap, 'staff', v_staff, 'npv', round(af * v_base - v_cap, 2), 'npv_downside', round(af * v_down - v_cap, 2),
                            'service', v_service, 'failures', to_jsonb(v_fail), 'feasible', cardinality(v_fail) = 0);
end $$;

create or replace function public.submit_plan(p_scenario uuid, p_selected uuid[], p_inputs_hash text, p_solver text, p_solver_status text, p_claimed_npv numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.scenarios; v_path text; v_inputs jsonb; v_hash text; v_eval jsonb; v_id uuid;
begin
  select * into s from public.scenarios where id = p_scenario;
  if not found then raise exception 'scenario not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(s.scope_unit);
  perform app.require_at(s.org_id, v_path, 'plan.create');
  if (select count(*) from public.plans where submitted_by = auth.uid() and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'plan submission rate limit reached' using errcode = '54000';
  end if;
  v_inputs := app.snapshot(p_scenario);
  v_hash := encode(sha256(convert_to(v_inputs::text, 'UTF8')), 'hex');
  if v_hash <> p_inputs_hash then raise exception 'the interventions, floors or scenario changed after you solved; solve again' using errcode = '40001'; end if;
  v_eval := app.evaluate(v_inputs, p_selected);
  if not (v_eval ->> 'feasible')::boolean then raise exception 'plan rejected by server check: %', v_eval -> 'failures' using errcode = '23514'; end if;
  if abs((v_eval ->> 'npv')::numeric - p_claimed_npv) > 1 then
    raise exception 'claimed NPV % does not match the server''s %', p_claimed_npv, v_eval ->> 'npv' using errcode = '23514';
  end if;
  insert into public.plans(org_id, scenario_id, scope_path, inputs, inputs_hash, selected, solver, solver_status, capital, staff_hours, npv, npv_downside, checks, submitted_by)
  values (s.org_id, p_scenario, v_path, v_inputs, v_hash, p_selected, left(p_solver, 60), p_solver_status, (v_eval ->> 'capital')::numeric,
          (v_eval ->> 'staff')::int, (v_eval ->> 'npv')::numeric, (v_eval ->> 'npv_downside')::numeric,
          v_eval || jsonb_build_object('optimality', case p_solver_status when 'optimal' then 'claimed optimal by the browser solver; not re-proved by the server'
                                                                         when 'enumerated' then 'best of all feasible portfolios enumerated in the browser; not re-proved by the server'
                                                                         else 'feasible; optimality not claimed' end), auth.uid())
  returning id into v_id;
  perform app.audit(s.org_id, v_path, 'plan.submit', 'plan', v_id::text, 'Plan submitted for approval', jsonb_build_object('npv', v_eval -> 'npv', 'capital', v_eval -> 'capital'));
  return v_id;
end $$;

create or replace function public.decide_plan(p_plan uuid, p_approve boolean, p_budget uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.plans; b public.budgets; v_reserved numeric; v_hash text; o jsonb;
begin
  select * into p from public.plans where id = p_plan for update;
  if not found then raise exception 'plan not found' using errcode = 'P0002'; end if;
  perform app.require_at(p.org_id, p.scope_path, 'plan.approve');
  if p.status <> 'submitted' then raise exception 'plan is already %', p.status using errcode = '22023'; end if;
  if p.submitted_by = auth.uid() then raise exception 'the author of a plan cannot decide on it' using errcode = '42501'; end if;
  if char_length(coalesce(trim(p_note), '')) < 5 then raise exception 'record the reason for the decision' using errcode = '22023'; end if;
  if not p_approve then
    update public.plans set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_plan;
    perform app.audit(p.org_id, p.scope_path, 'plan.reject', 'plan', p_plan::text, left(p_note, 300));
    return;
  end if;
  v_hash := encode(sha256(convert_to(app.snapshot(p.scenario_id)::text, 'UTF8')), 'hex');
  if v_hash <> p.inputs_hash then raise exception 'inputs changed since submission; the plan is stale' using errcode = '40001'; end if;
  select * into b from public.budgets where id = p_budget and org_id = p.org_id for update;
  if not found then raise exception 'budget not found in this workspace' using errcode = 'P0002'; end if;
  -- The budget must cover the plan's jurisdiction (same unit or an ancestor of it).
  if left(p.scope_path, char_length(app.unit_path_of(b.scope_unit))) <> app.unit_path_of(b.scope_unit) then
    raise exception 'this budget does not cover the plan''s jurisdiction' using errcode = '42501';
  end if;
  select coalesce(sum(amount), 0) into v_reserved from public.budget_reservations where budget_id = b.id;
  if b.amount - v_reserved < p.capital then raise exception 'budget has % available; the plan needs %', b.amount - v_reserved, p.capital using errcode = '23514'; end if;
  insert into public.budget_reservations(org_id, budget_id, plan_id, amount, created_by) values (p.org_id, b.id, p.id, p.capital, auth.uid());
  update public.plans set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = p_note, budget_id = b.id where id = p_plan;
  for o in select value from jsonb_array_elements(p.inputs -> 'options') where (value ->> 'id')::uuid = any (p.selected) loop
    insert into public.projects(org_id, plan_id, intervention_id, unit_id, title, category, budget_amount, projected)
    select p.org_id, p.id, i.id, i.unit_id, i.title, i.category, (o ->> 'capital')::numeric,
           jsonb_build_object('annual_benefit', o -> 'annual_benefit', 'kwh', o -> 'kwh', 'litres', o -> 'litres', 'basis', 'projection at approval')
      from public.interventions i where i.id = (o ->> 'id')::uuid;
  end loop;
  perform app.audit(p.org_id, p.scope_path, 'plan.approve', 'plan', p_plan::text, left(p_note, 300), jsonb_build_object('reserved', p.capital, 'budget', b.id));
end $$;

create or replace function public.update_project(p_project uuid, p_status text, p_start date, p_due date, p_owner uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare k public.projects;
begin
  select * into k from public.projects where id = p_project for update;
  if not found then raise exception 'project not found' using errcode = 'P0002'; end if;
  perform app.require_at(k.org_id, app.unit_path_of(k.unit_id), 'project.manage');
  if p_status not in ('planned', 'in_progress') then raise exception 'use complete_project / verify_project for that status' using errcode = '22023'; end if;
  if k.status in ('completed', 'verified') then raise exception 'project is %', k.status using errcode = '22023'; end if;
  if p_owner is not null and not exists (select 1 from public.memberships where org_id = k.org_id and user_id = p_owner and active) then
    raise exception 'owner must be a member' using errcode = '22023';
  end if;
  update public.projects set status = p_status, start_on = p_start, due_on = p_due, owner = coalesce(p_owner, owner) where id = p_project;
end $$;

create or replace function public.complete_project(p_project uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare k public.projects; v_path text;
begin
  select * into k from public.projects where id = p_project for update;
  if not found then raise exception 'project not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(k.unit_id);
  if not ((app.can_at(k.org_id, v_path, 'project.complete') or app.can_at(k.org_id, v_path, 'project.manage')) or k.owner = auth.uid()) then
    raise exception 'permission denied: project.complete required' using errcode = '42501';
  end if;
  if k.status not in ('in_progress', 'returned') then raise exception 'only projects in progress can be completed' using errcode = '22023'; end if;
  if char_length(coalesce(trim(p_note), '')) < 10 then raise exception 'describe the completed work' using errcode = '22023'; end if;
  update public.projects set status = 'completed', completed_by = auth.uid(), completion_note = p_note where id = p_project;
  perform app.audit(k.org_id, v_path, 'project.complete', 'project', p_project::text, left(p_note, 300));
end $$;

create or replace function public.verify_project(p_project uuid, p_accept boolean, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare k public.projects; v_path text;
begin
  select * into k from public.projects where id = p_project for update;
  if not found then raise exception 'project not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(k.unit_id);
  perform app.require_at(k.org_id, v_path, 'project.verify');
  if k.status <> 'completed' then raise exception 'only completed projects can be verified' using errcode = '22023'; end if;
  if auth.uid() in (k.completed_by, k.owner) then raise exception 'verification must be independent of the owner and completer' using errcode = '42501'; end if;
  update public.projects set status = case when p_accept then 'verified' else 'returned' end, verified_by = auth.uid(), verification_note = left(coalesce(p_note, ''), 1000) where id = p_project;
  perform app.audit(k.org_id, v_path, case when p_accept then 'project.verify' else 'project.return' end, 'project', p_project::text, left(coalesce(p_note, ''), 300));
end $$;

alter table public.interventions enable row level security;
alter table public.scenarios enable row level security;
alter table public.budgets enable row level security;
alter table public.plans enable row level security;
alter table public.budget_reservations enable row level security;
alter table public.projects enable row level security;

revoke all on public.interventions, public.scenarios, public.budgets, public.plans, public.budget_reservations, public.projects from anon, authenticated;
grant select, insert, update on public.interventions, public.scenarios, public.budgets to authenticated;
grant select on public.plans, public.budget_reservations, public.projects to authenticated;

create policy interventions_read on public.interventions for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));
create policy interventions_insert on public.interventions for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(unit_id), 'plan.create'));
create policy interventions_update on public.interventions for update to authenticated
  using (app.can_at(org_id, app.unit_path_of(unit_id), 'plan.create')) with check (app.can_at(org_id, app.unit_path_of(unit_id), 'plan.create'));
create policy scenarios_read on public.scenarios for select to authenticated using (app.in_scope(org_id, app.unit_path_of(scope_unit)));
create policy scenarios_insert on public.scenarios for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(scope_unit), 'plan.create') and created_by = auth.uid());
create policy scenarios_update on public.scenarios for update to authenticated
  using (app.can_at(org_id, app.unit_path_of(scope_unit), 'plan.create')) with check (app.can_at(org_id, app.unit_path_of(scope_unit), 'plan.create'));
-- Budgets are visible to people whose jurisdiction includes, or lies inside, the budget's unit.
create policy budgets_read on public.budgets for select to authenticated using (
  app.in_scope(org_id, app.unit_path_of(scope_unit)) or app.is_ancestor(org_id, app.unit_path_of(scope_unit)));
create policy budgets_insert on public.budgets for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(scope_unit), 'budget.manage'));
create policy budgets_update on public.budgets for update to authenticated
  using (app.can_at(org_id, app.unit_path_of(scope_unit), 'budget.manage')) with check (app.can_at(org_id, app.unit_path_of(scope_unit), 'budget.manage'));
create policy plans_read on public.plans for select to authenticated using (app.in_scope(org_id, scope_path));
create policy reservations_read on public.budget_reservations for select to authenticated using (
  exists (select 1 from public.plans p where p.id = plan_id and app.in_scope(p.org_id, p.scope_path)));
create policy projects_read on public.projects for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));

revoke execute on all functions in schema public from public, anon;
revoke execute on all functions in schema app from public, anon;
grant execute on function public.planning_snapshot(uuid), public.submit_plan(uuid, uuid[], text, text, text, numeric),
  public.decide_plan(uuid, boolean, uuid, text), public.update_project(uuid, text, date, date, uuid),
  public.complete_project(uuid, text), public.verify_project(uuid, boolean, text) to authenticated;
