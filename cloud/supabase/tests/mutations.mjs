// Mutation check: each entry weakens one protection on purpose. The suite must fail
// for every one of them; a mutation that survives means a missing test.
import { spawnSync } from 'node:child_process';

const MUTATIONS = {
  'jurisdiction ignored (in_scope always true for members)': "create or replace function app.in_scope(p_org uuid, p_path text) returns boolean language sql stable security definer set search_path = '' as $$ select app.is_member(p_org) $$;",
  'ancestor check widened to siblings': "create or replace function app.is_ancestor(p_org uuid, p_path text) returns boolean language sql stable security definer set search_path = '' as $$ select app.is_member(p_org) $$;",
  'capabilities ignored': "create or replace function app.can(p_org uuid, p_cap text) returns boolean language sql stable security definer set search_path = '' as $$ select app.is_member(p_org) $$;",
  'cross-organisation unit insert': 'drop policy unit_insert on public.units; create policy unit_insert on public.units for insert to authenticated with check (true);',
  'evidence visible to every member': 'drop policy evidence_read on public.evidence; create policy evidence_read on public.evidence for select to authenticated using (app.is_member(org_id));',
  'storage readable across organisations': "drop policy evidence_download on storage.objects; create policy evidence_download on storage.objects for select to authenticated using (bucket_id = 'evidence');",
  'anonymous role reads units': 'grant select on public.units to anon; create policy m on public.units for select to anon using (true);',
  'plans visible to office-scoped users': 'drop policy plans_read on public.plans; create policy plans_read on public.plans for select to authenticated using (app.is_member(org_id));',
  'disruption guard removed': "create or replace function app.disruption_guard() returns trigger language plpgsql as $$ begin return new; end $$;",
  'fuel odometer check removed': "create or replace function app.fuel_log_guard() returns trigger language plpgsql as $$ begin return new; end $$;",
};

let survived = 0;
for (const [name, sql] of Object.entries(MUTATIONS)) {
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', 'supabase/tests/security.test.mjs', 'supabase/tests/workflows.test.mjs'],
    { env: { ...process.env, MUTATE_SQL: sql }, encoding: 'utf8' });
  const caught = r.status !== 0;
  if (!caught) survived++;
  console.log(`${caught ? 'caught  ' : 'SURVIVED'}  ${name}`);
}
if (survived) { console.error(`${survived} mutation(s) survived`); process.exit(1); }
console.log('all mutations caught');
