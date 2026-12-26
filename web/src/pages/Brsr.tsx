import { useState } from "react";
import { FileDown, Info } from "lucide-react";
import { download } from "../lib/api";
import { useAct, useGet, useList, patch, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { dateTime, n, pct } from "../lib/format";
import { Button, Card, ErrorState, LoadingBlock, Meter, Modal, PageHeader, Pill, Select, Tabs, Textarea } from "../components/ui";

const STATUS: Record<string, [string, string]> = { complete: ["pass", "Complete"], partial: ["pending", "Partial"], missing: ["fail", "Missing"], in_review: ["submitted", "In review"], draft: ["draft", "Draft"], not_applicable: ["draft", "Not applicable"] };

export default function Brsr() {
  const { can } = useAuth();
  const scopes = useList<any>("/sites/?kind=central,circle,region,division&page_size=200");
  const [scope, setScope] = useState("");
  const { data, isLoading, error, refetch } = useGet<any>(`/brsr/compute/${scope ? `?scope=${scope}` : ""}`);
  const reports = useList<any>("/brsr/reports/");
  const [respond, setRespond] = useState<any>(null);
  const create = useAct(() => post("/brsr/reports/", { site: data.scope.id, period_start: data.period.start, period_end: data.period.end }), { success: "Report snapshot created for review", invalidate: [["/brsr"]] });
  const approve = useAct((id: number) => post(`/brsr/reports/${id}/approve/`), { success: "Report approved", invalidate: [["/brsr"]] });
  if (isLoading) return <LoadingBlock rows={6} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const byP: Record<number, any[]> = {};
  data.indicators.forEach((i: any) => (byP[i.principle] ??= []).push(i));
  const applicable = data.indicators.filter((i: any) => i.status !== "not_applicable");
  return (
    <div>
      <PageHeader eyebrow="BRSR-adapted · not an official filing" title="BRSR Studio" subtitle={data.framing}
        actions={<>
          <Select value={scope} onChange={(e) => setScope(e.target.value)} className="w-auto" aria-label="Scope">{(scopes.data ?? []).map((s) => <option key={s.id} value={s.id}>{"· ".repeat(s.depth)}{s.name}</option>)}</Select>
          {can("brsr.respond") && <Button variant="primary" loading={create.isPending} onClick={() => create.mutate(undefined)}>Snapshot for review</Button>}
        </>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Card><Meter label="Disclosure completeness" value={data.coverage_pct} /><p className="mt-2 text-[12px] text-muted">{data.scope.name} · {data.period.start} to {data.period.end}</p></Card>
        {[["complete", "Complete"], ["partial", "Partial (gaps in coverage)"], ["missing", "Missing"]].map(([k, l]) => (
          <Card key={k}><div className="text-[12px] text-muted">{l}</div><div className="text-2xl font-bold tnum">{applicable.filter((i: any) => i.status === k).length}</div></Card>
        ))}
      </div>
      <Tabs tabs={[
        { value: "principles", label: "Nine principles", content: (
          <div className="space-y-3">
            {Object.entries(byP).map(([p, items]) => (
              <Card key={p} title={`Principle ${p} · ${items[0].principle_title}`} pad={false}>
                <ul className="divide-y divide-[var(--line)]">
                  {items.map((i: any) => {
                    const [tone, label] = STATUS[i.status];
                    return (
                      <li key={i.code} className="px-4 py-3 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
                        <div className="min-w-0">
                          <div className="text-sm"><span className="font-mono text-[12px] text-muted mr-2">{i.code}</span>{i.title}{i.level === "leadership" && <span className="ml-2 text-[11px] text-[var(--accent)]">leadership</span>}</div>
                          <div className="text-[12px] text-muted mt-0.5">{i.kind === "quantitative" ? `${i.method}. Coverage ${pct(i.coverage)} of ${i.applicable_offices} applicable office(s)${i.verified_share !== null ? ` · ${pct(i.verified_share)} verified` : ""}` : i.evidence_requirement}</div>
                          {i.missing_offices?.length > 0 && <div className="text-[12px] text-amber-800 dark:text-amber-300 mt-0.5">Missing: {i.missing_offices.join(", ")}{i.missing_offices.length === 10 ? "…" : ""}</div>}
                          {i.notes?.map((t: string) => <div key={t} className="text-[12px] text-muted flex gap-1"><Info size={12} className="mt-0.5" />{t}</div>)}
                        </div>
                        <div className="flex items-center gap-3 sm:justify-end">
                          {i.kind === "quantitative" && <span className="tnum font-semibold">{i.value === null ? "—" : `${n(i.value, 1)} ${i.unit}`}</span>}
                          <Pill status={tone} label={label} />
                          {i.kind === "qualitative" && i.status !== "not_applicable" && can("brsr.respond") && <Button size="sm" onClick={() => setRespond({ ...i, scope: data.scope, period: data.period })}>{i.response ? "Open" : "Respond"}</Button>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ))}
          </div>) },
        { value: "reports", label: `Report history (${reports.data?.length ?? 0})`, content: (
          <Card>
            <ul className="divide-y divide-[var(--line)]">
              {(reports.data ?? []).map((r) => (
                <li key={r.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex-1"><div className="text-sm font-medium">{r.site_name} · {r.period_start} to {r.period_end}</div><div className="text-[12px] text-muted">v{r.id} · {dateTime(r.created_at)} · completeness {n(r.coverage)}%{r.approved_by_name ? ` · approved by ${r.approved_by_name}` : ""}</div></div>
                  <Pill status={r.status} />
                  {r.status === "draft" && can("brsr.approve") && <Button size="sm" variant="primary" onClick={() => approve.mutate(r.id)}>Approve</Button>}
                  <Button size="sm" icon={<FileDown size={14} />} onClick={() => download(`/brsr/reports/${r.id}/export/?format=csv`)}>CSV</Button>
                  <Button size="sm" onClick={() => download(`/brsr/reports/${r.id}/export/?format=json`)}>JSON</Button>
                </li>
              ))}
            </ul>
          </Card>) },
      ]} />
      {respond && <Respond item={respond} onClose={() => setRespond(null)} />}
    </div>
  );
}

function Respond({ item, onClose }: { item: any; onClose: () => void }) {
  const { can, me } = useAuth();
  const existing = useGet<any>(item.response ? `/brsr/responses/${item.response.id}/` : null);
  const [text, setText] = useState(item.response?.text ?? "");
  const indicators = useList<any>("/brsr/indicators/?page_size=100");
  const indicatorId = (indicators.data ?? []).find((i) => i.code === item.code)?.id;
  const save = useAct(async () => {
    const r: any = item.response
      ? await patch(`/brsr/responses/${item.response.id}/`, { text })
      : await post("/brsr/responses/", { indicator: indicatorId, site: item.scope.id, period_start: item.period.start, period_end: item.period.end, text });
    return post(`/brsr/responses/${r.id}/submit/`);
  }, { success: "Submitted for review", invalidate: [["/brsr"]], onSuccess: onClose });
  const review = useAct((decision: string) => post(`/brsr/responses/${item.response.id}/review/`, { decision, note: text === item.response?.text ? "" : text }), { success: "Recorded", invalidate: [["/brsr"]], onSuccess: onClose });
  const status = existing.data?.status ?? item.response?.status;
  const mine = existing.data?.created_by === me?.id;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`${item.code} · ${item.title}`} description={item.method}>
      <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} disabled={status === "submitted" || status === "approved"} aria-label="Response" placeholder="Describe the practice. Use aggregate figures only; never customer-level data." />
      <p className="mt-2 text-[12px] text-muted">Evidence expected: {item.evidence_requirement}</p>
      <div className="mt-3 flex justify-end gap-2">
        {(!status || status === "draft" || status === "returned") && <Button variant="primary" disabled={!text.trim() || !indicatorId} loading={save.isPending} onClick={() => save.mutate(undefined)}>Submit for review</Button>}
        {status === "submitted" && can("brsr.approve") && !mine && <><Button onClick={() => review.mutate("return")}>Return</Button><Button variant="primary" onClick={() => review.mutate("approve")}>Approve</Button></>}
        {status === "submitted" && (mine || !can("brsr.approve")) && <span className="text-sm text-muted self-center">Awaiting review by someone else.</span>}
        {status === "approved" && <Pill status="approved" />}
      </div>
    </Modal>
  );
}
