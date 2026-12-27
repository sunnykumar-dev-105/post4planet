// Builds a small fictional postal network through the same functions and policies
// the app uses. Division A holds the five facilities of research/scenario.json so the
// server's plan check can be compared with the study's published results.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { uuid } from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const scenario = JSON.parse(fs.readFileSync(path.join(here, '../../../research/scenario.json'), 'utf8'));

const KIND = { 'Rural branch': 'branch_office', 'Urban head': 'head_office', 'Urban sub': 'sub_office', 'Sorting hub': 'sorting_hub' };

export async function network(t, label = 'A') {
  const u = {};
  const people = ['admin', 'circle', 'managerA', 'managerB', 'postmasterR1', 'staffR1', 'postmasterB1', 'fleetA', 'finance', 'verifierA', 'verifierB', 'analystA'];
  for (const p of people) u[p] = await t.user(`${p}${label}${Math.random().toString(36).slice(2, 6)}`);
  const [{ create_organization: org }] = await t.q(u.admin, 'select public.create_organization($1, $2, $3)', [`Fictional Postal Network ${label}`, 'postal_network', 'Admin']);

  const unit = async (code, kind, parent, extra = {}) => {
    const id = uuid();
    await t.q(u.admin, `insert into public.units(id, org_id, parent_id, kind, name, code, rural, accessible, electricity_inr_per_kwh, diesel_inr_per_litre)
                        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, org, parent, kind, extra.name ?? code, code, extra.rural ?? false, extra.accessible ?? null, extra.kwh ?? null, extra.diesel ?? null]);
    return id;
  };
  const n = {};
  n.circle = await unit('CIR', 'circle', null);
  n.region = await unit('REG', 'region', n.circle);
  n.divA = await unit('DIVA', 'division', n.region);
  n.divB = await unit('DIVB', 'division', n.region);
  for (const s of scenario.sites) {
    n[s.id] = await unit(s.id, KIND[s.type], n.divA, { rural: s.type.startsWith('Rural'), accessible: s.baseline.accessible === 1, kwh: s.electricity_inr_per_kwh, diesel: s.diesel_inr_per_litre });
  }
  n.B1 = await unit('B1', 'branch_office', n.divB, { rural: true });

  const invite = async (who, roles, scope) => {
    const [{ create_invitation: token }] = await t.q(u.admin, 'select public.create_invitation($1, $2, $3, $4)', [org, u[who].email, roles, scope]);
    await t.q(u[who], 'select public.accept_invitation($1, $2)', [token, who]);
  };
  await invite('circle', ['circle_head'], n.circle);
  await invite('managerA', ['division_manager'], n.divA);
  await invite('managerB', ['division_manager'], n.divB);
  await invite('postmasterR1', ['postmaster'], n.R1);
  await invite('staffR1', ['field_staff'], n.R1);
  await invite('postmasterB1', ['postmaster'], n.B1);
  await invite('fleetA', ['fleet_manager'], n.divA);
  await invite('finance', ['finance'], n.region);
  await invite('verifierA', ['verifier'], n.divA);
  await invite('verifierB', ['verifier'], n.divB);
  await invite('analystA', ['analyst'], n.divA);
  return { org, u, n };
}

/** Loads the study's service floors and interventions into Division A (as the division manager). */
export async function loadStudy(t, N) {
  const ids = {};
  for (const s of scenario.sites) {
    for (const [metric, floor] of Object.entries(s.floor)) {
      await t.q(N.u.managerA, 'insert into public.service_floors(org_id, unit_id, metric, baseline, floor) values ($1,$2,$3,$4,$5)',
        [N.org, N.n[s.id], metric, s.baseline[metric], floor]);
    }
  }
  const sites = Object.fromEntries(scenario.sites.map((s) => [s.id, s]));
  for (const a of scenario.actions) {
    const site = sites[a.site];
    const gross = a.kwh * site.electricity_inr_per_kwh + a.litres * site.diesel_inr_per_litre;
    const id = uuid();
    ids[a.id] = id;
    await t.q(N.u.managerA, `insert into public.interventions(id, org_id, unit_id, code, title, exclusive_group, capital, staff_hours, kwh_year, litres_year,
                               annual_benefit, annual_om, downside_factor, service_effects, status)
                             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'ready')`,
      [id, N.org, N.n[a.site], a.id, a.name, a.group, a.cost, a.staff, a.kwh, a.litres, gross, a.om, a.down, JSON.stringify(a.service)]);
  }
  const scen = uuid();
  await t.q(N.u.managerA, `insert into public.scenarios(id, org_id, scope_unit, name, budget, staff_hours, discount_rate, years)
                           values ($1,$2,$3,'Study scenario',$4,$5,$6,$7)`,
    [scen, N.org, N.n.divA, scenario.budget_inr, scenario.staff_hours, scenario.discount_rate, scenario.horizon_years]);
  return { ids, scenario: scen };
}

export async function evidenceRow(t, user, org, { kind = 'photo', unit = null } = {}) {
  const id = uuid();
  const p = `${org}/${id}/photo.jpg`;
  await t.q(user, `insert into storage.objects(bucket_id, name, owner) values ('evidence', $1, $2)`, [p, user.id]);
  const hash = [...Array(64)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
  await t.q(user, 'insert into public.evidence(id, org_id, unit_id, kind, storage_path, sha256, bytes, mime) values ($1,$2,$3,$4,$5,$6,$7,$8)',
    [id, org, unit, kind, p, hash, 1000, 'image/jpeg']);
  return { id, path: p };
}

export const monday = (weeksAgo = 1) => {
  const d = new Date(); d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 7 * weeksAgo);
  return d.toISOString().slice(0, 10);
};
