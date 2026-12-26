import { useMemo, useState } from "react";
import { Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { DndContext, KeyboardSensor, PointerSensor, closestCorners, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { CalendarDays, CheckCircle2, ClipboardCheck, Link2, Lock, MessageSquare, Paperclip, Plus, RotateCcw } from "lucide-react";
import { api } from "../lib/api";
import { useAct, useGet, useList, patch, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { date, dateTime, money, today } from "../lib/format";
import { Button, Card, DataTable, Empty, ErrorState, Field, Input, LoadingBlock, Meter, Modal, PageHeader, Pill, Select, Stat, Tabs, Textarea, cx, useToast } from "../components/ui";

const COLS = [["todo", "To do"], ["doing", "In progress"], ["review", "In review"], ["done", "Done"], ["blocked", "Blocked"]] as const;

export default function Projects() {
  return (
    <Routes>
      <Route index element={<ProjectList />} />
      <Route path=":id" element={<ProjectDetail />} />
      <Route path="*" element={<ProjectList />} />
    </Routes>
  );
}

function ProjectList() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const projects = useList<any>(can("projects.view") ? `/projects/?page_size=200${params.get("mine") ? "&mine=1" : ""}` : null);
  const myTasks = useList<any>("/tasks/?mine=1&page_size=100");
  const portfolios = useList<any>(can("projects.view") ? "/portfolios/" : null);
  const [adding, setAdding] = useState(false);
  return (
    <div>
      <PageHeader title="Project Portfolio" subtitle="Approved plans become projects with reserved budgets, tasks, evidence and independent verification."
        actions={can("projects.manage") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>New project</Button>} />
      <Tabs tabs={[
        ...(can("projects.view") ? [{ value: "projects", label: "Projects", content: (
          <div className="space-y-4">
            {(portfolios.data ?? []).map((p) => (
              <div key={p.id} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat label={p.name} value={`${p.summary.projects} projects`} hint={p.fiscal_year} />
                <Stat label="In progress" value={p.summary.by_status.in_progress} />
                <Stat label="Awaiting verification" value={p.summary.by_status.completed} />
                <Stat label="Spent of budget" value={`${Math.round((100 * p.summary.spent) / Math.max(1, p.summary.budget))}%`} hint={`${money(p.summary.spent)} of ${money(p.summary.budget)}`} />
              </div>
            ))}
            <Card pad={false}><div className="p-4">
              {projects.isLoading ? <LoadingBlock /> : projects.error ? <ErrorState error={projects.error} retry={projects.refetch} /> : (
                <DataTable rows={projects.data ?? []} rowKey={(r) => r.id} onRow={(r) => nav(`/projects/${r.id}`)} empty={<Empty icon={<ClipboardCheck size={22} />} title="No projects yet">Approve a plan in the Decision Studio and convert it into a portfolio.</Empty>}
                  columns={[
                    { key: "t", header: "Project", cell: (r) => <div><div className="font-medium">{r.title}</div><div className="text-[12px] text-muted">{r.site_name ?? "—"} · owner {r.owner_name ?? "—"}</div></div> },
                    { key: "s", header: "Status", cell: (r) => <Pill status={r.status} /> },
                    { key: "p", header: "Tasks", cell: (r) => { const t = r.task_counts; const total = Object.values(t).reduce((a: number, b: any) => a + b, 0) as number; return <div className="w-28"><Meter label={`${t.done}/${total}`} value={t.done} max={Math.max(1, total)} /></div>; }, mobileHidden: true },
                    { key: "b", header: "Spent / budget", cell: (r) => <span className={cx("tnum", r.spent > Number(r.budget_amount) && "text-clay")}>{money(r.spent)} / {money(r.budget_amount)}</span> },
                    { key: "d", header: "Due", cell: (r) => date(r.due_date), mobileHidden: true },
                  ]} />
              )}
            </div></Card>
          </div>) }] : []),
        { value: "mine", label: `My tasks (${myTasks.data?.filter((t) => t.status !== "done").length ?? 0})`, content: (
          <Card>
            <DataTable rows={(myTasks.data ?? []).filter((t) => t.status !== "done")} rowKey={(r) => r.id} onRow={(r) => r.project && nav(`/projects/${r.project}`)} empty={<Empty title="No open tasks">Tasks assigned to you appear here.</Empty>}
              columns={[
                { key: "t", header: "Task", cell: (r) => <div><div className="font-medium">{r.title}</div><div className="text-[12px] text-muted">{r.project_title}</div></div> },
                { key: "s", header: "Status", cell: (r) => <Pill status={r.overdue ? "overdue" : r.status} label={r.overdue ? "overdue" : undefined} /> },
                { key: "d", header: "Due", cell: (r) => date(r.due_date) },
              ]} />
          </Card>) },
        { value: "calendar", label: "Calendar", content: <CalendarView /> },
      ]} />
      {adding && <NewProject onClose={() => setAdding(false)} />}
    </div>
  );
}

function CalendarView() {
  const [offset, setOffset] = useState(0);
  const base = new Date();
  base.setDate(1);
  base.setMonth(base.getMonth() + offset);
  const start = new Date(base);
  const end = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  const { data } = useGet<any[]>(`/tasks-calendar/?start=${start.toISOString().slice(0, 10)}&end=${end.toISOString().slice(0, 10)}`);
  const lead = (start.getDay() + 6) % 7;
  const days = Array.from({ length: lead + end.getDate() }, (_, i) => (i < lead ? null : i - lead + 1));
  const by = useMemo(() => {
    const m: Record<number, any[]> = {};
    (data ?? []).forEach((i) => { const d = new Date(i.date).getDate(); (m[d] ??= []).push(i); });
    return m;
  }, [data]);
  return (
    <Card title={base.toLocaleDateString("en-IN", { month: "long", year: "numeric" })} action={<div className="flex gap-1"><Button size="sm" onClick={() => setOffset(offset - 1)} aria-label="Previous month">‹</Button><Button size="sm" onClick={() => setOffset(0)}>Today</Button><Button size="sm" onClick={() => setOffset(offset + 1)} aria-label="Next month">›</Button></div>}>
      <div className="grid grid-cols-7 gap-1 text-[11px] text-muted mb-1">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="px-1">{d}</div>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d, i) => (
          <div key={i} className={cx("min-h-[78px] rounded-lg border p-1 text-[11px]", d ? "border-line" : "border-transparent", d && offset === 0 && d === new Date().getDate() && "border-navy-500")}>
            {d && <div className="font-medium mb-0.5">{d}</div>}
            {d && (by[d] ?? []).slice(0, 3).map((it) => <div key={`${it.type}${it.id}`} className={cx("truncate rounded px-1 mb-0.5", it.type === "milestone" ? "bg-river/15" : it.status === "done" ? "bg-navy-100 dark:bg-navy-900/50 line-through" : "bg-amber-100 dark:bg-amber-950/60")} title={it.title}>{it.title}</div>)}
            {d && (by[d]?.length ?? 0) > 3 && <div className="text-muted">+{by[d].length - 3}</div>}
          </div>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-muted flex items-center gap-1"><CalendarDays size={13} /> Tasks (amber), milestones (blue) and completed work (green).</p>
    </Card>
  );
}

function TaskCard({ t, onOpen }: { t: any; onOpen: (t: any) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: t.id, data: t });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={cx("rounded-xl border border-line bg-surface p-3 text-sm shadow-sm cursor-grab active:cursor-grabbing touch-none", isDragging && "opacity-70 ring-2 ring-navy-400 z-10 relative")}
      aria-roledescription="Draggable task. Press space to pick up, arrow keys to move, space to drop.">
      <button type="button" onClick={() => onOpen(t)} onPointerDown={(e) => e.stopPropagation()} className="text-left font-medium hover:underline">{t.title}</button>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
        {t.assignee_name && <span>{t.assignee_name.split(" ")[0]}</span>}
        {t.due_date && <span className={cx(t.overdue && "text-clay font-medium")}>· {date(t.due_date)}</span>}
        {t.blocked_by.length > 0 && <span className="inline-flex items-center gap-0.5 text-amberleaf"><Lock size={11} /> waits for {t.blocked_by.length}</span>}
        {t.evidence?.length > 0 && <span className="inline-flex items-center gap-0.5"><Paperclip size={11} />{t.evidence.length}</span>}
      </div>
    </div>
  );
}

function Column({ id, label, children, count }: { id: string; label: string; children: React.ReactNode; count: number }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div ref={setNodeRef} className={cx("rounded-2xl p-2 min-h-[180px] transition-colors w-[260px] md:w-auto shrink-0", isOver ? "bg-navy-50 dark:bg-navy-900/40" : "bg-[var(--surface-2)]")}>
      <div className="px-1.5 pb-2 flex justify-between text-[12.5px] font-semibold">{label}<span className="text-muted font-normal">{count}</span></div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function ProjectDetail() {
  const { id } = useParams();
  const { can, me } = useAuth();
  const toast = useToast();
  const { data: p, isLoading, error, refetch } = useGet<any>(`/projects/${id}/`);
  const tasks = useList<any>(`/tasks/?project=${id}&page_size=200`);
  const expenses = useList<any>(can("finance.view") ? `/expenses/?project=${id}` : null);
  const comments = useList<any>(`/comments/?target_type=project&target_id=${id}`);
  const timeline = useGet<any[]>(`/projects/${id}/timeline/`);
  const members = useGet<any[]>("/members/");
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [taskForm, setTaskForm] = useState<any>(null);
  const [expense, setExpense] = useState<any>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const inv = [[`/projects/${id}/`], [`/tasks/?project=${id}&page_size=200`], ["/projects"]];
  const act = useAct(({ path, body }: any) => post(`/projects/${id}/${path}/`, body), { success: "Updated", invalidate: inv, onSuccess: () => setNote("") });
  const move = useAct(({ task, status }: any) => post(`/tasks/${task}/move/`, { status }), { invalidate: inv });
  const addComment = useAct(() => post("/comments/", { target_type: "project", target_id: Number(id), body: comment }), { invalidate: [[`/comments/?target_type=project&target_id=${id}`]], onSuccess: () => setComment("") });
  const attach = async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    form.append("kind", file.type.startsWith("image/") ? "after_photo" : "document");
    form.append("purpose", "delivery.project");
    form.append("linked_id", String(id));
    try {
      const ev = await api<any>("/evidence/", { form });
      await post(`/projects/${id}/attach/`, { evidence: ev.id });
      toast("Evidence attached");
      refetch();
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };

  if (isLoading) return <LoadingBlock rows={6} />;
  if (error) return <ErrorState error={error} retry={refetch} />;
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    const t = e.active.data.current as any;
    if (t.status !== e.over.id) move.mutate({ task: t.id, status: e.over.id });
  };
  const proj = p.projected ?? {};
  const isOwner = p.owner === me?.id || p.completed_by === me?.id;
  return (
    <div className="space-y-4">
      <PageHeader eyebrow={p.category || "Project"} title={p.title} subtitle={<span className="inline-flex flex-wrap gap-2 items-center"><Pill status={p.status} /> {p.site_name} · owner {p.owner_name}{p.reopen_count > 0 && <span className="text-amberleaf">· reopened {p.reopen_count}×</span>}</span>}
        actions={<>
          {can("projects.manage") && ["approved", "reopened"].includes(p.status) && <Button variant="primary" onClick={() => act.mutate({ path: "start", body: {} })}>Start work</Button>}
          <label className="inline-flex"><input type="file" className="sr-only" onChange={(e) => e.target.files?.[0] && attach(e.target.files[0])} /><span className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-line bg-surface text-sm font-medium cursor-pointer hover:bg-[var(--surface-2)]"><Paperclip size={15} /> Attach evidence</span></label>
        </>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Budget" value={money(p.budget_amount)} hint={`${money(p.reserved)} reserved`} />
        <Stat label="Spent" value={money(p.spent)} tone={p.spent > Number(p.budget_amount) ? "bad" : undefined} hint={p.spent > Number(p.budget_amount) ? "over budget" : undefined} />
        <Stat label="Projected benefit / yr" value={money(Number(proj.annual_benefit ?? 0) - Number(proj.annual_om ?? 0))} hint="from the approved plan (projection)" />
        <Stat label="Evidence attached" value={p.evidence.length} />
      </div>
      <Card title="Task board" subtitle="Drag tasks between columns, or focus a card and use the keyboard. A task cannot start until the work it depends on is done."
        action={can("tasks.work") && <Button size="sm" icon={<Plus size={14} />} onClick={() => setTaskForm({ project: Number(id) })}>Task</Button>}>
        {tasks.isLoading ? <LoadingBlock /> : (
          <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
            <div className="flex md:grid md:grid-cols-5 gap-3 overflow-x-auto scrollbar-thin pb-1">
              {COLS.map(([k, l]) => {
                const items = (tasks.data ?? []).filter((t) => t.status === k);
                return <Column key={k} id={k} label={l} count={items.length}>{items.map((t) => <TaskCard key={t.id} t={t} onOpen={setTaskForm} />)}</Column>;
              })}
            </div>
          </DndContext>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-4">
          {p.status === "in_progress" && can("projects.manage") && (
            <Card title="Mark complete" subtitle="Needs all tasks done, attached evidence and a note on what was delivered">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was delivered? Any difference from the approved scope?" aria-label="Completion note" />
              <div className="mt-3 flex justify-end"><Button variant="primary" icon={<CheckCircle2 size={15} />} onClick={() => act.mutate({ path: "complete", body: { note } })}>Submit completion</Button></div>
            </Card>
          )}
          {p.status === "completed" && can("projects.verify") && !isOwner && (
            <Card title="Independent verification" subtitle="Check delivery against the acceptance criteria and the evidence">
              <p className="text-sm mb-2"><span className="font-medium">Completion note:</span> {p.completion_note}</p>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you inspect?" aria-label="Verification note" />
              <div className="mt-3 flex justify-end gap-2"><Button icon={<RotateCcw size={15} />} onClick={() => act.mutate({ path: "reopen", body: { note } })} disabled={!note}>Reopen</Button><Button variant="primary" onClick={() => act.mutate({ path: "verify", body: { note } })} disabled={!note}>Verify</Button></div>
            </Card>
          )}
          {p.status === "verified" && can("projects.verify") && (
            <Card title="Verified" subtitle={`${p.verification_note} · ${dateTime(p.verified_at)}`}>
              <div className="flex gap-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason to reopen (failed result, defect)" /><Button disabled={!note} onClick={() => act.mutate({ path: "reopen", body: { note } })}>Reopen</Button></div>
            </Card>
          )}
          <Card title="Milestones">
            <ul className="space-y-2">{p.milestones.map((m: any) => <li key={m.id} className="flex justify-between text-sm"><span>{m.title}</span><span className="text-muted">{m.done_at ? "done" : `due ${date(m.due_date)}`}</span></li>)}</ul>
          </Card>
          {can("finance.view") && (
            <Card title="Expenses" action={can("expenses.record") && <Button size="sm" icon={<Plus size={14} />} onClick={() => setExpense({ project: Number(id), date: today(), category: "capex" })}>Expense</Button>}>
              {(expenses.data ?? []).length === 0 ? <p className="text-sm text-muted">No spending recorded.</p> : <ul className="space-y-1.5 text-sm">{expenses.data!.map((x) => <li key={x.id} className="flex justify-between"><span>{x.description || x.vendor} · {date(x.date)}</span><span className="tnum">{money(x.amount)}</span></li>)}</ul>}
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card title="Discussion" action={<MessageSquare size={16} className="text-muted" />}>
            <ul className="space-y-3 mb-3 max-h-72 overflow-auto">{(comments.data ?? []).map((c) => <li key={c.id} className="text-sm"><span className="font-medium">{c.author_name}</span> <span className="text-muted text-[12px]">{dateTime(c.created_at)}</span><div>{c.body}</div></li>)}</ul>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); comment && addComment.mutate(undefined); }}><Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" aria-label="Comment" /><Button>Post</Button></form>
          </Card>
          <Card title="Activity">
            <ol className="space-y-2 text-[13px]">{(timeline.data ?? []).map((e, i) => <li key={i}><span className="font-medium">{e.action.replace("project.", "")}</span> · {e.actor} <span className="text-muted">· {dateTime(e.at)}</span></li>)}</ol>
          </Card>
          {proj.reason && <Card title="Why it was selected"><p className="text-sm">{proj.reason}</p><p className="text-[12px] text-muted mt-2 flex items-center gap-1"><Link2 size={12} /> plan run #{proj.plan_run}, inputs {String(proj.inputs_hash).slice(0, 10)}</p></Card>}
        </div>
      </div>
      {taskForm && <TaskForm value={taskForm} tasks={tasks.data ?? []} members={members.data ?? []} onClose={() => setTaskForm(null)} invalidate={inv} />}
      {expense && <ExpenseForm value={expense} onClose={() => setExpense(null)} invalidate={inv} />}
    </div>
  );
}

function TaskForm({ value, tasks, members, onClose, invalidate }: { value: any; tasks: any[]; members: any[]; onClose: () => void; invalidate: any[] }) {
  const [f, setF] = useState<any>({ ...value, depends_on: value.depends_on ?? [] });
  const save = useAct(() => (f.id ? patch(`/tasks/${f.id}/`, { title: f.title, description: f.description, assignee: f.assignee || null, due_date: f.due_date || null, depends_on: f.depends_on, version: f.version }) : post("/tasks/", { ...f, assignee: f.assignee || null, due_date: f.due_date || null })), { success: "Task saved", invalidate, onSuccess: onClose });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={f.id ? "Task" : "New task"}>
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Title" id="tt"><Input id="tt" required value={f.title ?? ""} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Assignee" id="ta"><Select id="ta" value={f.assignee ?? ""} onChange={(e) => setF({ ...f, assignee: e.target.value })}><option value="">Unassigned</option>{members.filter((m) => m.active).map((m) => <option key={m.id} value={m.user_id}>{m.display_name}</option>)}</Select></Field>
          <Field label="Due" id="td"><Input id="td" type="date" value={f.due_date ?? ""} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        </div>
        <Field label="Waits for" id="tw"><Select id="tw" multiple className="h-24" value={f.depends_on.map(String)} onChange={(e) => setF({ ...f, depends_on: [...e.target.selectedOptions].map((o) => Number(o.value)) })}>{tasks.filter((t) => t.id !== f.id).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</Select></Field>
        <Field label="Notes" id="tn"><Textarea id="tn" value={f.description ?? ""} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Close</Button><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}

function ExpenseForm({ value, onClose, invalidate }: { value: any; onClose: () => void; invalidate: any[] }) {
  const [f, setF] = useState<any>(value);
  const save = useAct(() => post("/expenses/", f), { success: "Expense recorded", invalidate, onSuccess: onClose });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Record an expense" description="Spending above the approved budget notifies the project owner.">
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Amount ₹" id="ea"><Input id="ea" type="number" min={1} required onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Date" id="ed"><Input id="ed" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Vendor" id="ev"><Input id="ev" onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
        <Field label="Type" id="et"><Select id="et" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="capex">Capital</option><option value="opex">Operating</option></Select></Field>
        <div className="col-span-2"><Field label="Description" id="eds"><Input id="eds" onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
        <div className="col-span-2 flex justify-end"><Button variant="primary" loading={save.isPending}>Save</Button></div>
      </form>
    </Modal>
  );
}

function NewProject({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const sites = useList<any>("/sites/?page_size=500");
  const [f, setF] = useState<any>({ status: "approved" });
  const save = useAct(() => post("/projects/", f), { success: "Project created", invalidate: [["/projects"]], onSuccess: (r: any) => { onClose(); nav(`/projects/${r.id}`); } });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New project" description="For work outside the planner, such as an urgent repair. Planned work should come from an approved scenario.">
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div className="col-span-2"><Field label="Title" id="nt"><Input id="nt" required onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
        <Field label="Site" id="ns"><Select id="ns" onChange={(e) => setF({ ...f, site: e.target.value || null })}><option value="">—</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Budget ₹" id="nb"><Input id="nb" type="number" min={0} onChange={(e) => setF({ ...f, budget_amount: e.target.value })} /></Field>
        <Field label="Due" id="nd"><Input id="nd" type="date" onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        <Field label="Priority" id="np"><Select id="np" onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="normal">Normal</option><option value="high">High</option><option value="critical">Critical</option></Select></Field>
        <div className="col-span-2"><Field label="Acceptance criteria" id="na"><Textarea id="na" onChange={(e) => setF({ ...f, acceptance_criteria: e.target.value })} /></Field></div>
        <div className="col-span-2 flex justify-end"><Button variant="primary" loading={save.isPending}>Create</Button></div>
      </form>
    </Modal>
  );
}
