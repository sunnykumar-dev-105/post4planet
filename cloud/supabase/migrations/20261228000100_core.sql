-- Post4Planet cloud edition: tenancy, the postal network hierarchy, roles,
-- capabilities and jurisdiction scoping, audit, invitations.
--
-- Jurisdiction is the central rule. A membership may be scoped to one unit of the
-- hierarchy (circle, region, division or office); its holder sees and acts only on
-- that unit and the units below it, plus the names of the units above it (for
-- navigation). A membership without a scope covers the whole network.
-- Every table has RLS enabled; table privileges are granted explicitly; workflow
-- state changes go through SECURITY DEFINER functions with segregation of duties.

create schema if not exists app;
grant usage on schema app to authenticated;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 200),
  kind text not null default 'postal_network' check (kind in ('postal_network', 'courier', 'public_service', 'research')),
  is_demo boolean not null default false,
  evidence_quota int not null default 3000 check (evidence_quota between 0 and 20000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table app.roles (role text primary key, label text not null, description text not null);
insert into app.roles values
  ('admin', 'Network administrator', 'Runs the workspace: people, jurisdictions, hierarchy, budgets.'),
  ('circle_head', 'Circle or region head', 'Oversees a circle or region; approves investment plans in that jurisdiction.'),
  ('division_manager', 'Division manager', 'Owns a division: offices, service floors, disruptions, plans and projects.'),
  ('postmaster', 'Postmaster / office in-charge', 'Reports service and disruptions for an office; records evidence and fuel.'),
  ('field_staff', 'Field staff', 'Records service checks, disruptions, fuel and photos, often offline.'),
  ('fleet_manager', 'Fleet manager', 'Maintains vehicles and confirms fuel evidence.'),
  ('finance', 'Finance officer', 'Holds budgets and approves funded plans.'),
  ('verifier', 'Independent verifier', 'Verifies evidence, indicator values, service reports, disruptions and projects.'),
  ('analyst', 'Analyst / researcher', 'Builds scenarios and runs the research lab.');

create table app.role_capabilities (role text not null references app.roles(role), capability text not null, primary key (role, capability));
insert into app.role_capabilities (role, capability)
select r, c from (values
  ('admin', array['org.manage','member.manage','unit.manage','service.manage','disruption.assign','evidence.upload','evidence.confirm','indicator.submit','plan.create','plan.approve','budget.manage','project.manage','fleet.manage','audit.read','research.run']),
  ('circle_head', array['unit.manage','service.manage','disruption.assign','plan.approve','audit.read','research.run']),
  ('division_manager', array['unit.manage','service.manage','disruption.assign','disruption.resolve','evidence.upload','evidence.confirm','indicator.submit','plan.create','project.manage','fleet.manage','research.run']),
  ('postmaster', array['service.report','disruption.report','disruption.resolve','evidence.upload','evidence.confirm','indicator.submit','fuel.log','project.complete']),
  ('field_staff', array['service.report','disruption.report','evidence.upload','fuel.log']),
  ('fleet_manager', array['fleet.manage','fuel.log','evidence.upload','evidence.confirm']),
  ('finance', array['plan.approve','budget.manage','audit.read']),
  ('verifier', array['evidence.verify','indicator.verify','service.verify','disruption.verify','project.verify','audit.read']),
  ('analyst', array['plan.create','research.run'])
) as t(r, caps), unnest(caps) as c;

-- ---------------------------------------------------------------------------
-- Network hierarchy: circle > region > division > head / sub / branch office,
-- plus sorting hubs and mail offices. Coordinates are a fictional map frame
-- (0..1000 x 0..700), never real locations.
-- ---------------------------------------------------------------------------
create table public.units (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  parent_id uuid references public.units(id) on delete cascade,
  kind text not null check (kind in ('circle','region','division','head_office','sub_office','branch_office','sorting_hub','mail_office')),
  name text not null check (char_length(name) between 1 and 200),
  code text not null check (code ~ '^[A-Za-z0-9._-]{1,40}$'),
  path text not null default '',
  rural boolean not null default false,
  rented boolean,
  accessible boolean,
  weekly_hours numeric(6,1) check (weekly_hours is null or weekly_hours between 0 and 168),
  staff_count int check (staff_count is null or staff_count between 0 and 100000),
  electricity_inr_per_kwh numeric(8,2) check (electricity_inr_per_kwh is null or electricity_inr_per_kwh >= 0),
  diesel_inr_per_litre numeric(8,2) check (diesel_inr_per_litre is null or diesel_inr_per_litre >= 0),
  x numeric(7,1), y numeric(7,1),
  attrs jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);
create index units_org_path on public.units(org_id, path text_pattern_ops);

create or replace function app.unit_path() returns trigger language plpgsql security definer set search_path = '' as $$
declare parent_path text; parent_org uuid;
begin
  if new.parent_id is null then
    new.path := new.code || '/';
  else
    select u.path, u.org_id into parent_path, parent_org from public.units u where u.id = new.parent_id;
    if parent_org is distinct from new.org_id then raise exception 'parent unit belongs to another organisation' using errcode = '42501'; end if;
    if position(('/' || new.code || '/') in ('/' || parent_path)) > 0 then raise exception 'hierarchy cycle' using errcode = '22023'; end if;
    new.path := parent_path || new.code || '/';
  end if;
  return new;
end $$;
create trigger units_path before insert or update of parent_id, code on public.units for each row execute function app.unit_path();

create table public.memberships (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  roles text[] not null default '{field_staff}',
  scope_unit uuid references public.units(id) on delete restrict,
  scope_path text,
  display_name text not null default '' check (char_length(display_name) <= 120),
  active boolean not null default true,
  joined_at timestamptz not null default now(),
  primary key (org_id, user_id),
  check (cardinality(roles) between 1 and 4)
);
create index memberships_user on public.memberships(user_id) where active;

create or replace function app.membership_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.roles) r where r not in (select role from app.roles)) then
    raise exception 'unknown role in %', new.roles using errcode = '22023';
  end if;
  if new.scope_unit is null then
    new.scope_path := null;
  else
    select path into new.scope_path from public.units where id = new.scope_unit and org_id = new.org_id;
    if new.scope_path is null then raise exception 'scope unit belongs to another organisation' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
create trigger memberships_guard before insert or update on public.memberships for each row execute function app.membership_guard();

-- ---------------------------------------------------------------------------
-- Predicates for RLS (SECURITY DEFINER, empty search_path). Anonymous sessions
-- are never members of anything.
-- ---------------------------------------------------------------------------
create or replace function app.is_anonymous() returns boolean language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

create or replace function app.is_member(p_org uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select not app.is_anonymous() and exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = auth.uid() and m.active)
$$;

/** True when the caller's jurisdiction covers a unit path ('' = the whole network). */
create or replace function app.in_scope(p_org uuid, p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select not app.is_anonymous() and exists (
    select 1 from public.memberships m where m.org_id = p_org and m.user_id = auth.uid() and m.active
      and (m.scope_path is null or (p_path is not null and left(p_path, char_length(m.scope_path)) = m.scope_path)))
$$;

/** True for units above the caller's scope (visible by name for navigation only). */
create or replace function app.is_ancestor(p_org uuid, p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select not app.is_anonymous() and exists (
    select 1 from public.memberships m where m.org_id = p_org and m.user_id = auth.uid() and m.active
      and m.scope_path is not null and left(m.scope_path, char_length(p_path)) = p_path)
$$;

create or replace function app.can(p_org uuid, p_cap text) returns boolean language sql stable security definer set search_path = '' as $$
  select not app.is_anonymous() and exists (
    select 1 from public.memberships m join app.role_capabilities rc on rc.role = any (m.roles)
     where m.org_id = p_org and m.user_id = auth.uid() and m.active and rc.capability = p_cap)
$$;

/** Capability held AND the unit is inside the caller's jurisdiction. */
create or replace function app.can_at(p_org uuid, p_path text, p_cap text) returns boolean language sql stable security definer set search_path = '' as $$
  select app.can(p_org, p_cap) and app.in_scope(p_org, p_path)
$$;

create or replace function app.unit_path_of(p_unit uuid) returns text language sql stable security definer set search_path = '' as $$
  select path from public.units where id = p_unit
$$;

create or replace function app.require_at(p_org uuid, p_path text, p_cap text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '28000'; end if;
  if not app.can(p_org, p_cap) then raise exception 'permission denied: % required', p_cap using errcode = '42501'; end if;
  if not app.in_scope(p_org, p_path) then raise exception 'outside your jurisdiction' using errcode = '42501'; end if;
end $$;

create or replace function app.require(p_org uuid, p_cap text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '28000'; end if;
  if not app.can(p_org, p_cap) then raise exception 'permission denied: % required', p_cap using errcode = '42501'; end if;
end $$;

create or replace function app.my_scope(p_org uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce(scope_path, '') from public.memberships where org_id = p_org and user_id = auth.uid() and active
$$;

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  unit_path text,
  actor uuid,
  action text not null,
  object_type text not null,
  object_id text not null,
  summary text not null default '',
  data jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index audit_org_at on public.audit_log(org_id, at desc);

create or replace function app.audit(p_org uuid, p_path text, p_action text, p_type text, p_id text, p_summary text, p_data jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log(org_id, unit_path, actor, action, object_type, object_id, summary, data)
  values (p_org, p_path, auth.uid(), p_action, p_type, p_id, left(p_summary, 300), coalesce(p_data, '{}'::jsonb))
$$;

create or replace function app.audit_unit() returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  perform app.audit(r.org_id, r.path, lower(tg_op), 'unit', r.id::text, 'unit ' || lower(tg_op) || ': ' || r.code);
  return null;
end $$;
create trigger units_audit after insert or update or delete on public.units for each row execute function app.audit_unit();

-- ---------------------------------------------------------------------------
-- Invitations carry roles and an optional jurisdiction.
-- ---------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  roles text[] not null check (cardinality(roles) between 1 and 4),
  scope_unit uuid references public.units(id) on delete cascade,
  token_hash text not null unique,
  invited_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.create_organization(p_name text, p_kind text default 'postal_network', p_display_name text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  if auth.uid() is null or app.is_anonymous() then raise exception 'a signed-in account is required' using errcode = '28000'; end if;
  if (select count(*) from public.organizations where created_by = auth.uid() and created_at > now() - interval '1 day') >= 3 then
    raise exception 'organisation creation limit reached for today' using errcode = '54000';
  end if;
  insert into public.organizations(name, kind, created_by) values (trim(p_name), p_kind, auth.uid()) returning id into v_org;
  insert into public.memberships(org_id, user_id, roles, display_name) values (v_org, auth.uid(), '{admin}', left(coalesce(p_display_name, ''), 120));
  perform app.audit(v_org, null, 'org.create', 'organization', v_org::text, 'Workspace created');
  return v_org;
end $$;

create or replace function public.create_invitation(p_org uuid, p_email text, p_roles text[], p_scope uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_path text;
begin
  perform app.require(p_org, 'member.manage');
  if exists (select 1 from unnest(p_roles) r where r not in (select role from app.roles)) then raise exception 'unknown role' using errcode = '22023'; end if;
  if p_scope is not null then
    select path into v_path from public.units where id = p_scope and org_id = p_org;
    if v_path is null then raise exception 'scope unit belongs to another organisation' using errcode = '42501'; end if;
  end if;
  -- An administrator can only hand out jurisdictions inside their own.
  if not app.in_scope(p_org, coalesce(v_path, '')) then raise exception 'outside your jurisdiction' using errcode = '42501'; end if;
  if (select count(*) from public.invitations where org_id = p_org and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'invitation rate limit reached' using errcode = '54000';
  end if;
  insert into public.invitations(org_id, email, roles, scope_unit, token_hash, invited_by)
  values (p_org, lower(trim(p_email)), p_roles, p_scope, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid());
  perform app.audit(p_org, v_path, 'invite.create', 'invitation', lower(trim(p_email)), 'Invitation created', jsonb_build_object('roles', p_roles));
  return v_token;
end $$;

create or replace function public.accept_invitation(p_token text, p_display_name text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare inv public.invitations;
begin
  if auth.uid() is null or app.is_anonymous() then raise exception 'a signed-in account is required' using errcode = '28000'; end if;
  select * into inv from public.invitations where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  if not found or inv.revoked or inv.accepted_at is not null or inv.expires_at < now() then raise exception 'invitation is not valid' using errcode = '22023'; end if;
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> inv.email then raise exception 'invitation was issued to a different e-mail address' using errcode = '42501'; end if;
  insert into public.memberships(org_id, user_id, roles, scope_unit, display_name)
  values (inv.org_id, auth.uid(), inv.roles, inv.scope_unit, left(coalesce(p_display_name, ''), 120))
  on conflict (org_id, user_id) do update set roles = excluded.roles, scope_unit = excluded.scope_unit, active = true;
  update public.invitations set accepted_at = now() where id = inv.id;
  perform app.audit(inv.org_id, null, 'invite.accept', 'invitation', inv.id::text, 'Invitation accepted');
  return inv.org_id;
end $$;

create or replace function public.set_member_roles(p_org uuid, p_user uuid, p_roles text[], p_scope uuid default null, p_active boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_path text;
begin
  perform app.require(p_org, 'member.manage');
  if p_user = auth.uid() and not ('admin' = any (p_roles) and p_active) then
    raise exception 'you cannot remove your own administrator role' using errcode = '42501';
  end if;
  if p_scope is not null then select path into v_path from public.units where id = p_scope and org_id = p_org; end if;
  if not app.in_scope(p_org, coalesce(v_path, '')) then raise exception 'outside your jurisdiction' using errcode = '42501'; end if;
  if not exists (select 1 from public.memberships where org_id = p_org and user_id = p_user and app.in_scope(p_org, coalesce(scope_path, ''))) then
    raise exception 'member not found in your jurisdiction' using errcode = 'P0002';
  end if;
  update public.memberships set roles = p_roles, scope_unit = p_scope, active = p_active where org_id = p_org and user_id = p_user;
  perform app.audit(p_org, v_path, 'member.roles', 'membership', p_user::text, 'Roles or jurisdiction changed', jsonb_build_object('roles', p_roles, 'active', p_active));
end $$;

-- ---------------------------------------------------------------------------
-- Privileges and policies
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.units enable row level security;
alter table public.memberships enable row level security;
alter table public.audit_log enable row level security;
alter table public.invitations enable row level security;

revoke all on public.organizations, public.units, public.memberships, public.audit_log, public.invitations from anon, authenticated;
grant select on public.organizations, public.memberships, public.audit_log, public.invitations to authenticated;
grant select, insert, update on public.units to authenticated;

create policy org_read on public.organizations for select to authenticated using (app.is_member(id));
create policy unit_read on public.units for select to authenticated using (app.in_scope(org_id, path) or app.is_ancestor(org_id, path));
-- New units may only be created below a unit already inside the caller's jurisdiction
-- (or at the top level by a network-wide manager).
create policy unit_insert on public.units for insert to authenticated with check (
  app.can(org_id, 'unit.manage') and (
    (parent_id is null and app.in_scope(org_id, ''))
    or (parent_id is not null and app.in_scope(org_id, app.unit_path_of(parent_id)))));
create policy unit_update on public.units for update to authenticated
  using (app.can_at(org_id, path, 'unit.manage')) with check (app.can_at(org_id, path, 'unit.manage'));
-- Colleagues are visible when their jurisdiction lies inside yours (and you always see yourself).
create policy member_read on public.memberships for select to authenticated using (
  user_id = auth.uid() or (app.is_member(org_id) and app.in_scope(org_id, coalesce(scope_path, ''))));
create policy audit_read on public.audit_log for select to authenticated using (app.can(org_id, 'audit.read') and app.in_scope(org_id, coalesce(unit_path, '')));
create policy invite_read on public.invitations for select to authenticated using (app.can(org_id, 'member.manage'));

revoke execute on all functions in schema public from public, anon;
revoke execute on all functions in schema app from public, anon;
grant execute on function public.create_organization(text, text, text), public.create_invitation(uuid, text, text[], uuid),
  public.accept_invitation(text, text), public.set_member_roles(uuid, uuid, text[], uuid, boolean) to authenticated;
grant execute on function app.is_anonymous(), app.is_member(uuid), app.in_scope(uuid, text), app.is_ancestor(uuid, text), app.can(uuid, text),
  app.can_at(uuid, text, text), app.unit_path_of(uuid), app.require(uuid, text), app.require_at(uuid, text, text), app.my_scope(uuid) to authenticated;
