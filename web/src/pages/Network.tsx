import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ChevronRight, MapPinned, Network as NetIcon } from "lucide-react";
import { useGet } from "../lib/hooks";
import { useTheme } from "../lib/theme";
import { n, pct } from "../lib/format";
import { Card, ErrorState, LoadingBlock, PageHeader, Pill, Stat, cx } from "../components/ui";

const KIND_LABEL: Record<string, string> = { central: "Central", circle: "Circle", region: "Region", division: "Division", head_office: "Head office", sub_office: "Sub office", branch_office: "Branch office", sorting_hub: "Mail hub" };
// Categorical colours (validated P4P palette) by office type, always shown with a text legend.
const KIND_COLOR: Record<string, string> = { head_office: "#2a5fa8", sub_office: "#b5652b", branch_office: "#14907a", sorting_hub: "#8a4f9e" };

export default function Network() {
  const [params, setParams] = useSearchParams();
  const root = params.get("root");
  const nav = useNavigate();
  const tree = useGet<any>(`/network/tree/${root ? `?root=${root}` : ""}`);
  const points = useGet<any[]>("/network/map/");
  const [view, setView] = useState<"tree" | "map">("tree");
  const nodes: any[] = tree.data?.nodes ?? [];
  const top = nodes[0];
  const children = useMemo(() => (top ? nodes.filter((x) => x.parent === top.id) : []), [nodes, top]);

  if (tree.isLoading) return <LoadingBlock rows={6} />;
  if (tree.error) return <ErrorState error={tree.error} retry={tree.refetch} />;

  const open = (x: any) => (["head_office", "sub_office", "branch_office", "sorting_hub"].includes(x.kind) ? nav(`/branches?office=${x.id}`) : setParams({ root: String(x.id) }));
  const crumbs = nodes.filter((x) => top && top.path.startsWith(x.path) && x.id !== top.id);
  return (
    <div>
      <PageHeader title="Network Explorer" subtitle="Central administration to circles, regions, divisions and offices. Every figure rolls up from offices; choose a level to drill down."
        actions={
          <div className="inline-flex rounded-lg border border-line bg-surface p-0.5" role="radiogroup" aria-label="View">
            {[["tree", "Hierarchy", NetIcon], ["map", "Map", MapPinned]].map(([k, l, I]: any) => (
              <button key={k} role="radio" aria-checked={view === k} onClick={() => setView(k)} className={cx("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px]", view === k ? "bg-navy-800 text-white" : "")}><I size={14} /> {l}</button>
            ))}
          </div>
        } />
      {top && (
        <>
          <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap items-center gap-1 text-[13px] text-muted">
            {root && <button onClick={() => setParams({})} className="hover:underline">Network</button>}
            {crumbs.map((c) => <span key={c.id} className="inline-flex items-center gap-1"><ChevronRight size={13} /><button onClick={() => setParams({ root: String(c.id) })} className="hover:underline">{c.name}</button></span>)}
          </nav>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
            <Stat label={`${KIND_LABEL[top.kind]} · ${top.name}`} value={`${top.offices} offices`} hint={`${top.rural_offices} rural`} />
            <Stat label="Grid electricity, 12 months" value={`${n(top.kwh / 1000, 1)} MWh`} />
            <Stat label="Generator diesel" value={`${n(top.diesel_l, 0)} L`} />
            <Stat label="Scope 1 + 2" value={`${n(top.t_co2e, 1)} tCO₂e`} hint="illustrative factors until verified" />
            <Stat label="Offices reporting last month" value={pct(top.reporting_share)} tone={top.reporting_share !== null && top.reporting_share < 0.9 ? "warn" : undefined} hint={`${top.open_issues} open field issues`} />
          </div>
        </>
      )}
      {view === "tree" ? (
        <Card pad={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]">
              <thead><tr className="text-left text-[12px] text-muted border-b border-line"><th className="py-2.5 px-4">Unit</th><th className="pr-3">Offices</th><th className="pr-3">Electricity (MWh)</th><th className="pr-3">Diesel (L)</th><th className="pr-3">tCO₂e</th><th className="pr-3">Reporting</th><th className="pr-3">Service floors</th><th className="pr-4">Open issues</th></tr></thead>
              <tbody>
                {children.map((c) => (
                  <tr key={c.id} tabIndex={0} onClick={() => open(c)} onKeyDown={(e) => e.key === "Enter" && open(c)} className="border-b border-line last:border-0 cursor-pointer hover:bg-[var(--surface-2)]">
                    <td className="py-2.5 px-4"><div className="font-medium flex items-center gap-1.5">{c.name}<ChevronRight size={14} className="text-muted" /></div><div className="text-[12px] text-muted">{KIND_LABEL[c.kind]} · {c.code}</div></td>
                    <td className="pr-3 tnum">{c.offices || (c.kind.includes("office") || c.kind === "sorting_hub" ? "—" : 0)}</td>
                    <td className="pr-3 tnum">{n(c.kwh / 1000, 1)}</td>
                    <td className="pr-3 tnum">{n(c.diesel_l, 0)}</td>
                    <td className="pr-3 tnum">{n(c.t_co2e, 1)}</td>
                    <td className="pr-3">{c.reporting_share === null ? <span className="text-muted">—</span> : <Pill status={c.reporting_share >= 0.9 ? "pass" : "pending"} label={pct(c.reporting_share)} />}</td>
                    <td className="pr-3">{c.service_fail ? <Pill status="fail" label={`${c.service_fail} below`} /> : c.service_unknown ? <Pill status="unknown" label={`${c.service_unknown} unknown`} /> : <span className="text-muted">—</span>}</td>
                    <td className="pr-4 tnum">{c.open_issues || "—"}</td>
                  </tr>
                ))}
                {!children.length && <tr><td colSpan={8} className="p-6 text-center text-muted">No units below this level.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <OfficeMap points={points.data ?? []} onOpen={(id) => nav(`/branches?office=${id}`)} />
      )}
      <p className="mt-3 text-[12px] text-muted">{tree.data.note}</p>
    </div>
  );
}

function OfficeMap({ points, onOpen }: { points: any[]; onOpen: (id: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const { dark } = useTheme();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!el.current || !points.length) return;
    let map: maplibregl.Map | undefined;
    try {
      // Open demonstration basemap without an API key. Office points are drawn from the workspace's own coordinates.
      map = new maplibregl.Map({ container: el.current, style: "https://demotiles.maplibre.org/style.json", center: [80, 23.5], zoom: 3.6, attributionControl: { compact: true } });
    } catch {
      setFailed(true);
      return;
    }
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.on("error", () => setFailed((f) => f));
    map.on("load", () => {
      map!.addSource("offices", { type: "geojson", data: { type: "FeatureCollection", features: points.map((p) => ({ type: "Feature", properties: { id: p.id, name: p.name, kind: p.kind, setting: p.setting ?? "unknown" }, geometry: { type: "Point", coordinates: [p.lng, p.lat] } })) } });
      map!.addLayer({ id: "offices", type: "circle", source: "offices", paint: {
        "circle-radius": ["match", ["get", "kind"], "head_office", 8, "sorting_hub", 9, "sub_office", 6, 5],
        "circle-color": ["match", ["get", "kind"], "head_office", KIND_COLOR.head_office, "sub_office", KIND_COLOR.sub_office, "sorting_hub", KIND_COLOR.sorting_hub, KIND_COLOR.branch_office],
        "circle-stroke-color": dark ? "#0e1726" : "#ffffff", "circle-stroke-width": 2 } });
      const b = new maplibregl.LngLatBounds();
      points.forEach((p) => b.extend([p.lng, p.lat]));
      map!.fitBounds(b, { padding: 60, maxZoom: 7, duration: 0 });
      map!.on("click", "offices", (e: any) => { const id = e.features?.[0]?.properties?.id; if (id) onOpen(Number(id)); });
      map!.on("mouseenter", "offices", (e: any) => {
        map!.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (f) popup.setLngLat((f.geometry as any).coordinates).setHTML(`<strong>${String(f.properties.name).replace(/[<>&]/g, "")}</strong><br/>${KIND_LABEL[f.properties.kind]} · ${f.properties.setting}`).addTo(map!);
      });
      map!.on("mouseleave", "offices", () => { map!.getCanvas().style.cursor = ""; popup.remove(); });
    });
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
    return () => map?.remove();
  }, [points, dark, onOpen]);
  return (
    <Card pad={false} className="overflow-hidden">
      <div ref={el} className="h-[520px] w-full" role="application" aria-label="Map of offices. Use the hierarchy view for a keyboard-accessible list." />
      <div className="flex flex-wrap gap-4 p-3 text-[12.5px] border-t border-line">
        {Object.entries(KIND_COLOR).map(([k, c]) => <span key={k} className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full" style={{ background: c }} />{KIND_LABEL[k]}</span>)}
        <span className="text-muted ml-auto">{failed ? "Basemap unavailable offline; points still listed in the hierarchy view." : "Select an office for its profile and fair comparison."}</span>
      </div>
    </Card>
  );
}
