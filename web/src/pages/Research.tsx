import { useState } from "react";
import { CheckCircle2, Database, Download, FlaskConical, Play, XCircle } from "lucide-react";
import { download } from "../lib/api";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { dateTime, n } from "../lib/format";
import { Chart } from "../components/Chart";
import { Button, Card, Empty, ErrorState, Input, LoadingBlock, PageHeader, Pill, Tabs, cx } from "../components/ui";

export default function Research() {
  const { can } = useAuth();
  const exps = useList<any>("/research/experiments/");
  const qs = useList<any>("/research/questions/");
  const hyps = useList<any>("/research/hypotheses/");
  const ds = useList<any>("/research/datasets/");
  const [sel, setSel] = useState<number | null>(null);
  const setup = useAct(() => post("/research/setup/"), { success: "Research workspace prepared", invalidate: [["/research"]] });
  if (exps.isLoading) return <LoadingBlock rows={5} />;
  if (exps.error) return <ErrorState error={exps.error} retry={exps.refetch} />;
  const current = (exps.data ?? []).find((e) => e.id === sel) ?? exps.data?.[0];
  return (
    <div>
      <PageHeader eyebrow="Reproducible, separate from live decisions" title="Research Lab"
        subtitle="Executable experiments with frozen datasets, parameters, reference checks and exports. Results are computational unless stated otherwise; none is a field-validated impact claim."
        actions={can("research.run") && !(exps.data ?? []).length && <Button variant="primary" onClick={() => setup.mutate(undefined)}>Set up research workspace</Button>} />
      <Tabs tabs={[
        { value: "exp", label: "Experiments", content: (
          <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
            <Card pad={false}>
              <ul className="p-2">{(exps.data ?? []).map((e) => (
                <li key={e.id}><button onClick={() => setSel(e.id)} className={cx("w-full text-left rounded-xl px-3 py-2.5", current?.id === e.id ? "bg-navy-800 text-white" : "hover:bg-[var(--surface-2)]")}>
                  <div className="text-sm font-medium">{e.name}</div>
                  <div className={cx("text-[12px]", current?.id === e.id ? "text-navy-100" : "text-muted")}>{e.last_run ? `${e.last_run.checks ? `${e.last_run.checks_passed}/${e.last_run.checks} checks` : "no reference checks"} · ${dateTime(e.last_run.created_at)}` : "not run yet"}</div>
                </button></li>
              ))}</ul>
              {!(exps.data ?? []).length && <Empty icon={<FlaskConical size={22} />} title="No experiments" />}
            </Card>
            {current && <ExperimentPanel exp={current} />}
          </div>) },
        { value: "q", label: "Questions & hypotheses", content: (
          <div className="space-y-3">{(qs.data ?? []).map((q) => (
            <Card key={q.id} title={q.title} subtitle={q.description}>
              <ul className="space-y-2">{(hyps.data ?? []).filter((h) => h.question === q.id).map((h) => (
                <li key={h.id} className="rounded-xl border border-line p-3 text-sm">
                  <div className="flex justify-between gap-2"><span>{h.statement}</span><Pill status={h.status === "supported" ? "pass" : h.status === "untested" ? "unknown" : "fail"} label={h.status.replace("_", " ")} /></div>
                  <div className="text-[12.5px] text-muted mt-1">Metric: {h.metric} · {h.evidence_note}</div>
                </li>))}</ul>
            </Card>))}</div>) },
        { value: "d", label: "Datasets", content: (
          <div className="grid md:grid-cols-2 gap-3">{(ds.data ?? []).map((d) => (
            <Card key={d.id} title={d.name} subtitle={d.description} action={<Database size={16} className="text-muted" />}>
              <dl className="text-[13px] space-y-1">
                <div><dt className="inline text-muted">Provenance: </dt><dd className="inline">{d.source}</dd></div>
                <div><dt className="inline text-muted">Checksum: </dt><dd className="inline font-mono">{d.checksum}</dd></div>
                <div><dt className="inline text-muted">Licence: </dt><dd className="inline">{d.licence}</dd></div>
                <div><dt className="inline text-muted">Limitations: </dt><dd className="inline">{d.limitations}</dd></div>
              </dl>
              <div className="mt-2"><Pill status={d.synthetic ? "estimated" : "measured"} label={d.synthetic ? "Synthetic" : "Transcribed public data"} /></div>
            </Card>))}</div>) },
      ]} />
    </div>
  );
}

function ExperimentPanel({ exp }: { exp: any }) {
  const { can } = useAuth();
  const algos = useGet<any[]>("/research/algorithms/");
  const runs = useGet<any[]>(`/research/experiments/${exp.id}/runs/`);
  const algo = (algos.data ?? []).find((a) => a.key === exp.algorithm);
  const [params, setParams] = useState<Record<string, any>>({});
  const run = useAct(() => post(`/research/experiments/${exp.id}/run/`, { parameters: params }), { success: (r: any) => (r.status === "ok" ? "Experiment completed" : "Experiment failed; see the error"), invalidate: [[`/research/experiments/${exp.id}/runs/`], ["/research/experiments/"]] });
  const latest = runs.data?.[0];
  return (
    <div className="space-y-4">
      <Card title={exp.name} subtitle={`Algorithm ${exp.algorithm} · baseline: ${exp.baseline || "—"}`}>
        <p className="text-sm whitespace-pre-line">{exp.methodology}</p>
        <p className="text-[12.5px] text-muted mt-2">Limitations: {exp.limitations}</p>
        {algo && can("research.run") && (
          <div className="mt-4 flex flex-wrap gap-3 items-end">
            {Object.entries(algo.defaults).map(([k, v]) => (
              <label key={k} className="text-[12.5px]"><span className="block text-muted mb-1">{k.replace(/_/g, " ")}</span><Input className="w-36 h-9" defaultValue={String(v)} onChange={(e) => setParams({ ...params, [k]: isNaN(Number(e.target.value)) || e.target.value === "" ? e.target.value : Number(e.target.value) })} /></label>
            ))}
            <Button variant="primary" icon={<Play size={15} />} loading={run.isPending} onClick={() => run.mutate(undefined)}>Run experiment</Button>
          </div>
        )}
      </Card>
      {latest && <RunResult run={latest} />}
      {(runs.data?.length ?? 0) > 1 && (
        <Card title="Run history" subtitle="Every run records parameters, dataset checksums and code version">
          <ul className="text-sm divide-y divide-[var(--line)]">{runs.data!.map((r) => (
            <li key={r.id} className="py-2 flex flex-wrap gap-3 items-center justify-between">
              <span className="min-w-0 break-all">{dateTime(r.created_at)} · <code className="text-[12px]">{JSON.stringify(r.parameters)}</code></span>
              <span className="flex items-center gap-2"><Pill status={r.status} /> <span className="text-muted text-[12px]">{r.runtime_ms} ms · {r.code_version}</span></span>
            </li>))}</ul>
        </Card>
      )}
    </div>
  );
}

function RunResult({ run }: { run: any }) {
  const r = run.results;
  const passed = run.checks.filter((c: any) => c.pass).length;
  return (
    <Card title="Latest result" subtitle={`${dateTime(run.created_at)} · ${run.runtime_ms} ms · code ${run.code_version}`}
      action={<div className="flex gap-1"><Button size="sm" icon={<Download size={14} />} onClick={() => download(`/research/runs/${run.id}/export/?format=json`)}>JSON</Button>{run.checks.length > 0 && <Button size="sm" onClick={() => download(`/research/runs/${run.id}/export/?format=csv`)}>Checks CSV</Button>}</div>}>
      {run.status === "failed" && <pre className="text-[12px] text-clay whitespace-pre-wrap break-all">{run.error}</pre>}
      {run.checks.length > 0 && (
        <div className="mb-4">
          <div className={cx("text-sm font-medium mb-2", passed === run.checks.length ? "text-navy-700 dark:text-navy-300" : "text-clay")}>{passed}/{run.checks.length} reproduction checks match the published reference values</div>
          <div className="max-h-56 overflow-auto scrollbar-thin"><table className="w-full text-[12.5px]"><tbody>{run.checks.map((c: any, i: number) => (
            <tr key={i} className="border-t border-line"><td className="py-1 pr-2">{c.pass ? <CheckCircle2 size={14} className="text-navy-600" /> : <XCircle size={14} className="text-clay" />}</td><td className="pr-2">{c.check}</td><td className="pr-2 tnum text-muted">expected {String(c.expected)}</td><td className="tnum">got {String(c.got)}</td></tr>
          ))}</tbody></table></div>
        </div>
      )}
      {r.cases && <Chart title="Recomputed simple payback by case" unit="years" categories={r.cases.map((c: any) => c.id)} series={[{ name: "Printed", data: r.cases.map((c: any) => c.printed_y), color: 2 }, { name: "Recomputed", data: r.cases.map((c: any) => c.calc_y), color: 0 }]} markLine={{ value: 7, label: "7-yr screen" }} />}
      {r.optimal && (
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          {[["CP-SAT optimum", r.optimal], ["Shortest payback first", r.payback_first]].map(([l, x]: any) => (
            <div key={l} className="rounded-xl border border-line p-3"><div className="font-medium">{l}</div><div className="text-muted">items {x.items.join(", ")}</div><div className="tnum mt-1">capital ₹{n(x.capital, 0)} · NPV ₹{n(x.npv, 0)}</div></div>
          ))}
          {r.feasible_combinations !== undefined && <div className="sm:col-span-2 text-muted">{r.feasible_combinations.toLocaleString("en-IN")} feasible combinations (including doing nothing) · solver status {r.status}</div>}
        </div>
      )}
      {r.crossover_share !== undefined && <p className="text-sm">Crossover at <strong>{(r.crossover_share * 100).toFixed(2)}%</strong> of the projected saving ≈ <strong>{n(r.crossover_hours)} h/yr</strong>. {r.interpretation}</p>}
      {r.levels && (
        <Chart title="Field accuracy by degradation level" unit="" valueFormat={(v) => `${(v * 100).toFixed(0)}%`} categories={Object.keys(r.levels).map((k) => r.level_meaning[k])}
          series={[{ name: "Field accuracy", data: Object.values(r.levels).map((l: any) => l.field_accuracy) }]} />
      )}
      {r.idempotent && (
        <div className="grid sm:grid-cols-2 gap-3 text-sm">{[["Idempotent (client UUID)", r.idempotent], ["Naive retry", r.naive]].map(([l, x]: any) => (
          <div key={l} className="rounded-xl border border-line p-3"><div className="font-medium">{l}</div><div className="tnum">{x.stored_rows} rows stored · <span className={x.duplicates ? "text-clay" : ""}>{x.duplicates} duplicates</span> · {x.never_stored} lost · {x.attempts} attempts</div></div>
        ))}</div>
      )}
      {r.sweep && <Chart title="Best NPV by budget" categories={r.sweep.map((s: any) => `₹${n(s.budget / 1e5)} L`)} series={[{ name: "NPV", data: r.sweep.map((s: any) => s.npv ?? null) }]} valueFormat={(v) => `₹${n(v / 1e5)} L`} />}
      {r.plan && <p className="text-sm">Plan: {r.plan.plan?.ids?.join(", ") ?? r.plan.status}. At ₹7 lakh: {r.at_7_lakh.status} {r.at_7_lakh.diagnosis?.message}</p>}
      <details className="mt-3 text-[12.5px]"><summary className="cursor-pointer text-muted">Provenance</summary><pre className="whitespace-pre-wrap break-all mt-1">{JSON.stringify(run.provenance, null, 2)}</pre></details>
    </Card>
  );
}
