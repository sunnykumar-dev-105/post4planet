import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAct, useGet, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { date, lakh, money, n } from "../lib/format";
import { Chart } from "../components/Chart";
import { Button, Card, DataTable, ErrorState, Field, Input, LoadingBlock, Meter, Modal, PageHeader, Pill, Stat, Tabs } from "../components/ui";

export default function Finance() {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useGet<any>("/finance/summary/");
  const [adding, setAdding] = useState(false);
  if (isLoading) return <LoadingBlock rows={5} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const months = Object.keys(data.opex_by_month).slice(-12);
  const codes = [...new Set(months.flatMap((m) => Object.keys(data.opex_by_month[m])))];
  return (
    <div>
      <PageHeader title="Financial Intelligence" subtitle="Budgets, reservations, spending and life-cycle economics. Projections and observed savings are always shown separately."
        actions={can("finance.manage") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>Add budget</Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Stat label="Budgeted" value={lakh(data.totals.budget)} />
        <Stat label="Reserved for approved projects" value={lakh(data.totals.reserved)} />
        <Stat label="Spent" value={lakh(data.totals.spent)} />
        <Stat label="Unreserved" value={lakh(data.totals.budget - data.totals.reserved)} />
      </div>
      <Tabs tabs={[
        { value: "budgets", label: "Budgets", content: (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {data.budgets.map((b: any) => (
              <Card key={b.id} title={b.name} subtitle={`${b.fiscal_year} · ${b.kind === "capex" ? "Capital" : "Operating"}${b.restricted ? " · restricted" : ""}`}>
                <div className="text-2xl font-semibold tnum">{money(b.amount)}</div>
                <div className="mt-3 space-y-2">
                  <Meter label="Reserved" value={b.reserved} max={Number(b.amount)} />
                  <Meter label="Spent" value={b.spent} max={Number(b.amount)} tone="warn" />
                </div>
                <div className="mt-3 text-[12.5px] text-muted">{money(b.available)} unreserved{b.expires_on && ` · expires ${date(b.expires_on)}`}</div>
                {b.eligible_categories?.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{b.eligible_categories.map((c: string) => <Pill key={c} status="draft" label={c} />)}</div>}
              </Card>
            ))}
          </div>) },
        { value: "projects", label: "Expected vs actual", content: (
          <Card subtitle="Variance is spend minus approved budget. Observed savings come only from recorded outcomes.">
            <DataTable rows={data.projects} rowKey={(r: any) => r.id} columns={[
              { key: "t", header: "Project", cell: (r: any) => <div><div className="font-medium">{r.title}</div><Pill status={r.status} /></div> },
              { key: "b", header: "Budget", cell: (r: any) => <span className="tnum">{money(r.budget)}</span> },
              { key: "s", header: "Spent", cell: (r: any) => <span className="tnum">{money(r.spent)}</span> },
              { key: "v", header: "Variance", cell: (r: any) => <span className={`tnum ${r.variance > 0 ? "text-clay font-medium" : ""}`}>{money(r.variance)}</span> },
              { key: "p", header: "Projected saving/yr", cell: (r: any) => <span className="tnum text-muted">{money(r.projected_annual_saving)}</span> },
              { key: "o", header: "Observed saving/yr", cell: (r: any) => r.observed_annual_saving === null ? <span className="text-muted">not yet measured</span> : <span className="tnum font-medium">{money(r.observed_annual_saving)}</span> },
            ]} />
          </Card>) },
        { value: "opex", label: "Utility spending", content: (
          <Card title="Utility bills by month" subtitle="From bill amounts attached to readings">
            <Chart title="Utility spending per month" valueFormat={(v) => money(v)} categories={months.map((m) => new Date(m + "-01").toLocaleDateString("en-IN", { month: "short", year: "2-digit" }))}
              series={codes.slice(0, 5).map((c, i) => ({ name: c.replace("ENV.", "").replace(".", " "), data: months.map((m) => data.opex_by_month[m][c] ?? null), stack: "o", color: i }))} />
          </Card>) },
        { value: "calc", label: "Appraisal calculator", content: <Appraisal /> },
        { value: "lcc", label: "Compare alternatives", content: <Lifecycle /> },
      ]} />
      <AddBudget open={adding} onOpenChange={setAdding} />
    </div>
  );
}

function Slider({ label, value, onChange, min, max, step, fmt }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step: number; fmt: (v: number) => string }) {
  return (
    <div>
      <div className="flex justify-between text-[13px] mb-1"><label className="font-medium">{label}</label><span className="tnum">{fmt(value)}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--brand)]" aria-label={label} />
    </div>
  );
}

function Appraisal() {
  const [p, setP] = useState({ capital: 210000, annual_benefit: 62000, annual_om: 2000, years: 10, rate: 0.08, downside_factor: 0.7 });
  const [r, setR] = useState<any>(null);
  useEffect(() => {
    const t = setTimeout(() => api("/finance/appraise/", { body: p }).then(setR).catch(() => setR(null)), 150);
    return () => clearTimeout(t);
  }, [p]);
  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      <Card title="Inputs" subtitle="Constant real annual benefits; capital at year 0">
        <div className="space-y-4">
          <Slider label="Capital cost" value={p.capital} min={0} max={2000000} step={5000} onChange={(v) => setP({ ...p, capital: v })} fmt={money} />
          <Slider label="Annual benefit" value={p.annual_benefit} min={0} max={500000} step={1000} onChange={(v) => setP({ ...p, annual_benefit: v })} fmt={money} />
          <Slider label="Annual upkeep" value={p.annual_om} min={0} max={100000} step={500} onChange={(v) => setP({ ...p, annual_om: v })} fmt={money} />
          <Slider label="Life" value={p.years} min={1} max={30} step={1} onChange={(v) => setP({ ...p, years: v })} fmt={(v) => `${v} years`} />
          <Slider label="Real discount rate" value={p.rate} min={0} max={0.2} step={0.005} onChange={(v) => setP({ ...p, rate: v })} fmt={(v) => `${(v * 100).toFixed(1)}%`} />
          <Slider label="Adverse case: share of benefit realised" value={p.downside_factor} min={0} max={1} step={0.05} onChange={(v) => setP({ ...p, downside_factor: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
        </div>
      </Card>
      <Card title="Results" subtitle="Calculated by the server's tested finance engine">
        {!r ? <LoadingBlock rows={2} /> : (
          <div className="grid grid-cols-2 xl:grid-cols-3 gap-3">
            <Stat label="NPV (base)" value={money(r.npv)} tone={r.npv >= 0 ? "good" : "bad"} />
            <Stat label="NPV (adverse)" value={money(r.npv_downside)} tone={r.npv_downside >= 0 ? "good" : "bad"} />
            <Stat label="Simple payback" value={r.simple_payback_years === null ? "Never" : `${n(r.simple_payback_years)} yrs`} hint="no payback when net benefit ≤ 0" />
            <Stat label="Discounted payback" value={r.discounted_payback_years === null ? "Not within 50 yrs" : `${n(r.discounted_payback_years)} yrs`} />
            <Stat label="IRR" value={r.irr === null ? "—" : `${(r.irr * 100).toFixed(1)}%`} />
            <Stat label="Break-even benefit" value={money(r.min_annual_benefit_for_npv0)} hint={r.benefit_fraction_for_npv0 !== null ? `${Math.round(r.benefit_fraction_for_npv0 * 100)}% of the projected net benefit` : undefined} />
          </div>
        )}
      </Card>
    </div>
  );
}

function Lifecycle() {
  const [alts, setAlts] = useState<any[]>([
    { name: "Keep existing fans", capital: 0, annual_operating: 20000 },
    { name: "Repair and clean", capital: 8000, annual_operating: 16000 },
    { name: "Replace with BLDC now", capital: 60000, annual_operating: 9000, salvage: 3000 },
  ]);
  const [years, setYears] = useState(10);
  const [res, setRes] = useState<any[]>([]);
  useEffect(() => {
    const t = setTimeout(() => api<any[]>("/finance/lifecycle/", { body: { alternatives: alts, years, rate: 0.08 } }).then(setRes).catch(() => setRes([])), 200);
    return () => clearTimeout(t);
  }, [alts, years]);
  const upd = (i: number, k: string, v: string) => setAlts(alts.map((a, j) => (j === i ? { ...a, [k]: k === "name" ? v : Number(v) } : a)));
  return (
    <Card title="Life-cycle cost comparison" subtitle="Present value of purchase, running cost and end-of-life over a common period. Lower is better.">
      <div className="space-y-2">
        {alts.map((a, i) => (
          <div key={i} className="grid grid-cols-2 sm:grid-cols-[1.5fr_1fr_1fr_1fr_auto] gap-2 items-end">
            <Field label="Option" id={`n${i}`}><Input id={`n${i}`} value={a.name} onChange={(e) => upd(i, "name", e.target.value)} /></Field>
            <Field label="Capital ₹" id={`c${i}`}><Input id={`c${i}`} type="number" value={a.capital} onChange={(e) => upd(i, "capital", e.target.value)} /></Field>
            <Field label="Running ₹/yr" id={`o${i}`}><Input id={`o${i}`} type="number" value={a.annual_operating} onChange={(e) => upd(i, "annual_operating", e.target.value)} /></Field>
            <Field label="Resale ₹" id={`s${i}`}><Input id={`s${i}`} type="number" value={a.salvage ?? 0} onChange={(e) => upd(i, "salvage", e.target.value)} /></Field>
            <Button variant="ghost" aria-label={`Remove ${a.name}`} onClick={() => setAlts(alts.filter((_, j) => j !== i))}><Trash2 size={15} /></Button>
          </div>
        ))}
        <div className="flex gap-2 items-center"><Button size="sm" icon={<Plus size={14} />} onClick={() => setAlts([...alts, { name: "New option", capital: 0, annual_operating: 0 }])}>Add option</Button>
          <label className="text-sm ml-auto flex items-center gap-2">Period <Input type="number" className="w-20" min={1} max={40} value={years} onChange={(e) => setYears(Number(e.target.value))} /> years</label></div>
      </div>
      <div className="mt-5"><Chart title="Life-cycle cost by option" horizontal valueFormat={(v) => money(v)} categories={res.map((r) => r.name)} series={[{ name: "Present-value cost", data: res.map((r) => r.total) }]} height={60 + res.length * 44} /></div>
      {res[0] && <p className="text-sm mt-2"><span className="font-medium">{res[0].name}</span> has the lowest life-cycle cost under these assumptions. Check comfort and service equivalence before choosing.</p>}
    </Card>
  );
}

function AddBudget({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState<any>({ kind: "capex", fiscal_year: "2026-27" });
  const save = useAct(() => post("/budgets/", { ...f, eligible_categories: f.cats ? String(f.cats).split(",").map((s: string) => s.trim()).filter(Boolean) : [] }), { success: "Budget added", invalidate: [["/finance"], ["/budgets"]], onSuccess: () => onOpenChange(false) });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Add a budget">
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Name" id="bn"><Input id="bn" required onChange={set("name")} /></Field>
        <Field label="Financial year" id="by"><Input id="by" value={f.fiscal_year} onChange={set("fiscal_year")} /></Field>
        <Field label="Amount ₹" id="ba"><Input id="ba" type="number" required min={0} onChange={set("amount")} /></Field>
        <Field label="Source" id="bs"><Input id="bs" onChange={set("fund_source")} /></Field>
        <Field label="Expires" id="be" hint="optional"><Input id="be" type="date" onChange={set("expires_on")} /></Field>
        <Field label="Eligible categories" id="bc" hint="comma separated"><Input id="bc" placeholder="energy, renewable" onChange={set("cats")} /></Field>
        <label className="sm:col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" onChange={set("restricted")} /> Restricted fund (only eligible categories can be reserved)</label>
        <div className="sm:col-span-2 flex justify-end"><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}
