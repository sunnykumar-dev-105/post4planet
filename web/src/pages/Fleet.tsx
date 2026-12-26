import { useState } from "react";
import { Fuel, Plus } from "lucide-react";
import { api } from "../lib/api";
import { useAct, useGet, useList } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { enqueue, uuid } from "../lib/offline";
import { date, money, n, today } from "../lib/format";
import { Chart } from "../components/Chart";
import { Button, Card, DataTable, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Pill, Select, Stat, useToast } from "../components/ui";

export default function Fleet() {
  const { can } = useAuth();
  const summary = useGet<any>(can("fleet.view") ? "/fleet/summary/" : null);
  const logs = useList<any>("/fuel-logs/?page_size=30");
  const [log, setLog] = useState(false);
  if (summary.isLoading || logs.isLoading) return <LoadingBlock rows={5} />;
  if (summary.error) return <ErrorState error={summary.error} retry={summary.refetch} />;
  const s = summary.data;
  return (
    <div>
      <PageHeader title="Fleet & Logistics" subtitle={s?.note ?? "Log fuel for your office's vehicles. Each log also counts toward the emissions inventory."}
        actions={<Button variant="primary" icon={<Fuel size={16} />} onClick={() => setLog(true)}>Log fuel</Button>} />
      {s && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <Stat label="Fuel, last 12 months" value={`${n(s.totals.litres, 0)} L`} />
            <Stat label="Distance logged" value={`${n(s.totals.km, 0)} km`} />
            <Stat label="Vehicle CO₂" value={`${n(s.totals.kg_co2 / 1000, 1)} t`} hint="illustrative factors" />
            <Stat label="Essential rural routes" value={s.totals.essential_rural_routes} hint="protected from cuts" />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Card title="Vehicles">
              <DataTable rows={s.vehicles} rowKey={(r: any) => r.id} columns={[
                { key: "r", header: "Vehicle", cell: (r: any) => <div><div className="font-medium">{r.registration}</div><div className="text-[12px] text-muted">{r.kind.replace("_", "-")} · {r.fuel} · {r.office}</div></div> },
                { key: "e", header: "km/L", cell: (r: any) => <span className="tnum">{n(r.km_per_litre)}</span> },
                { key: "c", header: "Cost/km", cell: (r: any) => <span className="tnum">{r.cost_per_km ? money(r.cost_per_km) : "—"}</span>, mobileHidden: true },
                { key: "f", header: "Checks", cell: (r: any) => (r.flags ? <Pill status="pending" label={`${r.flags} to review`} /> : <Pill status="ok" label="OK" />) },
              ]} />
            </Card>
            <Card title="Fuel efficiency by vehicle" subtitle="Distance between odometer readings ÷ litres">
              <Chart title="Kilometres per litre by vehicle" horizontal unit="km/L" categories={s.vehicles.filter((v: any) => v.km_per_litre).map((v: any) => v.registration)} series={[{ name: "km per litre", data: s.vehicles.filter((v: any) => v.km_per_litre).map((v: any) => v.km_per_litre) }]} height={60 + s.vehicles.length * 36} />
            </Card>
          </div>
          <Card title="Routes" className="mt-4">
            <DataTable rows={s.routes} rowKey={(r: any) => r.id} columns={[
              { key: "n", header: "Route", cell: (r: any) => <div><div className="font-medium">{r.name}</div><div className="text-[12px] text-muted">{r.office_name}</div></div> },
              { key: "k", header: "km / year", cell: (r: any) => <span className="tnum">{n(r.km_per_year, 0)}</span> },
              { key: "t", header: "Status", cell: (r: any) => <span className="flex gap-1.5">{r.rural && <Pill status="draft" label="rural" />}{r.essential && <Pill status="high" label="essential" />}</span> },
            ]} />
          </Card>
        </>
      )}
      <Card title="Recent fuel logs" className="mt-4">
        <DataTable rows={logs.data ?? []} rowKey={(r) => r.id} columns={[
          { key: "v", header: "Vehicle", cell: (r) => r.vehicle_registration },
          { key: "d", header: "Date", cell: (r) => date(r.date) },
          { key: "l", header: "Litres", cell: (r) => <span className="tnum">{n(r.litres)}</span> },
          { key: "k", header: "km/L", cell: (r) => <span className="tnum">{n(r.km_per_litre)}</span> },
          { key: "f", header: "Flags", cell: (r) => (r.flags.length ? <span className="text-[12px] text-amber-800 dark:text-amber-300">{r.flags[0]}</span> : <span className="text-muted">—</span>) },
        ]} />
      </Card>
      {log && <LogFuel onClose={() => setLog(false)} />}
    </div>
  );
}

function LogFuel({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const vehicles = useList<any>("/vehicles/");
  const [f, setF] = useState<any>({ date: today() });
  const save = useAct(async () => {
    const payload = { ...f, cost: f.cost || null, odometer_km: f.odometer_km || null };
    try {
      return await api("/fuel-logs/", { body: payload });
    } catch (e: any) {
      if (e.status === 0) {
        await enqueue({ client_uuid: uuid(), kind: "fuel_log" as any, label: `Fuel ${f.litres} L`, payload });
        toast("Offline: fuel log saved on this device and will sync later.", "info");
        return null;
      }
      throw e;
    }
  }, { success: (r: any) => (r?.flags?.length ? `Saved. Check: ${r.flags[0]}` : "Fuel log saved"), invalidate: [["/fuel-logs"], ["/fleet"]], onSuccess: onClose });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Log fuel" description="Enter what the receipt and odometer show. A photo of the receipt can be added in the Evidence Hub.">
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div className="col-span-2"><Field label="Vehicle" id="fv"><Select id="fv" required onChange={set("vehicle")}><option value="">Choose…</option>{(vehicles.data ?? []).filter((v) => v.fuel !== "electric").map((v) => <option key={v.id} value={v.id}>{v.registration} · {v.office_name}</option>)}</Select></Field></div>
        <Field label="Date" id="fd"><Input id="fd" type="date" value={f.date} max={today()} onChange={set("date")} /></Field>
        <Field label="Litres" id="fl"><Input id="fl" type="number" step="0.01" min="0.1" required onChange={set("litres")} /></Field>
        <Field label="Odometer (km)" id="fo"><Input id="fo" type="number" min={0} onChange={set("odometer_km")} /></Field>
        <Field label="Amount (₹)" id="fc"><Input id="fc" type="number" min={0} onChange={set("cost")} /></Field>
        <div className="col-span-2 flex justify-end"><Button variant="primary" loading={save.isPending} icon={<Plus size={15} />}>Save</Button></div>
      </form>
    </Modal>
  );
}

