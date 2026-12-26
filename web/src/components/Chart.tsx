import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, ScatterChart, HeatmapChart, PieChart } from "echarts/charts";
import { GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, VisualMapComponent, DatasetComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { Table2, BarChart3 } from "lucide-react";
import { useTheme } from "../lib/theme";

echarts.use([BarChart, LineChart, ScatterChart, HeatmapChart, PieChart, GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, VisualMapComponent, DatasetComponent, CanvasRenderer]);

// Categorical palettes validated with the dataviz validator (lightness band, chroma, CVD and normal-vision separation, contrast).
export const PALETTE = {
  light: ["#2a5fa8", "#b5652b", "#14907a", "#8a4f9e", "#c0392b"],
  dark: ["#5b8fd6", "#c97a3e", "#2f9c86", "#b07cc6", "#e06a5a"],
};
const SURFACE = {
  light: { ink: "#111827", muted: "#5a6475", grid: "#e6eaf1", surface: "#ffffff" },
  dark: { ink: "#e6ebf3", muted: "#95a1b5", grid: "#1f2c42", surface: "#0e1726" },
};

export type Series = { name: string; data: (number | null)[]; type?: "bar" | "line"; stack?: string; area?: boolean; dashed?: boolean; color?: number };

type Props = {
  categories: string[];
  series: Series[];
  height?: number;
  unit?: string;
  horizontal?: boolean;
  markLine?: { value: number; label: string };
  onSelect?: (category: string, series: string) => void;
  title: string; // used for the accessible label and the table caption
  valueFormat?: (v: number) => string;
};

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Chart({ categories, series, height = 260, unit = "", horizontal, markLine, onSelect, title, valueFormat }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  const { dark } = useTheme();
  const [table, setTable] = useState(false);
  const mode = dark ? "dark" : "light";
  const fmt = valueFormat ?? ((v: number) => `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(v)}${unit ? ` ${unit}` : ""}`);

  const option = useMemo(() => {
    const c = SURFACE[mode];
    const pal = PALETTE[mode];
    const catAxis = { type: "category", data: categories, axisLine: { lineStyle: { color: c.grid } }, axisTick: { show: false }, axisLabel: { color: c.muted, fontSize: 11, hideOverlap: true } };
    const valAxis = { type: "value", splitLine: { lineStyle: { color: c.grid } }, axisLabel: { color: c.muted, fontSize: 11, formatter: (v: number) => new Intl.NumberFormat("en-IN", { notation: "compact" }).format(v) } };
    return {
      animation: !reduced(),
      animationDuration: 500,
      animationEasing: "cubicOut",
      grid: { left: 8, right: 16, top: series.length > 1 ? 36 : 16, bottom: 8, containLabel: true },
      legend: series.length > 1 ? { top: 0, left: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, textStyle: { color: c.ink, fontSize: 12 } } : undefined,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: series.some((s) => s.type === "line") ? "line" : "shadow", lineStyle: { color: c.muted } },
        backgroundColor: c.surface,
        borderColor: c.grid,
        textStyle: { color: c.ink, fontSize: 12 },
        valueFormatter: (v: number) => (v === null || v === undefined ? "No data" : fmt(v)),
      },
      xAxis: horizontal ? valAxis : catAxis,
      yAxis: horizontal ? catAxis : valAxis,
      series: series.map((s, i) => {
        const color = pal[(s.color ?? i) % pal.length];
        const base: any = { name: s.name, type: s.type ?? "bar", data: s.data, stack: s.stack, emphasis: { focus: "series" } };
        if ((s.type ?? "bar") === "bar") {
          return { ...base, barMaxWidth: 22, itemStyle: { color, borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0], borderColor: c.surface, borderWidth: s.stack ? 2 : 0 } };
        }
        return { ...base, smooth: 0.25, symbol: "circle", symbolSize: 8, showSymbol: categories.length < 16, lineStyle: { width: 2, color, type: s.dashed ? "dashed" : "solid" }, itemStyle: { color, borderColor: c.surface, borderWidth: 2 }, areaStyle: s.area ? { color, opacity: 0.12 } : undefined, connectNulls: false };
      }).map((s, i) => (i === 0 && markLine ? { ...s, markLine: { symbol: "none", silent: true, lineStyle: { color: c.muted, type: "dashed" }, label: { formatter: markLine.label, color: c.muted, fontSize: 11 }, data: [horizontal ? { xAxis: markLine.value } : { yAxis: markLine.value }] } } : s)),
    };
  }, [categories, series, mode, horizontal, markLine, fmt]);

  useEffect(() => {
    if (!ref.current || table) return;
    const chart = echarts.init(ref.current, undefined, { renderer: "canvas" });
    inst.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
      inst.current = null;
    };
  }, [table]);

  useEffect(() => {
    inst.current?.setOption(option as any, true);
    inst.current?.off("click");
    if (onSelect) inst.current?.on("click", (p: any) => onSelect(p.name, p.seriesName));
  }, [option, onSelect, table]);

  const empty = !categories.length || series.every((s) => s.data.every((v) => v === null || v === undefined));
  return (
    <figure className="relative">
      <div className="flex justify-end -mt-2 mb-1">
      <button
        type="button"
        onClick={() => setTable((t) => !t)}
        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-[var(--surface-2)]"
        aria-pressed={table}
        aria-label={table ? `Show ${title} as chart` : `Show ${title} as table`}
      >
        {table ? <BarChart3 size={14} /> : <Table2 size={14} />} {table ? "Chart" : "Table"}
      </button>
      </div>
      {empty ? (
        <div className="grid place-items-center text-sm text-muted" style={{ height }}>No data for this period yet.</div>
      ) : table ? (
        <div className="max-h-[320px] overflow-auto scrollbar-thin">
          <table className="w-full text-sm tnum">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr className="text-left text-muted">
                <th className="py-1 pr-3 font-medium">Period</th>
                {series.map((s) => <th key={s.name} className="py-1 pr-3 font-medium">{s.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {categories.map((c, i) => (
                <tr key={c} className="border-t border-line">
                  <td className="py-1 pr-3">{c}</td>
                  {series.map((s) => <td key={s.name} className="py-1 pr-3">{s.data[i] === null || s.data[i] === undefined ? "—" : fmt(s.data[i] as number)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} role="img" aria-label={`${title}. Use the Table button for the values.`} style={{ height, width: "100%" }} />
      )}
    </figure>
  );
}
