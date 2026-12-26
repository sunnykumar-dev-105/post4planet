import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, Camera, Check, CheckCircle2, CloudOff, Copy, Crop, FileSpreadsheet, FileText, History, Mic, RotateCw, Upload, X } from "lucide-react";
import { api, ApiError, download, fileUrl } from "../lib/api";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { enqueue, uuid } from "../lib/offline";
import { dateTime, human } from "../lib/format";
import { Button, Card, DataTable, Empty, ErrorState, Field, Input, LoadingBlock, Meter, PageHeader, Pill, Select, Textarea, cx, useToast } from "../components/ui";

const KINDS = [
  ["electricity_bill", "Electricity bill"], ["water_bill", "Water bill"], ["fuel_receipt", "Fuel receipt"], ["invoice", "Invoice"], ["receipt", "Receipt"],
  ["meter_photo", "Meter reading"], ["before_photo", "Before photo"], ["after_photo", "After photo"], ["inspection_photo", "Inspection photo"], ["document", "Other document"],
];
const EXTRACTS = new Set(["electricity_bill", "water_bill", "fuel_receipt", "invoice", "receipt", "meter_photo"]);

export default function Evidence() {
  return (
    <Routes>
      <Route index element={<EvidenceList />} />
      <Route path="capture" element={<Capture />} />
      <Route path="import" element={<ImportReadings />} />
      <Route path=":id" element={<EvidenceDetail />} />
    </Routes>
  );
}

function EvidenceList() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const q = params.get("q") ?? "";
  const nav = useNavigate();
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useList<any>(`/evidence/?page_size=100${status ? `&status=${status}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  const STATUSES = [["", "All"], ["extracted", "To confirm"], ["extraction_failed", "Manual entry"], ["confirmed", "To verify"], ["verified", "Verified"], ["duplicate", "Duplicates"], ["rejected", "Rejected"]];
  return (
    <div>
      <PageHeader title="Evidence Hub" subtitle="Original documents and photos, what was read from them, who confirmed them and who verified them."
        actions={<>{can("readings.manage") && <Button icon={<FileSpreadsheet size={16} />} onClick={() => nav("/evidence/import")}>Import spreadsheet</Button>}<Button variant="primary" icon={<Camera size={16} />} onClick={() => nav("/evidence/capture")}>Capture</Button></>} />
      <div className="mb-4 flex flex-col sm:flex-row gap-3 sm:items-center">
        <div className="flex gap-1.5 overflow-x-auto scrollbar-thin">
          {STATUSES.map(([k, l]) => (
            <button key={k} onClick={() => setParams(k ? { status: k } : {})} className={cx("shrink-0 rounded-full px-3 py-1.5 text-[13px] border", status === k ? "bg-navy-800 border-navy-800 text-white" : "border-line bg-surface")}>{l}</button>
          ))}
        </div>
        <Input placeholder="Search text read from documents…" defaultValue={q} onKeyDown={(e) => e.key === "Enter" && setParams({ ...(status && { status }), q: (e.target as HTMLInputElement).value })} className="sm:ml-auto sm:max-w-xs" aria-label="Search evidence" />
      </div>
      <Card pad={false}>
        <div className="p-4">
          {isLoading ? <LoadingBlock /> : error ? <ErrorState error={error} retry={refetch} /> : (
            <DataTable rows={data ?? []} rowKey={(r) => r.id} onRow={(r) => nav(`/evidence/${r.id}`)}
              empty={<Empty icon={<FileText size={22} />} title="No evidence here" action={<Button variant="primary" onClick={() => nav("/evidence/capture")}>Capture your first document</Button>}>Photograph a bill, receipt or meter. Values are read automatically and you confirm them.</Empty>}
              columns={[
                { key: "t", header: "Document", cell: (r) => <div className="min-w-0"><div className="font-medium truncate max-w-[280px]">{r.title || r.original_name}</div><div className="text-[12px] text-muted">{human(r.kind)}</div></div> },
                { key: "s", header: "Status", cell: (r) => <Pill status={r.status} label={STATUS_LABEL[r.status]} /> },
                { key: "site", header: "Site", cell: (r) => r.site_name ?? <span className="text-muted">—</span>, mobileHidden: true },
                { key: "c", header: "Completeness", cell: (r) => <div className="w-28"><Meter label="" value={r.completeness.score} /></div>, mobileHidden: true },
                { key: "f", header: "Flags", cell: (r) => r.flags.length ? <span className="inline-flex items-center gap-1 text-amberleaf text-[12.5px]"><AlertTriangle size={13} />{r.flags.length}</span> : <span className="text-muted">—</span> },
                { key: "by", header: "Submitted", cell: (r) => <span className="text-[12.5px] text-muted">{r.submitted_by_name} · {dateTime(r.created_at)}</span>, mobileHidden: true },
              ]} />
          )}
        </div>
      </Card>
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { extracted: "Awaiting confirmation", extraction_failed: "Manual entry needed", confirmed: "Awaiting verification", verified: "Verified", duplicate: "Exact duplicate", rejected: "Rejected", changes_requested: "Changes requested", uploaded: "Uploaded" };

function CameraCapture({ onCapture, onClose }: { onCapture: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let stream: MediaStream | undefined;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 } } })
      .then((s) => { stream = s; if (video.current) video.current.srcObject = s; })
      .catch(() => setErr("Camera unavailable. Allow camera access, or use Upload instead."));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);
  const snap = () => {
    const v = video.current!;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    c.toBlob((b) => b && onCapture(new File([b], `capture-${Date.now()}.jpg`, { type: "image/jpeg" })), "image/jpeg", 0.92);
  };
  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col">
      <video ref={video} autoPlay playsInline muted className="flex-1 object-contain" aria-label="Camera preview" />
      {err && <p className="absolute top-6 inset-x-6 text-center text-white bg-black/60 rounded-xl p-3">{err}</p>}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-8 p-6 pb-[max(24px,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/70">
        <button onClick={onClose} className="h-12 w-12 rounded-full bg-white/15 text-white grid place-items-center" aria-label="Close camera"><X /></button>
        <button onClick={snap} disabled={!!err} className="h-18 w-18 h-[72px] w-[72px] rounded-full bg-white ring-4 ring-white/40" aria-label="Take photo" />
        <span className="w-12" />
      </div>
    </div>
  );
}

function Capture() {
  const nav = useNavigate();
  const toast = useToast();
  const sites = useList<any>("/sites/?page_size=500");
  const [kind, setKind] = useState("electricity_bill");
  const [site, setSite] = useState("");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>("");
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [consent, setConsent] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const captureRef = useRef<HTMLInputElement>(null);

  const pick = (f: File | undefined | null) => {
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) return setErr("This file is larger than 15 MB.");
    setErr("");
    setFile(f);
    setPreview(f.type.startsWith("image/") ? URL.createObjectURL(f) : "");
  };

  const submit = async () => {
    if (!file) return;
    setBusy(true);
    setErr("");
    const cu = uuid();
    const fields: Record<string, string> = { kind, title, client_uuid: cu, source: "camera" };
    if (site) fields.site = site;
    fields.captured_at = new Date().toISOString();
    const send = async (pos?: GeolocationPosition) => {
      if (pos) Object.assign(fields, { location_consent: "true", latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) });
      const form = new FormData();
      Object.entries(fields).forEach(([k, v]) => form.append(k, v));
      form.append("file", file);
      try {
        const ev = await api<any>("/evidence/", { form });
        nav(`/evidence/${ev.id}`);
      } catch (e) {
        if ((e as ApiError).status === 0) {
          await enqueue({ client_uuid: cu, kind: "evidence", label: `${human(kind)}: ${file.name}`, payload: {}, file: { name: file.name, type: file.type, data: file, fields } });
          toast("Saved offline. It will upload and be read when you reconnect.", "info");
          nav("/evidence");
        } else setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
    };
    if (consent && navigator.geolocation) navigator.geolocation.getCurrentPosition((p) => send(p), () => send(), { timeout: 5000 });
    else send();
  };

  return (
    <div className="max-w-3xl">
      <PageHeader title="Capture evidence" subtitle="The original is kept unchanged. Anything read from it stays a suggestion until you confirm it." />
      <div className="grid gap-4">
        <Card title="1 · What is it?">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Evidence type">
            {KINDS.map(([k, l]) => (
              <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={cx("rounded-xl border px-3 py-2.5 text-left text-[13.5px]", kind === k ? "border-navy-600 bg-navy-50 dark:bg-navy-900/40 font-medium" : "border-line bg-surface")}>
                {l}{EXTRACTS.has(k) && <span className="block text-[11px] text-muted font-normal">values read automatically</span>}
              </button>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 gap-3 mt-4">
            <Field label="Where does it belong?" id="site"><Select id="site" value={site} onChange={(e) => setSite(e.target.value)}><option value="">Choose later</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{"· ".repeat(s.depth)}{s.name}</option>)}</Select></Field>
            <Field label="Title" id="title" hint="optional"><Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. April bill, Library" /></Field>
          </div>
        </Card>
        <Card title="2 · Photograph or upload">
          {!file ? (
            <div className="grid sm:grid-cols-2 gap-3">
              <button onClick={() => (navigator.mediaDevices && window.matchMedia("(pointer:fine)").matches ? setCamera(true) : captureRef.current?.click())} className="rounded-2xl border-2 border-dashed border-navy-300 p-8 text-center hover:bg-navy-50 dark:hover:bg-navy-900/30">
                <Camera className="mx-auto text-navy-600" size={28} /><div className="mt-2 font-medium">Use camera</div><div className="text-[12.5px] text-muted">Flat, well lit, whole page in frame</div>
              </button>
              <button onClick={() => inputRef.current?.click()} className="rounded-2xl border-2 border-dashed border-line p-8 text-center hover:bg-[var(--surface-2)]"
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
                <Upload className="mx-auto text-muted" size={28} /><div className="mt-2 font-medium">Upload a file</div><div className="text-[12.5px] text-muted">JPG, PNG, PDF · up to 15 MB · or drop here</div>
              </button>
              <input ref={inputRef} type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => pick(e.target.files?.[0])} />
              <input ref={captureRef} type="file" hidden accept="image/*" capture="environment" onChange={(e) => pick(e.target.files?.[0])} />
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              {preview ? <img src={preview} alt="Selected evidence" className="w-full sm:w-64 rounded-xl border border-line object-contain max-h-80" /> : <div className="w-full sm:w-64 h-40 grid place-items-center rounded-xl border border-line"><FileText size={32} className="text-muted" /></div>}
              <div className="flex-1 space-y-3">
                <div className="text-sm"><span className="font-medium">{file.name}</span> <span className="text-muted">· {(file.size / 1024).toFixed(0)} KB</span></div>
                <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" /> Attach my current location (optional). Location helps reviewers but does not prove where a photo was taken.</label>
                <div className="flex gap-2"><Button onClick={() => { setFile(null); setPreview(""); }}>Choose another</Button><Button variant="primary" loading={busy} onClick={submit}>{EXTRACTS.has(kind) ? "Upload and read values" : "Upload"}</Button></div>
              </div>
            </div>
          )}
          {err && <p role="alert" className="mt-3 text-sm text-clay">{err}</p>}
          {!navigator.onLine && <p className="mt-3 text-[13px] inline-flex items-center gap-1.5 text-muted"><CloudOff size={14} /> You are offline. The file will be saved on this device and uploaded later.</p>}
        </Card>
      </div>
      {camera && <CameraCapture onClose={() => setCamera(false)} onCapture={(f) => { pick(f); setCamera(false); }} />}
    </div>
  );
}

function useVoice(onText: (t: string) => void) {
  const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const [listening, setListening] = useState(false);
  if (!SR) return null;
  return {
    listening,
    start: (lang = "en-IN") => {
      const r = new SR();
      r.lang = lang;
      r.interimResults = false;
      r.onresult = (e: any) => onText(e.results[0][0].transcript);
      r.onend = () => setListening(false);
      setListening(true);
      r.start();
    },
  };
}

function spokenNumber(t: string) {
  const cleaned = t.toLowerCase().replace(/point/g, ".").replace(/[^0-9.]/g, "");
  return cleaned || t;
}

function FieldRow({ f, value, onChange, onFocus, active }: { f: any; value: string; onChange: (v: string) => void; onFocus: () => void; active: boolean }) {
  const voice = useVoice((t) => onChange(f.key === "period" || f.key === "consumer_number" ? t : spokenNumber(t)));
  const warn = f.uncertain || f.messages?.length;
  return (
    <div className={cx("rounded-xl border p-3 transition-colors", active ? "border-navy-500 bg-navy-50/60 dark:bg-navy-900/30" : warn ? "border-amber-300 bg-amber-50/60 dark:bg-amber-950/30" : "border-line")}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <label htmlFor={`f-${f.key}`} className="text-[13px] font-medium">{f.label}{f.unit && <span className="text-muted font-normal"> · {f.unit}</span>}</label>
        <span className={cx("text-[11.5px] tnum", warn ? "text-amberleaf" : "text-navy-600 dark:text-navy-300")}>{f.value ? `${Math.round(f.confidence * 100)}% sure` : "not found"}</span>
      </div>
      <div className="flex gap-2">
        <Input id={`f-${f.key}`} value={value} onChange={(e) => onChange(e.target.value)} onFocus={onFocus} placeholder={f.key === "period" ? "YYYY-MM-DD/YYYY-MM-DD" : f.key === "date" ? "YYYY-MM-DD" : ""} />
        {voice && <Button type="button" variant="ghost" onClick={() => voice.start()} aria-label={`Speak ${f.label}`} className={voice.listening ? "text-clay" : ""}><Mic size={16} /></Button>}
      </div>
      {f.raw_text && <div className="mt-1 text-[11.5px] text-muted truncate">Read from: “{f.raw_text}”</div>}
      {f.messages?.map((m: string) => <div key={m} className="mt-1 text-[12px] text-amber-800 dark:text-amber-300 flex gap-1"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{m}</div>)}
      {f.corrected && <div className="mt-1 text-[11.5px] text-muted">Corrected from “{f.original_value || "blank"}”</div>}
    </div>
  );
}

function EvidenceDetail() {
  const { id } = useParams();
  const { can, me } = useAuth();
  const nav = useNavigate();
  const { data: ev, isLoading, error, refetch } = useGet<any>(`/evidence/${id}/`);
  const sites = useList<any>("/sites/?page_size=500");
  const meters = useList<any>(can("readings.view") ? "/meters/" : null);
  const history = useGet<any[]>(`/evidence/${id}/history/`);
  const [values, setValues] = useState<Record<string, string>>({});
  const [site, setSite] = useState("");
  const [meter, setMeter] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [crop, setCrop] = useState<number[] | null>(null);
  const [rotate, setRotate] = useState(0);
  const [note, setNote] = useState("");

  // Initialise the editable form once per evidence version, so background refetches never wipe user input.
  const formKey = ev ? `${ev.id}:${ev.version}:${ev.fields_extracted.length}` : "";
  useEffect(() => {
    if (ev) {
      setValues(Object.fromEntries(ev.fields_extracted.map((f: any) => [f.key, f.value])));
      setSite(ev.site ? String(ev.site) : "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formKey]);

  const confirm = useAct(() => post(`/evidence/${id}/confirm/`, { fields: values, site, meter }), { success: "Confirmed. A reviewer will verify it.", invalidate: [["/evidence"]] });
  const review = useAct((decision: string) => post(`/evidence/${id}/review/`, { decision, note }), { success: "Review recorded", invalidate: [["/evidence"]] });
  const reread = useAct(() => post(`/evidence/${id}/reextract/`, { crop, rotate }), { success: "Read again", invalidate: [[`/evidence/${id}/`]], onSuccess: () => setCrop(null) });

  if (isLoading) return <LoadingBlock rows={6} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const editable = ["extracted", "extraction_failed", "changes_requested", "uploaded"].includes(ev.status) && ev.created_by === me?.id;
  const canReview = can("evidence.verify") && ev.status === "confirmed" && ev.created_by !== me?.id && ev.confirmed_by !== me?.id;
  const isImage = ev.content_type.startsWith("image/");
  const box = ev.fields_extracted.find((f: any) => f.key === focus)?.box;

  return (
    <div>
      <PageHeader eyebrow={human(ev.kind)} title={ev.title || ev.original_name}
        subtitle={<span className="inline-flex flex-wrap items-center gap-2"><Pill status={ev.status} label={STATUS_LABEL[ev.status]} /> Submitted by {ev.submitted_by_name} · {dateTime(ev.created_at)}</span>}
        actions={<Button onClick={() => download(`/evidence/${ev.id}/download/`)}>Download original</Button>} />
      {ev.flags.length > 0 && (
        <div className="mb-4 space-y-2">
          {ev.flags.map((f: string) => <div key={f} className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 p-3 text-sm"><Copy size={16} className="text-amberleaf mt-0.5 shrink-0" />{f}{ev.duplicate_of && <Link to={`/evidence/${ev.duplicate_of}`} className="ml-auto underline shrink-0">Open original</Link>}</div>)}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Original" subtitle={`${(ev.size / 1024).toFixed(0)} KB · SHA-256 ${ev.sha256.slice(0, 12)}…`}
          action={editable && isImage && EXTRACTS.has(ev.kind) && (
            <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setRotate((r) => (r + 90) % 360)} aria-label="Rotate"><RotateCw size={15} /></Button>{(crop || rotate) ? <Button size="sm" variant="primary" icon={<Crop size={14} />} loading={reread.isPending} onClick={() => reread.mutate(undefined)}>Read selection</Button> : null}</div>
          )}>
          {isImage ? (
            <CropImage src={fileUrl(ev.id)} rotate={rotate} crop={crop} onCrop={editable ? setCrop : undefined} highlight={box} naturalW={ev.width} naturalH={ev.height} />
          ) : ev.content_type === "application/pdf" ? (
            <iframe src={fileUrl(ev.id)} title="Original PDF" className="w-full h-[520px] rounded-xl border border-line" />
          ) : <Empty title="Preview unavailable">Download the original to view it.</Empty>}
          {ev.quality?.warnings?.length > 0 && <ul className="mt-3 space-y-1 text-[12.5px] text-amber-800 dark:text-amber-300">{ev.quality.warnings.map((w: string) => <li key={w} className="flex gap-1.5"><AlertTriangle size={13} className="mt-0.5" />{w}</li>)}</ul>}
          {editable && isImage && <p className="mt-2 text-[12px] text-muted">Drag on the image to select the part to read, or rotate it, then choose “Read selection”.</p>}
          {ev.location_consent && ev.latitude && <p className="mt-2 text-[12px] text-muted">Location shared by submitter: {ev.latitude}, {ev.longitude} (not proof of where the photo was taken).</p>}
        </Card>
        <div className="space-y-4">
          <Card title={editable ? "Check every value against the original" : "Values"} subtitle={ev.ocr_engine ? `Read with ${ev.ocr_engine}${ev.ocr_confidence ? ` · average confidence ${Math.round(ev.ocr_confidence * 100)}%` : ""}` : ev.ocr_error || "Entered manually"}>
            {ev.ocr_error && <div className="mb-3 rounded-xl bg-[var(--surface-2)] p-3 text-sm flex gap-2"><AlertTriangle size={16} className="text-amberleaf shrink-0 mt-0.5" />{ev.ocr_error}</div>}
            {ev.fields_extracted.length === 0 && !editable && <p className="text-sm text-muted">{ev.status === "duplicate" ? "Exact duplicates are not read again. Work on the original instead." : "This evidence type has no structured values."}</p>}
            <div className="space-y-2.5">
              {ev.fields_extracted.map((f: any) => editable ? (
                <FieldRow key={f.key} f={f} value={values[f.key] ?? ""} onChange={(v) => setValues({ ...values, [f.key]: v })} onFocus={() => setFocus(f.key)} active={focus === f.key} />
              ) : (
                <div key={f.key} className="flex justify-between gap-3 text-sm border-b border-line last:border-0 pb-2"><span className="text-muted">{f.label}</span><span className="tnum text-right">{f.value || "—"} {f.unit}{f.corrected && <span className="block text-[11px] text-muted">corrected from “{f.original_value}”</span>}</span></div>
              ))}
            </div>
            {editable && (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="Site" id="csite"><Select id="csite" value={site} onChange={(e) => setSite(e.target.value)} aria-required><option value="">Choose a site…</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{"· ".repeat(s.depth)}{s.name}</option>)}</Select></Field>
                {ev.kind === "meter_photo" && <Field label="Meter" id="cm"><Select id="cm" value={meter} onChange={(e) => setMeter(e.target.value)}><option value="">Choose…</option>{(meters.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.identifier} · {m.site_name}</option>)}</Select></Field>}
                <div className="sm:col-span-2 flex justify-end"><Button variant="primary" icon={<Check size={16} />} disabled={!site} loading={confirm.isPending} onClick={() => confirm.mutate(undefined)}>I checked these values · Confirm</Button></div>
              </div>
            )}
          </Card>
          {ev.readings.length > 0 && (
            <Card title="Recorded as">
              {ev.readings.map((r: any) => (
                <div key={r.id} className="text-sm flex flex-wrap items-center justify-between gap-2">
                  <span>{r.indicator} · {r.period_start} → {r.period_end}</span><span className="tnum font-medium">{r.value} {r.unit}</span><Pill status={r.status} />
                  {r.flags.map((f: string) => <div key={f} className="w-full text-[12px] text-amber-800 dark:text-amber-300">{f}</div>)}
                </div>
              ))}
            </Card>
          )}
          <Card title="Integrity" subtitle="What this record does and does not prove">
            <div className="space-y-1.5 text-sm">
              {Object.entries(ev.completeness.checks).map(([k, v]) => <div key={k} className="flex items-center gap-2">{v ? <CheckCircle2 size={15} className="text-navy-500" /> : <span className="h-[15px] w-[15px] rounded-full border-2 border-mist-400" />}{k}</div>)}
            </div>
            <p className="mt-3 text-[12px] text-muted">The fingerprint shows the file has not changed since upload. It does not prove the document itself is genuine.</p>
          </Card>
          {canReview && (
            <Card title="Verify independently">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you compare against? Required to reject or request changes." aria-label="Review note" />
              <div className="mt-3 flex flex-wrap gap-2 justify-end">
                <Button onClick={() => review.mutate("request_changes")} loading={review.isPending}>Request changes</Button>
                <Button variant="danger" onClick={() => review.mutate("reject")}>Reject</Button>
                <Button variant="primary" onClick={() => review.mutate("verify")}>Verify</Button>
              </div>
            </Card>
          )}
          {(ev.reviews.length > 0 || (history.data?.length ?? 0) > 0) && (
            <Card title="History" action={<History size={16} className="text-muted" />}>
              <ul className="space-y-2 text-sm">
                {history.data?.map((h: any) => <li key={h.id}><span className="font-medium">{h.actor_name}</span> confirmed (v{h.version}){h.changes.corrected_fields?.length ? `, corrected ${h.changes.corrected_fields.join(", ")}` : ""} <span className="text-muted">· {dateTime(h.at)}</span></li>)}
                {ev.reviews.map((r: any, i: number) => <li key={i}><span className="font-medium">{r.reviewer}</span> {r.decision.replace("_", " ")}{r.note && `: “${r.note}”`} <span className="text-muted">· {dateTime(r.at)}</span></li>)}
              </ul>
            </Card>
          )}
        </div>
      </div>
      <div className="mt-4"><Button variant="ghost" onClick={() => nav("/evidence")}>← All evidence</Button></div>
    </div>
  );
}

function CropImage({ src, rotate, crop, onCrop, highlight, naturalW, naturalH }: { src: string; rotate: number; crop: number[] | null; onCrop?: (c: number[] | null) => void; highlight?: number[]; naturalW?: number; naturalH?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);
  const pt = (e: RPointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))] as [number, number];
  };
  return (
    <div ref={ref} className="relative select-none touch-none overflow-hidden rounded-xl border border-line bg-[var(--surface-2)]"
      onPointerDown={onCrop ? (e) => { start.current = pt(e); (e.target as Element).setPointerCapture?.(e.pointerId); } : undefined}
      onPointerMove={onCrop ? (e) => { if (start.current) { const p = pt(e); onCrop([Math.min(start.current[0], p[0]), Math.min(start.current[1], p[1]), Math.max(start.current[0], p[0]), Math.max(start.current[1], p[1])]); } } : undefined}
      onPointerUp={() => { start.current = null; }}>
      <img src={src} alt="Original evidence" className="w-full h-auto block transition-transform" style={{ transform: `rotate(${rotate}deg)` }} draggable={false} />
      <AnimatePresence>
        {highlight && naturalW && naturalH && !rotate && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute border-2 border-navy-500 bg-navy-400/15 rounded" aria-hidden
            style={{ left: `${(highlight[0] / naturalW) * 100}%`, top: `${(highlight[1] / naturalH) * 100}%`, width: `${((highlight[2] - highlight[0]) / naturalW) * 100}%`, height: `${((highlight[3] - highlight[1]) / naturalH) * 100}%` }} />
        )}
      </AnimatePresence>
      {crop && crop[2] - crop[0] > 0.02 && (
        <div className="absolute border-2 border-dashed border-river bg-river/10" aria-label="Selected area" style={{ left: `${crop[0] * 100}%`, top: `${crop[1] * 100}%`, width: `${(crop[2] - crop[0]) * 100}%`, height: `${(crop[3] - crop[1]) * 100}%` }} />
      )}
    </div>
  );
}

function ImportReadings() {
  const [ev, setEv] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const toast = useToast();
  const upload = async (f: File) => {
    setErr("");
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", f);
      form.append("kind", "spreadsheet");
      const e = await api<any>("/evidence/", { form });
      setEv(e);
      setPreview(await api("/readings-import/", { body: { evidence: e.id } }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const commit = async () => {
    setBusy(true);
    try {
      const r = await api<any>("/readings-import/", { body: { evidence: ev.id, mode: "commit", mapping: preview.mapping } });
      toast(`${r.rows_imported} readings imported`);
      setPreview({ ...preview, committed: r });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    const r = await api<any>(`/readings-import/${preview.committed.batch}/undo/`, { method: "POST" });
    toast(`Import undone (${r.deleted} readings removed)`, "info");
    setPreview(null);
    setEv(null);
  };
  return (
    <div className="max-w-4xl">
      <PageHeader title="Import readings" subtitle="One row per reading. Preview checks units, dates, duplicates and unknown sites before anything is saved."
        actions={<Button onClick={() => download("/readings-import/template/")}>Download template</Button>} />
      <Card>
        {!preview && (
          <label className="block rounded-2xl border-2 border-dashed border-line p-10 text-center cursor-pointer hover:bg-[var(--surface-2)]">
            <FileSpreadsheet className="mx-auto text-muted" size={28} /><div className="mt-2 font-medium">{busy ? "Checking…" : "Choose a CSV or XLSX file"}</div>
            <input type="file" accept=".csv,.xlsx" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
        )}
        {err && <p role="alert" className="mt-3 text-sm text-clay">{err}</p>}
        {preview && (
          <div>
            <div className="grid grid-cols-3 gap-3 mb-4">
              <div className="rounded-xl bg-navy-50 dark:bg-navy-900/40 p-3"><div className="text-2xl font-semibold tnum">{preview.rows_valid}</div><div className="text-[12px] text-muted">ready to import</div></div>
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 p-3"><div className="text-2xl font-semibold tnum">{preview.rows_duplicate}</div><div className="text-[12px] text-muted">duplicates skipped</div></div>
              <div className="rounded-xl bg-red-50 dark:bg-red-950/40 p-3"><div className="text-2xl font-semibold tnum">{preview.rows_error}</div><div className="text-[12px] text-muted">rows with errors</div></div>
            </div>
            <div className="max-h-80 overflow-auto scrollbar-thin">
              <table className="w-full text-[13px]"><thead><tr className="text-left text-muted"><th className="py-1 pr-3">Row</th><th className="pr-3">Site</th><th className="pr-3">Indicator</th><th className="pr-3">Period</th><th className="pr-3">Value</th><th>Check</th></tr></thead>
                <tbody>{preview.preview.map((p: any) => <tr key={p.row} className="border-t border-line"><td className="py-1 pr-3">{p.row}</td><td className="pr-3">{p.data.site}</td><td className="pr-3">{p.data.indicator}</td><td className="pr-3">{p.data.period_start} → {p.data.period_end}</td><td className="pr-3 tnum">{p.data.value ?? "—"} {p.data.unit}</td><td>{p.errors.length ? <span className="text-clay">{p.errors.join("; ")}</span> : p.duplicate ? <span className="text-amberleaf">Already recorded</span> : <span className="text-navy-600">OK</span>}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              {preview.committed ? <><span className="text-sm self-center text-muted">{preview.committed.rows_imported} imported.</span><Button onClick={undo}>Undo import</Button></> : <><Button onClick={() => { setPreview(null); setEv(null); }}>Cancel</Button><Button variant="primary" disabled={!preview.rows_valid} loading={busy} onClick={commit}>Import {preview.rows_valid} rows</Button></>}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
