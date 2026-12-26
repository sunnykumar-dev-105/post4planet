import { useState } from "react";
import { FileDown, FileText, Plus } from "lucide-react";
import { download } from "../lib/api";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { date, dateTime, n, pct, daysAgo, today } from "../lib/format";
import { Button, Card, Empty, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, QualityTag } from "../components/ui";

export default function Reports() {
  const { can, me } = useAuth();
  const reports = useList<any>("/reports/");
  const [sel, setSel] = useState<number | null>(null);
  const [create, setCreate] = useState(false);
  const current = (reports.data ?? []).find((r) => r.id === sel) ?? reports.data?.[0];
  const approve = useAct((id: number) => post(`/reports/${id}/approve/`), { success: "Report approved", invalidate: [["/reports"]] });
  const correct = useAct(({ id, reason }: any) => post(`/reports/${id}/correct/`, { reason }), { success: "New corrected version created", invalidate: [["/reports"]] });
  if (reports.isLoading) return <LoadingBlock rows={4} />;
  if (reports.error) return <ErrorState error={reports.error} retry={reports.refetch} />;
  return (
    <div>
      <PageHeader title="Reports" subtitle="Frozen, evidence-linked snapshots. Measured, estimated and unavailable values are reported separately. Corrections create a new version linked to the old one."
        actions={can("reports.export") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreate(true)}>New report</Button>} />
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card pad={false}><ul className="p-2">
          {(reports.data ?? []).map((r) => (
            <li key={r.id}><button onClick={() => setSel(r.id)} className={`w-full text-left rounded-xl px-3 py-2.5 ${current?.id === r.id ? "bg-[var(--surface-2)] ring-1 ring-navy-300" : "hover:bg-[var(--surface-2)]"}`}>
              <div className="text-sm font-medium">{r.title} <span className="text-muted font-normal">v{r.id}</span></div>
              <div className="text-[12px] text-muted">{date(r.period_start)} – {date(r.period_end)}</div><Pill status={r.status} className="mt-1" />
            </button></li>
          ))}
          {!(reports.data ?? []).length && <Empty icon={<FileText size={22} />} title="No reports yet" />}
        </ul></Card>
        {current && (
          <div className="space-y-4">
            <Card title={current.title} subtitle={`${current.data.organization} · prepared ${dateTime(current.created_at)}${current.approved_by_name ? ` · approved by ${current.approved_by_name}` : ""}`}
              action={<div className="flex flex-wrap gap-1">{["pdf", "csv", "json"].map((f) => <Button key={f} size="sm" icon={<FileDown size={14} />} onClick={() => download(`/reports/${current.id}/export/?format=${f}`)}>{f.toUpperCase()}</Button>)}</div>}>
              <p className="text-[13px] italic text-muted">{current.data.framing}</p>
              {current.previous && <p className="text-[13px] mt-2">Corrects v{current.previous}: {current.correction_reason}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {current.status === "draft" && can("reports.approve") && current.created_by !== me?.id && <Button size="sm" variant="primary" onClick={() => approve.mutate(current.id)}>Approve for publication</Button>}
                {can("reports.export") && current.status !== "superseded" && <Button size="sm" onClick={() => { const reason = prompt("What changed and why?"); if (reason) correct.mutate({ id: current.id, reason }); }}>Correct (new version)</Button>}
              </div>
            </Card>
            <Card title="Environmental indicators">
              <div className="overflow-x-auto"><table className="w-full text-sm min-w-[560px]">
                <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2 pr-3">Indicator</th><th className="pr-3">Value</th><th className="pr-3">Verified</th><th className="pr-3">Estimated</th><th>Evidence</th></tr></thead>
                <tbody>{current.data.environmental.map((e: any) => (
                  <tr key={e.code} className="border-b border-line last:border-0"><td className="py-2 pr-3">{e.name}</td><td className="pr-3 tnum">{n(e.value, 0)} {e.unit}</td><td className="pr-3 tnum">{pct(e.verified_share)}</td><td className="pr-3 tnum">{pct(e.estimated_share)}{e.unavailable_readings ? <span className="text-muted"> · {e.unavailable_readings} unavailable</span> : ""}</td><td className="text-[12px] text-muted">{e.evidence_ids.length ? `${e.evidence_ids.length} linked` : "—"}</td></tr>
                ))}</tbody></table></div>
              <p className="mt-3 text-sm">Gross emissions: <strong>{n(Number(current.data.emissions.total_kg_co2e) / 1000, 2)} tCO₂e</strong> <QualityTag quality="calculated" /></p>
            </Card>
            <div className="grid gap-4 md:grid-cols-2">
              <Card title="Service protection"><ul className="space-y-1.5 text-sm">{current.data.mission_guard.map((s: any) => <li key={s.name} className="flex justify-between gap-2"><span>{s.name}</span><Pill status={s.status} /></li>)}</ul></Card>
              <Card title="Evidence coverage">
                {Object.entries(current.data.evidence_coverage).map(([k, v]) => <div key={k} className="flex justify-between text-sm"><span className="text-muted">{k.replace(/_/g, " ")}</span><span className="tnum">{String(v)}</span></div>)}
              </Card>
            </div>
            <Card title="Limitations"><ul className="list-disc pl-5 text-sm space-y-1">{current.data.limitations.map((l: string) => <li key={l}>{l}</li>)}</ul></Card>
          </div>
        )}
      </div>
      {create && <NewReport onClose={() => setCreate(false)} />}
    </div>
  );
}

function NewReport({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ title: "Annual sustainability report", period_start: daysAgo(365), period_end: today() });
  const save = useAct(() => post("/reports/", f), { success: "Report snapshot created", invalidate: [["/reports"]], onSuccess: onClose });
  const preview = useGet<any>(`/reports-preview/?start=${f.period_start}&end=${f.period_end}`);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New report" description="The snapshot freezes current verified and confirmed data for the period.">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Title" id="rt"><Input id="rt" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="From" id="rf"><Input id="rf" type="date" value={f.period_start} onChange={(e) => setF({ ...f, period_start: e.target.value })} /></Field><Field label="To" id="rto"><Input id="rto" type="date" value={f.period_end} onChange={(e) => setF({ ...f, period_end: e.target.value })} /></Field></div>
        {preview.data && <p className="text-[13px] text-muted">{preview.data.environmental.length} indicators · {preview.data.evidence_coverage.verified} verified evidence items in the period.</p>}
        <div className="flex justify-end"><Button variant="primary" loading={save.isPending}>Create snapshot</Button></div>
      </form>
    </Modal>
  );
}
