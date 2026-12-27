import { Link, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { useData, useTable } from '../data/context';
import { KIND_LABEL, METRIC_LABEL, type Metric } from '../data/types';
import { fiscalYear } from '../data/local/seed';
import { ancestry, cellState, CELL_LABEL, recentMondays, STATE_LABEL } from '../domain/network';
import { FloorMeter } from '../ui/charts';
import { Basis, Chip, Empty, ErrorState, Loading, PageHeader, Section, dateOnly, inr, num, when } from '../ui/ui';
import { STATE_TONE, useOfficeStatuses } from './Network';

export default function Office() {
  const { id } = useParams();
  const { can } = useData();
  const { units, statuses, loading, error, reload } = useOfficeStatuses();
  const floors = useTable('service_floors');
  const reports = useTable('service_reports');
  const disruptions = useTable('disruptions');
  const indicators = useTable('indicators');
  const values = useTable('indicator_values');
  const vehicles = useTable('vehicles');
  const interventions = useTable('interventions');
  const projects = useTable('projects');
  if (loading) return <Loading />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const u = units.find((x) => x.id === id);
  const st = u ? statuses.get(u.id) : undefined;
  if (!u || !st) return <Empty title="Office not found">It may be outside your jurisdiction, or the address is wrong. <Link to="/" className="underline">Back to the network</Link></Empty>;
  const weeks = recentMondays(new Date(), 10);
  const mine = reports.rows.filter((r) => r.unit_id === u.id && r.status !== 'rejected');
  const period = fiscalYear(new Date());
  const chain = ancestry(units, u).slice(0, -1);
  return (
    <div className="fade-in">
      <nav aria-label="Hierarchy" className="mb-2 text-xs text-muted">{chain.map((c) => c.name).join(' › ')}</nav>
      <PageHeader kicker={`${KIND_LABEL[u.kind]}${u.rural ? ' · rural' : ''} · ${u.code}`} title={u.name}
        actions={<>{(can('service.report') || can('disruption.report')) && <Link to={`/field?office=${u.id}`} className="btn btn-primary btn-sm">Report from the field</Link>}<Chip tone={STATE_TONE[st.state]}>{STATE_LABEL[st.state]}</Chip></>}>
        Staff {num(u.staff_count)} · public hours {num(u.weekly_hours)} per week · step-free access {u.accessible === null ? 'not recorded' : u.accessible ? 'yes' : 'no'} · premises {u.rented === null ? 'not recorded' : u.rented ? 'rented' : 'owned'} · tariff {u.electricity_inr_per_kwh === null ? 'not recorded' : `${inr(u.electricity_inr_per_kwh)}/kWh`}
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Service floors" aside={<Basis kind="fictional" />}>
          {floors.rows.filter((f) => f.unit_id === u.id).length === 0 ? <p className="text-sm text-muted">No protected service floors are set for this office.</p> : (
            <ul className="space-y-3 text-sm">
              {floors.rows.filter((f) => f.unit_id === u.id).map((f) => {
                const m = f.metric as Metric;
                const achieved = m === 'accessible' ? (u.accessible === null ? null : u.accessible ? 1 : 0) : (st.latest?.[m as 'available_hours'] ?? null);
                return (
                  <li key={f.id}>
                    <div className="flex justify-between gap-2"><span>{METRIC_LABEL[m]}</span><span className="num">{achieved === null ? <span className="text-muted">not reported</span> : num(achieved, 1)} / floor {num(Number(f.floor), 1)}</span></div>
                    {achieved !== null && <FloorMeter value={achieved} floor={Number(f.floor)} max={Math.max(Number(f.floor) * 1.3, achieved)} label={METRIC_LABEL[m]} />}
                    {f.source && <div className="hint">Source: {f.source}</div>}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section title="Weekly service, last 10 weeks">
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Weekly service reports">
            <table className="grid-table min-w-[420px]">
              <thead><tr><th>Week of</th><th className="text-right">Hours</th><th className="text-right">On time</th><th className="text-right">Counter days</th><th>Status</th></tr></thead>
              <tbody>{[...weeks].reverse().map((w) => {
                const r = mine.find((x) => x.week_start === w);
                return r ? <tr key={w}><td>{dateOnly(w)}</td><td className="num text-right">{num(r.available_hours, 1)}</td><td className="num text-right">{r.on_time_pct === null ? '—' : `${num(r.on_time_pct, 1)}%`}</td><td className="num text-right">{num(r.counter_days)}</td><td><Chip tone={r.status === 'verified' ? 'ok' : 'warn'}>{r.status}</Chip></td></tr>
                  : <tr key={w}><td>{dateOnly(w)}</td><td colSpan={4} className="text-muted">not reported (missing, not zero)</td></tr>;
              })}</tbody>
            </table>
          </div>
        </Section>
        <Section title="Disruptions">
          {disruptions.rows.filter((d) => d.unit_id === u.id).length === 0 ? <p className="text-sm text-muted">No disruptions recorded.</p> : (
            <ul className="divide-y divide-line text-sm">{disruptions.rows.filter((d) => d.unit_id === u.id).map((d) => (
              <li key={d.id} className="py-2"><div className="flex justify-between gap-2"><span className="font-medium capitalize">{d.kind} · {d.severity}</span><Chip tone={d.status === 'verified' ? 'ok' : d.status === 'resolved' ? 'info' : 'warn'}>{d.status}</Chip></div>
                <div className="text-xs text-muted">{when(d.started_at)}{d.ended_at && ` → ${when(d.ended_at)}`} · {d.description}</div></li>))}</ul>
          )}
          <Link to="/continuity" className="mt-2 inline-block text-xs underline">All disruptions</Link>
        </Section>
        <Section title={`Indicators ${period}`} aside={<Chip tone="info">BRSR-adapted, not certified</Chip>}>
          <ul className="divide-y divide-line text-sm">{indicators.rows.filter((i) => i.applies_to.includes(u.kind)).map((i) => {
            const c = cellState(u, i, values.rows, period);
            return <li key={i.code} className="flex justify-between gap-2 py-1.5"><span><span className="text-xs text-muted">{i.code}</span> {i.name}</span>
              <span className={clsx('num text-right', c.state === 'missing' && 'text-bad')}>{c.value?.value !== null && c.value ? `${num(Number(c.value.value))} ${i.unit}` : CELL_LABEL[c.state]}{c.value && <Chip tone={c.state === 'verified' ? 'ok' : c.state === 'unavailable' ? 'neutral' : 'warn'}>{c.value.quality}</Chip>}</span></li>;
          })}</ul>
        </Section>
        {vehicles.rows.some((v) => v.unit_id === u.id) && <Section title="Vehicles based here"><ul className="text-sm">{vehicles.rows.filter((v) => v.unit_id === u.id).map((v) => <li key={v.id}>{v.label} · {v.fuel}</li>)}</ul><Link to="/fleet" className="text-xs underline">Fleet and fuel</Link></Section>}
        {(interventions.rows.some((i) => i.unit_id === u.id) || projects.rows.some((p) => p.unit_id === u.id)) && (
          <Section title="Improvements">
            <ul className="divide-y divide-line text-sm">
              {projects.rows.filter((p) => p.unit_id === u.id).map((p) => <li key={p.id} className="flex justify-between gap-2 py-1.5"><span>{p.title}</span><Chip tone={p.status === 'verified' ? 'ok' : 'info'}>project · {p.status}</Chip></li>)}
              {interventions.rows.filter((i) => i.unit_id === u.id).map((i) => <li key={i.id} className="flex justify-between gap-2 py-1.5"><span><span className="text-xs text-muted">{i.code}</span> {i.title}</span><span className="num text-xs">{inr(i.capital, { compact: true })} · {i.status}</span></li>)}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}
