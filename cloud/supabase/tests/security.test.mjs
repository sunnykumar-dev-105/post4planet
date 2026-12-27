// RLS, privilege, organisation and jurisdiction isolation (negative tests first).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, rejects, uuid } from './harness.mjs';
import { network, evidenceRow, monday } from './fixtures.mjs';

let t, A, B;
before(async () => { t = await freshDb(); A = await network(t, 'A'); B = await network(t, 'B'); });
after(async () => { await t.close(); });

const TABLES = ['organizations', 'units', 'memberships', 'audit_log', 'invitations', 'service_floors', 'service_reports', 'disruptions', 'evidence',
  'indicators', 'indicator_values', 'vehicles', 'fuel_logs', 'interventions', 'scenarios', 'budgets', 'plans', 'budget_reservations', 'projects'];

test('every public table has row-level security enabled', async () => {
  const rows = await t.admin(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                               where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
  assert.deepEqual(rows, []);
});

test('the anonymous API role cannot read any table or call any function', async () => {
  for (const tbl of TABLES) await rejects(t.q(null, `select * from public.${tbl} limit 1`), /permission denied/);
  await rejects(t.q(null, `select public.create_organization('x')`), /permission denied/);
  await rejects(t.q(null, 'select public.planning_snapshot($1)', [uuid()]), /permission denied/);
  await rejects(t.q(null, `insert into public.disruptions(id, org_id, unit_id, kind, started_at) values ($1,$2,$3,'power',now())`, [uuid(), A.org, A.n.R1]), /permission denied/);
});

test('anonymous Supabase sign-ins are never members', async () => {
  const anon = await t.user('anon', { anonymous: true });
  await rejects(t.q(anon, `select public.create_organization('Sneaky')`), /signed-in account is required/);
  assert.equal((await t.q(anon, 'select * from public.units')).length, 0);
  assert.equal((await t.q(anon, 'select * from public.indicators')).length, 0);
});

test('organisations are isolated', async () => {
  await t.q(A.u.staffR1, `insert into public.disruptions(id, org_id, unit_id, kind, started_at) values ($1,$2,$3,'power',now() - interval '2 hours')`, [uuid(), A.org, A.n.R1]);
  const ev = await evidenceRow(t, A.u.staffR1, A.org, { unit: A.n.R1 });
  for (const tbl of ['organizations', 'units', 'memberships', 'disruptions', 'evidence']) {
    const rows = await t.q(B.u.admin, `select ${tbl === 'organizations' ? 'id as org_id' : 'org_id'} from public.${tbl}`);
    assert.ok(rows.every((r) => r.org_id === B.org), `${tbl} leaked across organisations`);
  }
  assert.equal((await t.q(B.u.admin, 'select * from storage.objects where name = $1', [ev.path])).length, 0);
  await rejects(t.q(B.u.admin, `insert into public.units(org_id, parent_id, kind, name, code) values ($1, $2, 'branch_office', 'Graft', 'GRAFT')`, [B.org, A.n.divA]), /another organisation/);
  await rejects(t.q(B.u.staffR1, `insert into public.disruptions(id, org_id, unit_id, kind, started_at) values ($1,$2,$3,'power',now())`, [uuid(), B.org, A.n.R1]), /row-level security|another organisation/);
  await rejects(t.q(B.u.staffR1, `insert into storage.objects(bucket_id, name) values ('evidence', $1)`, [`${A.org}/${uuid()}/x.jpg`]), /row-level security/);
});

test('jurisdiction: a division manager sees their division and the units above it, never a sibling division', async () => {
  const codes = (await t.q(A.u.managerA, 'select code from public.units order by code')).map((r) => r.code);
  assert.deepEqual(codes, ['CIR', 'DIVA', 'H1', 'R1', 'R2', 'REG', 'U1', 'U2']);
  assert.ok(!codes.includes('B1') && !codes.includes('DIVB'));
  const b = (await t.q(A.u.managerB, 'select code from public.units order by code')).map((r) => r.code);
  assert.deepEqual(b, ['B1', 'CIR', 'DIVB', 'REG']);
});

test('jurisdiction: an office postmaster sees only their office data', async () => {
  await t.q(A.u.postmasterB1, 'insert into public.service_reports(id, org_id, unit_id, week_start, available_hours) values ($1,$2,$3,$4,36)', [uuid(), A.org, A.n.B1, monday()]);
  await t.q(A.u.staffR1, 'insert into public.service_reports(id, org_id, unit_id, week_start, available_hours) values ($1,$2,$3,$4,18)', [uuid(), A.org, A.n.R1, monday()]);
  const mine = await t.q(A.u.postmasterR1, 'select unit_id from public.service_reports');
  assert.ok(mine.length >= 1 && mine.every((r) => r.unit_id === A.n.R1));
  assert.equal((await t.q(A.u.postmasterR1, 'select * from public.service_reports where unit_id = $1', [A.n.B1])).length, 0);
  // Even the division manager of A cannot see B1's report.
  assert.equal((await t.q(A.u.managerA, 'select * from public.service_reports where unit_id = $1', [A.n.B1])).length, 0);
  // The region-scoped finance officer has no service.report capability but can read the whole region.
  assert.ok((await t.q(A.u.finance, 'select * from public.service_reports where unit_id = $1', [A.n.B1])).length === 1);
});

test('jurisdiction: nobody writes outside their jurisdiction', async () => {
  await rejects(t.q(A.u.staffR1, 'insert into public.service_reports(id, org_id, unit_id, week_start, available_hours) values ($1,$2,$3,$4,40)', [uuid(), A.org, A.n.U1, monday()]), /row-level security/);
  await rejects(t.q(A.u.managerB, `insert into public.units(org_id, parent_id, kind, name, code) values ($1, $2, 'branch_office', 'New BO', 'NEWBO')`, [A.org, A.n.divA]), /row-level security/);
  await rejects(t.q(A.u.managerB, `update public.units set name = 'Renamed' where id = $1 returning id`, [A.n.R1]).then((r) => { if (!r.length) throw new Error('row-level security: no rows'); }), /row-level security/);
  await rejects(t.q(A.u.managerB, 'insert into public.service_floors(org_id, unit_id, metric, baseline, floor) values ($1,$2,$3,1,1)', [A.org, A.n.R1, 'accessible']), /row-level security/);
  await rejects(t.q(A.u.managerB, `insert into public.scenarios(org_id, scope_unit, name) values ($1, $2, 'Raid')`, [A.org, A.n.divA]), /row-level security/);
  // Evidence tied to an office outside the uploader's jurisdiction.
  await rejects(evidenceRow(t, A.u.staffR1, A.org, { unit: A.n.B1 }), /outside your jurisdiction/);
});

test('jurisdiction: administrators can only hand out jurisdictions inside their own', async () => {
  await rejects(t.q(A.u.managerA, 'select public.create_invitation($1, $2, $3, $4)', [A.org, 'x@example.test', ['postmaster'], A.n.R1]), /member.manage/);
  const scopedAdmin = await t.user('scopedadmin');
  const [{ create_invitation: tok }] = await t.q(A.u.admin, 'select public.create_invitation($1, $2, $3, $4)', [A.org, scopedAdmin.email, ['admin'], A.n.divA]);
  await t.q(scopedAdmin, 'select public.accept_invitation($1)', [tok]);
  await rejects(t.q(scopedAdmin, 'select public.create_invitation($1, $2, $3, $4)', [A.org, 'y@example.test', ['postmaster'], A.n.B1]), /outside your jurisdiction/);
  await rejects(t.q(scopedAdmin, 'select public.create_invitation($1, $2, $3, $4)', [A.org, 'z@example.test', ['admin'], null]), /outside your jurisdiction/);
  await rejects(t.q(scopedAdmin, 'select public.set_member_roles($1, $2, $3, $4)', [A.org, A.u.postmasterB1.id, ['postmaster'], A.n.R1]), /not found in your jurisdiction/);
  // Colleagues in other jurisdictions are not listed.
  const names = (await t.q(scopedAdmin, 'select display_name from public.memberships')).map((r) => r.display_name);
  assert.ok(!names.includes('postmasterB1') && names.includes('postmasterR1'));
});

test('members cannot change their own roles or jurisdiction directly', async () => {
  await rejects(t.q(A.u.staffR1, `update public.memberships set roles = '{admin}', scope_unit = null where user_id = $1`, [A.u.staffR1.id]), /permission denied/);
  await rejects(t.q(A.u.staffR1, `insert into public.memberships(org_id, user_id, roles) values ($1, $2, '{admin}')`, [B.org, A.u.staffR1.id]), /permission denied/);
  await rejects(t.q(A.u.admin, 'select public.set_member_roles($1, $2, $3)', [A.org, A.u.admin.id, ['postmaster']]), /own administrator role/);
});

test('server-controlled fields cannot be forged on insert', async () => {
  const id = uuid();
  await t.q(A.u.staffR1, `insert into public.disruptions(id, org_id, unit_id, kind, started_at, status, reported_by, resolved_by)
                          values ($1,$2,$3,'flood',now() - interval '1 hour','verified',$4,$4)`, [id, A.org, A.n.R1, A.u.verifierA.id]);
  const [d] = await t.admin('select status, reported_by, resolved_by from public.disruptions where id = $1', [id]);
  assert.deepEqual(d, { status: 'reported', reported_by: A.u.staffR1.id, resolved_by: null });
  const rid = uuid();
  await t.q(A.u.staffR1, `insert into public.service_reports(id, org_id, unit_id, week_start, status, verified_by) values ($1,$2,$3,$4,'verified',$5)`, [rid, A.org, A.n.R1, monday(3), A.u.staffR1.id]);
  const [r] = await t.admin('select status, verified_by from public.service_reports where id = $1', [rid]);
  assert.deepEqual(r, { status: 'submitted', verified_by: null });
});

test('direct updates of workflow tables are not possible', async () => {
  for (const tbl of ['disruptions', 'service_reports', 'evidence', 'indicator_values', 'plans', 'projects', 'fuel_logs']) {
    await rejects(t.q(A.u.admin, `update public.${tbl} set org_id = org_id`), /permission denied/);
  }
});
