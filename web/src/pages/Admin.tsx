import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, Plus, UserPlus } from "lucide-react";
import { useAct, useGet, useList, patch, post } from "../lib/hooks";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime } from "../lib/format";
import { Button, Card, DataTable, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Tabs, useToast } from "../components/ui";

export default function Admin() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const org = useGet<any>("/org/");
  if (org.isLoading) return <LoadingBlock />;
  if (org.error) return <ErrorState error={org.error} retry={org.refetch} />;
  return (
    <div>
      <PageHeader title="Administration" subtitle={`${org.data.name} · ${org.data.kind}${org.data.is_demo ? " · public sample workspace" : ""}`} />
      {params.get("welcome") && (
        <Card className="mb-4" title="Welcome. Your workspace is ready." subtitle="Suggested next steps">
          <ol className="list-decimal pl-5 text-sm space-y-1"><li>Add circles, divisions and offices in Network Explorer, then complete each office profile.</li><li>Set public-service floors in Service Protection.</li><li>Invite colleagues below; limit each to their jurisdiction.</li><li>Capture your first bill or fuel log.</li></ol>
        </Card>
      )}
      <Tabs tabs={[
        { value: "members", label: "People & roles", content: <Members roles={org.data.roles} /> },
        ...(can("care.triage") ? [{ value: "routing", label: "Issue routing", content: <Routing /> }] : []),
        { value: "factors", label: "Emission factors", content: <Factors /> },
        ...(can("org.manage") ? [{ value: "org", label: "Institution", content: <OrgSettings org={org.data} /> }] : []),
        ...(can("audit.view") ? [{ value: "audit", label: "Audit log", content: <Audit /> }] : []),
      ]} />
    </div>
  );
}

function Members({ roles }: { roles: Record<string, string> }) {
  const { can } = useAuth();
  const toast = useToast();
  const members = useGet<any[]>("/members/");
  const invites = useGet<any[]>(can("members.manage") ? "/invitations/" : null);
  const sites = useList<any>("/sites/?page_size=500");
  const [invite, setInvite] = useState(false);
  const [link, setLink] = useState("");
  const [f, setF] = useState<any>({ roles: ["staff"] });
  const send = useAct(() => post("/invitations/", f), { onSuccess: (r: any) => setLink(`${location.origin}${r.accept_path}`), invalidate: [["/invitations/"]] });
  const update = useAct(({ id, body }: any) => patch(`/members/${id}/`, body), { success: "Updated", invalidate: [["/members/"]] });
  return (
    <div className="space-y-4">
      <Card title="Members" action={can("members.manage") && <Button size="sm" variant="primary" icon={<UserPlus size={14} />} onClick={() => { setInvite(true); setLink(""); }}>Invite</Button>}>
        <DataTable rows={members.data ?? []} rowKey={(r) => r.id} columns={[
          { key: "n", header: "Person", cell: (r) => <div><div className="font-medium">{r.display_name}</div><div className="text-[12px] text-muted">{r.email}</div></div> },
          { key: "r", header: "Role", cell: (r) => can("members.manage") ? (
            <Select className="h-9 w-48" value={r.roles[0]} onChange={(e) => update.mutate({ id: r.id, body: { roles: [e.target.value] } })} aria-label={`Role for ${r.display_name}`}>{Object.entries(roles).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          ) : r.roles.map((x: string) => roles[x]).join(", ") },
          { key: "s", header: "Jurisdiction", cell: (r) => can("members.manage") ? (
            <Select className="h-9 w-44" value={r.scope_site ?? ""} onChange={(e) => update.mutate({ id: r.id, body: { scope_site: e.target.value || null } })} aria-label="Jurisdiction"><option value="">Whole institution</option>{(sites.data ?? []).filter((s) => s.depth <= 1).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          ) : "—", mobileHidden: true },
          { key: "a", header: "Access", cell: (r) => can("members.manage") ? <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: r.id, body: { active: !r.active } })}>{r.active ? "Deactivate" : "Reactivate"}</Button> : <Pill status={r.active ? "active" : "draft"} label={r.active ? "active" : "inactive"} /> },
        ]} />
      </Card>
      {can("members.manage") && (invites.data ?? []).length > 0 && (
        <Card title="Invitations">
          <ul className="text-sm divide-y divide-[var(--line)]">{invites.data!.map((i) => <li key={i.id} className="py-2 flex justify-between"><span>{i.email} · {i.roles.join(", ")}</span><span className="text-muted">{i.accepted_at ? "accepted" : i.revoked ? "revoked" : `expires ${dateTime(i.expires_at)}`}</span></li>)}</ul>
        </Card>
      )}
      <Modal open={invite} onOpenChange={setInvite} title="Invite a colleague" description="No e-mail service is configured, so share the one-time link yourself. It expires in 7 days.">
        {link ? (
          <div className="space-y-3"><Input readOnly value={link} aria-label="Invitation link" /><Button icon={<Copy size={15} />} onClick={() => { navigator.clipboard?.writeText(link); toast("Link copied"); }}>Copy link</Button></div>
        ) : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send.mutate(undefined); }}>
            <Field label="Email" id="ie"><Input id="ie" type="email" required onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Role" id="ir"><Select id="ir" value={f.roles[0]} onChange={(e) => setF({ ...f, roles: [e.target.value] })}>{Object.entries(roles).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <div className="flex justify-end"><Button variant="primary" loading={send.isPending}>Create invitation</Button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}

function Routing() {
  const rules = useList<any>("/routing-rules/");
  const members = useGet<any[]>("/members/");
  const [f, setF] = useState<any>({ category: "water_leak", default_priority: "normal" });
  const add = useAct(() => post("/routing-rules/", f), { success: "Routing rule added", invalidate: [["/routing-rules/"]] });
  const name = (uid: number) => members.data?.find((m) => m.user_id === uid)?.display_name ?? "—";
  return (
    <Card title="Who receives new field issues" subtitle="Matched by category; the most specific site rule wins">
      <ul className="text-sm divide-y divide-[var(--line)] mb-4">{(rules.data ?? []).map((r) => <li key={r.id} className="py-2 flex justify-between"><span>{r.category.replace("_", " ")}</span><span>{name(r.assignee)} · {r.default_priority}</span></li>)}</ul>
      <form className="flex flex-col sm:flex-row gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
        <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category">{["power_outage", "connectivity", "vehicle", "counter_service", "water_leak", "energy_waste", "damaged_equipment", "accessibility", "unsafe", "maintenance"].map((c) => <option key={c}>{c}</option>)}</Select>
        <Select onChange={(e) => setF({ ...f, assignee: e.target.value })} aria-label="Assignee"><option value="">Assignee…</option>{(members.data ?? []).filter((m) => m.roles.some((r: string) => ["maintenance", "field_staff", "office_manager"].includes(r))).map((m) => <option key={m.id} value={m.user_id}>{m.display_name}</option>)}</Select>
        <Select value={f.default_priority} onChange={(e) => setF({ ...f, default_priority: e.target.value })} aria-label="Priority">{["low", "normal", "high", "critical"].map((p) => <option key={p}>{p}</option>)}</Select>
        <Button variant="primary" icon={<Plus size={15} />}>Add</Button>
      </form>
    </Card>
  );
}

function Factors() {
  const { can } = useAuth();
  const factors = useList<any>("/emission-factors/");
  const save = useAct(({ id, body }: any) => patch(`/emission-factors/${id}/`, body), { success: "Factor updated", invalidate: [["/emission-factors/"]] });
  return (
    <Card title="Emission factors" subtitle="Defaults are illustrative. Replace them with the current official values for your region and mark them verified.">
      <div className="overflow-x-auto"><table className="w-full text-sm min-w-[640px]">
        <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2 pr-3">Activity</th><th className="pr-3">Factor</th><th className="pr-3">Source</th><th>Status</th></tr></thead>
        <tbody>{(factors.data ?? []).map((x) => (
          <tr key={x.id} className="border-b border-line last:border-0 align-top">
            <td className="py-2 pr-3">{x.activity.replace("_", " ")}<div className="text-[12px] text-muted">scope {x.scope}</div></td>
            <td className="pr-3">{can("factors.manage") ? <Input className="h-8 w-28" defaultValue={x.factor} onBlur={(e) => e.target.value !== x.factor && save.mutate({ id: x.id, body: { factor: e.target.value, version: x.version } })} aria-label={`${x.activity} factor`} /> : x.factor} <span className="text-[12px] text-muted">{x.unit}</span></td>
            <td className="pr-3 text-[12.5px] max-w-sm">{x.source}</td>
            <td>{can("factors.manage") ? <Select className="h-8" value={x.status} onChange={(e) => save.mutate({ id: x.id, body: { status: e.target.value, version: x.version } })} aria-label="Status"><option value="illustrative">Illustrative</option><option value="verified">Verified</option></Select> : <Pill status={x.status === "verified" ? "verified" : "illustrative"} label={x.status} />}</td>
          </tr>))}</tbody></table></div>
    </Card>
  );
}

function OrgSettings({ org }: { org: any }) {
  const [f, setF] = useState({ name: org.name, state: org.state, financial_year_start_month: org.financial_year_start_month });
  const save = useAct(() => api("/org/", { method: "PATCH", body: f }), { success: "Saved", invalidate: [["/org/"]] });
  return (
    <Card title="Institution">
      <form className="grid sm:grid-cols-3 gap-3 max-w-2xl" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Name" id="on"><Input id="on" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="State" id="os"><Input id="os" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></Field>
        <Field label="Financial year starts (month)" id="of"><Input id="of" type="number" min={1} max={12} value={f.financial_year_start_month} onChange={(e) => setF({ ...f, financial_year_start_month: Number(e.target.value) })} /></Field>
        <div className="sm:col-span-3"><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Card>
  );
}

function Audit() {
  const [action, setAction] = useState("");
  const audit = useList<any>(`/audit/?page_size=200${action ? `&action=${action}` : ""}`);
  return (
    <Card title="Audit log" subtitle="Append-only record of sign-ins, approvals, verifications, exports and changes. IP addresses are stored only as keyed hashes."
      action={<Select className="h-9 w-44" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Filter"><option value="">All actions</option>{["auth", "evidence", "plan", "project", "issue", "member", "report", "sync"].map((a) => <option key={a} value={a}>{a}</option>)}</Select>}>
      <ul className="text-[13px] divide-y divide-[var(--line)]">{(audit.data ?? []).map((e) => (
        <li key={e.id} className="py-2 flex flex-col sm:flex-row sm:justify-between gap-1"><span><span className="font-medium">{e.action}</span> · {e.summary}</span><span className="text-muted shrink-0">{e.actor_name ?? "system"} · {dateTime(e.at)}</span></li>
      ))}</ul>
    </Card>
  );
}
