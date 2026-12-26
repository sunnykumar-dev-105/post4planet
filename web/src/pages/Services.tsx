import { useState } from "react";
import { Plus, ShieldCheck } from "lucide-react";
import { useAct, useGet, useList, patch, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { date, n } from "../lib/format";
import { Button, Card, Empty, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Textarea, cx } from "../components/ui";

const CATS = [["operating_hours", "Minimum operating hours"], ["rural_access", "Rural accessibility"], ["essential_services", "Essential services"], ["coverage", "Service coverage"], ["delivery_reliability", "Delivery reliability"], ["staff_workload", "Staff workload"], ["accessibility", "Accessibility"], ["continuity", "Service continuity"]];

export default function Services() {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useGet<any>("/services/board/");
  const [edit, setEdit] = useState<any>(null);
  if (isLoading) return <LoadingBlock rows={5} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const s = data.summary;
  const total = s.pass + s.fail + s.unknown;
  return (
    <div>
      <PageHeader eyebrow="Protect public service" title="Service Protection" subtitle="Operating hours, rural access, essential services, delivery reliability and accessibility that no plan may reduce. Savings are never bought by cutting service; the planner shows the cost of keeping it."
        actions={can("services.manage") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEdit({ category: "operating_hours", protected: true })}>Add protected service</Button>} />
      <div className="surface p-5 mb-4 flex flex-col sm:flex-row gap-5 sm:items-center">
        <div className="relative h-28 w-28 shrink-0">
          <svg viewBox="0 0 36 36" className="h-28 w-28 -rotate-90" aria-hidden>
            <circle cx="18" cy="18" r="15.9" fill="none" stroke="var(--line)" strokeWidth="3.5" />
            {[["pass", "#1d8a55", 0], ["unknown", "#c0831f", s.pass], ["fail", "#b4483c", s.pass + s.unknown]].map(([k, c, off]: any) => (
              <circle key={k} cx="18" cy="18" r="15.9" fill="none" stroke={c} strokeWidth="3.5" strokeDasharray={`${(100 * s[k]) / Math.max(1, total)} 100`} strokeDashoffset={-(100 * off) / Math.max(1, total)} pathLength={100} />
            ))}
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center"><div><div className="text-2xl font-semibold tnum">{s.pass}/{total}</div><div className="text-[10px] text-muted">pass</div></div></div>
        </div>
        <div className="flex-1 grid sm:grid-cols-3 gap-3 text-sm">
          <div><Pill status="pass" label={`${s.pass} pass`} /><p className="mt-1 text-muted text-[12.5px]">Supported by evidence at or above the minimum.</p></div>
          <div><Pill status="fail" label={`${s.fail} below minimum`} /><p className="mt-1 text-muted text-[12.5px]">Plans must restore these before discretionary work.</p></div>
          <div><Pill status="unknown" label={`${s.unknown} unknown`} /><p className="mt-1 text-muted text-[12.5px]">Measure before approving plans that touch them.</p></div>
        </div>
      </div>
      {data.requirements.length === 0 ? <Card><Empty icon={<ShieldCheck size={22} />} title="No protected services yet">Add the minimum operating hours, rural access, essential services and reliability each office must keep.</Empty></Card> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.requirements.map((r: any) => {
            const ratio = r.baseline_value === null ? null : Math.min(1.2, Number(r.baseline_value) / Math.max(0.0001, Number(r.floor_value)));
            return (
              <Card key={r.id} title={r.name} subtitle={`${CATS.find((c) => c[0] === r.category)?.[1]} · ${r.site_name ?? "Institution-wide"}`} action={<Pill status={r.status} />}>
                <div className="flex items-baseline gap-2"><span className="text-3xl font-semibold tnum">{r.baseline_value === null ? "?" : n(r.baseline_value, 2)}</span><span className="text-muted text-sm">now · minimum {n(r.floor_value, 2)} {r.unit}</span></div>
                <div className="mt-3 h-2 rounded-full bg-[var(--line)] relative overflow-hidden" aria-hidden>
                  {ratio !== null && <div className={cx("h-full rounded-full", r.status === "pass" ? "bg-navy-500" : "bg-clay")} style={{ width: `${(ratio / 1.2) * 100}%` }} />}
                  <div className="absolute top-0 bottom-0 w-0.5 bg-[var(--ink)]" style={{ left: `${(1 / 1.2) * 100}%` }} />
                </div>
                <p className="mt-2 text-[12.5px] text-muted">{r.metric}</p>
                {r.interim_measure && <p className="mt-2 text-[12.5px] rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2">Interim: {r.interim_measure}</p>}
                <div className="mt-3 text-[11.5px] text-muted">Rule source: {r.source || "not recorded"} · checked {date(r.last_checked)} · review {date(r.review_date)}</div>
                {can("services.manage") && <Button size="sm" className="mt-3" onClick={() => setEdit(r)}>Update</Button>}
              </Card>
            );
          })}
        </div>
      )}
      {edit && <EditService value={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function EditService({ value, onClose }: { value: any; onClose: () => void }) {
  const sites = useList<any>("/sites/?page_size=500");
  const [f, setF] = useState<any>(value);
  const save = useAct(() => (f.id ? patch(`/services/${f.id}/`, { ...f, version: f.version, reason: "Service protection update" }) : post("/services/", f)), { success: "Saved", invalidate: [["/services"]], onSuccess: onClose });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value === "" ? null : e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={f.id ? "Update protected service" : "Add protected service"} description="Changing a rule makes affected plans stale until they are re-run." wide>
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Name" id="mn"><Input id="mn" required value={f.name ?? ""} onChange={set("name")} /></Field>
        <Field label="Category" id="mc"><Select id="mc" value={f.category} onChange={set("category")}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="What is measured" id="mm"><Input id="mm" required value={f.metric ?? ""} onChange={set("metric")} placeholder="e.g. Counter hours per week" /></Field>
        <Field label="Unit" id="mu"><Input id="mu" value={f.unit ?? ""} onChange={set("unit")} /></Field>
        <Field label="Current level" id="mb" hint="blank = unknown"><Input id="mb" type="number" step="any" value={f.baseline_value ?? ""} onChange={set("baseline_value")} /></Field>
        <Field label="Minimum required" id="mf"><Input id="mf" type="number" step="any" required value={f.floor_value ?? ""} onChange={set("floor_value")} /></Field>
        <Field label="Site" id="ms"><Select id="ms" value={f.site ?? ""} onChange={set("site")}><option value="">Institution-wide</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{"· ".repeat(s.depth)}{s.name}</option>)}</Select></Field>
        <Field label="Rule source" id="mr"><Input id="mr" value={f.source ?? ""} onChange={set("source")} placeholder="Citizen charter clause, circle order or policy" /></Field>
        <Field label="Last checked" id="ml"><Input id="ml" type="date" value={f.last_checked ?? ""} onChange={set("last_checked")} /></Field>
        <Field label="Review by" id="mv"><Input id="mv" type="date" value={f.review_date ?? ""} onChange={set("review_date")} /></Field>
        <div className="sm:col-span-2"><Field label="Interim measure while below minimum" id="mi"><Textarea id="mi" value={f.interim_measure ?? ""} onChange={set("interim_measure")} /></Field></div>
        <div className="sm:col-span-2 flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}
