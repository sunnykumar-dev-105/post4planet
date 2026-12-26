import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Plus } from "lucide-react";
import { api } from "../lib/api";
import { useAct, useGet, useList } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { daysAgo, monthsAgo, n, pct, today } from "../lib/format";
import { enqueue, uuid } from "../lib/offline";
import { Chart } from "../components/Chart";
import { Button, Card, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, QualityTag, Select, Stat, Tabs, useToast } from "../components/ui";

const RANGES = [["11", "12 months"], ["23", "24 months"], ["2", "Quarter"]];

export default function Environment() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState("11");
  const [site, setSite] = useState("");
  const sites = useList<any>("/sites/?kind=central,circle,region,division,head_office,sub_office,branch_office,sorting_hub&page_size=500");
  const { data, isLoading, error, refetch } = useGet<any>(`/environment/summary/?start=${monthsAgo(Number(range))}&end=${today()}${site ? `&site=${site}` : ""}`);
  const months = useMemo(() => {
    const all = new Set<string>();
    Object.values(data?.indicators ?? {}).forEach((i: any) => Object.keys(i.months).forEach((m) => all.add(m)));
    return [...all].sort();
  }, [data]);
  if (isLoading) return <LoadingBlock rows={6} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const ind = data.indicators;
  const label = (m: string) => new Date(m + "-01").toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
  const series = (code: string, name: string, color?: number) => ({ name, data: months.map((m) => ind[code]?.months[m] ? Number(ind[code].months[m].value) : null), color });
  const kpi = (code: string, unit: string, label2: string) => ind[code] && (
    <Stat label={label2} value={`${n(ind[code].total, 0)} ${unit}`} hint={<span>{pct(ind[code].verified_share)} verified · {pct(ind[code].estimated_share)} estimated{ind[code].unavailable_readings ? ` · ${ind[code].unavailable_readings} unavailable` : ""}</span>} />
  );
  return (
    <div>
      <PageHeader title="Environmental Operations" subtitle="Energy, water, waste, fuel and emissions with their data quality shown next to every number."
        actions={can("readings.manage") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setParams({ add: "1" })}>Record reading</Button>} />
      <div className="mb-4 flex flex-wrap gap-2 items-center">
        <div className="inline-flex rounded-xl border border-line bg-surface p-0.5" role="radiogroup" aria-label="Period">
          {RANGES.map(([v, l]) => <button key={v} role="radio" aria-checked={range === v} onClick={() => setRange(v)} className={`rounded-lg px-3 py-1.5 text-[13px] ${range === v ? "bg-navy-800 text-white" : ""}`}>{l}</button>)}
        </div>
        <Select value={site} onChange={(e) => setSite(e.target.value)} className="w-auto" aria-label="Site"><option value="">Whole institution</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {kpi("ENV.ELEC.GRID", "kWh", "Grid electricity")}
        {kpi("ENV.ELEC.SOLAR", "kWh", "Solar generated")}
        {kpi("ENV.WATER.SUPPLY", "kL", "Water supplied")}
        <Stat label="Gross emissions" value={`${n(Number(data.emissions.total_kg_co2e) / 1000, 1)} tCO₂e`} hint={`scope 1: ${n(Number(data.emissions.by_scope["1"] ?? 0) / 1000)} t · scope 2: ${n(Number(data.emissions.by_scope["2"] ?? 0) / 1000)} t`} />
      </div>
      <Tabs tabs={[
        { value: "energy", label: "Energy", content: (
          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <Card title="Electricity by source" subtitle="Monthly, pro-rated by day">
              <Chart title="Electricity by source per month" unit="kWh" categories={months.map(label)} series={[{ ...series("ENV.ELEC.GRID", "Grid"), stack: "e" }, { ...series("ENV.ELEC.SOLAR", "On-site solar", 2), stack: "e" }]} />
            </Card>
            <Card title="Offices compared" subtitle={data.intensity.kwh_per_m2 ? `Institution average ${n(data.intensity.kwh_per_m2)} kWh/m²` : "Add floor areas to compare intensity"}>
              <Chart title="Electricity intensity by office" unit="kWh/m²" horizontal height={300}
                categories={data.sites.filter((s: any) => s.kwh_per_m2).map((s: any) => s.name)} series={[{ name: "kWh per m²", data: data.sites.filter((s: any) => s.kwh_per_m2).map((s: any) => Number(s.kwh_per_m2)) }]}
                markLine={data.intensity.kwh_per_m2 ? { value: Number(data.intensity.kwh_per_m2), label: "avg" } : undefined} />
              <p className="text-[12px] text-muted mt-2">Head, sub and branch offices and hubs serve different purposes. Use Branch Intelligence for fair peer comparisons.</p>
            </Card>
          </div>) },
        { value: "water", label: "Water & waste", content: (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Water supplied"><Chart title="Water supplied per month" unit="kL" categories={months.map(label)} series={[{ ...series("ENV.WATER.SUPPLY", "Water", 1), type: "line", area: true }]} /></Card>
            <Card title="Waste generated and diverted" subtitle="Diversion figures are estimates until destination receipts are attached">
              <Chart title="Waste per month" unit="kg" categories={months.map(label)} series={[{ ...series("ENV.WASTE.TOTAL", "Generated", 3), type: "line" }, { ...series("ENV.WASTE.DIVERTED", "Diverted", 0), type: "line", dashed: true }]} />
            </Card>
          </div>) },
        { value: "carbon", label: "Emissions", content: (
          <Card title="Emissions inventory" subtitle={data.emissions.method}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[620px]">
                <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2 pr-3">Activity</th><th className="pr-3">Scope</th><th className="pr-3">Activity total</th><th className="pr-3">Factor</th><th className="pr-3">tCO₂e</th><th>Factor status</th></tr></thead>
                <tbody>{data.emissions.lines.map((l: any) => (
                  <tr key={l.indicator} className="border-b border-line last:border-0"><td className="py-2 pr-3">{l.activity.replace("_", " ")}</td><td className="pr-3">{l.scope}</td><td className="pr-3 tnum">{n(l.activity_total, 0)}</td><td className="pr-3 tnum">{l.factor} {l.factor_unit}</td><td className="pr-3 tnum font-medium">{l.kg_co2e === null ? "—" : n(Number(l.kg_co2e) / 1000, 2)}</td>
                    <td>{l.factor_status === "illustrative" ? <span className="inline-flex items-center gap-1 text-amberleaf text-[12.5px]"><AlertTriangle size={13} /> Illustrative, verify</span> : <QualityTag quality="calculated" />}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <p className="mt-3 text-[12px] text-muted">{data.emissions.lines.map((l: any) => l.factor_source).filter(Boolean)[0]}</p>
          </Card>) },
        { value: "anomalies", label: `Flags (${data.anomalies.length})`, content: (
          <Card title="Readings that need a second look" subtitle="Cross-record checks: overlaps, unit mismatches and unusual daily rates against the site's own history">
            {data.anomalies.length === 0 ? <p className="text-sm text-muted">No flagged readings in this period.</p> : (
              <ul className="divide-y divide-[var(--line)]">{data.anomalies.map((a: any) => (
                <li key={a.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 text-sm">
                  <div className="flex-1"><div className="font-medium">{a.site} · {a.indicator}</div><div className="text-[12.5px] text-amber-800 dark:text-amber-300">{a.flags.join(" ")}</div></div>
                  <span className="tnum">{n(a.value, 0)} {a.unit} · {a.period_end}</span>
                  {a.evidence && <Link to={`/evidence/${a.evidence}`} className="text-navy-700 dark:text-navy-300 underline">Evidence</Link>}
                </li>))}</ul>
            )}
          </Card>) },
      ]} />
      <AddReading open={params.get("add") === "1"} onOpenChange={(o) => !o && setParams({})} />
    </div>
  );
}

function AddReading({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const toast = useToast();
  const sites = useList<any>(open ? "/sites/?page_size=500" : null);
  const inds = useList<any>(open ? "/indicators/?page_size=200" : null);
  const [f, setF] = useState<any>({ quality: "measured", period_start: daysAgo(30), period_end: today() });
  const ind = (inds.data ?? []).find((i) => String(i.id) === String(f.indicator));
  const save = useAct(async () => {
    const payload = { ...f, unit: ind?.unit, value: f.quality === "unavailable" ? null : f.value };
    try {
      return await api("/readings/", { body: payload });
    } catch (e: any) {
      if (e.status === 0) {
        await enqueue({ client_uuid: uuid(), kind: "reading", label: `${ind?.name ?? "Reading"} ${f.period_end}`, payload });
        toast("Offline: reading saved on this device and will sync later.", "info");
        return null;
      }
      throw e;
    }
  }, { success: (r: any) => (r?.flags?.length ? `Saved with ${r.flags.length} flag(s) to check` : "Reading saved"), invalidate: [["/environment"], ["/readings"]], onSuccess: () => onOpenChange(false) });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Record a reading" description="Missing is not zero: mark a value unavailable if you do not know it.">
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Site" id="rs"><Select id="rs" required onChange={set("site")}><option value="">Choose…</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{"· ".repeat(s.depth)}{s.name}</option>)}</Select></Field>
        <Field label="Indicator" id="ri"><Select id="ri" required onChange={set("indicator")}><option value="">Choose…</option>{(inds.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</Select></Field>
        <Field label="From" id="rf"><Input id="rf" type="date" value={f.period_start} onChange={set("period_start")} /></Field>
        <Field label="To" id="rt"><Input id="rt" type="date" value={f.period_end} onChange={set("period_end")} /></Field>
        <Field label="Data quality" id="rq"><Select id="rq" value={f.quality} onChange={set("quality")}><option value="measured">Measured</option><option value="calculated">Calculated</option><option value="estimated">Estimated</option><option value="unavailable">Unavailable</option></Select></Field>
        <Field label={`Value${ind ? ` (${ind.unit})` : ""}`} id="rv"><Input id="rv" type="number" step="any" min={0} disabled={f.quality === "unavailable"} required={f.quality !== "unavailable"} onChange={set("value")} /></Field>
        <Field label="Cost (₹)" id="rc" hint="optional"><Input id="rc" type="number" min={0} onChange={set("cost")} /></Field>
        <Field label="Notes" id="rn" hint="optional"><Input id="rn" onChange={set("notes")} /></Field>
        <div className="sm:col-span-2 flex justify-end gap-2"><Button type="button" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}
