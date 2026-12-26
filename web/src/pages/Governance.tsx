import { useState } from "react";
import { ClipboardList, Lock, Plus } from "lucide-react";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { date, dateTime } from "../lib/format";
import { Button, Card, DataTable, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Stat, Tabs, Textarea, cx } from "../components/ui";

export default function Governance() {
  const { can } = useAuth();
  const summary = useGet<any>("/governance/summary/");
  const policies = useList<any>("/policies/");
  const risks = useList<any>("/risks/");
  const inspections = useList<any>("/inspections/");
  const findings = useList<any>("/findings/");
  const [run, setRun] = useState<any>(null);
  const [grievance, setGrievance] = useState(false);
  if (summary.isLoading) return <LoadingBlock rows={5} />;
  if (summary.error) return <ErrorState error={summary.error} retry={summary.refetch} />;
  const s = summary.data;
  return (
    <div>
      <PageHeader title="Governance" subtitle="Policies with owners and review dates, risks, inspections, findings and a confidential grievance route."
        actions={<Button icon={<Lock size={16} />} onClick={() => setGrievance(true)}>Raise a confidential concern</Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Stat label="Policies due for review" value={s.policies_due_review} hint={`of ${s.policies_active} active`} tone={s.policies_due_review ? "warn" : undefined} />
        <Stat label="Open risks" value={s.risks_open} hint={`${s.risks_high} high (score ≥ 15)`} tone={s.risks_high ? "bad" : undefined} />
        <Stat label="Inspections overdue" value={s.inspections_overdue} hint={`${s.inspections_done} completed`} tone={s.inspections_overdue ? "warn" : undefined} />
        <Stat label="Open findings & grievances" value={s.findings_open + s.grievances_open} />
      </div>
      <Tabs tabs={[
        { value: "risks", label: "Risks", content: (
          <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
            <Card title="Risk map" subtitle="Likelihood × impact, open risks">
              <div className="grid grid-cols-[auto_repeat(5,1fr)] gap-1 text-[11px]" role="table" aria-label="Risk heat map">
                {[5, 4, 3, 2, 1].map((l) => (
                  <div key={l} className="contents" role="row">
                    <div className="grid place-items-center pr-1 text-muted" role="rowheader">{l}</div>
                    {[1, 2, 3, 4, 5].map((i) => {
                      const c = s.risk_heatmap[`${l}-${i}`] ?? 0;
                      const score = l * i;
                      return <div key={i} role="cell" aria-label={`Likelihood ${l}, impact ${i}: ${c} risks`} className={cx("aspect-square rounded-md grid place-items-center font-semibold text-[13px]", score >= 15 ? "bg-red-200/80 dark:bg-red-900/60" : score >= 8 ? "bg-amber-100 dark:bg-amber-900/50" : "bg-navy-50 dark:bg-navy-900/40")}>{c || ""}</div>;
                    })}
                  </div>
                ))}
                <div /> {[1, 2, 3, 4, 5].map((i) => <div key={i} className="text-center text-muted">{i}</div>)}
              </div>
              <div className="mt-2 flex justify-between text-[11px] text-muted"><span>↑ likelihood</span><span>impact →</span></div>
            </Card>
            <Card title="Risk register">
              <DataTable rows={(risks.data ?? []).sort((a, b) => b.score - a.score)} rowKey={(r) => r.id} columns={[
                { key: "t", header: "Risk", cell: (r) => <div><div className="font-medium">{r.title}</div><div className="text-[12px] text-muted">{r.category}</div></div> },
                { key: "s", header: "Score", cell: (r) => <span className={cx("tnum font-semibold", r.score >= 15 ? "text-clay" : r.score >= 8 ? "text-amberleaf" : "")}>{r.score}</span> },
                { key: "st", header: "Status", cell: (r) => <Pill status={r.status === "open" ? "pending" : r.status === "closed" ? "ok" : "in_progress"} label={r.status} /> },
              ]} />
            </Card>
          </div>) },
        { value: "policies", label: "Policies", content: (
          <Card>
            <DataTable rows={policies.data ?? []} rowKey={(r) => r.id} columns={[
              { key: "t", header: "Policy", cell: (r) => <div><div className="font-medium">{r.title}</div><div className="text-[12px] text-muted">{r.area}</div></div> },
              { key: "e", header: "Effective", cell: (r) => date(r.effective_from), mobileHidden: true },
              { key: "r", header: "Review due", cell: (r) => <span className={r.review_due < new Date().toISOString().slice(0, 10) ? "text-clay font-medium" : ""}>{date(r.review_due)}</span> },
              { key: "s", header: "Status", cell: (r) => <Pill status={r.status === "active" ? "active" : "draft"} label={r.status} /> },
            ]} />
          </Card>) },
        { value: "inspections", label: "Inspections", content: (
          <Card title="Guided inspections" subtitle="Failed items become findings and can raise field work orders.">
            <DataTable rows={inspections.data ?? []} rowKey={(r) => r.id} onRow={(r) => !r.completed_at && setRun(r)} columns={[
              { key: "t", header: "Checklist", cell: (r) => <div><div className="font-medium">{r.template_name}</div><div className="text-[12px] text-muted">{r.site_name}</div></div> },
              { key: "d", header: "Scheduled", cell: (r) => date(r.scheduled_for) },
              { key: "s", header: "Result", cell: (r) => r.completed_at ? <span><span className="tnum font-medium">{r.score_pct}%</span> <span className="text-muted text-[12px]">· {r.findings.length} finding(s)</span></span> : <Button size="sm" icon={<ClipboardList size={14} />}>Start</Button> },
            ]} />
          </Card>) },
        { value: "findings", label: "Findings", content: (
          <Card>
            <DataTable rows={findings.data ?? []} rowKey={(r) => r.id} columns={[
              { key: "t", header: "Finding", cell: (r) => <div><div className="font-medium">{r.title}</div><div className="text-[12px] text-muted">{r.description}</div></div> },
              { key: "s", header: "Severity", cell: (r) => <Pill status={r.severity === "high" ? "fail" : r.severity === "medium" ? "pending" : "draft"} label={r.severity} /> },
              { key: "d", header: "Due", cell: (r) => date(r.due_date) },
              { key: "st", header: "Status", cell: (r) => r.status },
            ]} />
          </Card>) },
        ...(can("grievance.handle") ? [{ value: "grievances", label: "Grievances", content: <Grievances /> }] : []),
      ]} />
      {run && <InspectionRun insp={run} onClose={() => setRun(null)} />}
      <GrievanceForm open={grievance} onOpenChange={setGrievance} />
    </div>
  );
}

function InspectionRun({ insp, onClose }: { insp: any; onClose: () => void }) {
  const tpl = useGet<any>(`/inspection-templates/${insp.template}/`);
  const [res, setRes] = useState<Record<string, any>>({});
  const [raise, setRaise] = useState(true);
  const submit = useAct(() => post(`/inspections/${insp.id}/submit/`, { results: res, raise_issues: raise }), { success: (r: any) => `Inspection submitted · ${r.findings.length} finding(s)${r.issues_created?.length ? `, ${r.issues_created.length} work order(s)` : ""}`, invalidate: [["/inspections"], ["/governance"]], onSuccess: onClose });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`${insp.template_name} · ${insp.site_name}`} description="Answer each item from what you observe now.">
      {!tpl.data ? <LoadingBlock /> : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit.mutate(undefined); }}>
          {tpl.data.items.map((i: any) => (
            <div key={i.key} className="rounded-xl border border-line p-3">
              <div className="text-sm font-medium mb-2">{i.label}{i.required && <span className="text-clay"> *</span>}</div>
              {i.type === "yes_no" ? (
                <div className="flex gap-2">{[true, false].map((v) => <button type="button" key={String(v)} aria-pressed={res[i.key] === v} onClick={() => setRes({ ...res, [i.key]: v })} className={cx("flex-1 h-10 rounded-xl border text-sm", res[i.key] === v ? (v ? "bg-navy-700 text-white border-navy-700" : "bg-clay text-white border-clay") : "border-line")}>{v ? "Yes" : "No"}</button>)}</div>
              ) : <Input value={res[i.key] ?? ""} onChange={(e) => setRes({ ...res, [i.key]: e.target.value })} />}
              {res[i.key] === false && <Input className="mt-2" placeholder="What did you see?" onChange={(e) => setRes({ ...res, [`${i.key}_note`]: e.target.value })} aria-label={`${i.label} note`} />}
            </div>
          ))}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={raise} onChange={(e) => setRaise(e.target.checked)} /> Create field work orders for failed items</label>
          <div className="flex justify-end"><Button variant="primary" loading={submit.isPending}>Submit inspection</Button></div>
        </form>
      )}
    </Modal>
  );
}

function Grievances() {
  const g = useList<any>("/grievances/");
  const [resp, setResp] = useState<Record<number, string>>({});
  const act = useAct(({ id, status }: any) => post(`/grievances/${id}/respond/`, { status, response: resp[id] ?? "" }), { success: "Updated", invalidate: [["/grievances"]] });
  return (
    <Card title="Confidential grievances" subtitle="Visible only to designated handlers. Anonymous submissions store no identity.">
      <ul className="space-y-3">
        {(g.data ?? []).map((x) => (
          <li key={x.id} className="rounded-xl border border-line p-3 text-sm">
            <div className="flex justify-between gap-2"><span className="font-medium">{x.tracking_code} · {x.category}</span><Pill status={x.status === "received" ? "pending" : x.status === "resolved" ? "ok" : "in_progress"} label={x.status} /></div>
            <p className="mt-1">{x.description}</p>
            <div className="text-[12px] text-muted">{x.anonymous ? "Anonymous" : "Identified reporter"} · {dateTime(x.created_at)}</div>
            <div className="mt-2 flex flex-col sm:flex-row gap-2"><Input placeholder="Response to the reporter" defaultValue={x.response} onChange={(e) => setResp({ ...resp, [x.id]: e.target.value })} /><Button size="sm" onClick={() => act.mutate({ id: x.id, status: "investigating" })}>Investigating</Button><Button size="sm" variant="primary" onClick={() => act.mutate({ id: x.id, status: "resolved" })}>Resolve</Button></div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function GrievanceForm({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState<any>({ category: "safety", anonymous: true });
  const [code, setCode] = useState("");
  const save = useAct(() => post("/grievances/", f), { onSuccess: (r: any) => setCode(r.tracking_code) });
  return (
    <Modal open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setCode(""); }} title="Confidential concern" description="For emergencies, use your institution's emergency contacts first.">
      {code ? (
        <div className="text-center py-4"><div className="text-sm text-muted">Your tracking code</div><div className="font-display text-3xl my-2">{code}</div><p className="text-sm text-muted">Keep it to check progress at any time. It is the only link to your report.</p></div>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
          <Field label="Type" id="gc"><Select id="gc" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{["harassment", "discrimination", "safety", "accessibility", "governance", "other"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="What happened?" id="gd"><Textarea id="gd" required rows={5} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.anonymous} onChange={(e) => setF({ ...f, anonymous: e.target.checked })} /> Do not record my identity</label>
          <div className="flex justify-end"><Button variant="primary" loading={save.isPending} icon={<Plus size={15} />}>Submit</Button></div>
        </form>
      )}
    </Modal>
  );
}
