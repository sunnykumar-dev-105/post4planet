import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Play, Plus } from "lucide-react";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { date, n, pct, today } from "../lib/format";
import { Button, Card, DataTable, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Stat, Textarea, cx } from "../components/ui";

const HAZ: Record<string, string> = { flood: "Flood", heat: "Extreme heat", outage: "Electricity outage", connectivity: "Connectivity failure", transport: "Transport disruption", infrastructure: "Building risk" };

export default function Resilience() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const office = params.get("office");
  const summary = useGet<any>("/resilience/summary/");
  const hazards = useList<any>(`/hazards/?page_size=200${office ? `&site=${office}` : ""}`);
  const [hazard, setHazard] = useState("outage");
  const [hours, setHours] = useState(8);
  const [result, setResult] = useState<any>(null);
  const [add, setAdd] = useState(false);
  const sim = useAct(() => post("/resilience/simulate/", { hazard, hours }), { onSuccess: setResult });
  if (summary.isLoading) return <LoadingBlock rows={5} />;
  if (summary.error) return <ErrorState error={summary.error} retry={summary.refetch} />;
  const s = summary.data;
  return (
    <div>
      <PageHeader title="Resilience Centre" subtitle={s.note} actions={can("resilience.assess") && <Button icon={<Plus size={16} />} onClick={() => setAdd(true)}>Record assessment</Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Stat label="Offices assessed" value={`${s.assessed_offices} / ${s.offices}`} tone={s.assessed_offices < s.offices ? "warn" : undefined} />
        <Stat label="Without backup power" value={s.without_backup} tone={s.without_backup ? "bad" : "good"} />
        <Stat label="High flood exposure" value={s.by_hazard.flood.high} />
        <Stat label="High outage risk" value={s.by_hazard.outage.high} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card title="Continuity scenario" subtitle="What happens to counter hours if this hazard lasts this long? Uses recorded backup hours and assessments only.">
          <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
            <Field label="Hazard" id="sh"><Select id="sh" value={hazard} onChange={(e) => setHazard(e.target.value)}>{Object.entries(HAZ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Button variant="primary" icon={<Play size={15} />} loading={sim.isPending} onClick={() => sim.mutate(undefined)}>Run</Button>
          </div>
          <div className="mt-3">
            <div className="flex justify-between text-[13px] mb-1"><label htmlFor="hrs" className="font-medium">Duration</label><span className="tnum">{hours} h</span></div>
            <input id="hrs" type="range" min={1} max={72} value={hours} onChange={(e) => setHours(Number(e.target.value))} className="w-full accent-[var(--accent)]" />
          </div>
          {result && (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-[var(--surface-2)] p-3"><div className="text-xl font-bold tnum">{result.offices_disrupted}</div><div className="text-[11.5px] text-muted">offices disrupted</div></div>
                <div className="rounded-xl bg-[var(--surface-2)] p-3"><div className="text-xl font-bold tnum">{result.rural_offices_disrupted}</div><div className="text-[11.5px] text-muted">of them rural</div></div>
                <div className="rounded-xl bg-[var(--surface-2)] p-3"><div className="text-xl font-bold tnum">{n(result.service_hours_lost, 0)}</div><div className="text-[11.5px] text-muted">counter hours lost</div></div>
              </div>
              {result.suggestions.map((t: string) => <p key={t} className="text-[13px] rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2">{t}</p>)}
              <p className="text-[12px] text-muted">{result.assumptions}</p>
            </div>
          )}
        </Card>
        <Card title={result ? "Offices in this scenario" : "Highest recorded risk"}>
          {result ? (
            <ul className="divide-y divide-[var(--line)] max-h-[420px] overflow-auto">
              {result.results.map((r: any) => (
                <li key={r.id} className="py-2 flex items-start gap-3 text-sm">
                  <div className="flex-1 min-w-0"><div className="font-medium">{r.name}</div><div className="text-[12px] text-muted">{r.reason}</div></div>
                  <div className="text-right"><div className={cx("tnum font-semibold", r.hours_lost ? "text-clay" : "")}>{r.hours_lost === null ? "?" : `${n(r.hours_lost)} h`}</div><div className="text-[11px] text-muted">{r.share_of_weekly_hours !== null && r.share_of_weekly_hours !== undefined ? `${pct(r.share_of_weekly_hours)} of week` : ""}</div></div>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-[var(--line)]">
              {s.highest_risk.map((r: any) => <li key={r.id} className="py-2 flex justify-between text-sm"><span>{r.name} <span className="text-muted text-[12px]">· {r.setting}</span></span><span className="flex gap-2 items-center"><span className="text-[12px] text-muted">backup {r.backup_hours ?? "?"} h</span><Pill status={r.score >= 15 ? "fail" : r.score >= 8 ? "pending" : "pass"} label={`score ${r.score}`} /></span></li>)}
            </ul>
          )}
        </Card>
      </div>
      <Card title="Assessments" className="mt-4" subtitle="Exposure × vulnerability on 1–5 scales, recorded by staff">
        <DataTable rows={hazards.data ?? []} rowKey={(r) => r.id} columns={[
          { key: "o", header: "Office", cell: (r) => r.site_name },
          { key: "h", header: "Hazard", cell: (r) => HAZ[r.hazard] },
          { key: "s", header: "Score", cell: (r) => <Pill status={r.score >= 15 ? "fail" : r.score >= 8 ? "pending" : "pass"} label={`${r.score} (${r.exposure}×${r.vulnerability})`} /> },
          { key: "a", header: "Recommended", cell: (r) => <span className="text-[12.5px]">{r.recommended_action || "—"}</span>, mobileHidden: true },
          { key: "d", header: "Assessed", cell: (r) => date(r.assessed_on), mobileHidden: true },
        ]} />
      </Card>
      {add && <AddAssessment onClose={() => setAdd(false)} />}
    </div>
  );
}

function AddAssessment({ onClose }: { onClose: () => void }) {
  const offices = useList<any>("/sites/?kind=head_office,sub_office,branch_office,sorting_hub&page_size=500");
  const [f, setF] = useState<any>({ hazard: "outage", exposure: 3, vulnerability: 3, assessed_on: today() });
  const save = useAct(() => post("/hazards/", f), { success: "Assessment recorded", invalidate: [["/hazards"], ["/resilience"]], onSuccess: onClose });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Record a hazard assessment" description="From inspection, records and local knowledge. No external hazard feeds are used.">
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div className="col-span-2"><Field label="Office" id="ao"><Select id="ao" required onChange={set("site")}><option value="">Choose…</option>{(offices.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field></div>
        <Field label="Hazard" id="ah"><Select id="ah" value={f.hazard} onChange={set("hazard")}>{Object.entries(HAZ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Assessed on" id="ad"><Input id="ad" type="date" value={f.assessed_on} onChange={set("assessed_on")} /></Field>
        <Field label="Exposure (1–5)" id="ae"><Input id="ae" type="number" min={1} max={5} value={f.exposure} onChange={set("exposure")} /></Field>
        <Field label="Vulnerability (1–5)" id="av"><Input id="av" type="number" min={1} max={5} value={f.vulnerability} onChange={set("vulnerability")} /></Field>
        <div className="col-span-2"><Field label="Recommended action" id="ar"><Textarea id="ar" onChange={set("recommended_action")} /></Field></div>
        <div className="col-span-2 flex justify-end"><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}
