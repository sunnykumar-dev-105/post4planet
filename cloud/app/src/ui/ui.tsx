import { useEffect, useRef, type ReactNode } from 'react';
import clsx from 'clsx';
import { AlertTriangle, Inbox, Loader2, Lock } from 'lucide-react';

export const inr = (v: number | null | undefined, opts: { compact?: boolean } = {}) => {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (opts.compact && Math.abs(v) >= 100000) return `₹${(v / 100000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} lakh`;
  return `₹${Math.round(v).toLocaleString('en-IN')}`;
};
export const num = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? '—' : v.toLocaleString('en-IN', { maximumFractionDigits: digits }));
export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const dateOnly = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function PageHeader({ title, kicker, children, actions }: { title: string; kicker?: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {kicker && <div className="text-xs font-bold uppercase tracking-[.12em] text-copper">{kicker}</div>}
        <h1 className="text-2xl md:text-3xl font-semibold leading-tight">{title}</h1>
        {children && <p className="mt-1 max-w-3xl text-sm text-muted">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

const TONES = {
  neutral: 'bg-paper-2 text-ink', ok: 'bg-ok-soft text-ok', warn: 'bg-amber-soft text-amber', bad: 'bg-bad-soft text-bad',
  info: 'bg-mist text-navy', copper: 'bg-copper-soft text-copper',
} as const;
export type Tone = keyof typeof TONES;
export function Chip({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span className={clsx('chip', TONES[tone])} title={title}>{children}</span>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="flex items-center gap-2 p-6 text-sm text-muted" role="status"><Loader2 className="size-4 animate-spin" aria-hidden />{label}</div>;
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card flex items-start gap-3 border-bad/40 p-4 text-sm" role="alert">
      <AlertTriangle className="mt-0.5 size-5 shrink-0 text-bad" aria-hidden />
      <div className="flex-1"><div className="font-semibold text-bad">Could not load this</div><div className="text-muted">{message}</div></div>
      {onRetry && <button className="btn btn-ghost btn-sm" onClick={onRetry}>Try again</button>}
    </div>
  );
}
export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[14px] border border-dashed border-line p-8 text-center">
      <div className="text-muted">{icon ?? <Inbox className="size-6" aria-hidden />}</div>
      <div className="font-semibold">{title}</div>
      {children && <div className="max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}
/** Whole-page permission state: carries the page's h1 so the page keeps a heading. */
export function Denied({ what }: { what: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[14px] border border-dashed border-line p-8 text-center">
      <Lock className="size-6 text-muted" aria-hidden />
      <h1 className="text-lg font-semibold">Not available for your role</h1>
      <p className="max-w-md text-sm text-muted">{what} The server refuses these actions for your role too; hiding them here is a convenience, not the protection.</p>
    </div>
  );
}

export function Section({ title, children, aside, className }: { title?: string; children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <section className={clsx('card p-4 md:p-5', className)}>
      {(title || aside) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{title && <h2 className="text-lg font-semibold">{title}</h2>}{aside}</div>}
      {children}
    </section>
  );
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return <div><label className="label" htmlFor={htmlFor}>{label}</label>{children}{hint && <div className="hint">{hint}</div>}</div>;
}

/** Native <dialog> sheet: focus trap, Escape to close, backdrop click to close. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-labelledby="sheet-title">
      {open && (
        <div className="p-5">
          <div className="mb-3 flex items-start justify-between gap-3">
            <h2 id="sheet-title" className="text-xl font-semibold">{title}</h2>
            <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">Close</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className={clsx('mt-1 text-2xl font-semibold num', tone === 'bad' && 'text-bad', tone === 'ok' && 'text-ok', tone === 'warn' && 'text-amber')}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** Labels for the kind of number shown, matching the project website. */
export function Basis({ kind }: { kind: 'fictional' | 'modelled' | 'measured' | 'verified' | 'projection' }) {
  const map = { fictional: ['copper', 'fictional'], modelled: ['info', 'modelled'], measured: ['neutral', 'measured'], verified: ['ok', 'verified'], projection: ['warn', 'projection'] } as const;
  const [tone, text] = map[kind];
  return <Chip tone={tone}>{text}</Chip>;
}
