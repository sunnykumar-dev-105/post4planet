// Small, dependency-free SVG charts. Each has a text alternative (role="img" +
// aria-label summary) and a visible data table toggle where the values matter.
import { useState } from 'react';

export interface BarPoint { label: string; value: number | null; note?: string }

export function MonthlyBars({ points, unit, color = '#1c3554', height = 160, title }: { points: BarPoint[]; unit: string; color?: string; height?: number; title: string }) {
  const [table, setTable] = useState(false);
  const values = points.map((p) => p.value ?? 0);
  const max = Math.max(1, ...values);
  const w = 640, h = height, pad = 26, bw = (w - pad * 2) / Math.max(1, points.length);
  const missing = points.filter((p) => p.value === null).length;
  const summary = `${title}: ${points.length} months, highest ${Math.round(max).toLocaleString('en-IN')} ${unit}${missing ? `, ${missing} month(s) missing` : ''}.`;
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${w} ${h + 22}`} className="w-full" role="img" aria-label={summary}>
        <line x1={pad} x2={w - pad} y1={h} y2={h} stroke="#cfd8e3" />
        {points.map((p, i) => {
          const x = pad + i * bw + bw * 0.15;
          const bh = p.value === null ? 0 : (p.value / max) * (h - 16);
          return (
            <g key={i}>
              {p.value === null
                ? <g><rect x={x} y={h - 30} width={bw * 0.7} height={30} fill="none" stroke="#a3261b" strokeDasharray="3 3" /><text x={x + bw * 0.35} y={h - 12} textAnchor="middle" fontSize="10" fill="#a3261b">missing</text></g>
                : <rect x={x} y={h - bh} width={bw * 0.7} height={bh} rx={3} fill={color}><title>{`${p.label}: ${p.value.toLocaleString('en-IN')} ${unit}${p.note ? ` (${p.note})` : ''}`}</title></rect>}
              <text x={x + bw * 0.35} y={h + 15} textAnchor="middle" fontSize="11" fill="#5a6b7e">{p.label}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="flex items-center justify-between text-xs text-muted">
        <span>{unit}{missing ? ' · dashed = no reading (not zero)' : ''}</span>
        <button className="underline" onClick={() => setTable((t) => !t)} aria-expanded={table}>{table ? 'Hide' : 'Show'} values</button>
      </figcaption>
      {table && (
        <table className="mt-2 w-full text-xs num"><tbody>
          {points.map((p) => <tr key={p.label} className="border-t border-line"><td className="py-1">{p.label}</td><td className="py-1 text-right">{p.value === null ? 'missing' : p.value.toLocaleString('en-IN')}</td></tr>)}
        </tbody></table>
      )}
    </figure>
  );
}

/** Horizontal meter for a protected service: current or planned value against its floor. */
export function FloorMeter({ value, floor, max, label }: { value: number; floor: number; max: number; label: string }) {
  const m = Math.max(max, floor, value, 1);
  const pass = value >= floor;
  return (
    <div role="img" aria-label={`${label}: ${value} against a floor of ${floor}; ${pass ? 'meets' : 'below'} the floor`}>
      <div className="relative h-3 rounded-full bg-paper-2">
        <div className={`h-3 rounded-full ${pass ? 'bg-ok' : 'bg-bad'}`} style={{ width: `${(value / m) * 100}%` }} />
        <div className="absolute -top-1 h-5 w-0.5 bg-ink" style={{ left: `${(floor / m) * 100}%` }} title={`floor ${floor}`} />
      </div>
    </div>
  );
}

export interface GanttRow { id: string; label: string; start: string | null; end: string | null; status: string; tone: string }
export function Gantt({ rows, from, to }: { rows: GanttRow[]; from: Date; to: Date }) {
  const span = to.getTime() - from.getTime();
  const months: Date[] = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(d);
  const pct = (iso: string) => Math.min(100, Math.max(0, ((Date.parse(iso) - from.getTime()) / span) * 100));
  const today = pct(new Date().toISOString());
  return (
    <div className="overflow-x-auto" role="region" aria-label="Project timeline" tabIndex={0}>
      <div className="min-w-[640px]">
        <div className="relative ml-[220px] h-6 border-b border-line text-[11px] text-muted">
          {months.map((m) => <span key={m.toISOString()} className="absolute" style={{ left: `${pct(m.toISOString())}%` }}>{m.toLocaleDateString('en-IN', { month: 'short' })}</span>)}
        </div>
        {rows.map((r) => (
          <div key={r.id} className="flex items-center border-b border-line/60 py-1.5">
            <div className="w-[220px] shrink-0 truncate pr-3 text-sm" title={r.label}>{r.label}</div>
            <div className="relative h-6 flex-1">
              <div className="absolute inset-y-0 w-px bg-copper/60" style={{ left: `${today}%` }} aria-hidden />
              {r.start && r.end
                ? <div className={`absolute top-1 h-4 rounded ${r.tone}`} style={{ left: `${pct(r.start)}%`, width: `${Math.max(1.5, pct(r.end) - pct(r.start))}%` }} title={`${r.label}: ${r.start} to ${r.end} (${r.status})`} />
                : <span className="absolute top-0.5 text-xs text-muted">not scheduled</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
