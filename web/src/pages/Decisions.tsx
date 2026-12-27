import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Lock, Play, Plus, Scale, ShieldAlert, XCircle } from "lucide-react";
import { useAct, useGet, useList, patch, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { dateTime, lakh, money, n } from "../lib/format";
import { Chart } from "../components/Chart";
import { Button, Card, DataTable, Empty, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Stat, Tabs, Textarea, cx } from "../components/ui";

const OBJ: Record<string, string> = { npv: "Best NPV (base case)", robust: "Best worst-case NPV", carbon: "Most emissions avoided", energy: "Most energy saved", social: "Most social benefit", weighted: "Weighted balance", min_cost: "Lowest cost that meets all rules" };

export default function Decisions() {
  const [params, setParams] = useSearchParams();
  const runId = params.get("run");
  const { can } = useAuth();
  const [editCand, setEditCand] = useState<any>(null);
  const [newScenario, setNewScenario] = useState(false);
  const cands = useList<any>("/candidates/?page_size=200");
  const scenarios = useList<any>("/scenarios/");
  const runs = useList<any>("/plans/?page_size=30");
  if (cands.isLoading || scenarios.isLoading) return <LoadingBlock rows={6} />;
  if (cands.error) return <ErrorState error={cands.error} retry={cands.refetch} />;
  return (
    <div>
      <PageHeader title="Network Decision Studio" subtitle="Choose a package of projects within budget, staff time and dependencies, without breaching protected services. Every result says whether it is proven best."
        actions={can("decisions.model") && <><Button icon={<Plus size={16} />} onClick={() => setEditCand({ status: "ready", lifetime_years: 10, downside_factor: 1, category: "energy" })}>Candidate project</Button><Button variant="primary" icon={<Scale size={16} />} onClick={() => setNewScenario(true)}>New scenario</Button></>} />
      {runId ? <RunView id={runId} onBack={() => setParams({})} /> : (
        <Tabs tabs={[
          { value: "scenarios", label: "Scenarios", content: (
            <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
              <Card title="Scenarios" subtitle="Each run freezes its inputs, so later edits are detected before approval">
                {(scenarios.data ?? []).length === 0 ? <Empty title="No scenarios yet" action={can("decisions.model") && <Button variant="primary" onClick={() => setNewScenario(true)}>Create one</Button>}>A scenario sets the budget, staff hours and objective.</Empty> : (
                  <ul className="space-y-2">{scenarios.data!.map((s) => <ScenarioRow key={s.id} s={s} onRun={(id) => setParams({ run: String(id) })} />)}</ul>
                )}
              </Card>
              <Card title="Recent runs">
                <DataTable rows={runs.data ?? []} rowKey={(r) => r.id} onRow={(r) => setParams({ run: String(r.id) })} columns={[
                  { key: "s", header: "Scenario", cell: (r) => <div><div className="font-medium">{r.scenario_name}</div><div className="text-[12px] text-muted">{dateTime(r.created_at)} · {r.created_by_name}</div></div> },
                  { key: "st", header: "Solver", cell: (r) => <Pill status={r.solver_status} /> },
                  { key: "a", header: "Decision", cell: (r) => <Pill status={r.status} /> },
                ]} />
              </Card>
            </div>) },
          { value: "candidates", label: `Candidate projects (${cands.data?.length ?? 0})`, content: (
            <Card pad={false}><div className="p-4">
              <DataTable rows={cands.data ?? []} rowKey={(r) => r.id} onRow={can("decisions.model") ? (r) => setEditCand(r) : undefined}
                empty={<Empty title="No candidates">Add repairs, upgrades, practice changes or resilience measures with their costs and effects.</Empty>}
                columns={[
                  { key: "t", header: "Project", cell: (r) => <div><div className="font-medium flex items-center gap-1.5">{r.title}{r.mandatory && <Lock size={13} aria-label="mandatory" />}</div><div className="text-[12px] text-muted">{r.category}{r.site_name ? ` · ${r.site_name}` : ""}{r.exclusive_group ? ` · alternative group “${r.exclusive_group}”` : ""}</div></div> },
                  { key: "c", header: "Capital", cell: (r) => <span className="tnum">{money(r.capital_cost)}</span> },
                  { key: "npv", header: "10-yr NPV", cell: (r) => <span className={cx("tnum", r.appraisal.npv < 0 && "text-clay")}>{money(r.appraisal.npv)}</span>, mobileHidden: true },
                  { key: "pb", header: "Payback", cell: (r) => r.appraisal.simple_payback_years === null ? <span className="text-muted">none</span> : `${n(r.appraisal.simple_payback_years)} y`, mobileHidden: true },
                  { key: "svc", header: "Service effect", cell: (r) => Object.keys(r.service_effects).length ? Object.values(r.service_effects).map((v: any, i) => <Pill key={i} status={Number(v) < 0 ? "fail" : "pass"} label={Number(v) < 0 ? "reduces service" : "protects service"} />) : <span className="text-muted">—</span> },
                  { key: "e", header: "Evidence", cell: (r) => <Pill status={r.evidence_status === "documented" ? "pass" : r.evidence_status === "estimated" ? "estimated" : "unknown"} label={r.evidence_status} />, mobileHidden: true },
                ]} />
            </div></Card>) },
        ]} />
      )}
      {editCand && <CandidateForm value={editCand} all={cands.data ?? []} onClose={() => setEditCand(null)} />}
      {newScenario && <ScenarioForm onClose={() => setNewScenario(false)} onRun={(id) => setParams({ run: String(id) })} />}
    </div>
  );
}

function ScenarioRow({ s, onRun }: { s: any; onRun: (id: number) => void }) {
  const { can } = useAuth();
  const run = useAct(() => post(`/scenarios/${s.id}/run/`), { success: "Plan computed", invalidate: [["/plans"], ["/scenarios"]], onSuccess: (r: any) => onRun(r.id) });
  return (
    <li className="rounded-xl border border-line p-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex-1 min-w-0">
        <div className="font-medium">{s.name}</div>
        <div className="text-[12.5px] text-muted">{s.budget ? lakh(s.budget) : "no budget limit"} · {s.staff_hours ?? "∞"} staff hours · {s.max_projects ?? "any"} projects · {OBJ[s.objective] ?? s.objective}</div>
      </div>
      {s.latest_run && <Button size="sm" variant="ghost" onClick={() => onRun(s.latest_run.id)}>Last result <Pill status={s.latest_run.solver_status} className="ml-1" /></Button>}
      {can("decisions.model") && <Button size="sm" variant="primary" icon={<Play size={14} />} loading={run.isPending} onClick={() => run.mutate(undefined)}>Run</Button>}
    </li>
  );
}

function RunView({ id, onBack }: { id: string; onBack: () => void }) {
  const { can, me } = useAuth();
  const nav = useNavigate();
  const { data: run, isLoading, error, refetch } = useGet<any>(`/plans/${id}/`);
  const scenario = useGet<any>(run ? `/scenarios/${run.scenario}/` : null);
  const budgets = useList<any>(can("decisions.approve") ? "/budgets/" : null);
  const [note, setNote] = useState("");
  const [dissent, setDissent] = useState("");
  const [budgetId, setBudgetId] = useState("");
  const [budgetDraft, setBudgetDraft] = useState<number | null>(null);
  const [objective, setObjective] = useState<string>("");
  const inv = { invalidate: [["/plans"]] as any };
  const act = useAct(({ path, body }: any) => post(`/plans/${id}/${path}/`, body), { success: "Recorded", ...inv });
  const convert = useAct(() => post(`/plans/${id}/convert/`, { budget: budgetId || null }), { success: (r: any) => `Portfolio created with ${r.projects.length} projects`, invalidate: [["/plans"], ["/projects"], ["/budgets"]], onSuccess: () => nav("/projects") });
  const rerun = useAct(async () => {
    await patch(`/scenarios/${run.scenario}/`, { budget: budgetDraft ?? scenario.data.budget, objective: objective || scenario.data.objective, version: scenario.data.version });
    return post(`/scenarios/${run.scenario}/run/`);
  }, { success: "Re-planned with new settings", invalidate: [["/plans"], ["/scenarios"]], onSuccess: (r: any) => nav(`/decisions?run=${r.id}`) });
  useEffect(() => { if (scenario.data) { setBudgetDraft(Number(scenario.data.budget ?? 0)); setObjective(scenario.data.objective); } }, [scenario.data]);

  const names = useMemo(() => Object.fromEntries((run?.inputs.options ?? []).map((o: any) => [o.id, o.name])), [run]);
  const ruleNames = useMemo(() => Object.fromEntries((run?.inputs.rules ?? []).map((r: any) => [r.id, r.name])), [run]);
  if (isLoading) return <LoadingBlock rows={6} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const R = run.result;
  const plan = R.plan;
  const infeasible = R.status === "INFEASIBLE";
  const ok = R.status === "OPTIMAL";
  const isAuthor = run.created_by === me?.id || run.submitted_by === me?.id;

  return (
    <div className="space-y-4">
      <Button variant="ghost" onClick={onBack}>← Scenarios</Button>
      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
        className={cx("rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row gap-3 sm:items-center border", infeasible ? "bg-red-50 border-red-200 dark:bg-red-950/40 dark:border-red-900" : ok ? "bg-navy-50 border-navy-200 dark:bg-navy-900/40 dark:border-navy-800" : "bg-amber-50 border-amber-200 dark:bg-amber-950/40 dark:border-amber-900")}>
        {infeasible ? <XCircle className="text-clay shrink-0" /> : ok ? <CheckCircle2 className="text-navy-600 shrink-0" /> : <AlertTriangle className="text-amberleaf shrink-0" />}
        <div className="flex-1">
          <div className="font-semibold">{run.scenario_name} · {R.objective_label}</div>
          <div className="text-sm">{R.status_text}{R.feasible_portfolios && ` ${R.feasible_portfolios.count.toLocaleString("en-IN")} feasible portfolios${R.feasible_portfolios.exact ? "" : " (count limited)"}.`}</div>
          {!run.inputs_current && <div className="text-sm text-clay mt-1">Inputs changed after this run (a quote, project or rule was edited). Re-run before approval.</div>}
          {R.warnings?.map((w: string) => <div key={w} className="text-[13px] text-amber-800 dark:text-amber-300 mt-1">{w}</div>)}
        </div>
        <Pill status={run.status} />
      </motion.div>

      {can("decisions.model") && scenario.data && run.status === "draft" && (
        <Card title="Try a different setting" subtitle="Changes the scenario and runs it again. The earlier run is kept for comparison.">
          <div className="grid sm:grid-cols-[1fr_240px_auto] gap-3 items-end">
            <div>
              <div className="flex justify-between text-[13px] mb-1"><label htmlFor="bud" className="font-medium">Capital budget</label><span className="tnum">{lakh(budgetDraft)}</span></div>
              <input id="bud" type="range" min={0} max={Math.max(2000000, Number(scenario.data.budget ?? 0) * 2)} step={10000} value={budgetDraft ?? 0} onChange={(e) => setBudgetDraft(Number(e.target.value))} className="w-full accent-[var(--brand)]" />
            </div>
            <Field label="Objective" id="obj"><Select id="obj" value={objective} onChange={(e) => setObjective(e.target.value)}>{Object.entries(OBJ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Button variant="primary" icon={<Play size={15} />} loading={rerun.isPending} onClick={() => rerun.mutate(undefined)}>Re-plan</Button>
          </div>
        </Card>
      )}

      {infeasible && R.infeasibility && (
        <Card title="Why no plan fits" subtitle="A minimal set of constraints that cannot all hold together. Nothing was relaxed silently.">
          <p className="text-sm mb-3">{R.infeasibility.message}</p>
          <ul className="space-y-1.5 mb-4">{R.infeasibility.conflicting_constraints.map((c: any) => <li key={c.id} className="flex items-center gap-2 text-sm"><ShieldAlert size={15} className="text-clay" />{c.label}</li>)}</ul>
          {R.infeasibility.minimum_budget && (
            <div className="grid sm:grid-cols-3 gap-3">
              <Stat label="Minimum budget for protected services" value={money(R.infeasibility.minimum_budget)} />
              <Stat label="Shortfall" value={money(R.infeasibility.budget_shortfall)} tone="bad" />
              <Stat label="Cheapest protecting package" value={(R.infeasibility.minimum_budget_plan ?? []).length + " projects"} hint={(R.infeasibility.minimum_budget_plan ?? []).map((i: string) => names[i]).join(", ")} />
            </div>
          )}
          <p className="text-[12.5px] text-muted mt-3">Options: seek additional funds, record interim arrangements and a responsible officer, or revise the service rule through its owner.</p>
        </Card>
      )}

      {plan && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Stat label="Capital" value={lakh(plan.capital)} hint={run.inputs.budget ? `of ${lakh(run.inputs.budget)}` : undefined} />
            <Stat label="10-yr NPV (base)" value={lakh(plan.npv)} tone={plan.npv >= 0 ? "good" : "bad"} />
            <Stat label="NPV if benefits fall short" value={lakh(plan.npv_downside)} tone={plan.npv_downside >= 0 ? undefined : "warn"} />
            <Stat label="Energy saved / yr" value={`${n(plan.kwh, 0)} kWh`} hint={`${n(plan.co2_kg / 1000, 1)} tCO₂e avoided (projected)`} />
            <Stat label="Protected services" value={plan.service_gaps.length ? `${plan.service_gaps.length} gaps` : "All pass"} tone={plan.service_gaps.length ? "bad" : "good"} />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
            <Card title="Why each project is in or out" subtitle="Tested by forcing each decision the other way and re-solving">
              <ul className="divide-y divide-[var(--line)]">
                {(R.explanations ?? []).map((e: any) => (
                  <li key={e.id} className="py-2.5 flex gap-3">
                    {e.selected ? <CheckCircle2 size={18} className="text-navy-600 shrink-0 mt-0.5" /> : <XCircle size={18} className="text-mist-500 shrink-0 mt-0.5" />}
                    <div className="min-w-0"><div className={cx("text-sm", e.selected && "font-medium")}>{e.name}</div><div className="text-[12.5px] text-muted">{e.reason}</div></div>
                  </li>
                ))}
              </ul>
            </Card>
            <div className="space-y-4">
              {R.financial_only && (
                <Card title="The cost of protecting the mission" subtitle="Same limits, ignoring protected services">
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div><div className="text-muted text-[12px]">This plan</div><div className="text-xl font-semibold tnum">{lakh(plan.npv)}</div><div className="text-[12px] text-navy-700 dark:text-navy-300">0 service gaps</div></div>
                    <div><div className="text-muted text-[12px]">Financial-only</div><div className="text-xl font-semibold tnum">{lakh(R.financial_only.npv)}</div><div className="text-[12px] text-clay">{R.financial_only.service_gaps.length} service gap(s)</div></div>
                  </div>
                  {R.financial_only.service_gaps.length > 0 && <ul className="mt-3 text-[12.5px] space-y-1">{R.financial_only.service_gaps.map((g: string) => <li key={g} className="flex gap-1.5"><ShieldAlert size={13} className="text-clay mt-0.5" /> Would leave “{ruleNames[g] ?? g}” below minimum</li>)}</ul>}
                  <p className="mt-3 text-[12px] text-muted">Difference: {lakh(R.financial_only.npv - plan.npv)} of modelled NPV is given up to keep services at their required levels.</p>
                </Card>
              )}
              {(R.alternatives ?? []).length > 0 && (
                <Card title="Genuinely different alternatives">
                  <ul className="space-y-3">{R.alternatives.map((a: any) => (
                    <li key={a.objective} className="text-sm rounded-xl border border-line p-3">
                      <div className="font-medium">{a.label}</div>
                      <div className="text-[12.5px] text-muted">{a.ids.map((i: string) => names[i]).join(" · ")}</div>
                      <div className="mt-1 tnum text-[12.5px]">{lakh(a.capital)} · NPV {lakh(a.npv)} · {n(a.co2_kg / 1000, 1)} tCO₂e/yr</div>
                    </li>))}</ul>
                </Card>
              )}
            </div>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {R.pareto?.length > 1 && (
              <Card title="Trade-off: money vs emissions" subtitle="Each point is the best NPV achievable at a required level of emissions avoided">
                <Chart title="NPV against emissions avoided" categories={R.pareto.map((p: any) => `${n(p.carbon / 1000, 1)} t`)} series={[{ name: "Best 10-yr NPV", data: R.pareto.map((p: any) => p.npv), type: "line" }]} valueFormat={(v) => lakh(v)} />
              </Card>
            )}
            {R.sensitivity && (
              <Card title="How sensitive is this plan?" subtitle="Re-solved at different budgets; switching points for uncertain savings">
                {R.sensitivity.budget?.length > 0 && <Chart title="NPV by budget" categories={R.sensitivity.budget.map((b: any) => lakh(b.budget))} series={[{ name: "Best NPV", data: R.sensitivity.budget.map((b: any) => b.npv) }]} valueFormat={(v) => lakh(v)} height={200} />}
                <ul className="mt-3 space-y-1.5 text-[13px]">
                  {R.sensitivity.switching.map((s: any) => <li key={s.id}><span className="font-medium">{names[s.id]}</span>: {s.note}</li>)}
                  {R.sensitivity.budget.filter((b: any) => b.status === "INFEASIBLE").length > 0 && <li className="text-clay">Below {lakh(R.sensitivity.budget.filter((b: any) => b.status === "INFEASIBLE").slice(-1)[0].budget)} no plan protects every service.</li>}
                </ul>
              </Card>
            )}
          </div>
          <Card title="Decision">
            {run.status === "draft" && can("decisions.model") && <Button variant="primary" disabled={!run.inputs_current} loading={act.isPending} onClick={() => act.mutate({ path: "submit", body: {} })}>Submit for approval</Button>}
            {run.status === "submitted" && (can("decisions.approve") && !isAuthor ? (
              <div className="space-y-3">
                <Textarea placeholder="Decision reasons" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Decision reasons" />
                <Textarea placeholder="Recorded dissent or objections (optional)" value={dissent} onChange={(e) => setDissent(e.target.value)} aria-label="Dissent" />
                <div className="flex gap-2 justify-end"><Button onClick={() => act.mutate({ path: "reject", body: { note } })} disabled={!note}>Return with reasons</Button><Button variant="primary" disabled={!run.inputs_current} onClick={() => act.mutate({ path: "approve", body: { note, dissent } })}>Approve this version</Button></div>
              </div>
            ) : <p className="text-sm text-muted">Waiting for approval by someone other than the plan's author.</p>)}
            {run.status === "approved" && can("decisions.approve") && (
              <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                <Field label="Reserve funds from" id="cb"><Select id="cb" value={budgetId} onChange={(e) => setBudgetId(e.target.value)}><option value="">Do not reserve now</option>{(budgets.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name} · {money(b.available)} free</option>)}</Select></Field>
                <Button variant="primary" loading={convert.isPending} onClick={() => convert.mutate(undefined)}>Create project portfolio</Button>
              </div>
            )}
            {["approved", "rejected", "converted", "superseded"].includes(run.status) && run.decision_note && <p className="text-sm mt-3"><span className="font-medium">{run.decided_by_name}:</span> {run.decision_note}{run.dissent && <span className="block text-muted">Dissent: {run.dissent}</span>}</p>}
          </Card>
        </>
      )}
    </div>
  );
}

function ScenarioForm({ onClose, onRun }: { onClose: () => void; onRun: (id: number) => void }) {
  const [f, setF] = useState<any>({ name: "", budget: 1000000, staff_hours: 300, max_projects: "", objective: "npv", horizon_years: 10, discount_rate: "0.08" });
  const save = useAct(async () => {
    const s: any = await post("/scenarios/", { ...f, max_projects: f.max_projects || null });
    return post(`/scenarios/${s.id}/run/`);
  }, { success: "Scenario created and solved", invalidate: [["/scenarios"], ["/plans"]], onSuccess: (r: any) => { onClose(); onRun(r.id); } });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New planning scenario" description="Uses every candidate marked ready and every protected service.">
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div className="sm:col-span-2"><Field label="Name" id="sn"><Input id="sn" required value={f.name} onChange={set("name")} placeholder="e.g. FY 2027-28 capital plan" /></Field></div>
        <Field label="Capital budget ₹" id="sb"><Input id="sb" type="number" min={0} value={f.budget} onChange={set("budget")} /></Field>
        <Field label="Staff hours available" id="ss"><Input id="ss" type="number" min={0} value={f.staff_hours} onChange={set("staff_hours")} /></Field>
        <Field label="Maximum projects" id="sm" hint="optional"><Input id="sm" type="number" min={1} value={f.max_projects} onChange={set("max_projects")} /></Field>
        <Field label="Objective" id="so"><Select id="so" value={f.objective} onChange={set("objective")}>{Object.entries(OBJ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Horizon (years)" id="sh"><Input id="sh" type="number" min={1} max={40} value={f.horizon_years} onChange={set("horizon_years")} /></Field>
        <Field label="Real discount rate" id="sd" hint="0.08 = 8%"><Input id="sd" type="number" step="0.005" min={0} max={0.5} value={f.discount_rate} onChange={set("discount_rate")} /></Field>
        <div className="sm:col-span-2 flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} icon={<Play size={15} />}>Create and solve</Button></div>
      </form>
    </Modal>
  );
}

function CandidateForm({ value, all, onClose }: { value: any; all: any[]; onClose: () => void }) {
  const sites = useList<any>("/sites/?page_size=500");
  const services = useGet<any>("/services/board/");
  const [f, setF] = useState<any>({ ...value, depends_on: value.depends_on ?? [], service_effects: value.service_effects ?? {} });
  const save = useAct(() => (f.id ? patch(`/candidates/${f.id}/`, { ...f, version: f.version }) : post("/candidates/", f)), { success: "Saved. Re-run scenarios to include the change.", invalidate: [["/candidates"], ["/plans"]], onSuccess: onClose });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={f.id ? "Edit candidate project" : "New candidate project"} description="Use the best available evidence. Mark assumptions honestly; the planner shows what would change the answer." wide>
      <form className="grid sm:grid-cols-3 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div className="sm:col-span-2"><Field label="Title" id="ct"><Input id="ct" required value={f.title ?? ""} onChange={set("title")} /></Field></div>
        <Field label="Category" id="cc"><Select id="cc" value={f.category} onChange={set("category")}>{["energy", "renewable", "fleet", "resilience", "accessibility", "equipment", "water", "safety", "other"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Capital cost ₹" id="cp"><Input id="cp" type="number" min={0} required value={f.capital_cost ?? ""} onChange={set("capital_cost")} /></Field>
        <Field label="Annual financial benefit ₹" id="cb"><Input id="cb" type="number" min={0} value={f.annual_benefit ?? 0} onChange={set("annual_benefit")} /></Field>
        <Field label="Annual upkeep ₹" id="co"><Input id="co" type="number" min={0} value={f.annual_om ?? 0} onChange={set("annual_om")} /></Field>
        <Field label="Energy saved kWh/yr" id="ck"><Input id="ck" type="number" min={0} value={f.energy_kwh_year ?? 0} onChange={set("energy_kwh_year")} /></Field>
        <Field label="Water saved kL/yr" id="cw"><Input id="cw" type="number" min={0} value={f.water_kl_year ?? 0} onChange={set("water_kl_year")} /></Field>
        <Field label="Staff hours" id="ch"><Input id="ch" type="number" min={0} value={f.staff_hours ?? 0} onChange={set("staff_hours")} /></Field>
        <Field label="Adverse case: share realised" id="cd" hint="0-1"><Input id="cd" type="number" step="0.05" min={0} max={1.5} value={f.downside_factor ?? 1} onChange={set("downside_factor")} /></Field>
        <Field label="Social benefit score" id="cs" hint="-10 to 10"><Input id="cs" type="number" min={-10} max={10} value={f.social_score ?? 0} onChange={set("social_score")} /></Field>
        <Field label="Evidence" id="ce"><Select id="ce" value={f.evidence_status ?? "estimated"} onChange={set("evidence_status")}><option value="documented">Documented</option><option value="estimated">Estimated</option><option value="assumed">Assumption</option></Select></Field>
        <Field label="Site" id="csi"><Select id="csi" value={f.site ?? ""} onChange={set("site")}><option value="">—</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Alternative group" id="cg" hint="only one per group"><Input id="cg" value={f.exclusive_group ?? ""} onChange={set("exclusive_group")} /></Field>
        <Field label="Must follow" id="cdep"><Select id="cdep" multiple value={(f.depends_on ?? []).map(String)} onChange={(e) => setF({ ...f, depends_on: [...e.target.selectedOptions].map((o) => Number(o.value)) })} className="h-24">{all.filter((c) => c.id !== f.id).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</Select></Field>
        <div className="sm:col-span-3">
          <div className="text-[13px] font-medium mb-1">Effect on protected services</div>
          <div className="grid sm:grid-cols-2 gap-2">
            {(services.data?.requirements ?? []).map((r: any) => (
              <label key={r.id} className="flex items-center gap-2 text-[13px] rounded-lg border border-line px-2 py-1.5">
                <span className="flex-1 truncate">{r.name} <span className="text-muted">({r.unit})</span></span>
                <Input type="number" step="any" className="w-24 h-8" value={f.service_effects[r.id] ?? ""} onChange={(e) => { const se = { ...f.service_effects }; if (e.target.value === "") delete se[r.id]; else se[r.id] = e.target.value; setF({ ...f, service_effects: se }); }} aria-label={`Change to ${r.name}`} />
              </label>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.mandatory} onChange={set("mandatory")} /> Mandatory</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.locked_out} onChange={set("locked_out")} /> Exclude from planning</label>
        <Field label="Status" id="cst"><Select id="cst" value={f.status} onChange={set("status")}><option value="ready">Ready for planning</option><option value="draft">Draft</option><option value="archived">Archived</option></Select></Field>
        <div className="sm:col-span-3"><Field label="Description and evidence notes" id="cdesc"><Textarea id="cdesc" value={f.description ?? ""} onChange={set("description")} /></Field></div>
        <div className="sm:col-span-3 flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}
