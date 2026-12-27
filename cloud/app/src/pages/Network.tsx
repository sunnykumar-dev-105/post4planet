import { useMemo } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { ChevronRight } from 'lucide-react';
import { useData, useTable } from '../data/context';
import { KIND_LABEL, type Unit } from '../data/types';
import { fiscalYear } from '../data/local/seed';
import { ancestry, childrenOf, completeness, isOffice, officeStatus, officesUnder, recentMondays, roots, STATE_LABEL, type OfficeState, type OfficeStatus } from '../domain/network';
import { Basis, Chip, Empty, ErrorState, Loading, PageHeader, Section, Stat, num, type Tone } from '../ui/ui';

export const STATE_TONE: Record<OfficeState, Tone> = { below_floor: 'bad', disrupted: 'warn', not_reported: 'neutral', ok: 'ok' };
const STATE_FILL: Record<OfficeState, string> = { below_floor: '#a3261b', disrupted: '#8a5a00', not_reported: '#7d8a99', ok: '#17694a' };

/** Statuses for every office the caller can read (shared by Network and Office). */
export function useOfficeStatuses() {
  const units = useTable('units');
  const floors = useTable('service_floors');
  const reports = useTable('service_reports');
  const disruptions = useTable('disruptions');
  const statuses = useMemo(() => {
    const weeks = recentMondays(new Date(), 8);
    return new Map(units.rows.filter(isOffice).map((u) => [u.id, officeStatus(u, floors.rows, reports.rows, disruptions.rows, weeks)]));
  }, [units.rows, floors.rows, reports.rows, disruptions.rows]);
  const loading = units.loading || floors.loading || reports.loading || disruptions.loading;
  const error = units.error || floors.error || reports.error || disruptions.error;
  return { units: units.rows, statuses, loading, error, reload: () => { units.reload(); floors.reload(); reports.reload(); disruptions.reload(); } };
}

export default function Network() {
  const { identity } = useData();
  const [params] = useSearchParams();
  const { units, statuses, loading, error, reload } = useOfficeStatuses();
  const indicators = useTable('indicators');
  const values = useTable('indicator_values');
  if (loading) return <Loading label="Loading the network…" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const top = roots(units, identity.scopePath);
  const focus = units.find((u) => u.id === params.get('unit') && (identity.scopePath === '' || u.path.startsWith(identity.scopePath))) ?? (top.length === 1 ? top[0] : null);
  if (focus && isOffice(focus)) return <Navigate to={`/office/${focus.id}`} replace />;
  if (!units.length) return <Empty title="No offices yet">An administrator adds circles, regions, divisions and offices under Workspace.</Empty>;

  const offices = officesUnder(units, focus);
  const st = offices.map((o) => statuses.get(o.id)!).filter(Boolean);
  const count = (s: OfficeState) => st.filter((x) => x.state === s).length;
  const period = fiscalYear(new Date());
  const comp = completeness(offices, indicators.rows, values.rows, period);
  const children = focus ? childrenOf(units, focus.id) : top;
  const chain = focus ? ancestry(units, focus) : [];

  return (
    <div className="fade-in">
      <nav aria-label="Hierarchy" className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted">
        {chain.map((u, i) => {
          const readable = identity.scopePath === '' || u.path.startsWith(identity.scopePath);
          return (
            <span key={u.id} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3" aria-hidden />}
              {readable && i < chain.length - 1 ? <Link to={`/?unit=${u.id}`} className="underline">{u.name}</Link>
                : <span title={readable ? undefined : 'Above your jurisdiction: shown by name only'} className={clsx(i === chain.length - 1 && 'font-semibold text-ink')}>{u.name}</span>}
            </span>
          );
        })}
      </nav>
      <PageHeader kicker={focus ? KIND_LABEL[focus.kind] : 'Network'} title={focus?.name ?? 'Your offices'}>
        Service continuity, reporting and disruptions for every office in this part of the network. Drill down through regions and divisions to an office.
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Offices" value={num(offices.length)} sub={`${offices.filter((o) => o.rural).length} rural`} />
        <Stat label="Below a floor" value={num(count('below_floor'))} tone={count('below_floor') ? 'bad' : 'ok'} sub="last reported week or access" />
        <Stat label="Open disruptions" value={num(st.reduce((a, s) => a + s.open.length, 0))} tone={count('disrupted') ? 'warn' : undefined} />
        <Stat label="Last week not reported" value={num(st.filter((s) => !s.reportedLastWeek).length)} sub="offices" />
        <Stat label={`Reporting ${period}`} value={comp.reportedPct === null ? '—' : `${comp.reportedPct.toFixed(0)}%`} sub={comp.verifiedPct === null ? undefined : `${comp.verifiedPct.toFixed(0)}% verified · missing ≠ zero`} />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_1.1fr]">
        <Section title="Map" aside={<Basis kind="fictional" />}>
          <OfficeMap statuses={st} />
        </Section>
        <Section title={focus ? `Inside ${focus.name}` : 'Jurisdiction'}>
          {children.length === 0 ? <p className="text-sm text-muted">Nothing below this unit.</p> : (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Units below">
              <table className="grid-table min-w-[520px]">
                <thead><tr><th>Unit</th><th>Kind</th><th className="text-right">Offices</th><th className="text-right">Below floor</th><th className="text-right">Disrupted</th><th className="text-right">Unreported weeks</th></tr></thead>
                <tbody>
                  {children.map((c) => {
                    const sub = isOffice(c) ? [statuses.get(c.id)!] : officesUnder(units, c).map((o) => statuses.get(o.id)!);
                    const to = isOffice(c) ? `/office/${c.id}` : `/?unit=${c.id}`;
                    return (
                      <tr key={c.id}>
                        <td><Link to={to} className="font-medium underline">{c.name}</Link> <span className="text-xs text-muted">{c.code}</span></td>
                        <td>{KIND_LABEL[c.kind]}{c.rural ? ' · rural' : ''}</td>
                        <td className="num text-right">{sub.length}</td>
                        <td className={clsx('num text-right', sub.some((s) => s.state === 'below_floor') && 'font-semibold text-bad')}>{sub.filter((s) => s.state === 'below_floor').length}</td>
                        <td className="num text-right">{sub.filter((s) => s.open.length).length}</td>
                        <td className="num text-right">{sub.reduce((a, s) => a + s.missingWeeks, 0)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
      <Section title="Offices needing attention" className="mt-4">
        <Attention statuses={st} />
      </Section>
    </div>
  );
}

function Attention({ statuses }: { statuses: OfficeStatus[] }) {
  const rows = statuses.filter((s) => s.state !== 'ok').sort((a, b) => ['below_floor', 'disrupted', 'not_reported'].indexOf(a.state) - ['below_floor', 'disrupted', 'not_reported'].indexOf(b.state));
  if (!rows.length) return <p className="text-sm text-ok">Every office in view is meeting its floors and reported last week.</p>;
  return (
    <ul className="divide-y divide-line text-sm">
      {rows.slice(0, 40).map((s) => (
        <li key={s.unit.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span><Link to={`/office/${s.unit.id}`} className="font-medium underline">{s.unit.name}</Link>{' '}
            <span className="text-xs text-muted">{s.gaps.map((g) => `${g.metric.replace(/_/g, ' ')} ${g.achieved} < ${g.required}`).join(' · ')}{s.open.length ? ` · ${s.open.map((d) => d.kind).join(', ')} disruption` : ''}{s.missingWeeks ? ` · ${s.missingWeeks} of 8 weeks not reported` : ''}</span></span>
          <Chip tone={STATE_TONE[s.state]}>{STATE_LABEL[s.state]}</Chip>
        </li>
      ))}
    </ul>
  );
}

/** Schematic map in the fictional network's own coordinate frame (not geographic data). */
export function OfficeMap({ statuses, highlight }: { statuses: OfficeStatus[]; highlight?: string }) {
  const placed = statuses.filter((s) => s.unit.x !== null && s.unit.y !== null);
  if (!placed.length) return <p className="text-sm text-muted">No map positions recorded for these offices.</p>;
  const xs = placed.map((s) => s.unit.x!), ys = placed.map((s) => s.unit.y!);
  const pad = 6;
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  const w = Math.max(20, x1 - x0), h = Math.max(20, y1 - y0);
  const summary = `${placed.length} offices: ${(Object.keys(STATE_LABEL) as OfficeState[]).map((k) => `${placed.filter((s) => s.state === k).length} ${STATE_LABEL[k].toLowerCase()}`).join(', ')}.`;
  return (
    <figure className="m-0">
      <svg viewBox={`${x0} ${y0} ${w} ${h}`} className="h-auto max-h-[420px] w-full rounded-md bg-mist" role="group" aria-label={`Schematic map. ${summary}`}>
        {placed.map((s) => (
          <Link key={s.unit.id} to={`/office/${s.unit.id}`} aria-label={`${s.unit.name}: ${STATE_LABEL[s.state]}`}>
            <g>
              {s.unit.rural ? <rect x={s.unit.x! - 1.6} y={s.unit.y! - 1.6} width={3.2} height={3.2} fill={STATE_FILL[s.state]} stroke={highlight === s.unit.id ? '#0d1b2a' : '#fff'} strokeWidth={highlight === s.unit.id ? 0.8 : 0.4} />
                : <circle className="map-dot" cx={s.unit.x!} cy={s.unit.y!} r={1.9} fill={STATE_FILL[s.state]} stroke={highlight === s.unit.id ? '#0d1b2a' : '#fff'} strokeWidth={highlight === s.unit.id ? 0.8 : 0.4} />}
              <text x={s.unit.x! + 2.6} y={s.unit.y! + 1} fontSize={2.4} fill="#0d1b2a">{s.unit.code}</text>
              <title>{`${s.unit.name} — ${STATE_LABEL[s.state]}`}</title>
            </g>
          </Link>
        ))}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-3 text-xs text-muted">
        {(Object.keys(STATE_LABEL) as OfficeState[]).map((k) => <span key={k} className="flex items-center gap-1"><span className="inline-block size-2.5 rounded-full" style={{ background: STATE_FILL[k] }} />{STATE_LABEL[k]}</span>)}
        <span>■ rural · ● urban</span><span>Positions are a fictional schematic, not geography.</span>
      </figcaption>
    </figure>
  );
}

export function unitLabel(units: Unit[], id: string | null | undefined) {
  const u = units.find((x) => x.id === id);
  return u ? `${u.name}` : '—';
}
