import { createContext, forwardRef, useCallback, useContext, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as RTabs from "@radix-ui/react-tabs";
import { AnimatePresence, motion } from "motion/react";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, CircleDashed, CircleHelp, Info, Loader2, RefreshCw, X, XCircle } from "lucide-react";
import { ApiError } from "../lib/api";

export const cx = clsx;

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md"; loading?: boolean; icon?: ReactNode };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }, ref) => (
  <button
    ref={ref}
    disabled={disabled || loading}
    className={cx(
      "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-[background,box-shadow,transform] active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap",
      size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
      variant === "primary" && "bg-[var(--brand)] text-[var(--brand-ink)] hover:brightness-110 shadow-sm",
      variant === "secondary" && "bg-surface border border-line hover:bg-[var(--surface-2)]",
      variant === "ghost" && "hover:bg-[var(--surface-2)]",
      variant === "danger" && "bg-clay text-white hover:brightness-110",
      className,
    )}
    {...rest}
  >
    {loading ? <Loader2 size={16} className="animate-spin" /> : icon}
    {children}
  </button>
));

export function Card({ title, action, children, className, subtitle, pad = true }: { title?: ReactNode; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx("surface min-w-0", pad && "p-4 sm:p-5", className)}>
      {(title || action) && (
        <header className={cx("flex items-start justify-between gap-3", pad ? "mb-4" : "p-4 pb-0")}>
          <div className="min-w-0">
            {title && <h2 className="text-[15px] font-semibold leading-tight" style={{ fontFamily: "var(--font-sans)" }}>{title}</h2>}
            {subtitle && <p className="text-[13px] text-muted mt-0.5">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="text-xs font-medium uppercase tracking-[0.14em] text-navy-600 dark:text-navy-300 mb-1">{eyebrow}</div>}
        <h1 className="text-2xl sm:text-[28px] font-semibold leading-tight">{title}</h1>
        {subtitle && <p className="text-sm text-muted mt-1 max-w-2xl">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone, onClick }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "good" | "warn" | "bad"; onClick?: () => void }) {
  const Comp: any = onClick ? "button" : "div";
  return (
    <Comp onClick={onClick} className={cx("surface p-4 text-left w-full", onClick && "hover:-translate-y-0.5 transition-transform")}>
      <div className="text-[12px] font-medium text-muted">{label}</div>
      <div className={cx("mt-1 text-2xl font-semibold tnum", tone === "bad" && "text-clay", tone === "warn" && "text-amberleaf", tone === "good" && "text-navy-600 dark:text-navy-300")}>{value}</div>
      {hint && <div className="mt-1 text-[12px] text-muted">{hint}</div>}
    </Comp>
  );
}

const STATUS_TONE: Record<string, "good" | "warn" | "bad" | "info" | "neutral"> = {
  pass: "good", verified: "good", done: "good", approved: "good", ok: "good", active: "good", converted: "good", resolved: "info", completed: "info",
  confirmed: "info", in_progress: "info", doing: "info", submitted: "info", assigned: "info", extracted: "warn", review: "info", measured: "info",
  fail: "bad", rejected: "bad", failed: "bad", overdue: "bad", critical: "bad", blocked: "bad", faulty: "bad", INFEASIBLE: "bad", negative: "bad",
  unknown: "warn", estimated: "warn", draft: "neutral", reported: "warn", reopened: "warn", changes_requested: "warn", duplicate: "warn",
  extraction_failed: "warn", high: "warn", pending: "warn", OPTIMAL: "good", FEASIBLE: "warn", conflict: "bad", error: "bad", synced: "good", illustrative: "warn",
};
const TONE_CLS = {
  good: "bg-navy-100 text-navy-800 dark:bg-navy-900/60 dark:text-navy-200",
  info: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  bad: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  neutral: "bg-mist-200 text-mist-800 dark:bg-mist-800 dark:text-mist-200",
};
const TONE_ICON = { good: CheckCircle2, info: Info, warn: AlertTriangle, bad: XCircle, neutral: CircleDashed };

/** Status is never colour alone: every pill carries an icon and a text label. */
export function Pill({ status, label, className }: { status: string; label?: string; className?: string }) {
  const tone = STATUS_TONE[status] ?? "neutral";
  const Icon = TONE_ICON[tone];
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium whitespace-nowrap", TONE_CLS[tone], className)}>
      <Icon size={12} aria-hidden /> {label ?? status.replace(/_/g, " ")}
    </span>
  );
}

const QUALITY = { measured: "Measured", calculated: "Calculated", estimated: "Estimated", unavailable: "Unavailable" } as const;
export function QualityTag({ quality }: { quality: keyof typeof QUALITY | string }) {
  const cls = quality === "measured" ? "border-navy-300 text-navy-700 dark:text-navy-300" : quality === "calculated" ? "border-sky-300 text-sky-800 dark:text-sky-300" : quality === "estimated" ? "border-amber-300 text-amber-800 dark:text-amber-300" : "border-mist-400 text-mist-600";
  return <span className={cx("inline-flex rounded-md border border-dashed px-1.5 text-[11px] font-medium", cls)}>{QUALITY[quality as keyof typeof QUALITY] ?? quality}</span>;
}

export const Label = ({ children, htmlFor, hint }: { children: ReactNode; htmlFor?: string; hint?: ReactNode }) => (
  <label htmlFor={htmlFor} className="block text-[13px] font-medium mb-1">
    {children} {hint && <span className="font-normal text-muted">· {hint}</span>}
  </label>
);
const field = "w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm placeholder:text-mist-500 focus:outline-none focus:ring-2 focus:ring-navy-300 aria-[invalid=true]:border-clay";
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>((p, ref) => <input ref={ref} {...p} className={cx(field, "h-10", p.className)} />);
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>((p, ref) => <textarea ref={ref} rows={3} {...p} className={cx(field, p.className)} />);
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>((p, ref) => <select ref={ref} {...p} className={cx(field, "h-10", p.className)} />);

export function Field({ label, error, hint, children, id }: { label: string; error?: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <div>
      <Label htmlFor={id} hint={hint}>{label}</Label>
      {children}
      {error && <p className="mt-1 text-[12px] text-clay" role="alert">{error}</p>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} aria-hidden />;
}
export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-navy-50 text-navy-600 dark:bg-navy-900/50 dark:text-navy-300">{icon ?? <CircleHelp size={22} />}</div>
      <h3 className="font-semibold">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error as ApiError;
  const msg = e?.status === 403 ? "Your role does not have access to this. Ask an administrator if you need it." : e?.status === 0 ? e.message : e?.message || "Something went wrong.";
  return (
    <div role="alert" className="surface flex flex-col sm:flex-row sm:items-center gap-3 p-4 border-red-200 dark:border-red-900">
      <XCircle className="text-clay shrink-0" size={20} />
      <p className="text-sm flex-1">{msg}</p>
      {retry && <Button size="sm" icon={<RefreshCw size={14} />} onClick={retry}>Try again</Button>}
    </div>
  );
}

export function Modal({ open, onOpenChange, title, description, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild>
              <motion.div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            </Dialog.Overlay>
            <Dialog.Content asChild>
              <motion.div
                className={cx("fixed z-50 left-1/2 top-1/2 w-[calc(100vw-24px)] max-h-[88vh] overflow-y-auto surface p-5 sm:p-6", wide ? "max-w-3xl" : "max-w-lg")}
                initial={{ opacity: 0, y: 12, x: "-50%", scale: 0.98 }}
                animate={{ opacity: 1, y: "-50%", x: "-50%", scale: 1 }}
                exit={{ opacity: 0, y: "-46%", x: "-50%" }}
                transition={{ duration: 0.18 }}
              >
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div>
                    <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
                    {description ? <Dialog.Description className="text-sm text-muted mt-1">{description}</Dialog.Description> : <Dialog.Description className="sr-only">{title}</Dialog.Description>}
                  </div>
                  <Dialog.Close className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]" aria-label="Close"><X size={18} /></Dialog.Close>
                </div>
                {children}
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}

/** Contextual side panel; becomes a bottom sheet on phones. */
export function Drawer({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild>
              <motion.div className="fixed inset-0 z-40 bg-black/25" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            </Dialog.Overlay>
            <Dialog.Content asChild>
              <motion.aside
                className="fixed z-50 bg-surface border-line shadow-2xl overflow-y-auto inset-x-0 bottom-0 max-h-[85vh] rounded-t-3xl border-t p-5 md:inset-y-0 md:right-0 md:left-auto md:w-[460px] md:max-h-none md:rounded-none md:border-l md:border-t-0"
                initial={{ opacity: 0, x: 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 40 }}
                transition={{ type: "spring", damping: 30, stiffness: 320 }}
              >
                <div className="flex items-center justify-between mb-4">
                  <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
                  <Dialog.Description className="sr-only">Details for {title}</Dialog.Description>
                  <Dialog.Close className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]" aria-label="Close panel"><X size={18} /></Dialog.Close>
                </div>
                {children}
              </motion.aside>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { value: string; label: ReactNode; content: ReactNode }[]; value?: string; onChange?: (v: string) => void }) {
  return (
    <RTabs.Root value={value} onValueChange={onChange} defaultValue={tabs[0]?.value}>
      <RTabs.List className="mb-4 flex gap-1 overflow-x-auto scrollbar-thin border-b border-line" aria-label="Sections">
        {tabs.map((t) => (
          <RTabs.Trigger key={t.value} value={t.value} className="relative shrink-0 px-3 py-2 text-sm text-muted data-[state=active]:text-[var(--ink)] data-[state=active]:font-medium data-[state=active]:after:absolute data-[state=active]:after:inset-x-2 data-[state=active]:after:-bottom-px data-[state=active]:after:h-0.5 data-[state=active]:after:rounded-full data-[state=active]:after:bg-[var(--brand)]">
            {t.label}
          </RTabs.Trigger>
        ))}
      </RTabs.List>
      {tabs.map((t) => (
        <RTabs.Content key={t.value} value={t.value} className="focus:outline-none">{t.content}</RTabs.Content>
      ))}
    </RTabs.Root>
  );
}

/** Responsive table: a real table on wide screens, stacked cards on phones. */
export function DataTable<T>({ rows, columns, onRow, empty, rowKey }: { rows: T[]; columns: { key: string; header: string; cell: (r: T) => ReactNode; className?: string; mobileHidden?: boolean }[]; onRow?: (r: T) => void; empty?: ReactNode; rowKey: (r: T) => string | number }) {
  if (!rows.length) return <>{empty ?? <Empty title="Nothing here yet" />}</>;
  return (
    <>
      <div className="hidden md:block overflow-x-auto scrollbar-thin">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[12px] text-muted border-b border-line">
              {columns.map((c) => <th key={c.key} scope="col" className={cx("py-2 pr-4 font-medium", c.className)}>{c.header}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} onKeyDown={onRow ? (e) => e.key === "Enter" && onRow(r) : undefined} tabIndex={onRow ? 0 : undefined}
                className={cx("border-b border-line last:border-0", onRow && "cursor-pointer hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)]")}>
                {columns.map((c) => <td key={c.key} className={cx("py-2.5 pr-4 align-top", c.className)}>{c.cell(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="md:hidden space-y-2">
        {rows.map((r) => (
          <li key={rowKey(r)}>
            <button type="button" disabled={!onRow} onClick={onRow ? () => onRow(r) : undefined} className="w-full text-left rounded-xl border border-line p-3 bg-[var(--surface-2)] disabled:opacity-100">
              {columns.filter((c) => !c.mobileHidden).map((c, i) => (
                <div key={c.key} className={cx("flex justify-between gap-3 text-sm", i > 0 && "mt-1")}>
                  {i > 0 && <span className="text-muted text-[12px] shrink-0">{c.header}</span>}
                  <span className={cx("min-w-0", i === 0 ? "font-medium" : "text-right")}>{c.cell(r)}</span>
                </div>
              ))}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

type Toast = { id: number; title: string; tone: "good" | "bad" | "info" };
const ToastCtx = createContext<(title: string, tone?: Toast["tone"]) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((title: string, tone: Toast["tone"] = "good") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, title, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed z-[60] bottom-20 md:bottom-6 right-4 left-4 md:left-auto flex flex-col gap-2 items-end pointer-events-none" aria-live="polite">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div key={t.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
              className="pointer-events-auto surface px-4 py-3 text-sm flex items-center gap-2 max-w-sm">
              {t.tone === "good" ? <CheckCircle2 size={16} className="text-navy-500" /> : t.tone === "bad" ? <XCircle size={16} className="text-clay" /> : <Info size={16} className="text-river" />}
              {t.title}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function Meter({ value, max = 100, label, tone }: { value: number; max?: number; label: string; tone?: "good" | "warn" | "bad" }) {
  const pctv = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div>
      <div className="flex justify-between text-[12px] mb-1"><span className="text-muted">{label}</span><span className="tnum font-medium">{Math.round(pctv)}%</span></div>
      <div className="h-2 rounded-full bg-[var(--line)] overflow-hidden" role="meter" aria-valuenow={Math.round(pctv)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <motion.div className={cx("h-full rounded-full", tone === "bad" ? "bg-clay" : tone === "warn" ? "bg-amberleaf" : "bg-navy-500")} initial={{ width: 0 }} animate={{ width: `${pctv}%` }} transition={{ duration: 0.6 }} />
      </div>
    </div>
  );
}

export function Kpi({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{children}</div>;
}

export const Section = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx("space-y-4", className)}>{children}</div>;
