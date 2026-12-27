import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useAction, useData, useNames, useTable } from '../data/context';
import type { Vehicle } from '../data/types';
import { isOffice } from '../domain/network';
import { MonthlyBars } from '../ui/charts';
import { Basis, Chip, Denied, Empty, ErrorState, Field, Loading, PageHeader, Section, Sheet, Stat, dateOnly, inr, num } from '../ui/ui';

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export default function Fleet() {
  const { can } = useData();
  const vehicles = useTable('vehicles');
  const logs = useTable('fuel_logs');
  const units = useTable('units');
  const names = useNames();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  if (!can('fleet.manage') && !can('fuel.log')) return <Denied what="Fleet and fuel are for fleet managers, division managers and administrators." />;
  if (vehicles.loading || logs.loading) return <Loading />;
  if (logs.error) return <ErrorState message={logs.error} onRetry={logs.reload} />;
  const unit = (id: string | null) => units.rows.find((u) => u.id === id)?.name ?? '—';
  const flagged = logs.rows.filter((l) => l.flagged);
  const litres = logs.rows.reduce((a, l) => a + Number(l.litres), 0);
  const km = logs.rows.reduce((a, l) => a + Number(l.distance_km ?? 0), 0);
  const current = vehicles.rows.find((v) => v.id === open);
  return (
    <div className="fade-in">
      <PageHeader kicker="Fleet and fuel" title="Mail vehicles, fuel and efficiency" actions={can('fleet.manage') && <button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />Add vehicle</button>}>
        Efficiency is computed by the database from consecutive odometer readings. A fill far from the vehicle's own usual km/l is flagged as a question for review, not rejected and not an accusation.
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Vehicles" value={num(vehicles.rows.length)} sub={`${vehicles.rows.filter((v) => v.fuel === 'electric').length} electric`} />
        <Stat label="Fuel logged" value={`${num(litres)} L`} sub={<Basis kind="fictional" />} />
        <Stat label="Distance between fills" value={`${num(km)} km`} />
        <Stat label="Flagged fills" value={num(flagged.length)} tone={flagged.length ? 'warn' : 'ok'} />
      </div>
      <Section title="Vehicles" className="mt-4">
        {vehicles.rows.length === 0 ? <Empty title="No vehicles">Add the vehicles based at offices in your jurisdiction.</Empty> : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Vehicles">
            <table className="grid-table min-w-[640px]">
              <thead><tr><th>Vehicle</th><th>Base</th><th>Fuel</th><th className="text-right">Fills</th><th className="text-right">Usual km/l</th><th className="text-right">Latest km/l</th><th>Review</th></tr></thead>
              <tbody>{vehicles.rows.map((v) => {
                const mine = logs.rows.filter((l) => l.vehicle_id === v.id).sort((a, b) => (a.filled_on < b.filled_on ? -1 : 1));
                const eff = mine.filter((l) => l.km_per_litre !== null).map((l) => Number(l.km_per_litre));
                return (
                  <tr key={v.id}>
                    <td><button className="font-medium underline" onClick={() => setOpen(v.id)}>{v.label}</button></td><td>{unit(v.unit_id)}</td><td>{v.fuel}</td>
                    <td className="num text-right">{v.fuel === 'electric' ? '—' : mine.length}</td>
                    <td className="num text-right">{v.fuel === 'electric' ? 'logged as electricity' : num(median(eff), 1)}</td>
                    <td className="num text-right">{num(eff[eff.length - 1] ?? null, 1)}</td>
                    <td>{mine.some((l) => l.flagged) ? <Chip tone="warn">{mine.filter((l) => l.flagged).length} flagged</Chip> : <Chip tone="ok">none</Chip>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title="Flagged for review" className="mt-4">
        {flagged.length === 0 ? <p className="text-sm text-muted">No fills are outside 0.6–1.6 × their vehicle's usual efficiency.</p> : (
          <ul className="divide-y divide-line text-sm">{flagged.map((l) => <li key={l.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{vehicles.rows.find((v) => v.id === l.vehicle_id)?.label} · {dateOnly(l.filled_on)} · {l.flag_reason}</span><span className="text-xs text-muted">logged by {names(l.submitted_by)}</span></li>)}</ul>
        )}
        <p className="mt-2 text-xs text-muted">Common honest causes: a missed fill between two logs, an odometer typo, a long idle in traffic, or a different driver or route.</p>
      </Section>
      <Sheet open={!!current} onClose={() => setOpen(null)} title={current?.label ?? ''}>
        {current && <VehicleDetail v={current} />}
      </Sheet>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a vehicle"><AddVehicle onDone={() => setAdding(false)} /></Sheet>
    </div>
  );
}

function VehicleDetail({ v }: { v: Vehicle }) {
  const logs = useTable('fuel_logs');
  const mine = logs.rows.filter((l) => l.vehicle_id === v.id).sort((a, b) => (a.filled_on < b.filled_on ? -1 : 1));
  if (v.fuel === 'electric') return <p className="text-sm text-muted">Electric vehicles are not logged as fuel; their charging is part of the base office's electricity.</p>;
  return (
    <div className="space-y-3 text-sm">
      <MonthlyBars title={`${v.label} efficiency per fill`} unit="km per litre" points={mine.map((l) => ({ label: l.filled_on.slice(5), value: l.km_per_litre === null ? null : Number(l.km_per_litre), note: l.flagged ? 'flagged' : undefined }))} />
      <p className="text-xs text-muted">The first fill has no efficiency (no previous odometer reading), shown as missing rather than zero.</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Fuel log">
        <table className="grid-table min-w-[480px]"><thead><tr><th>Date</th><th className="text-right">Litres</th><th className="text-right">Odometer</th><th className="text-right">km</th><th className="text-right">km/l</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{[...mine].reverse().map((l) => <tr key={l.id} className={l.flagged ? 'bg-amber-soft' : ''}><td>{dateOnly(l.filled_on)}</td><td className="num text-right">{num(Number(l.litres), 2)}</td><td className="num text-right">{num(Number(l.odometer_km), 1)}</td><td className="num text-right">{num(l.distance_km, 1)}</td><td className="num text-right">{num(l.km_per_litre, 2)}</td><td className="num text-right">{inr(l.cost_inr)}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

function AddVehicle({ onDone }: { onDone: () => void }) {
  const { backend, identity } = useData();
  const units = useTable('units');
  const { run, busy } = useAction();
  const [f, setF] = useState({ unit: '', label: '', kind: 'van' as Vehicle['kind'], fuel: 'diesel' as Vehicle['fuel'] });
  return (
    <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); run(async () => { if (!f.unit) throw new Error('Choose the base office.'); await backend.insert('vehicles', { org_id: identity.orgId, unit_id: f.unit, label: f.label.trim(), kind: f.kind, fuel: f.fuel }); onDone(); }, 'Vehicle added.'); }}>
      <Field label="Base office" htmlFor="av-u"><select id="av-u" className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}><option value="">Choose…</option>{units.rows.filter(isOffice).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="Label" htmlFor="av-l"><input id="av-l" className="input" required minLength={2} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Kind" htmlFor="av-k"><select id="av-k" className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Vehicle['kind'] })}><option value="two_wheeler">Two-wheeler</option><option value="van">Van</option><option value="truck">Truck</option><option value="electric_van">Electric van</option><option value="other">Other</option></select></Field>
        <Field label="Fuel" htmlFor="av-f"><select id="av-f" className="input" value={f.fuel} onChange={(e) => setF({ ...f, fuel: e.target.value as Vehicle['fuel'] })}><option value="diesel">Diesel</option><option value="petrol">Petrol</option><option value="cng">CNG</option><option value="electric">Electric</option></select></Field>
      </div>
      <div className="flex justify-end"><button className="btn btn-primary" disabled={busy}>Add vehicle</button></div>
    </form>
  );
}
