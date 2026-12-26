import { Link, useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowRight, Camera, CircleAlert, ShieldCheck, Wrench } from "lucide-react";
import { useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { lakh, n } from "../lib/format";
import { Chart } from "../components/Chart";
import { Button, Card, Empty, ErrorState, LoadingBlock, Meter, PageHeader, Pill, Stat } from "../components/ui";

const URGENCY = { 3: "Urgent", 2: "Soon", 1: "Later" } as Record<number, string>;

export default function CommandCentre() {
  const { me, can, hasRole } = useAuth();
  const nav = useNavigate();
  const { data, isLoading, error, refetch } = useGet<any>("/command-centre/");
  if (isLoading) return <LoadingBlock rows={6} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const c = data.cards;
  const first = me?.display_name.split(" ")[0];
  const months = Object.keys(c.environment?.kwh_by_month ?? {}).slice(-12);
  const fieldLike = hasRole("field_staff") && !hasRole("central_admin", "divisional_officer");

  return (
    <div>
      <PageHeader
        eyebrow={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
        title={`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${first}`}
        subtitle={data.actions.length ? `${data.actions.length} thing${data.actions.length > 1 ? "s" : ""} need your attention.` : "Nothing needs you right now."}
        actions={
          <>
            {can("care.report") && <Button icon={<Wrench size={16} />} onClick={() => nav("/care/new")}>Report a problem</Button>}
            {can("evidence.submit") && <Button variant="primary" icon={<Camera size={16} />} onClick={() => nav("/evidence/capture")}>Capture evidence</Button>}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card title="What needs me" subtitle="Ordered by urgency. Each item says why it matters.">
          {data.actions.length === 0 ? (
            <Empty icon={<ShieldCheck size={22} />} title="All clear">No overdue work, pending approvals or failing protected services.</Empty>
          ) : (
            <ul className="divide-y divide-[var(--line)] -my-2">
              {data.actions.slice(0, 8).map((a: any, i: number) => (
                <motion.li key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }}>
                  <Link to={a.link} className="flex items-center gap-3 py-3 group">
                    <span className={`h-9 w-1.5 rounded-full ${a.urgency === 3 ? "bg-clay" : a.urgency === 2 ? "bg-amberleaf" : "bg-navy-400"}`} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{a.title}</div>
                      <div className="text-[12.5px] text-muted truncate">{URGENCY[a.urgency]} · {a.why}</div>
                    </div>
                    <ArrowRight size={16} className="text-muted group-hover:translate-x-0.5 transition-transform" />
                  </Link>
                </motion.li>
              ))}
            </ul>
          )}
        </Card>
        <div className="grid gap-4">
          {c.mission_guard && (
            <Card title="Service protection" subtitle="Public-service floors across your jurisdiction" action={<Link to="/services" className="text-[13px] text-navy-700 dark:text-navy-300">Open</Link>}>
              <div className="flex items-end gap-6">
                <div><div className="text-3xl font-semibold tnum">{c.mission_guard.pass}<span className="text-muted text-lg">/{c.mission_guard.pass + c.mission_guard.fail + c.mission_guard.unknown}</span></div><div className="text-[12px] text-muted">meeting minimum</div></div>
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {c.mission_guard.fail > 0 && <Pill status="fail" label={`${c.mission_guard.fail} below minimum`} />}
                  {c.mission_guard.unknown > 0 && <Pill status="unknown" label={`${c.mission_guard.unknown} unknown`} />}
                </div>
              </div>
            </Card>
          )}
          {data.my_reports?.length > 0 && (
            <Card title="My reports">
              <ul className="space-y-2">
                {data.my_reports.map((r: any) => (
                  <li key={r.id}><Link to={`/care/${r.id}`} className="flex justify-between gap-2 text-sm hover:underline"><span className="truncate">{r.title}</span><span className="text-muted text-[12px] shrink-0">{r.status}</span></Link></li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      {!fieldLike && (
        <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="My open tasks" value={c.my_tasks.open} hint={c.my_tasks.overdue ? `${c.my_tasks.overdue} overdue` : "none overdue"} tone={c.my_tasks.overdue ? "bad" : undefined} onClick={() => nav("/projects?mine=1")} />
          {c.issues && <Stat label="Open field issues" value={c.issues.open} hint={`${c.issues.overdue} past response time · ${c.issues.unassigned} unassigned`} tone={c.issues.overdue ? "warn" : undefined} onClick={() => nav("/care")} />}
          {c.evidence_to_verify !== undefined && <Stat label="Evidence to verify" value={c.evidence_to_verify} hint="confirmed by others" onClick={() => nav("/evidence?status=confirmed")} />}
          {c.funds && <Stat label="Capital reserved" value={lakh(c.funds.reserved)} hint={`of ${lakh(c.funds.budget)} budgeted`} onClick={() => nav("/finance")} />}
          {c.projects && !c.funds && <Stat label="Projects in progress" value={c.projects.in_progress} hint={`${c.projects.completed} awaiting verification`} onClick={() => nav("/projects")} />}
        </div>
      )}
      {c.environment && months.length > 0 && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          <Card title="Grid electricity, last 12 months" subtitle="Confirmed and verified readings, pro-rated by day" action={<Link to="/environment" className="text-[13px] text-navy-700 dark:text-navy-300 mt-6">Details</Link>}>
            <Chart title="Grid electricity by month" unit="kWh" categories={months.map((m) => new Date(m + "-01").toLocaleDateString("en-IN", { month: "short" }))} series={[{ name: "Grid electricity", data: months.map((m) => c.environment.kwh_by_month[m]) }]} onSelect={() => nav("/environment")} />
          </Card>
          <Card title="Footprint" subtitle="Gross, before any offsets">
            <div className="text-4xl font-semibold tnum">{n(c.environment.t_co2e)} <span className="text-lg text-muted font-normal">tCO₂e</span></div>
            <p className="text-[12.5px] text-muted mt-1">Scope 1 and 2 from recorded activity × emission factors. Factors marked illustrative must be verified before external reporting.</p>
            {c.projects && (
              <div className="mt-5 space-y-3">
                <Meter label="Projects verified" value={c.projects.verified} max={Math.max(1, Object.values(c.projects).reduce((a: number, b: any) => a + b, 0) as number)} />
                <div className="text-[12.5px] text-muted flex items-center gap-1.5"><CircleAlert size={13} /> {c.projects.reopened} reopened after a failed result</div>
              </div>
            )}
          </Card>
        </div>
      )}
      {c.monthly && c.monthly.total > 0 && (
        <Card className="mt-4" title={`Monthly reporting · ${c.monthly.month}`} subtitle={`Due by ${c.monthly.due_by}. ${c.monthly.done} of ${c.monthly.total} done.`}>
          <ul className="space-y-2">
            {c.monthly.items.map((i: any) => (
              <li key={i.key}>
                <Link to={i.link} className="flex items-center gap-3 rounded-xl border border-line p-3 hover:border-navy-400">
                  {i.done ? <ShieldCheck size={18} className="text-navy-600" /> : <CircleAlert size={18} className="text-amberleaf" />}
                  <span className="flex-1 text-sm">{i.label}</span>
                  <span className="text-[12px] text-muted">{i.done ? "Done" : "To do"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
