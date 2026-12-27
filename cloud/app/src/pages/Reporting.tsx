import { useState } from 'react';
import { Download } from 'lucide-react';
import clsx from 'clsx';
import { useAction, useData, useTable } from '../data/context';
import type { Indicator, IndicatorValue, Unit } from '../data/types';
import { fiscalYear } from '../data/local/seed';
import { CELL_LABEL, cellState, completeness, isOffice, officesUnder, toCsv, totalOf, type CellState } from '../domain/network';
import { Chip, ErrorState, Field, Loading, PageHeader, Section, Sheet, Stat, num } from '../ui/ui';

const CELL_CLASS: Record<CellState, string> = {
  verified: 'bg-ok-soft text-ok', submitted: 'bg-amber-soft text-amber', unavailable: 'bg-paper-2 text-muted', missing: 'bg-bad-soft text-bad', not_applicable: 'text-line',
};
const CELL_MARK: Record<CellState, string> = { verified: '✓', submitted: '•', unavailable: 'n/a*', missing: '✕', not_applicable: '' };

export default function Reporting() {
  const { can } = useData();
  const units = useTable('units');
  const indicators = useTable('indicators');
  const values = useTable('indicator_values');
  const thisFy = fiscalYear(new Date());
  const prevFy = fiscalYear(new Date(Date.now() - 365 * 86400e3));
  const [period, setPeriod] = useState(thisFy);
  const [scope, setScope] = useState('');
  const [cell, setCell] = useState<{ u: Unit; i: Indicator } | null>(null);
  if (units.loading || indicators.loading || values.loading) return <Loading />;
  if (values.error) return <ErrorState message={values.error} onRetry={values.reload} />;
  const groups = units.rows.filter((u) => !isOffice(u));
  const focus = units.rows.find((u) => u.id === scope) ?? null;
  const offices = officesUnder(units.rows, focus).sort((a, b) => a.path.localeCompare(b.path));
  const c = completeness(offices, indicators.rows, values.rows, period);
  const exportCsv = () => {
    const rows: (string | number | null)[][] = [['office_code', 'office', 'kind', 'indicator', 'principle', 'name', 'unit', 'period', 'state', 'value', 'quality', 'status', 'note']];
    for (const u of offices) for (const i of indicators.rows) {
      const s = cellState(u, i, values.rows, period);
      if (s.state === 'not_applicable') continue;
      rows.push([u.code, u.name, u.kind, i.code, i.principle, i.name, i.unit, period, s.state, s.value?.value ?? null, s.value?.quality ?? null, s.value?.status ?? null, s.value?.note ?? null]);
    }
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `post4planet-indicators-${period}${focus ? `-${focus.code}` : ''}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="fade-in">
      <PageHeader kicker="Reporting" title="Indicator completeness by office" actions={<button className="btn btn-ghost btn-sm" onClick={exportCsv}><Download className="size-4" aria-hidden />Export CSV</button>}>
        Twelve indicators adapted from BRSR principles 3, 6, 8 and 9 for a postal network. This is not the official BRSR format and is not assured. Missing values stay missing: totals say how many offices they cover.
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-3">
        <Field label="Period" htmlFor="r-p"><select id="r-p" className="input !w-auto" value={period} onChange={(e) => setPeriod(e.target.value)}><option>{thisFy}</option><option>{prevFy}</option></select></Field>
        <Field label="Part of the network" htmlFor="r-s"><select id="r-s" className="input !w-auto" value={scope} onChange={(e) => setScope(e.target.value)}><option value="">Everything you can see</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Applicable cells" value={num(c.applicable)} />
        <Stat label="Verified" value={num(c.counts.verified)} tone="ok" />
        <Stat label="Submitted" value={num(c.counts.submitted)} tone="warn" />
        <Stat label="Declared unavailable" value={num(c.counts.unavailable)} />
        <Stat label="Missing" value={num(c.counts.missing)} tone={c.counts.missing ? 'bad' : 'ok'} sub={c.reportedPct === null ? undefined : `${c.reportedPct.toFixed(0)}% reported`} />
      </div>
      <Section title="Matrix" className="mt-4" aside={<div className="flex flex-wrap gap-1 text-xs">{(['verified', 'submitted', 'unavailable', 'missing'] as CellState[]).map((s) => <span key={s} className={clsx('chip', CELL_CLASS[s])}>{CELL_MARK[s]} {CELL_LABEL[s]}</span>)}</div>}>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Indicator completeness matrix">
          <table className="grid-table min-w-[900px]">
            <thead><tr><th>Office</th>{indicators.rows.map((i) => <th key={i.code} className="text-center" title={i.name}>{i.code}</th>)}</tr></thead>
            <tbody>
              {offices.map((u) => (
                <tr key={u.id}>
                  <td className="whitespace-nowrap">{u.name} <span className="text-xs text-muted">{u.code}</span></td>
                  {indicators.rows.map((i) => {
                    const s = cellState(u, i, values.rows, period);
                    const label = `${u.name}, ${i.name}: ${CELL_LABEL[s.state]}${s.value?.value !== null && s.value ? ` ${s.value.value} ${i.unit}` : ''}`;
                    if (s.state === 'not_applicable') return <td key={i.code} aria-label={label} />;
                    return <td key={i.code} className="p-0.5 text-center"><button className={clsx('w-full rounded px-1 py-0.5 text-xs font-semibold', CELL_CLASS[s.state])} aria-label={label} title={label} onClick={() => setCell({ u, i })}>{CELL_MARK[s.state]}</button></td>;
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th>Total (offices covered)</th>{indicators.rows.map((i) => {
              if (i.kind !== 'numeric') return <td key={i.code} />;
              const t = totalOf(i.code, offices, values.rows, period);
              const applicable = offices.filter((o) => i.applies_to.includes(o.kind)).length;
              return <td key={i.code} className="num text-center text-xs">{num(t.total)}<br /><span className={t.covered < applicable ? 'text-bad' : 'text-muted'}>{t.covered}/{applicable}</span></td>;
            })}</tr></tfoot>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">* Declared unavailable: the office stated the figure cannot be produced (for example, no generator log). It is counted separately from missing and never as zero.</p>
      </Section>
      <Sheet open={!!cell} onClose={() => setCell(null)} title={cell ? `${cell.i.code} · ${cell.u.name}` : ''}>
        {cell && <CellDetail u={cell.u} i={cell.i} period={period} existing={cellState(cell.u, cell.i, values.rows, period).value} canSubmit={can('indicator.submit')} onDone={() => setCell(null)} />}
      </Sheet>
    </div>
  );
}

function CellDetail({ u, i, period, existing, canSubmit, onDone }: { u: Unit; i: Indicator; period: string; existing: IndicatorValue | null; canSubmit: boolean; onDone: () => void }) {
  const { backend, identity } = useData();
  const { run, busy } = useAction();
  const [f, setF] = useState({ value: '', quality: 'measured' as IndicatorValue['quality'], note: '' });
  return (
    <div className="space-y-3 text-sm">
      <p>{i.name}{i.unit && ` (${i.unit})`} · principle {i.principle}</p>
      {existing ? (
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <div><dt className="text-muted">Value</dt><dd className="num">{existing.value === null ? 'unavailable' : `${num(Number(existing.value))} ${i.unit}`}</dd></div>
          <div><dt className="text-muted">Quality</dt><dd>{existing.quality}</dd></div>
          <div><dt className="text-muted">Status</dt><dd><Chip tone={existing.status === 'verified' ? 'ok' : 'warn'}>{existing.status}</Chip></dd></div>
          {existing.note && <div><dt className="text-muted">Note</dt><dd>{existing.note}</dd></div>}
        </dl>
      ) : canSubmit ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
          await backend.insert('indicator_values', { id: crypto.randomUUID(), org_id: identity.orgId, unit_id: u.id, indicator: i.code, period, value: f.quality === 'unavailable' ? null : Number(f.value), quality: f.quality, note: f.note });
          onDone();
        }, 'Value submitted for verification.'); }}>
          <Field label="Quality" htmlFor="iv-q"><select id="iv-q" className="input" value={f.quality} onChange={(e) => setF({ ...f, quality: e.target.value as IndicatorValue['quality'] })}><option value="measured">Measured</option><option value="estimated">Estimated</option><option value="unavailable">Cannot be produced (unavailable)</option></select></Field>
          {f.quality !== 'unavailable' && <Field label={i.kind === 'boolean' ? 'Value (1 = yes, 0 = no)' : `Value${i.unit ? ` (${i.unit})` : ''}`} htmlFor="iv-v"><input id="iv-v" inputMode="decimal" required className="input num" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value.replace(/[^\d.]/g, '') })} /></Field>}
          <Field label="Note or source" htmlFor="iv-n"><input id="iv-n" className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <button className="btn btn-primary" disabled={busy}>Submit value</button>
        </form>
      ) : <p className="text-muted">Missing. Postmasters, division managers and administrators can submit it.</p>}
    </div>
  );
}
