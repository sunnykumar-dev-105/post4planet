import { useState } from "react";
import { Plus } from "lucide-react";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { money, n } from "../lib/format";
import { Chart } from "../components/Chart";
import { Button, Card, DataTable, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Stat, Textarea } from "../components/ui";

export default function Impact() {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useGet<any>("/impact/summary/");
  const [adding, setAdding] = useState(false);
  if (isLoading) return <LoadingBlock rows={5} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const t = data.totals;
  const measured = data.projects.filter((p: any) => p.outcomes.length);
  return (
    <div>
      <PageHeader title="Impact Centre" subtitle={data.note} actions={can("impact.record") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>Record measured outcome</Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Stat label="Projected net benefit / yr" value={money(t.projected_annual_benefit)} hint="from approved plans · projection" />
        <Stat label="Observed savings / yr" value={money(t.observed_financial_saving)} hint={`${t.projects_with_outcomes} project(s) measured`} />
        <Stat label="Outcomes independently verified" value={t.projects_verified_outcomes} />
        <Stat label="Negative or failed results" value={t.negative_results} tone={t.negative_results ? "warn" : undefined} hint="kept visible, not hidden" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card title="Projected vs observed annual benefit" subtitle="Two separate measures for the same projects. Gaps are expected: not every projection is realised.">
          <Chart title="Projected and observed benefit by project" valueFormat={(v) => money(v)} horizontal height={80 + data.projects.length * 44}
            categories={data.projects.map((p: any) => p.title.length > 30 ? p.title.slice(0, 28) + "…" : p.title)}
            series={[{ name: "Projected", data: data.projects.map((p: any) => p.projected_net_annual), color: 1 }, { name: "Observed", data: data.projects.map((p: any) => p.observed_financial_saving), color: 0 }]} />
        </Card>
        <Card title="Measured results" subtitle="Change against a comparison area removes the shared trend; it assumes the areas would otherwise have moved together.">
          {measured.length === 0 ? <p className="text-sm text-muted">No outcomes recorded yet. Measure after handover, at 30 and 90 days, and after the relevant season.</p> : (
            <ul className="space-y-4">{measured.map((p: any) => (
              <li key={p.id}>
                <div className="font-medium text-sm">{p.title}</div>
                {p.outcomes.map((o: any, i: number) => (
                  <div key={i} className="mt-1 text-[13px] rounded-xl bg-[var(--surface-2)] p-3">
                    <div className="flex justify-between gap-2"><span>{o.metric}</span><Pill status={o.status} /></div>
                    <div className="mt-1 tnum">Before → after change: <strong>{n(o.change)} {o.unit}</strong>{o.did !== null && <> · beyond comparison area: <strong>{n(o.did)} {o.unit}</strong></>}{o.uncertainty_pct !== null && <span className="text-muted"> · ±{o.uncertainty_pct}%</span>}</div>
                  </div>
                ))}
              </li>))}</ul>
          )}
        </Card>
      </div>
      <Card title="All projects" className="mt-4">
        <DataTable rows={data.projects} rowKey={(r: any) => r.id} columns={[
          { key: "t", header: "Project", cell: (r: any) => r.title },
          { key: "s", header: "Status", cell: (r: any) => <Pill status={r.status} /> },
          { key: "pk", header: "Projected kWh/yr", cell: (r: any) => <span className="tnum text-muted">{n(r.projected_kwh, 0)}</span> },
          { key: "ok", header: "Observed kWh reduction", cell: (r: any) => r.observed_kwh_reduction === null ? <span className="text-muted">not measured</span> : <span className="tnum font-medium">{n(r.observed_kwh_reduction, 0)}</span> },
        ]} />
      </Card>
      {adding && <OutcomeForm onClose={() => setAdding(false)} />}
    </div>
  );
}

function OutcomeForm({ onClose }: { onClose: () => void }) {
  const projects = useList<any>("/projects/?page_size=200");
  const inds = useList<any>("/indicators/?page_size=200");
  const [f, setF] = useState<any>({ status: "measured" });
  const [file, setFile] = useState<File | null>(null);
  const save = useAct(async () => {
    const o: any = await post("/outcomes/", f);
    if (file) {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "document");
      const { api } = await import("../lib/api");
      const ev = await api<any>("/evidence/", { form });
      await post(`/outcomes/${o.id}/attach/`, { evidence: ev.id });
    }
    return o;
  }, { success: "Outcome recorded", invalidate: [["/impact"]], onSuccess: onClose });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value || null });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Record a measured outcome" description="Only observed values. A negative result reopens a verified project for corrective work." wide>
      <form className="grid sm:grid-cols-3 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div className="sm:col-span-2"><Field label="Project" id="op"><Select id="op" required onChange={set("project")}><option value="">Choose…</option>{(projects.data ?? []).filter((p) => p.status !== "approved").map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field></div>
        <Field label="Indicator" id="oi"><Select id="oi" onChange={set("indicator")}><option value="">—</option>{(inds.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
        <Field label="What was measured" id="om"><Input id="om" required onChange={set("metric")} /></Field>
        <Field label="Unit" id="ou"><Input id="ou" required onChange={set("unit")} /></Field>
        <Field label="Result" id="os"><Select id="os" value={f.status} onChange={set("status")}><option value="measured">Measured</option><option value="inconclusive">Inconclusive</option><option value="negative">Negative result</option></Select></Field>
        <Field label="Before" id="ob"><Input id="ob" type="number" step="any" onChange={set("before_value")} /></Field>
        <Field label="After" id="oa"><Input id="oa" type="number" step="any" onChange={set("after_value")} /></Field>
        <Field label="Uncertainty ±%" id="ox"><Input id="ox" type="number" step="any" onChange={set("uncertainty_pct")} /></Field>
        <Field label="Comparison area before" id="ocb" hint="optional"><Input id="ocb" type="number" step="any" onChange={set("comparison_before")} /></Field>
        <Field label="Comparison area after" id="oca" hint="optional"><Input id="oca" type="number" step="any" onChange={set("comparison_after")} /></Field>
        <Field label="Observed saving ₹/yr" id="of"><Input id="of" type="number" step="any" onChange={set("financial_saving")} /></Field>
        <div className="sm:col-span-3"><Field label="Method" id="ome"><Textarea id="ome" onChange={set("method")} placeholder="Boundary, periods compared, adjustments, exclusions" /></Field></div>
        <div className="sm:col-span-3"><Field label="Measurement evidence" id="oe"><input id="oe" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></Field></div>
        <div className="sm:col-span-3 flex justify-end"><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}
