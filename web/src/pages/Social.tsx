import { useState } from "react";
import { Link } from "react-router-dom";
import { MessageSquareHeart } from "lucide-react";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { n } from "../lib/format";
import { Chart } from "../components/Chart";
import { Button, Card, ErrorState, Field, LoadingBlock, Modal, PageHeader, Pill, Select, Stat, Textarea } from "../components/ui";

export default function Social() {
  const fb = useGet<any>("/feedback/summary/");
  const services = useGet<any>("/services/board/");
  const care = useGet<any>("/issues/summary/");
  const readings = useList<any>("/readings/?category=social&page_size=100");
  const [open, setOpen] = useState(false);
  if (fb.isLoading || services.isLoading) return <LoadingBlock rows={5} />;
  if (fb.error) return <ErrorState error={fb.error} retry={fb.refetch} />;
  const access = (services.data?.requirements ?? []).filter((r: any) => ["accessibility", "rural_access", "essential_services", "continuity", "operating_hours"].includes(r.category));
  const accessIssues = care.data?.by_category?.find((c: any) => c.category === "accessibility")?.n ?? 0;
  return (
    <div>
      <PageHeader title="Social Inclusion" subtitle="Whether people can actually use postal services: rural reach, accessibility, service quality and staff well-being. Small groups are hidden to protect respondents."
        actions={<Button variant="primary" icon={<MessageSquareHeart size={16} />} onClick={() => setOpen(true)}>Give feedback</Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Stat label="Feedback responses" value={fb.data.overall.n} hint={fb.data.overall.mean ? `mean ${n(fb.data.overall.mean)} / 5` : "too few to summarise"} />
        <Stat label="Open access barriers" value={accessIssues} tone={accessIssues ? "bad" : "good"} hint="reported through Field Operations" />
        <Stat label="Essential services below minimum" value={access.filter((a: any) => a.status === "fail").length} tone={access.some((a: any) => a.status === "fail") ? "bad" : undefined} hint="access, rural reach, essential services, hours" />
        <Stat label="Reporter satisfaction" value={care.data?.mean_rating ? `${n(care.data.mean_rating)} / 5` : "—"} hint="after verified repairs" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Satisfaction by topic" subtitle={fb.data.note}>
          <Chart title="Mean rating by topic" horizontal unit="/ 5" categories={fb.data.by_topic.map((t: any) => `${t.topic} (n=${t.n})`)} series={[{ name: "Mean rating", data: fb.data.by_topic.map((t: any) => Number(t.mean)) }]} markLine={{ value: 3, label: "neutral" }} />
        </Card>
        <Card title="Essential and inclusive services">
          <ul className="divide-y divide-[var(--line)]">
            {access.map((r: any) => (
              <li key={r.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                <div><div className="font-medium">{r.name}</div><div className="text-[12px] text-muted">{r.site_name} · {r.baseline_value === null ? "unknown" : n(r.baseline_value, 2)} vs minimum {n(r.floor_value, 2)} {r.unit}</div>{r.interim_measure && <div className="text-[12px] text-muted">Interim: {r.interim_measure}</div>}</div>
                <Pill status={r.status} />
              </li>
            ))}
          </ul>
          <Link to="/services" className="mt-3 inline-block text-[13px] text-navy-700 dark:text-navy-300">Manage in Service Protection →</Link>
        </Card>
        <Card title="Social indicators recorded" className="lg:col-span-2">
          {(readings.data ?? []).length === 0 ? <p className="text-sm text-muted">No social indicator readings yet. Record sessions delivered, training or incidents from Environmental → Record reading.</p> : (
            <ul className="text-sm divide-y divide-[var(--line)]">{readings.data!.slice(0, 12).map((r) => <li key={r.id} className="py-2 flex justify-between"><span>{r.indicator_name} · {r.site_name}</span><span className="tnum">{n(r.value, 2)} {r.unit} · {r.period_end}</span></li>)}</ul>
          )}
        </Card>
      </div>
      <FeedbackForm open={open} onOpenChange={setOpen} />
    </div>
  );
}

function FeedbackForm({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const sites = useList<any>(open ? "/sites/?page_size=500" : null);
  const [f, setF] = useState<any>({ topic: "service", stakeholder: "customer", rating: 4, anonymous: true });
  const save = useAct(() => post("/feedback/", f), { success: "Thank you. Your feedback was recorded.", invalidate: [["/feedback"]], onSuccess: () => onOpenChange(false) });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Share feedback" description="Anonymous feedback stores no link to your account.">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="About" id="ft"><Select id="ft" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })}>{["service", "comfort", "safety", "accessibility", "inclusion", "wellbeing", "other"].map((t) => <option key={t}>{t}</option>)}</Select></Field>
          <Field label="Place" id="fs"><Select id="fs" onChange={(e) => setF({ ...f, site: e.target.value || null })}><option value="">Anywhere</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        </div>
        <fieldset><legend className="text-[13px] font-medium mb-1">Rating</legend>
          <div className="flex gap-2">{[1, 2, 3, 4, 5].map((r) => <button type="button" key={r} aria-pressed={f.rating === r} onClick={() => setF({ ...f, rating: r })} className={`h-10 w-10 rounded-xl border ${f.rating === r ? "bg-navy-800 text-white border-navy-800" : "border-line"}`}>{r}</button>)}</div>
        </fieldset>
        <Field label="Comment" id="fc" hint="optional"><Textarea id="fc" onChange={(e) => setF({ ...f, comment: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.anonymous} onChange={(e) => setF({ ...f, anonymous: e.target.checked })} /> Submit anonymously</label>
        <div className="flex justify-end"><Button variant="primary" loading={save.isPending}>Send</Button></div>
      </form>
    </Modal>
  );
}
