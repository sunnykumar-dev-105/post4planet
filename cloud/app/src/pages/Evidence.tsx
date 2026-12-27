import { useEffect, useState } from 'react';
import { Camera, ScanText } from 'lucide-react';
import { useAction, useData, useNames, useTable } from '../data/context';
import { captureEvidence } from '../data/evidence';
import { recognise, suggestFields, type Suggested } from '../data/ocr';
import type { Evidence as Ev, IndicatorValue } from '../data/types';
import { fiscalYear } from '../data/local/seed';
import { isOffice } from '../domain/network';
import { Chip, Denied, Empty, ErrorState, Field, Loading, PageHeader, Section, Sheet, when, type Tone } from '../ui/ui';

const STATUS_TONE: Record<Ev['status'], Tone> = { uploaded: 'warn', confirmed: 'info', verified: 'ok', rejected: 'bad' };
const KIND_LABEL: Record<Ev['kind'], string> = { bill: 'Electricity or water bill', meter: 'Meter photo', photo: 'Site photo', fuel_receipt: 'Fuel receipt', document: 'Document', certificate: 'Certificate' };

export default function EvidencePage() {
  const { can } = useData();
  const ev = useTable('evidence');
  const units = useTable('units');
  const names = useNames();
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<'todo' | 'all'>('todo');
  if (!can('evidence.upload') && !can('evidence.confirm')) return <Denied what="Evidence is captured by offices, field staff and fleet managers; verifiers check it under Verification." />;
  if (ev.loading) return <Loading />;
  const unit = new Map(units.rows.map((s) => [s.id, s.name]));
  const rows = ev.rows.filter((e) => filter === 'all' || (can('evidence.confirm') ? e.status === 'uploaded' : e.status !== 'verified'));
  const current = ev.rows.find((e) => e.id === open);
  return (
    <div className="fade-in">
      <PageHeader kicker="Evidence" title="Bills, receipts and photos, confirmed by people">
        Text is read from photos inside this browser; no image is sent to an OCR service. A person confirms every figure, and a verifier who did neither the upload nor the confirmation checks it.
      </PageHeader>
      {ev.error && <ErrorState message={ev.error} onRetry={ev.reload} />}
      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        {can('evidence.upload') ? <Upload onUploaded={(id) => setOpen(id)} /> : <Section title="Capture"><p className="text-sm text-muted">Your role confirms evidence; it does not capture it.</p></Section>}
        <Section title="Evidence" aside={
          <div className="flex gap-1" role="group" aria-label="Filter">
            <button className={`btn btn-sm ${filter === 'todo' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={filter === 'todo'} onClick={() => setFilter('todo')}>{can('evidence.confirm') ? 'To confirm' : 'In progress'}</button>
            <button className={`btn btn-sm ${filter === 'all' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
          </div>}>
          {rows.length === 0 ? <Empty title={filter === 'todo' ? 'Nothing waiting' : 'No evidence yet'}>Capture a bill or receipt to start.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {rows.map((e) => (
                <li key={e.id}><button className="flex w-full flex-wrap items-center justify-between gap-2 py-2 text-left hover:bg-mist" onClick={() => setOpen(e.id)}>
                  <span><span className="font-medium">{KIND_LABEL[e.kind]}</span> <span className="text-muted">· {unit.get(e.unit_id ?? '') ?? 'no office'} · {names(e.submitted_by)} · {when(e.created_at)}</span></span>
                  <Chip tone={STATUS_TONE[e.status]}>{e.status}</Chip>
                </button></li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      <Sheet open={!!current} onClose={() => setOpen(null)} title={current ? KIND_LABEL[current.kind] : ''}>
        {current && <EvidenceDetail ev={current} onDone={() => setOpen(null)} />}
      </Sheet>
    </div>
  );
}

function Upload({ onUploaded }: { onUploaded: (id: string) => void }) {
  const { backend, identity } = useData();
  const units = useTable('units');
  const { run, busy } = useAction();
  const [kind, setKind] = useState<Ev['kind']>('bill');
  const [unitId, setUnitId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [useOcr, setUseOcr] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const image = !!file && file.type.startsWith('image/');
  const ocrKinds: Ev['kind'][] = ['bill', 'meter', 'fuel_receipt'];
  const submit = () => run(async () => {
    if (!file) throw new Error('Choose a photo or PDF first.');
    let ocr: Record<string, unknown> = {};
    if (image && useOcr && ocrKinds.includes(kind)) {
      setProgress(0);
      try {
        const r = await recognise(file, setProgress);
        ocr = { engine: 'tesseract.js (in browser)', text: r.text.slice(0, 4000), confidence: r.confidence, ms: r.ms, suggested: suggestFields(r.text) };
      } catch (e) { ocr = { engine: 'tesseract.js (in browser)', error: String((e as Error).message ?? e) }; }
      finally { setProgress(null); }
    }
    const { id } = await captureEvidence(backend, identity.orgId, file, kind, unitId || null, ocr);
    setFile(null);
    onUploaded(id);
  }, backend.mode === 'cloud' ? 'Saved. It uploads as soon as there is a connection.' : 'Saved in this browser.');
  return (
    <Section title="Capture">
      <div className="space-y-3">
        <Field label="What is it?" htmlFor="ev-kind"><select id="ev-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as Ev['kind'])}>
          {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></Field>
        <Field label="Office" htmlFor="ev-unit"><select id="ev-unit" className="input" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
          <option value="">Not tied to an office</option>{units.rows.filter(isOffice).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></Field>
        <Field label="Photo or PDF (5 MB at most)" htmlFor="ev-file" hint="On a phone this opens the camera. Large photos are reduced before saving.">
          <input id="ev-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {ocrKinds.includes(kind) && (
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={useOcr} onChange={(e) => setUseOcr(e.target.checked)} className="mt-1" />
            <span>Read the text in this browser (OCR) and suggest figures. {file && !image && <span className="text-amber">Text can only be read from photos, not PDFs.</span>}</span></label>
        )}
        {progress !== null && <div role="status" className="text-sm text-muted"><ScanText className="mr-1 inline size-4" aria-hidden />Reading text… {Math.round(progress * 100)}% (the first run loads about 4 MB of OCR data)</div>}
        <button className="btn btn-primary w-full" disabled={busy || !file} onClick={submit}><Camera className="size-4" aria-hidden />Save evidence</button>
      </div>
    </Section>
  );
}

function EvidenceDetail({ ev, onDone }: { ev: Ev; onDone: () => void }) {
  const { backend, can, identity } = useData();
  const units = useTable('units');
  const indicators = useTable('indicators');
  const values = useTable('indicator_values');
  const names = useNames();
  const { run, busy } = useAction();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let live = true; backend.fileUrl(ev).then((u) => live && setUrl(u)); return () => { live = false; }; }, [backend, ev]);
  const ocr = ev.ocr as { text?: string; confidence?: number; suggested?: Suggested; error?: string; engine?: string };
  const sug = ocr.suggested ?? {};
  const fuel = ev.kind === 'fuel_receipt';
  const [f, setF] = useState({
    unit: ev.unit_id ?? '', value: (fuel ? sug.litres : sug.value)?.toString() ?? '', cost: sug.cost_inr?.toString() ?? '', start: (fuel ? sug.filled_on : sug.period_start) ?? '', end: sug.period_end ?? '',
    indicator: '', annual: '', quality: 'measured' as IndicatorValue['quality'],
  });
  const linked = values.rows.filter((v) => v.evidence_id === ev.id);
  const canConfirm = can('evidence.confirm') && ['uploaded', 'confirmed'].includes(ev.status);
  const office = units.rows.find((u) => u.id === f.unit);
  const applicable = office ? indicators.rows.filter((i) => i.applies_to.includes(office.kind)) : [];
  const confirm = () => run(async () => {
    const fields = ['bill', 'meter', 'fuel_receipt'].includes(ev.kind)
      ? { [fuel ? 'litres' : 'quantity']: f.value === '' ? null : Number(f.value), amount_inr: f.cost === '' ? null : Number(f.cost), [fuel ? 'filled_on' : 'period_start']: f.start || null, ...(fuel ? {} : { period_end: f.end || null }), ocr_suggested: sug }
      : { note: 'confirmed as described' };
    await backend.rpc('confirm_evidence', { p_evidence: ev.id, p_fields: fields, p_unit: f.unit || null });
    if (f.indicator && linked.length === 0) {
      if (!f.unit) throw new Error('Choose the office the annual value belongs to.');
      await backend.insert('indicator_values', { id: crypto.randomUUID(), org_id: identity.orgId, unit_id: f.unit, indicator: f.indicator, period: fiscalYear(new Date()),
        value: f.quality === 'unavailable' ? null : Number(f.annual), quality: f.quality, evidence_id: ev.id, note: 'backed by uploaded evidence' });
    }
    onDone();
  }, 'Confirmed. It now waits for independent verification.');
  const hint = (v: unknown, cur: string) => (v !== undefined && String(v) !== cur ? `OCR suggested ${v}` : undefined);
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap gap-2"><Chip tone={STATUS_TONE[ev.status]}>{ev.status}</Chip><Chip>{(ev.bytes / 1024).toFixed(0)} KB</Chip><Chip title={ev.sha256}>sha256 {ev.sha256.slice(0, 10)}…</Chip></div>
      {url ? (ev.mime.startsWith('image/') ? <img src={url} alt={`Uploaded ${KIND_LABEL[ev.kind].toLowerCase()}`} className="max-h-72 rounded-md border border-line" /> : <a href={url} target="_blank" rel="noreferrer" className="underline">Open the PDF</a>)
        : <p className="text-muted">{backend.mode === 'cloud' ? 'The file is not available yet (it may still be uploading from the device that captured it).' : 'No file is stored in this browser for this record (seeded example records have none).'}</p>}
      <dl className="grid grid-cols-3 gap-2 text-xs"><div><dt className="text-muted">Captured by</dt><dd>{names(ev.submitted_by)}</dd></div><div><dt className="text-muted">Confirmed by</dt><dd>{names(ev.confirmed_by)}</dd></div><div><dt className="text-muted">Verified by</dt><dd>{names(ev.verified_by)}</dd></div></dl>
      {ocr.engine && (
        <details className="rounded-md bg-paper-2 p-3"><summary className="cursor-pointer font-semibold">Text read by OCR {ocr.confidence !== undefined && `(confidence ${ocr.confidence}%)`}</summary>
          {ocr.error ? <p className="mt-2 text-bad">OCR failed: {ocr.error}</p> : <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs">{ocr.text || '(no text found)'}</pre>}
          <p className="mt-1 text-xs text-muted">Suggestions are guesses. Check each figure against the image.</p></details>
      )}
      {Object.keys(ev.fields ?? {}).length > 0 && <div className="rounded-md border border-line p-3 text-xs"><div className="mb-1 font-semibold">Confirmed fields</div><pre className="whitespace-pre-wrap">{JSON.stringify(Object.fromEntries(Object.entries(ev.fields).filter(([k]) => k !== 'ocr_suggested')), null, 1)}</pre></div>}
      {linked.map((v) => <p key={v.id} className="text-xs">Backs indicator {v.indicator} {v.period}: {v.value ?? 'unavailable'} · <Chip tone={v.status === 'verified' ? 'ok' : 'warn'}>{v.status}</Chip></p>)}
      {canConfirm && (
        <div className="space-y-3 border-t border-line pt-3">
          <h3 className="font-semibold">Confirm what this shows</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Office" htmlFor="c-u"><select id="c-u" className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value, indicator: '' })}><option value="">Not tied to an office</option>{units.rows.filter(isOffice).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            {['bill', 'meter', 'fuel_receipt'].includes(ev.kind) && <>
              <Field label={fuel ? 'Litres' : 'Quantity (kWh or kL)'} htmlFor="c-v" hint={hint(fuel ? sug.litres : sug.value, f.value)}><input id="c-v" inputMode="decimal" className="input num" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
              <Field label="Amount (₹)" htmlFor="c-c" hint={hint(sug.cost_inr, f.cost)}><input id="c-c" inputMode="decimal" className="input num" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
              <Field label={fuel ? 'Date' : 'Period start'} htmlFor="c-s" hint={hint(fuel ? sug.filled_on : sug.period_start, f.start)}><input id="c-s" type="date" className="input" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
              {!fuel && <Field label="Period end" htmlFor="c-e"><input id="c-e" type="date" className="input" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>}
            </>}
          </div>
          {can('indicator.submit') && office && linked.length === 0 && (
            <details className="rounded-md border border-line p-3"><summary className="cursor-pointer font-semibold">Also record an annual indicator value backed by this file</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <Field label="Indicator" htmlFor="c-i"><select id="c-i" className="input" value={f.indicator} onChange={(e) => setF({ ...f, indicator: e.target.value })}><option value="">None</option>{applicable.map((i) => <option key={i.code} value={i.code}>{i.code} {i.name}</option>)}</select></Field>
                <Field label="Quality" htmlFor="c-q"><select id="c-q" className="input" value={f.quality} onChange={(e) => setF({ ...f, quality: e.target.value as IndicatorValue['quality'] })}><option value="measured">Measured</option><option value="estimated">Estimated</option></select></Field>
                <Field label={`Annual value ${fiscalYear(new Date())}`} htmlFor="c-a"><input id="c-a" inputMode="decimal" className="input num" value={f.annual} onChange={(e) => setF({ ...f, annual: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
              </div>
              <p className="hint">The value can be verified only after this evidence is verified.</p>
            </details>
          )}
          <div className="flex justify-end"><button className="btn btn-primary" disabled={busy} onClick={confirm}>I checked this against the file. Confirm.</button></div>
        </div>
      )}
      {ev.status === 'confirmed' && <p className="text-xs text-muted">Waiting for an independent verifier (not the uploader or the confirmer).</p>}
    </div>
  );
}
