import { useEffect, useRef, useState } from "react";
import { Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { Camera, CheckCircle2, Clock, Droplets, Lightbulb, Plus, ShieldAlert, Accessibility, Wrench, Star, CloudOff, Zap, Wifi, Truck, Store } from "lucide-react";
import { api, ApiError, fileUrl } from "../lib/api";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { enqueue, loadDraft, saveDraft, clearDraft, uuid } from "../lib/offline";
import { ago, dateTime, human } from "../lib/format";
import { Button, Card, DataTable, Empty, ErrorState, Field, Input, LoadingBlock, PageHeader, Pill, Select, Stat, Textarea, cx, useToast } from "../components/ui";

const CATS: [string, string, any][] = [["power_outage", "Power outage", Zap], ["connectivity", "Connectivity", Wifi], ["vehicle", "Vehicle", Truck], ["counter_service", "Counter service", Store],
  ["water_leak", "Water leak", Droplets], ["energy_waste", "Energy waste", Lightbulb], ["accessibility", "Access barrier", Accessibility], ["unsafe", "Unsafe", ShieldAlert]];

export default function Care() {
  return (
    <Routes>
      <Route index element={<CareList />} />
      <Route path="new" element={<Report />} />
      <Route path=":id" element={<IssueDetail />} />
    </Routes>
  );
}

function CareList() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const filter = params.get("f") ?? "open";
  const q = filter === "open" ? "open=1" : filter === "mine" ? "mine=1" : filter === "resolved" ? "status=resolved" : "";
  const issues = useList<any>(`/issues/?page_size=200&${q}`);
  const summary = useGet<any>("/issues/summary/");
  return (
    <div>
      <PageHeader title="Field Operations" subtitle="Outages, connectivity, vehicles and building problems. Reported with a photo, routed to the responsible team, repaired, independently checked and closed."
        actions={<Button variant="primary" icon={<Plus size={16} />} onClick={() => nav("/care/new")}>Report a problem</Button>} />
      {can("care.view_all") && summary.data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <Stat label="Open" value={summary.data.open} />
          <Stat label="Past response time" value={summary.data.overdue} tone={summary.data.overdue ? "bad" : "good"} />
          <Stat label="Awaiting verification" value={summary.data.awaiting_verification} />
          <Stat label="Within response time" value={summary.data.sla_met_pct === null ? "—" : `${summary.data.sla_met_pct}%`} hint={summary.data.median_hours_to_resolve ? `median ${Math.round(summary.data.median_hours_to_resolve)} h to resolve` : undefined} />
        </div>
      )}
      <div className="flex gap-1.5 mb-3 overflow-x-auto">
        {[["open", "Open"], ["mine", can("care.view_all") ? "Mine / assigned to me" : "My reports"], ["resolved", "Awaiting verification"], ["all", "All"]].map(([k, l]) => (
          <button key={k} onClick={() => setParams({ f: k })} className={cx("shrink-0 rounded-full border px-3 py-1.5 text-[13px]", filter === k ? "bg-navy-800 border-navy-800 text-white" : "border-line bg-surface")}>{l}</button>
        ))}
      </div>
      <Card pad={false}><div className="p-4">
        {issues.isLoading ? <LoadingBlock /> : issues.error ? <ErrorState error={issues.error} retry={issues.refetch} /> : (
          <DataTable rows={issues.data ?? []} rowKey={(r) => r.id} onRow={(r) => nav(`/care/${r.id}`)}
            empty={<Empty icon={<Wrench size={22} />} title="No issues here">Everything reported in this view has been handled.</Empty>}
            columns={[
              { key: "t", header: "Issue", cell: (r) => <div><div className="font-medium">{r.title}</div><div className="text-[12px] text-muted">{r.reference} · {r.site_name}</div></div> },
              { key: "c", header: "Category", cell: (r) => human(r.category), mobileHidden: true },
              { key: "p", header: "Priority", cell: (r) => <Pill status={r.priority === "critical" ? "critical" : r.priority === "high" ? "high" : "draft"} label={r.priority} /> },
              { key: "s", header: "Status", cell: (r) => <span className="inline-flex items-center gap-1.5"><Pill status={r.overdue ? "overdue" : r.status} label={r.overdue ? "overdue" : human(r.status)} /></span> },
              { key: "a", header: "Assigned", cell: (r) => r.assignee_name ?? <span className="text-muted">Unassigned</span>, mobileHidden: true },
              { key: "d", header: "Reported", cell: (r) => <span className="text-muted text-[12.5px]">{ago(r.created_at)}</span>, mobileHidden: true },
            ]} />
        )}
      </div></Card>
    </div>
  );
}

function Report() {
  const nav = useNavigate();
  const toast = useToast();
  const sites = useList<any>("/sites/?page_size=500");
  const [f, setF] = useState<any>({ category: "power_outage", title: "", description: "", site: "", confidential: false });
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { loadDraft<any>("care-report").then((d) => d && setF(d)); }, []);
  useEffect(() => { const t = setTimeout(() => saveDraft("care-report", f), 300); return () => clearTimeout(t); }, [f]);

  const submit = async () => {
    setBusy(true);
    setErr("");
    const cu = uuid();
    const photoCu = uuid();
    try {
      const evidence: number[] = [];
      if (photo) {
        const form = new FormData();
        form.append("file", photo);
        form.append("kind", "issue_photo");
        form.append("client_uuid", photoCu);
        if (f.site) form.append("site", f.site);
        evidence.push((await api<any>("/evidence/", { form })).id);
      }
      const issue = await api<any>("/issues/", { body: { ...f, evidence, client_uuid: cu } });
      await clearDraft("care-report");
      toast(`Reported. Your reference is ${issue.reference}.`);
      nav(`/care/${issue.id}`);
    } catch (e) {
      if ((e as ApiError).status === 0) {
        if (photo) await enqueue({ client_uuid: photoCu, kind: "evidence", label: `Photo for: ${f.title}`, payload: {}, file: { name: photo.name, type: photo.type, data: photo, fields: { kind: "issue_photo", ...(f.site ? { site: f.site } : {}) } } });
        await enqueue({ client_uuid: cu, kind: "issue", label: `Issue: ${f.title}`, payload: { ...f, evidence_refs: photo ? [photoCu] : [] } });
        await clearDraft("care-report");
        toast("Offline: your report is saved and will be sent automatically.", "info");
        nav("/care");
      } else setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl">
      <PageHeader title="Report a problem" subtitle="Your draft is saved on this device as you type." />
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Card title="What is wrong?">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Category">
            {CATS.map(([k, l, I]) => (
              <button type="button" key={k} role="radio" aria-checked={f.category === k} onClick={() => setF({ ...f, category: k })}
                className={cx("rounded-xl border p-3 text-[13px] flex flex-col items-center gap-1.5", f.category === k ? "border-navy-600 bg-navy-50 dark:bg-navy-900/40 font-medium" : "border-line")}>
                <I size={20} className="text-navy-600 dark:text-navy-300" /> {l}
              </button>
            ))}
          </div>
          {f.category === "unsafe" && <p className="mt-3 text-[13px] rounded-xl bg-red-50 dark:bg-red-950/40 p-3">If someone is in danger now, contact emergency services first.</p>}
        </Card>
        <Card title="Where and what">
          <div className="space-y-3">
            <Field label="Place" id="ps"><Select id="ps" required value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })}><option value="">Choose the office…</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{"· ".repeat(s.depth)}{s.name}</option>)}</Select></Field>
            <Field label="Short title" id="pt"><Input id="pt" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. No power since 10:00, counter closed" /></Field>
            <Field label="Details" id="pd" hint="optional"><Textarea id="pd" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <div>
              {photo ? (
                <div className="flex items-center gap-3"><img src={URL.createObjectURL(photo)} alt="Issue" className="h-20 w-20 rounded-xl object-cover" /><Button type="button" size="sm" onClick={() => setPhoto(null)}>Remove photo</Button></div>
              ) : <Button type="button" icon={<Camera size={16} />} onClick={() => ref.current?.click()}>Add a photo</Button>}
              <input ref={ref} type="file" accept="image/*" capture="environment" hidden onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
            </div>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.confidential} onChange={(e) => setF({ ...f, confidential: e.target.checked })} /> Hide my name from the repair team (managers can still see it)</label>
          </div>
        </Card>
        {err && <p role="alert" className="text-sm text-clay">{err}</p>}
        <div className="flex items-center justify-end gap-3">
          {!navigator.onLine && <span className="text-[13px] text-muted inline-flex items-center gap-1"><CloudOff size={14} /> Offline: will send later</span>}
          <Button variant="primary" loading={busy}>Send report</Button>
        </div>
      </form>
    </div>
  );
}

function IssueDetail() {
  const { id } = useParams();
  const { me, can } = useAuth();
  const { data: i, isLoading, error, refetch } = useGet<any>(`/issues/${id}/`);
  const members = useGet<any[]>(can("care.triage") ? "/members/" : null);
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState("");
  const [interim, setInterim] = useState("");
  const [rating, setRating] = useState(0);
  const [after, setAfter] = useState<File | null>(null);
  const [journey, setJourney] = useState(false);
  const inv = { invalidate: [["/issues"]] as any };
  const act = useAct(({ path, body }: any) => post(`/issues/${id}/${path}/`, body), { success: "Updated", ...inv, onSuccess: () => setNote("") });
  const resolve = useAct(async () => {
    let ev: number[] = [];
    if (after) {
      const form = new FormData();
      form.append("file", after);
      form.append("kind", "after_photo");
      form.append("purpose", "care.issue");
      form.append("linked_id", String(id));
      ev = [(await api<any>("/evidence/", { form })).id];
    }
    return post(`/issues/${id}/resolve/`, { note, evidence: ev });
  }, { success: "Resolution submitted for verification", ...inv });

  if (isLoading) return <LoadingBlock rows={5} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const mine = i.is_mine;
  const assigned = i.assignee === me?.id;
  const steps = ["reported", "assigned", "in_progress", "resolved", "verified"];
  const at = Math.max(0, steps.indexOf(i.status === "reopened" ? "assigned" : i.status));
  return (
    <div className="max-w-5xl">
      <PageHeader eyebrow={`${i.reference} · ${human(i.category)}`} title={i.title} subtitle={`${i.site_name} · reported ${dateTime(i.created_at)} by ${i.reporter_name}`} />
      <ol className="mb-5 grid grid-cols-5 gap-1" aria-label="Progress">
        {steps.map((s, k) => (
          <li key={s} className="text-center">
            <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: k * 0.05 }} className={cx("h-1.5 rounded-full origin-left", k <= at ? (i.status === "reopened" ? "bg-amberleaf" : "bg-navy-500") : "bg-[var(--line)]")} />
            <div className={cx("mt-1.5 text-[11.5px]", k === at ? "font-semibold" : "text-muted")}>{human(s)}</div>
          </li>
        ))}
      </ol>
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <Card title="Details" action={<Pill status={i.overdue ? "overdue" : i.status} label={i.overdue ? "past response time" : human(i.status)} />}>
            {i.description && <p className="text-sm mb-3">{i.description}</p>}
            <div className="flex flex-wrap gap-3 text-[13px] text-muted">
              <span className="inline-flex items-center gap-1"><Clock size={14} /> respond by {dateTime(i.due_at)}</span>
              <span>Priority: {i.priority}</span>{i.assignee_name && <span>Assigned to {i.assignee_name}</span>}
            </div>
            {i.interim_measure && <div className="mt-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 p-3 text-sm"><span className="font-medium">Interim arrangement: </span>{i.interim_measure}</div>}
            {i.evidence_ids.length > 0 && <div className="mt-4 flex gap-2 flex-wrap">{i.evidence_ids.map((e: number) => <a key={e} href={fileUrl(e)} target="_blank" rel="noopener noreferrer"><img src={fileUrl(e)} alt="Issue evidence" className="h-24 w-24 rounded-xl object-cover border border-line" /></a>)}</div>}
            {i.resolution_note && <div className="mt-4 text-sm"><span className="font-medium">Repair note: </span>{i.resolution_note}</div>}
          </Card>
          <Card title="Timeline">
            <ol className="relative border-l border-line ml-1.5 space-y-4">
              {i.timeline.map((e: any, k: number) => (
                <li key={k} className="pl-4"><span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-navy-500" />
                  <div className="text-sm"><span className="font-medium">{human(e.kind)}</span>{e.actor_name && <span className="text-muted"> · {e.actor_name}</span>}<span className="text-muted"> · {dateTime(e.at)}</span></div>
                  {e.note && <div className="text-[13px] text-muted">{e.note}</div>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <div className="space-y-4">
          {can("care.triage") && ["reported", "assigned", "reopened", "in_progress"].includes(i.status) && (
            <Card title="Assign work order">
              <div className="space-y-2">
                <Select value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assignee"><option value="">Choose a person…</option>{(members.data ?? []).filter((m) => m.active && m.roles.some((r: string) => ["maintenance", "field_staff", "office_manager"].includes(r))).map((m) => <option key={m.id} value={m.user_id}>{m.display_name}</option>)}</Select>
                {i.category === "accessibility" && <Textarea placeholder="Interim accessible alternative (required for access barriers)" value={interim} onChange={(e) => setInterim(e.target.value)} />}
                <Button variant="primary" disabled={!assignee} loading={act.isPending} onClick={() => act.mutate({ path: "assign", body: { assignee, interim_measure: interim || i.interim_measure } })}>Assign</Button>
              </div>
            </Card>
          )}
          {assigned && ["assigned", "reopened"].includes(i.status) && <Card title="Your work order"><Button variant="primary" className="w-full" onClick={() => act.mutate({ path: "start", body: {} })}>Start work</Button></Card>}
          {assigned && ["in_progress", "assigned"].includes(i.status) && (
            <Card title="Submit the repair" subtitle="An after photo and a note are required">
              <div className="space-y-2">
                <Textarea placeholder="What did you fix?" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Repair note" />
                <input type="file" accept="image/*" capture="environment" onChange={(e) => setAfter(e.target.files?.[0] ?? null)} aria-label="After photo" className="text-sm" />
                <Button variant="primary" disabled={!note || !after} loading={resolve.isPending} onClick={() => resolve.mutate(undefined)}>Submit for verification</Button>
              </div>
            </Card>
          )}
          {can("care.verify") && i.status === "resolved" && i.resolved_by !== me?.id && (
            <Card title="Verify the repair">
              <Textarea placeholder="What did you check?" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Verification note" />
              {i.category === "accessibility" && <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={journey} onChange={(e) => setJourney(e.target.checked)} /> The complete route was checked during normal use (a completion photo alone is not enough).</label>}
              <div className="mt-3 flex gap-2"><Button onClick={() => act.mutate({ path: "reopen", body: { note: note || "Not fixed on inspection" } })}>Not fixed · reopen</Button><Button variant="primary" icon={<CheckCircle2 size={15} />} onClick={() => act.mutate({ path: "verify", body: { note, journey_checked: journey } })}>Verify and close</Button></div>
            </Card>
          )}
          {mine && ["resolved", "verified"].includes(i.status) && (
            <Card title="Is it really fixed?">
              {i.reporter_rating ? <p className="text-sm">You rated this {i.reporter_rating}/5. Thank you.</p> : (
                <div className="flex gap-1 mb-3" role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map((r) => <button key={r} role="radio" aria-checked={rating === r} onClick={() => setRating(r)} aria-label={`${r} stars`}><Star size={26} className={r <= rating ? "fill-amberleaf text-amberleaf" : "text-mist-400"} /></button>)}</div>
              )}
              {!i.reporter_rating && <Button size="sm" disabled={!rating} onClick={() => act.mutate({ path: "feedback", body: { rating } })}>Send rating</Button>}
              <div className="mt-3 flex gap-2"><Input placeholder="Still a problem? Tell us what is wrong" value={note} onChange={(e) => setNote(e.target.value)} /><Button disabled={!note} onClick={() => act.mutate({ path: "reopen", body: { note } })}>Reopen</Button></div>
            </Card>
          )}
          {!can("care.triage") && !assigned && !mine && <Card><p className="text-sm text-muted">You can follow this issue's progress here.</p></Card>}
        </div>
      </div>
    </div>
  );
}
