import { useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { useTable } from '../data/context';
import { fiscalYear } from '../data/local/seed';
import { benchmark, MIN_PEERS, officesUnder, type BenchRow } from '../domain/network';
import { Basis, Chip, Empty, ErrorState, Loading, PageHeader, Section, num, type Tone } from '../ui/ui';

const FLAG: Record<BenchRow['flag'], [Tone, string]> = { high: ['bad', 'high for its peers'], low: ['ok', 'low for its peers'], typical: ['neutral', 'typical'], too_few_peers: ['neutral', `fewer than ${MIN_PEERS} peers: not compared`] };

export default function Benchmark() {
  const units = useTable('units');
  const values = useTable('indicator_values');
  const [view, setView] = useState<'fair' | 'naive'>('fair');
  const period = fiscalYear(new Date());
  if (units.loading || values.loading) return <Loading />;
  if (values.error) return <ErrorState message={values.error} onRetry={values.reload} />;
  const { rows, excluded } = benchmark(officesUnder(units.rows, null), values.rows, period);
  if (!rows.length) return <Empty title="Nothing to compare yet">Offices need an electricity value (P6-E1) for {period} and a staff count.</Empty>;
  const naiveTop = rows.slice(0, 5);
  const groups = [...new Set(rows.map((r) => r.group))].sort();
  return (
    <div className="fade-in">
      <PageHeader kicker="Benchmark" title="Compare offices fairly">
        A network-wide league table mostly ranks offices by size and function: sorting hubs always "use the most". Here each office is compared only with offices of the same kind and setting, per member of staff, and only when there are at least {MIN_PEERS} peers.
      </PageHeader>
      <div className="mb-3 flex gap-1" role="group" aria-label="Comparison">
        <button className={`btn btn-sm ${view === 'fair' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={view === 'fair'} onClick={() => setView('fair')}>Peer comparison</button>
        <button className={`btn btn-sm ${view === 'naive' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={view === 'naive'} onClick={() => setView('naive')}>Naive league table</button>
      </div>
      {view === 'naive' ? (
        <Section title={`Naive: total electricity ${period}`} aside={<Basis kind="fictional" />}>
          <p className="mb-2 text-sm">The five "worst" offices by total kWh, and what the peer comparison says about them:</p>
          <ul className="divide-y divide-line text-sm">{naiveTop.map((r) => <li key={r.unit.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span>#{r.naiveRank} <Link to={`/office/${r.unit.id}`} className="underline">{r.unit.name}</Link> <span className="text-xs text-muted">{r.group} · {num(r.kwh)} kWh</span></span><Chip tone={FLAG[r.flag][0]}>{FLAG[r.flag][1]}</Chip></li>)}</ul>
          <p className="mt-2 text-xs text-muted">Ranking by total use would send energy audits to the biggest buildings, not to the ones using more than similar offices.</p>
        </Section>
      ) : groups.map((g) => {
        const rs = rows.filter((r) => r.group === g).sort((a, b) => b.perStaff - a.perStaff);
        const max = Math.max(...rs.map((r) => r.perStaff));
        return (
          <Section key={g} title={`${g[0].toUpperCase()}${g.slice(1)} (${rs.length})`} className="mb-3" aside={rs[0].peerMedian !== null ? <span className="num text-xs text-muted">peer median {num(rs[0].peerMedian, 0)} kWh per staff</span> : <Chip>not enough peers to compare</Chip>}>
            <ul className="space-y-1.5 text-sm">{rs.map((r) => (
              <li key={r.unit.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-center gap-2">
                <Link to={`/office/${r.unit.id}`} className="truncate underline">{r.unit.name}</Link>
                <div className="relative h-3 rounded bg-paper-2" role="img" aria-label={`${num(r.perStaff, 0)} kWh per staff${r.peerRatio !== null ? `, ${num(r.peerRatio, 2)} times the peer median` : ''}`}>
                  <div className={clsx('h-3 rounded', r.flag === 'high' ? 'bg-bad' : r.flag === 'low' ? 'bg-ok' : 'bg-steel')} style={{ width: `${(r.perStaff / max) * 100}%` }} />
                  {r.peerMedian !== null && <div className="absolute -top-1 h-5 w-0.5 bg-ink" style={{ left: `${(r.peerMedian / max) * 100}%` }} />}
                </div>
                <span className="num text-xs">{num(r.perStaff, 0)}{r.peerRatio !== null && <> · ×{num(r.peerRatio, 2)}</>}</span>
              </li>
            ))}</ul>
          </Section>
        );
      })}
      <Section title="Not compared" className="mt-3">
        {excluded.length === 0 ? <p className="text-sm text-muted">Every office has the data needed.</p> : <ul className="text-sm">{excluded.map((e) => <li key={e.unit.id}>{e.unit.name} — {e.reason} (left out, not counted as zero)</li>)}</ul>}
        <p className="mt-2 text-xs text-muted">Thresholds: above 1.25 × the peer median is "high", below 0.8 × is "low". These are screening rules for where to look first, not performance ratings.</p>
      </Section>
    </div>
  );
}
