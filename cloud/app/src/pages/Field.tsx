import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertOctagon, CalendarCheck, Fuel, ScanText } from 'lucide-react';
import { useAction, useData, useTable } from '../data/context';
import { captureEvidence } from '../data/evidence';
import { recognise, suggestFields } from '../data/ocr';
import type { Disruption, DisruptionKind } from '../data/types';
import { isOffice, recentMondays } from '../domain/network';
import { Denied, Field as F, Loading, PageHeader, Section, dateOnly, when } from '../ui/ui';

const KINDS: [DisruptionKind, string][] = [['power', 'Power cut'], ['flood', 'Flooding or waterlogging'], ['heat', 'Extreme heat'], ['staff', 'Staff absence'], ['connectivity', 'Network or system down'], ['vehicle', 'Vehicle breakdown'], ['building', 'Building damage'], ['other', 'Other']];

export default function Field() {
  const { can } = useData();
  const units = useTable('units');
  const [params] = useSearchParams();
  const offices = units.rows.filter(isOffice);
  const [office, setOffice] = useState(params.get('office') ?? '');
  if (!can('service.report') && !can('disruption.report') && !can('fuel.log')) return <Denied what="Field entry is for postmasters, field staff and fleet managers." />;
  if (units.loading) return <Loading />;
  const chosen = office || (offices.length === 1 ? offices[0].id : '');
  return (
    <div className="fade-in">
      <PageHeader kicker="Field" title="Report from the office or the road">
        Works without a connection. In a cloud workspace each entry is kept on this device and sent when the network returns, exactly once.
      </PageHeader>
      {(can('service.report') || can('disruption.report')) && (
        <div className="mb-4 max-w-md"><F label="Office" htmlFor="f-office"><select id="f-office" className="input" value={chosen} onChange={(e) => setOffice(e.target.value)}>
          <option value="">Choose an office…</option>{offices.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.code})</option>)}
        </select></F></div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        {can('service.report') && <WeeklyReport office={chosen} />}
        {can('disruption.report') && <DisruptionForm office={chosen} />}
        {can('fuel.log') && <FuelForm />}
      </div>
      <Mine />
    </div>
  );
}

function WeeklyReport({ office }: { office: string }) {
  const { backend, identity } = useData();
  const { run, busy } = useAction();
  const weeks = recentMondays(new Date(), 4).reverse();
  const [f, setF] = useState({ week: weeks[0], hours: '', onTime: '', days: '6', accessible: 'yes', note: '' });
  const submit = () => run(async () => {
    if (!office) throw new Error('Choose the office first.');
    if (f.hours === '') throw new Error('Enter the hours the counter was open.');
    await backend.insert('service_reports', { id: crypto.randomUUID(), org_id: identity.orgId, unit_id: office, week_start: f.week, available_hours: Number(f.hours),
      on_time_pct: f.onTime === '' ? null : Number(f.onTime), counter_days: f.days === '' ? null : Number(f.days), accessible: f.accessible === 'unknown' ? null : f.accessible === 'yes', note: f.note });
    setF({ ...f, hours: '', onTime: '', note: '' });
  }, backend.mode === 'cloud' ? 'Saved. It is sent as soon as there is a connection.' : 'Weekly report saved.');
  return (
    <Section title="Weekly service report">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <F label="Week starting" htmlFor="w-week"><select id="w-week" className="input" value={f.week} onChange={(e) => setF({ ...f, week: e.target.value })}>{weeks.map((w) => <option key={w} value={w}>{dateOnly(w)}</option>)}</select></F>
        <div className="grid grid-cols-2 gap-2">
          <F label="Hours open" htmlFor="w-h"><input id="w-h" inputMode="decimal" className="input num" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value.replace(/[^\d.]/g, '') })} /></F>
          <F label="Counter days" htmlFor="w-d"><input id="w-d" inputMode="numeric" className="input num" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value.replace(/\D/g, '') })} /></F>
          <F label="Dispatch on time (%)" htmlFor="w-o" hint="Leave empty if not measured."><input id="w-o" inputMode="decimal" className="input num" value={f.onTime} onChange={(e) => setF({ ...f, onTime: e.target.value.replace(/[^\d.]/g, '') })} /></F>
          <F label="Step-free access usable" htmlFor="w-a"><select id="w-a" className="input" value={f.accessible} onChange={(e) => setF({ ...f, accessible: e.target.value })}><option value="yes">Yes</option><option value="no">No</option><option value="unknown">Not checked</option></select></F>
        </div>
        <F label="Note" htmlFor="w-n"><input id="w-n" className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></F>
        <button className="btn btn-primary w-full" disabled={busy}><CalendarCheck className="size-4" aria-hidden />Save weekly report</button>
      </form>
    </Section>
  );
}

function DisruptionForm({ office }: { office: string }) {
  const { backend, identity, can } = useData();
  const { run, busy } = useAction();
  const local = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
  const [f, setF] = useState({ kind: 'power' as DisruptionKind, severity: 'partial' as Disruption['severity'], started: local(), description: '' });
  const [photo, setPhoto] = useState<File | null>(null);
  const submit = () => run(async () => {
    if (!office) throw new Error('Choose the office first.');
    let photoId: string | null = null;
    if (photo) photoId = (await captureEvidence(backend, identity.orgId, photo, 'photo', office)).id;
    await backend.insert('disruptions', { id: crypto.randomUUID(), org_id: identity.orgId, unit_id: office, kind: f.kind, severity: f.severity, started_at: new Date(f.started).toISOString(), description: f.description, photo_id: photoId });
    setF({ ...f, description: '' }); setPhoto(null);
  }, backend.mode === 'cloud' ? 'Saved. It is sent as soon as there is a connection.' : 'Disruption reported.');
  return (
    <Section title="Report a disruption">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="grid grid-cols-2 gap-2">
          <F label="What happened" htmlFor="d-k"><select id="d-k" className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as DisruptionKind })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></F>
          <F label="Effect on service" htmlFor="d-s"><select id="d-s" className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value as Disruption['severity'] })}><option value="minor">Minor</option><option value="partial">Partial service</option><option value="closed">Office closed</option></select></F>
        </div>
        <F label="Started" htmlFor="d-t"><input id="d-t" type="datetime-local" className="input" value={f.started} onChange={(e) => setF({ ...f, started: e.target.value })} /></F>
        <F label="Description" htmlFor="d-d"><textarea id="d-d" rows={3} className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></F>
        {can('evidence.upload') && <F label="Photo (optional)" htmlFor="d-p" hint="Opens the camera on a phone."><input id="d-p" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="input" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /></F>}
        <button className="btn btn-accent w-full" disabled={busy}><AlertOctagon className="size-4" aria-hidden />Report disruption</button>
      </form>
    </Section>
  );
}

function FuelForm() {
  const { backend, identity, can } = useData();
  const vehicles = useTable('vehicles');
  const { run, busy } = useAction();
  const fleet = vehicles.rows.filter((v) => v.active && v.fuel !== 'electric');
  const [f, setF] = useState({ vehicle: '', date: new Date().toISOString().slice(0, 10), litres: '', odo: '', cost: '' });
  const [receipt, setReceipt] = useState<File | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [suggested, setSuggested] = useState<string | null>(null);
  const read = () => run(async () => {
    if (!receipt) return;
    setReading(0);
    try {
      const r = await recognise(receipt, setReading);
      const s = suggestFields(r.text);
      setF((x) => ({ ...x, litres: s.litres?.toString() ?? x.litres, odo: s.odometer_km?.toString() ?? x.odo, cost: s.cost_inr?.toString() ?? x.cost, date: s.filled_on ?? x.date }));
      setSuggested(`OCR suggested: ${[s.litres && `${s.litres} L`, s.odometer_km && `odometer ${s.odometer_km}`, s.cost_inr && `₹${s.cost_inr}`, s.filled_on].filter(Boolean).join(', ') || 'nothing recognisable'}. Check every figure against the receipt.`);
    } finally { setReading(null); }
  });
  const submit = () => run(async () => {
    if (!f.vehicle) throw new Error('Choose the vehicle.');
    if (!f.litres || !f.odo) throw new Error('Enter litres and the odometer reading.');
    let evidenceId: string | null = null;
    if (receipt && can('evidence.upload')) evidenceId = (await captureEvidence(backend, identity.orgId, receipt, 'fuel_receipt', fleet.find((v) => v.id === f.vehicle)!.unit_id, suggested ? { engine: 'tesseract.js (in browser)', note: suggested } : {})).id;
    await backend.insert('fuel_logs', { id: crypto.randomUUID(), org_id: identity.orgId, vehicle_id: f.vehicle, filled_on: f.date, litres: Number(f.litres), odometer_km: Number(f.odo), cost_inr: f.cost === '' ? null : Number(f.cost), evidence_id: evidenceId });
    setF({ ...f, litres: '', odo: '', cost: '' }); setReceipt(null); setSuggested(null);
  }, backend.mode === 'cloud' ? 'Saved. It is sent as soon as there is a connection.' : 'Fuel fill logged.');
  return (
    <Section title="Fuel fill">
      {fleet.length === 0 ? <p className="text-sm text-muted">No fuel vehicles in your jurisdiction.</p> : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <F label="Vehicle" htmlFor="fu-v"><select id="fu-v" className="input" value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })}><option value="">Choose…</option>{fleet.map((v) => <option key={v.id} value={v.id}>{v.label} ({v.fuel})</option>)}</select></F>
          {can('evidence.upload') && <F label="Receipt photo (optional)" htmlFor="fu-r"><input id="fu-r" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="input" onChange={(e) => { setReceipt(e.target.files?.[0] ?? null); setSuggested(null); }} /></F>}
          {receipt && <button type="button" className="btn btn-ghost btn-sm" disabled={busy || reading !== null} onClick={read}><ScanText className="size-4" aria-hidden />Read the receipt in this browser</button>}
          {reading !== null && <p className="text-sm text-muted" role="status">Reading… {Math.round(reading * 100)}%</p>}
          {suggested && <p className="rounded-md bg-amber-soft p-2 text-xs text-amber" role="status">{suggested}</p>}
          <div className="grid grid-cols-2 gap-2">
            <F label="Date" htmlFor="fu-d"><input id="fu-d" type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></F>
            <F label="Litres" htmlFor="fu-l"><input id="fu-l" inputMode="decimal" className="input num" value={f.litres} onChange={(e) => setF({ ...f, litres: e.target.value.replace(/[^\d.]/g, '') })} /></F>
            <F label="Odometer (km)" htmlFor="fu-o"><input id="fu-o" inputMode="decimal" className="input num" value={f.odo} onChange={(e) => setF({ ...f, odo: e.target.value.replace(/[^\d.]/g, '') })} /></F>
            <F label="Amount (₹)" htmlFor="fu-c"><input id="fu-c" inputMode="decimal" className="input num" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value.replace(/[^\d.]/g, '') })} /></F>
          </div>
          <button className="btn btn-primary w-full" disabled={busy}><Fuel className="size-4" aria-hidden />Log fuel fill</button>
        </form>
      )}
    </Section>
  );
}

function Mine() {
  const { identity } = useData();
  const reports = useTable('service_reports');
  const disruptions = useTable('disruptions');
  const fuel = useTable('fuel_logs');
  const units = useTable('units');
  const name = (id: string | null) => units.rows.find((u) => u.id === id)?.name ?? '—';
  const items = [
    ...reports.rows.filter((r) => r.submitted_by === identity.userId).map((r) => ({ at: r.created_at, text: `Weekly report · ${name(r.unit_id)} · week of ${dateOnly(r.week_start)}`, status: r.status })),
    ...disruptions.rows.filter((d) => d.reported_by === identity.userId).map((d) => ({ at: d.created_at, text: `Disruption · ${d.kind} · ${name(d.unit_id)}`, status: (d as { _queued?: string })._queued ? 'not yet synced' : d.status })),
    ...fuel.rows.filter((l) => l.submitted_by === identity.userId).map((l) => ({ at: l.created_at, text: `Fuel · ${l.litres} L${l.flagged ? ' · flagged for review' : ''}`, status: l.flagged ? 'flagged' : 'logged' })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 12);
  return (
    <Section title="Your recent entries" className="mt-4">
      {items.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
        <ul className="divide-y divide-line text-sm">{items.map((x, i) => <li key={i} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{x.text}</span><span className="text-xs text-muted">{when(x.at)} · {x.status}</span></li>)}</ul>
      )}
    </Section>
  );
}
