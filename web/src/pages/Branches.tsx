import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Info, Scale } from "lucide-react";
import { useGet, useList } from "../lib/hooks";
import { n } from "../lib/format";
import { Chart } from "../components/Chart";
import { Card, DataTable, Empty, ErrorState, Input, LoadingBlock, PageHeader, Pill, Stat } from "../components/ui";

const KIND: Record<string, string> = { head_office: "Head office", sub_office: "Sub office", branch_office: "Branch office", sorting_hub: "Mail hub" };
const METRIC: Record<string, string> = { kwh_per_m2: "kWh per m²", kwh_per_operating_hour: "kWh per operating hour", kwh_per_1000_transactions: "kWh per 1,000 transactions" };

export default function Branches() {
  const [params, setParams] = useSearchParams();
  const office = params.get("office");
  const [q, setQ] = useState("");
  const profiles = useList<any>("/offices/?page_size=500");
  if (office) return <OfficeDetail id={office} onBack={() => setParams({})} />;
  if (profiles.isLoading) return <LoadingBlock rows={5} />;
  if (profiles.error) return <ErrorState error={profiles.error} retry={profiles.refetch} />;
  const rows = (profiles.data ?? []).filter((p) => !q || p.office_name.toLowerCase().includes(q.toLowerCase()) || p.office_code.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader title="Branch Intelligence" subtitle="Each office's operating context and a fair comparison with genuinely similar offices. Low-volume rural offices are never ranked against busy urban ones." />
      <Card pad={false}>
        <div className="p-4">
          <Input placeholder="Find an office by name or code" value={q} onChange={(e) => setQ(e.target.value)} className="mb-3 max-w-sm" aria-label="Find office" />
          <DataTable rows={rows} rowKey={(r) => r.id} onRow={(r) => setParams({ office: String(r.site) })} empty={<Empty title="No office profiles">Add profiles (type, setting, climate, demand, hours) to compare offices fairly.</Empty>}
            columns={[
              { key: "n", header: "Office", cell: (r) => <div><div className="font-medium">{r.office_name}</div><div className="text-[12px] text-muted">{r.office_code} · {KIND[r.office_kind]}</div></div> },
              { key: "s", header: "Setting", cell: (r) => r.setting.replace("_", "-") },
              { key: "c", header: "Climate", cell: (r) => r.climate_zone.replace("_", " "), mobileHidden: true },
              { key: "o", header: "Premises", cell: (r) => r.ownership, mobileHidden: true },
              { key: "t", header: "Transactions / month", cell: (r) => <span className="tnum">{n(r.monthly_transactions, 0)}</span> },
              { key: "b", header: "Backup", cell: (r) => (Number(r.backup_hours) ? `${n(r.backup_hours)} h` : <Pill status="unknown" label="none" />) },
            ]} />
        </div>
      </Card>
    </div>
  );
}

function OfficeDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { data, isLoading, error, refetch } = useGet<any>(`/network/benchmark/?office=${id}`);
  if (isLoading) return <LoadingBlock rows={5} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const p = data.profile;
  const months = Object.keys(data.monthly_kwh ?? {});
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm text-muted hover:underline">← All offices</button>
      <PageHeader eyebrow={data.office.path.map((a: any) => a.name).join(" › ")} title={data.office.name} subtitle={`${KIND[data.office.kind]}${data.office.area_m2 ? ` · ${n(data.office.area_m2, 0)} m²` : ""}${p ? ` · ${p.setting.replace("_", "-")} · ${p.ownership} premises` : ""}`}
        actions={<Link to={`/resilience?office=${id}`} className="text-[13px] text-navy-700 dark:text-navy-300 underline-offset-2 hover:underline">Resilience assessments →</Link>} />
      {p && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Stat label="Monthly transactions" value={n(p.monthly_transactions, 0)} hint="service demand" />
          <Stat label="Operating hours / week" value={n(p.weekly_operating_hours)} />
          <Stat label="Staff" value={p.staff_count ?? "—"} />
          <Stat label="Backup power" value={Number(p.backup_hours) ? `${n(p.backup_hours)} h` : "None"} tone={Number(p.backup_hours) ? undefined : "warn"} />
          <Stat label="Connectivity" value={p.connectivity} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card title="Fair comparison" subtitle={data.available ? `Compared with ${data.peer_count} offices sharing: ${data.criteria.join(", ").replace(/_/g, " ")}` : "Comparison withheld"} action={<Scale size={16} className="text-muted" />}>
          {!data.available ? (
            <div className="flex gap-2 text-sm rounded-xl bg-[var(--surface-2)] p-3"><Info size={16} className="mt-0.5 shrink-0 text-[var(--accent)]" />{data.reason}</div>
          ) : (
            <div className="space-y-4">
              {Object.entries(data.comparisons).map(([k, c]: any) => {
                const lo = Math.min(c.q1, c.value) * 0.9, hi = Math.max(c.q3, c.value) * 1.1, pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
                return (
                  <div key={k}>
                    <div className="flex justify-between text-sm"><span className="font-medium">{METRIC[k]}</span><Pill status={c.verdict === "unusually high" ? "fail" : c.verdict === "unusually low" ? "pending" : "pass"} label={c.verdict} /></div>
                    <div className="relative h-7 mt-2" aria-label={`${METRIC[k]}: ${n(c.value)} against peer median ${n(c.peer_median)}`}>
                      <div className="absolute top-3 h-1.5 w-full rounded-full bg-[var(--line)]" />
                      <div className="absolute top-3 h-1.5 rounded-full bg-navy-200 dark:bg-navy-700" style={{ left: pos(c.q1), width: `calc(${pos(c.q3)} - ${pos(c.q1)})` }} />
                      <div className="absolute top-1.5 h-4 w-0.5 bg-[var(--muted)]" style={{ left: pos(c.peer_median) }} />
                      <div className="absolute top-1 h-5 w-5 -ml-2.5 rounded-full border-2 border-white bg-[var(--accent)] shadow" style={{ left: pos(c.value) }} />
                    </div>
                    <div className="flex justify-between text-[11.5px] text-muted tnum"><span>this office {n(c.value, 2)}</span><span>peer median {n(c.peer_median, 2)} · middle half {n(c.q1, 2)}–{n(c.q3, 2)}</span></div>
                  </div>
                );
              })}
            </div>
          )}
          {data.notes?.map((t: string) => <p key={t} className="mt-3 text-[12.5px] rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2">{t}</p>)}
        </Card>
        <Card title="Grid electricity by month">
          <Chart title="Monthly grid electricity" unit="kWh" categories={months.map((m) => new Date(m + "-01").toLocaleDateString("en-IN", { month: "short" }))} series={[{ name: "Grid electricity", data: months.map((m) => data.monthly_kwh[m]) }]} height={220} />
        </Card>
      </div>
    </div>
  );
}
