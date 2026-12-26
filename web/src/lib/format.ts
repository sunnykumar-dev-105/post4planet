const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });

export const money = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? "—" : inr.format(Number(v)));
export const n = (v: number | string | null | undefined, digits = 1) =>
  v === null || v === undefined || v === "" ? "—" : new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(Number(v));
export const compact = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : Math.abs(v) >= 1e7 ? `${num.format(v / 1e7)} Cr` : Math.abs(v) >= 1e5 ? `${num.format(v / 1e5)} L` : num.format(v);
export const lakh = (v: number | string | null | undefined) => (v === null || v === undefined ? "—" : `₹${num.format(Number(v) / 1e5)} L`);
export const pct = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(digits)}%`);
export const date = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
export const dateTime = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
export const ago = (v: string | null | undefined) => {
  if (!v) return "—";
  const s = (Date.now() - new Date(v).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};
export const human = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
export const today = () => new Date().toISOString().slice(0, 10);
export const daysAgo = (d: number) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
/** First day of the month `months` months ago: windows cover whole months so the first bar is not partial. */
export const monthsAgo = (months: number) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};
