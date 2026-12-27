-- Post4Planet cloud edition: service continuity, disruptions, evidence,
-- BRSR-adapted indicators, fleet and fuel. Everything that belongs to an office
-- is scoped by that office's position in the hierarchy (see app.in_scope).
-- Missing is not zero: a metric that was not measured is NULL, never 0.

-- ---------------------------------------------------------------------------
-- Service floors: the minimum service each office must keep. Plans may not push
-- an office below max(baseline, floor).
-- ---------------------------------------------------------------------------
create table public.service_floors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  metric text not null check (metric in ('available_hours', 'on_time_pct', 'accessible', 'counter_days')),
  baseline numeric(8,2) not null,
  floor numeric(8,2) not null,
  protected boolean not null default true,
  source text not null default '' check (char_length(source) <= 300),
  created_at timestamptz not null default now(),
  unique (unit_id, metric)
);

create or replace function app.unit_child_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.units u where u.id = new.unit_id and u.org_id = new.org_id) then
    raise exception 'office belongs to another organisation' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger service_floors_guard before insert or update on public.service_floors for each row execute function app.unit_child_guard();

-- ---------------------------------------------------------------------------
-- Weekly service reports from offices (often recorded offline in the field).
-- ---------------------------------------------------------------------------
create table public.service_reports (
  id uuid primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  available_hours numeric(6,1) check (available_hours is null or available_hours between 0 and 168),
  on_time_pct numeric(5,2) check (on_time_pct is null or on_time_pct between 0 and 100),
  counter_days int check (counter_days is null or counter_days between 0 and 7),
  accessible boolean,
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'submitted' check (status in ('submitted', 'verified', 'rejected')),
  submitted_by uuid not null default auth.uid() references auth.users(id),
  verified_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index service_reports_one_per_week on public.service_reports(unit_id, week_start) where status <> 'rejected';

create or replace function app.service_report_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_path text;
begin
  select path into v_path from public.units where id = new.unit_id and org_id = new.org_id;
  if v_path is null then raise exception 'office belongs to another organisation' using errcode = '42501'; end if;
  if new.week_start > current_date then raise exception 'a report cannot be for a future week' using errcode = '22023'; end if;
  new.submitted_by := auth.uid(); new.status := 'submitted'; new.verified_by := null; new.created_at := now();
  if (select count(*) from public.service_reports where submitted_by = auth.uid() and created_at > now() - interval '1 hour') >= 120 then
    raise exception 'rate limit: 120 service reports per hour' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger service_reports_guard before insert on public.service_reports for each row execute function app.service_report_guard();

-- ---------------------------------------------------------------------------
-- Disruptions: power, flooding, staff absence, connectivity, vehicle breakdown...
-- ---------------------------------------------------------------------------
create table public.disruptions (
  id uuid primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  kind text not null check (kind in ('power', 'flood', 'heat', 'staff', 'connectivity', 'vehicle', 'building', 'other')),
  severity text not null default 'partial' check (severity in ('minor', 'partial', 'closed')),
  started_at timestamptz not null,
  ended_at timestamptz,
  description text not null default '' check (char_length(description) <= 2000),
  status text not null default 'reported' check (status in ('reported', 'resolved', 'verified', 'reopened')),
  photo_id uuid,
  reported_by uuid not null default auth.uid() references auth.users(id),
  resolved_by uuid references auth.users(id),
  resolution_note text not null default '' check (char_length(resolution_note) <= 2000),
  verified_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);

-- ---------------------------------------------------------------------------
-- Evidence (private bucket "evidence", path <org>/<evidence id>/<file name>)
-- ---------------------------------------------------------------------------
create table public.evidence (
  id uuid primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_id uuid references public.units(id) on delete set null,
  kind text not null check (kind in ('bill', 'photo', 'meter', 'fuel_receipt', 'document', 'certificate')),
  storage_path text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes int not null check (bytes between 1 and 5242880),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  status text not null default 'uploaded' check (status in ('uploaded', 'confirmed', 'verified', 'rejected')),
  ocr jsonb not null default '{}'::jsonb,
  fields jsonb not null default '{}'::jsonb,
  note text not null default '' check (char_length(note) <= 1000),
  submitted_by uuid not null default auth.uid() references auth.users(id),
  confirmed_by uuid references auth.users(id),
  verified_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (org_id, sha256)
);
alter table public.disruptions add constraint disruptions_photo foreign key (photo_id) references public.evidence(id) on delete set null;

create or replace function app.evidence_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_path text;
begin
  new.submitted_by := auth.uid(); new.status := 'uploaded'; new.confirmed_by := null; new.verified_by := null;
  new.fields := '{}'::jsonb; new.created_at := now();
  if new.storage_path <> new.org_id::text || '/' || new.id::text || '/' || split_part(new.storage_path, '/', 3)
     or split_part(new.storage_path, '/', 3) !~ '^[A-Za-z0-9._-]{1,100}$' then
    raise exception 'storage path must be <org>/<evidence id>/<file name>' using errcode = '22023';
  end if;
  if new.unit_id is not null then
    select path into v_path from public.units where id = new.unit_id and org_id = new.org_id;
    if v_path is null then raise exception 'office belongs to another organisation' using errcode = '42501'; end if;
    if not app.in_scope(new.org_id, v_path) then raise exception 'outside your jurisdiction' using errcode = '42501'; end if;
  end if;
  if (select count(*) from public.evidence where org_id = new.org_id) >= (select evidence_quota from public.organizations where id = new.org_id) then
    raise exception 'evidence quota for this workspace is used up' using errcode = '54000';
  end if;
  if (select count(*) from public.evidence where submitted_by = auth.uid() and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'upload rate limit: 60 files per hour' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger evidence_guard before insert on public.evidence for each row execute function app.evidence_guard();

create or replace function app.disruption_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.units where id = new.unit_id and org_id = new.org_id) then
    raise exception 'office belongs to another organisation' using errcode = '42501';
  end if;
  if new.photo_id is not null and not exists (select 1 from public.evidence where id = new.photo_id and org_id = new.org_id) then
    raise exception 'photo has not synced yet' using errcode = '23503';
  end if;
  if new.started_at > now() + interval '1 hour' then raise exception 'a disruption cannot start in the future' using errcode = '22023'; end if;
  new.reported_by := auth.uid(); new.status := 'reported'; new.resolved_by := null; new.verified_by := null; new.resolution_note := ''; new.created_at := now();
  if (select count(*) from public.disruptions where reported_by = auth.uid() and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'rate limit: 30 disruption reports per hour' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger disruptions_guard before insert on public.disruptions for each row execute function app.disruption_guard();

-- ---------------------------------------------------------------------------
-- BRSR-adapted indicator registry (reference data, shared by all workspaces).
-- Adapted for a postal network; not the official BRSR format and not certified.
-- ---------------------------------------------------------------------------
create table public.indicators (
  code text primary key check (code ~ '^[A-Z0-9.-]{2,20}$'),
  principle text not null check (principle ~ '^P[1-9]$'),
  name text not null,
  unit text not null default '',
  kind text not null default 'numeric' check (kind in ('numeric', 'percent', 'boolean')),
  applies_to text[] not null,
  level text not null default 'office' check (level in ('office', 'division'))
);
insert into public.indicators values
  ('P6-E1', 'P6', 'Electricity consumed', 'kWh', 'numeric', '{head_office,sub_office,branch_office,sorting_hub,mail_office}', 'office'),
  ('P6-E2', 'P6', 'Electricity from renewable sources', 'kWh', 'numeric', '{head_office,sub_office,branch_office,sorting_hub,mail_office}', 'office'),
  ('P6-F1', 'P6', 'Diesel used in generators', 'litres', 'numeric', '{head_office,sub_office,branch_office,sorting_hub,mail_office}', 'office'),
  ('P6-F2', 'P6', 'Fuel used by mail vehicles', 'litres', 'numeric', '{head_office,sorting_hub,mail_office}', 'office'),
  ('P6-W1', 'P6', 'Water withdrawn', 'kL', 'numeric', '{head_office,sub_office,sorting_hub,mail_office}', 'office'),
  ('P6-WS1', 'P6', 'Paper and packaging waste sent for recycling', 'kg', 'numeric', '{head_office,sorting_hub,mail_office}', 'office'),
  ('P3-S1', 'P3', 'Staff in position', 'people', 'numeric', '{head_office,sub_office,branch_office,sorting_hub,mail_office}', 'office'),
  ('P3-S2', 'P3', 'Workplace safety incidents', 'count', 'numeric', '{head_office,sub_office,branch_office,sorting_hub,mail_office}', 'office'),
  ('P8-A1', 'P8', 'Step-free public access', '', 'boolean', '{head_office,sub_office,branch_office}', 'office'),
  ('P8-A2', 'P8', 'Counter hours available to the public', 'hours/week', 'numeric', '{head_office,sub_office,branch_office}', 'office'),
  ('P9-C1', 'P9', 'Public grievances received', 'count', 'numeric', '{head_office,sub_office,branch_office}', 'office'),
  ('P9-C2', 'P9', 'Grievances resolved within the service standard', '%', 'percent', '{head_office,sub_office,branch_office}', 'office');

create table public.indicator_values (
  id uuid primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  indicator text not null references public.indicators(code),
  period text not null check (period ~ '^FY[0-9]{4}-[0-9]{2}$'),
  value numeric(16,3),
  quality text not null default 'measured' check (quality in ('measured', 'estimated', 'unavailable')),
  evidence_id uuid references public.evidence(id) on delete set null,
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'submitted' check (status in ('submitted', 'verified', 'rejected')),
  submitted_by uuid not null default auth.uid() references auth.users(id),
  verified_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check ((quality = 'unavailable') = (value is null)),
  check (value is null or value >= 0)
);
create unique index indicator_values_one on public.indicator_values(unit_id, indicator, period) where status <> 'rejected';

create or replace function app.indicator_value_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_kind text; v_ind public.indicators;
begin
  select kind into v_kind from public.units where id = new.unit_id and org_id = new.org_id;
  if v_kind is null then raise exception 'office belongs to another organisation' using errcode = '42501'; end if;
  select * into v_ind from public.indicators where code = new.indicator;
  if not v_kind = any (v_ind.applies_to) then raise exception 'indicator % does not apply to a %', new.indicator, v_kind using errcode = '22023'; end if;
  if v_ind.kind = 'percent' and new.value > 100 then raise exception 'a percentage cannot exceed 100' using errcode = '22023'; end if;
  if v_ind.kind = 'boolean' and new.value not in (0, 1) then raise exception 'use 1 for yes and 0 for no' using errcode = '22023'; end if;
  if new.evidence_id is not null and not exists (select 1 from public.evidence where id = new.evidence_id and org_id = new.org_id) then
    raise exception 'evidence has not synced yet' using errcode = '23503';
  end if;
  new.submitted_by := auth.uid(); new.status := 'submitted'; new.verified_by := null; new.created_at := now();
  return new;
end $$;
create trigger indicator_values_guard before insert on public.indicator_values for each row execute function app.indicator_value_guard();

-- ---------------------------------------------------------------------------
-- Fleet and fuel. Fuel efficiency far from the vehicle's own history is flagged
-- for review (not rejected): the flag is a question, not an accusation.
-- ---------------------------------------------------------------------------
create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  label text not null check (char_length(label) between 2 and 60),
  kind text not null check (kind in ('two_wheeler', 'van', 'truck', 'electric_van', 'other')),
  fuel text not null check (fuel in ('diesel', 'petrol', 'cng', 'electric')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, label)
);
create trigger vehicles_guard before insert or update on public.vehicles for each row execute function app.unit_child_guard();

create table public.fuel_logs (
  id uuid primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  unit_id uuid references public.units(id) on delete cascade,
  filled_on date not null,
  litres numeric(8,2) not null check (litres > 0 and litres <= 400),
  cost_inr numeric(10,2) check (cost_inr is null or cost_inr >= 0),
  odometer_km numeric(10,1) not null check (odometer_km >= 0),
  distance_km numeric(10,1),
  km_per_litre numeric(8,2),
  flagged boolean not null default false,
  flag_reason text not null default '',
  evidence_id uuid references public.evidence(id) on delete set null,
  submitted_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (vehicle_id, odometer_km)
);

create or replace function app.fuel_log_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v public.vehicles; prev numeric; med numeric;
begin
  select * into v from public.vehicles where id = new.vehicle_id and org_id = new.org_id;
  if not found then raise exception 'vehicle belongs to another organisation' using errcode = '42501'; end if;
  if v.fuel = 'electric' then raise exception 'electric vehicles are logged as electricity, not fuel' using errcode = '22023'; end if;
  if new.filled_on > current_date then raise exception 'a fill cannot be in the future' using errcode = '22023'; end if;
  if new.evidence_id is not null and not exists (select 1 from public.evidence where id = new.evidence_id and org_id = new.org_id) then
    raise exception 'receipt photo has not synced yet' using errcode = '23503';
  end if;
  new.unit_id := v.unit_id; new.submitted_by := auth.uid(); new.created_at := now(); new.flagged := false; new.flag_reason := '';
  select max(odometer_km) into prev from public.fuel_logs where vehicle_id = new.vehicle_id and filled_on <= new.filled_on;
  if prev is not null and new.odometer_km <= prev then
    raise exception 'odometer reading must be higher than the previous fill (% km)', prev using errcode = '22023';
  end if;
  if prev is not null then
    new.distance_km := new.odometer_km - prev;
    new.km_per_litre := round(new.distance_km / new.litres, 2);
    select percentile_cont(0.5) within group (order by km_per_litre) into med from public.fuel_logs where vehicle_id = new.vehicle_id and km_per_litre is not null;
    if med is not null and (new.km_per_litre < med * 0.6 or new.km_per_litre > med * 1.6) then
      new.flagged := true;
      new.flag_reason := format('%s km/l against this vehicle''s usual %s km/l', new.km_per_litre, round(med, 1));
    end if;
  end if;
  if (select count(*) from public.fuel_logs where submitted_by = auth.uid() and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'rate limit: 60 fuel logs per hour' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger fuel_logs_guard before insert on public.fuel_logs for each row execute function app.fuel_log_guard();

-- ---------------------------------------------------------------------------
-- Workflow functions (segregation of duties)
-- ---------------------------------------------------------------------------
create or replace function public.resolve_disruption(p_disruption uuid, p_note text, p_ended_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.disruptions; v_path text;
begin
  select * into d from public.disruptions where id = p_disruption for update;
  if not found then raise exception 'disruption not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(d.unit_id);
  perform app.require_at(d.org_id, v_path, 'disruption.resolve');
  if d.status not in ('reported', 'reopened') then raise exception 'disruption is %', d.status using errcode = '22023'; end if;
  if char_length(coalesce(trim(p_note), '')) < 10 then raise exception 'describe how service was restored (at least 10 characters)' using errcode = '22023'; end if;
  if coalesce(p_ended_at, now()) < d.started_at then raise exception 'service cannot be restored before the disruption started' using errcode = '22023'; end if;
  update public.disruptions set status = 'resolved', resolved_by = auth.uid(), resolution_note = p_note, ended_at = coalesce(p_ended_at, now()) where id = p_disruption;
  perform app.audit(d.org_id, v_path, 'disruption.resolve', 'disruption', p_disruption::text, left(p_note, 300));
end $$;

create or replace function public.verify_disruption(p_disruption uuid, p_accept boolean, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare d public.disruptions; v_path text;
begin
  select * into d from public.disruptions where id = p_disruption for update;
  if not found then raise exception 'disruption not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(d.unit_id);
  perform app.require_at(d.org_id, v_path, 'disruption.verify');
  if d.status <> 'resolved' then raise exception 'only resolved disruptions can be verified' using errcode = '22023'; end if;
  if auth.uid() in (d.resolved_by, d.reported_by) then raise exception 'verification must be independent of the reporter and the resolver' using errcode = '42501'; end if;
  if p_accept then update public.disruptions set status = 'verified', verified_by = auth.uid() where id = p_disruption;
  else update public.disruptions set status = 'reopened', resolved_by = null, ended_at = null where id = p_disruption; end if;
  perform app.audit(d.org_id, v_path, case when p_accept then 'disruption.verify' else 'disruption.reopen' end, 'disruption', p_disruption::text, left(coalesce(p_note, ''), 300));
end $$;

create or replace function public.verify_service_report(p_report uuid, p_accept boolean, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare r public.service_reports; v_path text;
begin
  select * into r from public.service_reports where id = p_report for update;
  if not found then raise exception 'report not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(r.unit_id);
  perform app.require_at(r.org_id, v_path, 'service.verify');
  if r.status <> 'submitted' then raise exception 'report is already %', r.status using errcode = '22023'; end if;
  if r.submitted_by = auth.uid() then raise exception 'you cannot verify your own report' using errcode = '42501'; end if;
  update public.service_reports set status = case when p_accept then 'verified' else 'rejected' end, verified_by = auth.uid() where id = p_report;
  perform app.audit(r.org_id, v_path, case when p_accept then 'service.verify' else 'service.reject' end, 'service_report', p_report::text, left(coalesce(p_note, ''), 300));
end $$;

create or replace function public.confirm_evidence(p_evidence uuid, p_fields jsonb, p_unit uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.evidence; v_path text;
begin
  select * into e from public.evidence where id = p_evidence for update;
  if not found then raise exception 'evidence not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(coalesce(p_unit, e.unit_id));
  if coalesce(p_unit, e.unit_id) is null then perform app.require(e.org_id, 'evidence.confirm');
  else perform app.require_at(e.org_id, v_path, 'evidence.confirm'); end if;
  if p_unit is not null and not exists (select 1 from public.units where id = p_unit and org_id = e.org_id) then
    raise exception 'office belongs to another organisation' using errcode = '42501';
  end if;
  if e.status not in ('uploaded', 'confirmed') then raise exception 'evidence is %', e.status using errcode = '22023'; end if;
  if jsonb_typeof(p_fields) <> 'object' or pg_column_size(p_fields) > 8000 then raise exception 'fields must be a small JSON object' using errcode = '22023'; end if;
  update public.evidence set fields = p_fields, status = 'confirmed', confirmed_by = auth.uid(), unit_id = coalesce(p_unit, unit_id) where id = p_evidence;
  perform app.audit(e.org_id, v_path, 'evidence.confirm', 'evidence', p_evidence::text, 'Fields confirmed by a person', jsonb_build_object('fields', p_fields));
end $$;

create or replace function public.verify_evidence(p_evidence uuid, p_accept boolean, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare e public.evidence; v_path text;
begin
  select * into e from public.evidence where id = p_evidence for update;
  if not found then raise exception 'evidence not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(e.unit_id);
  if e.unit_id is null then perform app.require(e.org_id, 'evidence.verify'); else perform app.require_at(e.org_id, v_path, 'evidence.verify'); end if;
  if e.status <> 'confirmed' then raise exception 'only confirmed evidence can be verified' using errcode = '22023'; end if;
  if auth.uid() in (e.submitted_by, e.confirmed_by) then raise exception 'verification must be independent of the submitter and the confirmer' using errcode = '42501'; end if;
  update public.evidence set status = case when p_accept then 'verified' else 'rejected' end, verified_by = auth.uid(), note = left(p_note, 1000) where id = p_evidence;
  perform app.audit(e.org_id, v_path, case when p_accept then 'evidence.verify' else 'evidence.reject' end, 'evidence', p_evidence::text, left(p_note, 300));
end $$;

create or replace function public.verify_indicator_value(p_value uuid, p_accept boolean, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v public.indicator_values; v_path text;
begin
  select * into v from public.indicator_values where id = p_value for update;
  if not found then raise exception 'value not found' using errcode = 'P0002'; end if;
  v_path := app.unit_path_of(v.unit_id);
  perform app.require_at(v.org_id, v_path, 'indicator.verify');
  if v.status <> 'submitted' then raise exception 'value is already %', v.status using errcode = '22023'; end if;
  if v.submitted_by = auth.uid() then raise exception 'you cannot verify a value you submitted' using errcode = '42501'; end if;
  if p_accept and v.quality <> 'unavailable' and v.evidence_id is not null
     and (select status from public.evidence where id = v.evidence_id) <> 'verified' then
    raise exception 'verify the supporting evidence first' using errcode = '22023';
  end if;
  update public.indicator_values set status = case when p_accept then 'verified' else 'rejected' end, verified_by = auth.uid() where id = p_value;
  perform app.audit(v.org_id, v_path, case when p_accept then 'indicator.verify' else 'indicator.reject' end, 'indicator_value', p_value::text, left(coalesce(p_note, ''), 300));
end $$;

-- ---------------------------------------------------------------------------
-- Privileges and policies
-- ---------------------------------------------------------------------------
alter table public.service_floors enable row level security;
alter table public.service_reports enable row level security;
alter table public.disruptions enable row level security;
alter table public.evidence enable row level security;
alter table public.indicators enable row level security;
alter table public.indicator_values enable row level security;
alter table public.vehicles enable row level security;
alter table public.fuel_logs enable row level security;

revoke all on public.service_floors, public.service_reports, public.disruptions, public.evidence, public.indicators,
  public.indicator_values, public.vehicles, public.fuel_logs from anon, authenticated;
grant select, insert, update on public.service_floors, public.vehicles to authenticated;
grant select, insert on public.service_reports, public.disruptions, public.evidence, public.indicator_values, public.fuel_logs to authenticated;
grant select on public.indicators to authenticated;

create policy indicators_read on public.indicators for select to authenticated using (not app.is_anonymous());

create policy floors_read on public.service_floors for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));
create policy floors_insert on public.service_floors for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(unit_id), 'service.manage'));
create policy floors_update on public.service_floors for update to authenticated
  using (app.can_at(org_id, app.unit_path_of(unit_id), 'service.manage')) with check (app.can_at(org_id, app.unit_path_of(unit_id), 'service.manage'));

create policy reports_read on public.service_reports for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));
create policy reports_insert on public.service_reports for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(unit_id), 'service.report'));

create policy disruptions_read on public.disruptions for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));
create policy disruptions_insert on public.disruptions for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(unit_id), 'disruption.report'));

-- Evidence: your own uploads, or files for offices in your jurisdiction if you confirm or verify evidence.
create policy evidence_read on public.evidence for select to authenticated using (
  app.is_member(org_id) and (submitted_by = auth.uid()
    or ((app.can(org_id, 'evidence.confirm') or app.can(org_id, 'evidence.verify'))
        and app.in_scope(org_id, coalesce(app.unit_path_of(unit_id), app.my_scope(org_id))))));
create policy evidence_insert on public.evidence for insert to authenticated with check (app.can(org_id, 'evidence.upload'));

create policy values_read on public.indicator_values for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));
create policy values_insert on public.indicator_values for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(unit_id), 'indicator.submit'));

create policy vehicles_read on public.vehicles for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));
create policy vehicles_insert on public.vehicles for insert to authenticated with check (app.can_at(org_id, app.unit_path_of(unit_id), 'fleet.manage'));
create policy vehicles_update on public.vehicles for update to authenticated
  using (app.can_at(org_id, app.unit_path_of(unit_id), 'fleet.manage')) with check (app.can_at(org_id, app.unit_path_of(unit_id), 'fleet.manage'));

create policy fuel_read on public.fuel_logs for select to authenticated using (app.in_scope(org_id, app.unit_path_of(unit_id)));
create policy fuel_insert on public.fuel_logs for insert to authenticated with check (
  app.can(org_id, 'fuel.log') and exists (select 1 from public.vehicles v where v.id = vehicle_id and app.in_scope(v.org_id, app.unit_path_of(v.unit_id))));

-- Private evidence bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function app.storage_org(p_name text) returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when others then return null;
end $$;

create policy evidence_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'evidence' and app.can(app.storage_org(name), 'evidence.upload') and array_length(storage.foldername(name), 1) = 2);
create policy evidence_download on storage.objects for select to authenticated using (
  bucket_id = 'evidence' and exists (select 1 from public.evidence e where e.storage_path = storage.objects.name and e.org_id = app.storage_org(storage.objects.name)));

revoke execute on all functions in schema public from public, anon;
revoke execute on all functions in schema app from public, anon;
grant execute on function public.resolve_disruption(uuid, text, timestamptz), public.verify_disruption(uuid, boolean, text),
  public.verify_service_report(uuid, boolean, text), public.confirm_evidence(uuid, jsonb, uuid), public.verify_evidence(uuid, boolean, text),
  public.verify_indicator_value(uuid, boolean, text) to authenticated;
grant execute on function app.is_anonymous(), app.is_member(uuid), app.in_scope(uuid, text), app.is_ancestor(uuid, text), app.can(uuid, text),
  app.can_at(uuid, text, text), app.unit_path_of(uuid), app.require(uuid, text), app.require_at(uuid, text, text), app.my_scope(uuid),
  app.storage_org(text) to authenticated;
-- The previous migration's public functions are re-granted because the blanket revoke above covers them too.
grant execute on function public.create_organization(text, text, text), public.create_invitation(uuid, text, text[], uuid),
  public.accept_invitation(text, text), public.set_member_roles(uuid, uuid, text[], uuid, boolean) to authenticated;
