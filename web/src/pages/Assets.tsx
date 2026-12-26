import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Printer, QrCode, ScanLine, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { useAct, useGet, useList, post } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { date, money, n, today } from "../lib/format";
import { Button, Card, DataTable, Drawer, Empty, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Stat, Textarea } from "../components/ui";

const CATS = ["lighting", "fan", "hvac", "pump", "lab_equipment", "it", "water_fixture", "solar", "generator", "vehicle", "accessibility", "other"];

export default function Assets() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [cat, setCat] = useState("");
  const [adding, setAdding] = useState(false);
  const [scanning, setScanning] = useState(false);
  const assets = useList<any>(`/assets/?page_size=300${cat ? `&category=${cat}` : ""}`);
  const selected = params.get("asset");
  if (assets.isLoading) return <LoadingBlock rows={5} />;
  if (assets.error) return <ErrorState error={assets.error} retry={assets.refetch} />;
  const rows = assets.data ?? [];
  const due = rows.filter((a) => a.replacement_due && a.replacement_due <= new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10));
  return (
    <div>
      <PageHeader title="Asset Registry" subtitle="Equipment, where it is, how it is maintained and when it is due for replacement. QR codes carry only an opaque tag."
        actions={<><Button icon={<ScanLine size={16} />} onClick={() => setScanning(true)}>Scan QR</Button>{can("assets.manage") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>Register asset</Button>}</>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Stat label="Registered assets" value={rows.length} />
        <Stat label="Faulty or in maintenance" value={rows.filter((a) => a.status !== "active" && a.status !== "retired").length} tone={rows.some((a) => a.status === "faulty") ? "warn" : undefined} />
        <Stat label="Due for replacement within a year" value={due.length} />
        <Stat label="Estimated annual use" value={`${n(rows.reduce((s, a) => s + (a.annual_kwh_estimate ?? 0), 0), 0)} kWh`} hint="estimated from rated power × hours" />
      </div>
      <Card pad={false}>
        <div className="p-4">
          <div className="flex gap-1.5 overflow-x-auto mb-3 scrollbar-thin">
            {["", ...CATS].map((c) => <button key={c} onClick={() => setCat(c)} className={`shrink-0 rounded-full border px-3 py-1 text-[13px] ${cat === c ? "bg-navy-800 text-white border-navy-800" : "border-line"}`}>{c ? c.replace("_", " ") : "All"}</button>)}
          </div>
          <DataTable rows={rows} rowKey={(r) => r.id} onRow={(r) => setParams({ asset: String(r.id) })}
            empty={<Empty icon={<QrCode size={22} />} title="No assets yet">Register fans, pumps, lab equipment and fixtures to plan maintenance and replacements.</Empty>}
            columns={[
              { key: "n", header: "Asset", cell: (r) => <div><div className="font-medium">{r.name}</div><div className="text-[12px] text-muted">{r.tag} · {r.category.replace("_", " ")}{r.quantity > 1 ? ` · ×${r.quantity}` : ""}</div></div> },
              { key: "s", header: "Site", cell: (r) => r.site_name },
              { key: "st", header: "Status", cell: (r) => <Pill status={r.status} /> },
              { key: "r", header: "Replacement due", cell: (r) => date(r.replacement_due), mobileHidden: true },
              { key: "e", header: "Est. kWh/yr", cell: (r) => <span className="tnum">{n(r.annual_kwh_estimate, 0)}</span>, mobileHidden: true },
            ]} />
        </div>
      </Card>
      <Drawer open={!!selected} onOpenChange={(o) => !o && setParams({})} title="Asset">{selected && <AssetPanel id={selected} />}</Drawer>
      <AddAsset open={adding} onOpenChange={setAdding} />
      <Modal open={scanning} onOpenChange={setScanning} title="Scan an asset QR code" description="The code is looked up on the server. Web links in codes are never opened.">
        {scanning && <Scanner onFound={(id) => { setScanning(false); setParams({ asset: String(id) }); }} />}
      </Modal>
    </div>
  );
}

function Scanner({ onFound }: { onFound: (id: number) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const supported = typeof (window as any).BarcodeDetector !== "undefined";
  const lookup = async (c: string) => {
    setErr("");
    try {
      const a = await api<any>(`/assets/lookup/?code=${encodeURIComponent(c)}`);
      onFound(a.id);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    if (!supported) return;
    let stream: MediaStream | undefined;
    let stop = false;
    const det = new (window as any).BarcodeDetector({ formats: ["qr_code"] });
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment" } }).then(async (s) => {
      stream = s;
      if (!video.current) return;
      video.current.srcObject = s;
      await video.current.play();
      const tick = async () => {
        if (stop || !video.current) return;
        const found = await det.detect(video.current).catch(() => []);
        if (found[0]?.rawValue) return lookup(found[0].rawValue);
        requestAnimationFrame(tick);
      };
      tick();
    }).catch(() => setErr("Camera unavailable. Type the tag printed under the code instead."));
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="space-y-3">
      {supported ? <video ref={video} className="w-full rounded-xl bg-black aspect-video object-cover" muted playsInline aria-label="QR camera" /> : <p className="text-sm text-muted">This browser cannot scan QR codes directly. Use the mobile app, or type the tag.</p>}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); lookup(code); }}>
        <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Tag, e.g. GF-0013" aria-label="Asset tag" />
        <Button variant="primary">Find</Button>
      </form>
      {err && <p role="alert" className="text-sm text-clay">{err}</p>}
    </div>
  );
}

function AssetPanel({ id }: { id: string }) {
  const { can } = useAuth();
  const { data: a, isLoading } = useGet<any>(`/assets/${id}/`);
  const maint = useList<any>(`/maintenance/?asset=${id}`);
  const [log, setLog] = useState({ kind: "preventive", description: "", cost: "", date: today() });
  const add = useAct(() => post("/maintenance/", { asset: id, ...log, cost: log.cost || null }), { success: "Maintenance recorded", invalidate: [["/maintenance"], ["/assets"]], onSuccess: () => setLog({ ...log, description: "", cost: "" }) });
  if (isLoading || !a) return <LoadingBlock />;
  return (
    <div className="space-y-5 text-sm">
      <div className="flex items-start gap-4">
        <img src={`/api/assets/${a.id}/qr/`} alt={`QR code for ${a.tag}`} className="h-28 w-28 rounded-xl border border-line bg-white p-1" />
        <div>
          <div className="text-lg font-semibold">{a.name}</div>
          <div className="text-muted">{a.tag} · {a.site_name}</div>
          <div className="mt-2 flex gap-2"><Pill status={a.status} />{a.essential && <Pill status="high" label="Essential" />}</div>
          <Button size="sm" className="mt-3" icon={<Printer size={14} />} onClick={() => window.open(`/api/assets/${a.id}/qr/`, "_blank", "noopener")}>Print label</Button>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        {[["Category", a.category], ["Quantity", a.quantity], ["Rated power", a.rated_power_w ? `${a.rated_power_w} W` : "—"], ["Daily hours", a.daily_hours ?? "—"], ["Installed", date(a.install_date)], ["Replacement due", date(a.replacement_due)], ["Purchase cost", money(a.purchase_cost)], ["Est. annual energy", a.annual_kwh_estimate ? `${n(a.annual_kwh_estimate, 0)} kWh (estimated)` : "—"]].map(([k, v]) => (
          <div key={k as string}><dt className="text-[12px] text-muted">{k}</dt><dd className="font-medium">{v as any}</dd></div>
        ))}
      </dl>
      <section>
        <h3 className="font-semibold mb-2 flex items-center gap-1.5"><Wrench size={15} /> Maintenance history</h3>
        {(maint.data ?? []).length === 0 ? <p className="text-muted">No maintenance recorded.</p> : (
          <ol className="relative border-l border-line ml-1.5 space-y-3">
            {maint.data!.map((m) => <li key={m.id} className="pl-4"><span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-navy-500" /><div className="font-medium">{m.kind} · {date(m.date)}</div><div className="text-muted">{m.description}{m.cost && ` · ${money(m.cost)}`}</div></li>)}
          </ol>
        )}
      </section>
      {can("assets.manage") && (
        <form className="space-y-2 rounded-xl border border-line p-3" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
          <div className="font-medium">Log maintenance</div>
          <div className="grid grid-cols-2 gap-2">
            <Select value={log.kind} onChange={(e) => setLog({ ...log, kind: e.target.value })} aria-label="Type"><option value="preventive">Preventive</option><option value="corrective">Corrective (repair)</option><option value="inspection">Inspection</option></Select>
            <Input type="date" value={log.date} onChange={(e) => setLog({ ...log, date: e.target.value })} aria-label="Date" />
          </div>
          <Textarea required value={log.description} onChange={(e) => setLog({ ...log, description: e.target.value })} placeholder="What was done?" aria-label="Description" />
          <div className="flex gap-2"><Input type="number" min={0} value={log.cost} onChange={(e) => setLog({ ...log, cost: e.target.value })} placeholder="Cost (₹)" aria-label="Cost" /><Button variant="primary" loading={add.isPending}>Save</Button></div>
        </form>
      )}
    </div>
  );
}

function AddAsset({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const sites = useList<any>(open ? "/sites/?page_size=500" : null);
  const [f, setF] = useState<any>({ category: "fan", quantity: 1 });
  const save = useAct(() => post("/assets/", f), { success: "Asset registered with a new QR tag", invalidate: [["/assets"]], onSuccess: () => { onOpenChange(false); setF({ category: "fan", quantity: 1 }); } });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value || null });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Register an asset" wide>
      <form className="grid sm:grid-cols-3 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Name" id="an"><Input id="an" required onChange={set("name")} /></Field>
        <Field label="Category" id="ac"><Select id="ac" value={f.category} onChange={set("category")}>{CATS.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Site" id="as"><Select id="as" required onChange={set("site")}><option value="">Choose…</option>{(sites.data ?? []).map((s) => <option key={s.id} value={s.id}>{"· ".repeat(s.depth)}{s.name}</option>)}</Select></Field>
        <Field label="Quantity" id="aq"><Input id="aq" type="number" min={1} value={f.quantity} onChange={set("quantity")} /></Field>
        <Field label="Rated power (W)" id="ap"><Input id="ap" type="number" min={0} onChange={set("rated_power_w")} /></Field>
        <Field label="Hours per day" id="ah"><Input id="ah" type="number" min={0} max={24} step="0.5" onChange={set("daily_hours")} /></Field>
        <Field label="Installed on" id="ai"><Input id="ai" type="date" onChange={set("install_date")} /></Field>
        <Field label="Expected life (years)" id="al"><Input id="al" type="number" min={1} onChange={set("expected_life_years")} /></Field>
        <Field label="Purchase cost (₹)" id="ak"><Input id="ak" type="number" min={0} onChange={set("purchase_cost")} /></Field>
        <label className="sm:col-span-3 flex items-center gap-2 text-sm"><input type="checkbox" onChange={set("essential")} /> Essential for a protected service (lab, water, access)</label>
        <div className="sm:col-span-3 flex justify-end gap-2"><Button type="button" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending}>Register</Button></div>
      </form>
    </Modal>
  );
}
