import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { BadgeCheck, HardHat, Landmark, Leaf, ShieldCheck, Wrench } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useAuth, type Me } from "../lib/auth";
import { Button, Field, Input, Select, cx } from "../components/ui";

function Shell({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="min-h-full grid lg:grid-cols-[1.05fr_1fr]">
      <div className="hidden lg:flex relative overflow-hidden bg-navy-900 text-navy-50 p-12 flex-col justify-between">
        <svg className="absolute inset-0 h-full w-full opacity-[0.16]" viewBox="0 0 600 800" preserveAspectRatio="none" aria-hidden>
          {Array.from({ length: 14 }).map((_, i) => (
            <path key={i} d={`M -20 ${60 + i * 55} C 160 ${20 + i * 55}, 380 ${120 + i * 55}, 640 ${50 + i * 55}`} stroke="#c0d6b8" strokeWidth="1.2" fill="none" />
          ))}
        </svg>
        <div className="relative flex items-center gap-3">
          <img src="/icon.svg" className="h-10 w-10" alt="" />
          <div className="font-display text-xl">Post4<span className="text-copper-light">Planet</span></div>
        </div>
        <div className="relative max-w-md">
          <h1 className="font-display text-[40px] leading-[1.1]">Greener operations without losing a single essential service.</h1>
          <p className="mt-4 text-navy-200 text-[15px] leading-relaxed">
            Collect office evidence, compare branches fairly, plan within real budgets and staff time, protect rural access and service hours, then verify what changed.
          </p>
          {aside}
        </div>
        <p className="relative text-[12px] text-navy-300">Independent research software extending the SIH 2024 (SIH1754) team project. Not an India Post product; BRSR-adapted, not a certified compliance system.</p>
      </div>
      <div className="flex items-center justify-center p-5 sm:p-10">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md">{children}</motion.div>
      </div>
    </div>
  );
}

const DEMO_ROLES = [
  { role: "central_admin", label: "Central administration", icon: Landmark },
  { role: "circle_admin", label: "Circle administrator", icon: Landmark },
  { role: "divisional_officer", label: "Divisional officer", icon: HardHat },
  { role: "office_manager", label: "Office manager", icon: BadgeCheck },
  { role: "field_staff", label: "Field staff", icon: Wrench },
  { role: "sustainability_officer", label: "Sustainability officer", icon: Leaf },
  { role: "finance", label: "Finance", icon: BadgeCheck },
  { role: "auditor", label: "Auditor", icon: ShieldCheck },
];

export function Login() {
  const { setMe, me } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as any;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    api<any>("/auth/csrf/").then((d) => setDemo(!!d.demo)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (me) nav(loc.state?.from ?? "/", { replace: true });
  }, [me, nav, loc.state]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("login");
    setErr("");
    try {
      setMe(await api<Me>("/auth/login/", { body: { email, password } }));
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const demoLogin = async (role: string) => {
    setBusy(role);
    setErr("");
    try {
      setMe(await api<Me>("/auth/demo/", { body: { role } }));
    } catch (e2) {
      setErr((e2 as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Shell>
      <h2 className="text-2xl font-semibold">Sign in</h2>
      <p className="text-sm text-muted mt-1">Use your organisation account.</p>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <Field label="Email" id="email"><Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password" id="password"><Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {err && <p role="alert" className="text-sm text-clay">{err}</p>}
        <Button variant="primary" className="w-full" loading={busy === "login"}>Sign in</Button>
      </form>
      <p className="mt-4 text-sm text-muted">New network? <Link className="text-navy-700 dark:text-navy-300 font-medium underline-offset-2 hover:underline" to="/register">Set up a workspace</Link></p>
      {demo && (
        <div className="mt-8 rounded-2xl border border-line bg-[var(--surface-2)] p-4">
          <div className="text-sm font-semibold">Explore the sample network</div>
          <p className="text-[12.5px] text-muted mt-0.5 mb-3">A fictional postal network with synthetic data. Pick a role to see what that person sees.</p>
          <div className="grid grid-cols-2 gap-2">
            {DEMO_ROLES.map((r) => (
              <button key={r.role} onClick={() => demoLogin(r.role)} disabled={!!busy}
                className={cx("flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-left text-[13px] hover:border-navy-400 transition-colors", busy === r.role && "opacity-60")}>
                <r.icon size={15} className="text-navy-600 dark:text-navy-300" /> {r.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </Shell>
  );
}

export function Register() {
  const { setMe, me } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ display_name: "", email: "", password: "", org: "", kind: "postal_network", state: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      if (me) {
        setMe(await api<Me>("/org/", { body: { name: f.org, kind: f.kind, state: f.state } }));
      } else {
        setMe(await api<Me>("/auth/register/", { body: { email: f.email, password: f.password, display_name: f.display_name, organization: { name: f.org, kind: f.kind, state: f.state } } }));
      }
      nav("/admin?welcome=1");
    } catch (e2) {
      const err = e2 as ApiError;
      setErrors({ ...err.fieldErrors, form: err.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell aside={<ol className="mt-8 space-y-2 text-[14px] text-navy-100">{["Create the network and your central administrator account", "Add circles, divisions and offices with their profiles", "Invite colleagues, each limited to their jurisdiction", "Start with one bill, fuel log or field issue"].map((s, i) => <li key={s} className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-navy-700 text-[12px]">{i + 1}</span>{s}</li>)}</ol>}>
      <h2 className="text-2xl font-semibold">{me ? "Add another network" : "Set up your network"}</h2>
      <p className="text-sm text-muted mt-1">You become its central administrator. Its data is isolated from every other workspace.</p>
      <form onSubmit={submit} className="mt-6 space-y-4">
        {!me && (
          <>
            <Field label="Your name" id="name" error={errors.display_name}><Input id="name" required value={f.display_name} onChange={set("display_name")} /></Field>
            <Field label="Work email" id="email" error={errors.email}><Input id="email" type="email" required value={f.email} onChange={set("email")} /></Field>
            <Field label="Password" id="pw" hint="at least 10 characters" error={errors.password}><Input id="pw" type="password" required minLength={10} value={f.password} onChange={set("password")} /></Field>
          </>
        )}
        <Field label="Network or organisation name" id="org"><Input id="org" required value={f.org} onChange={set("org")} placeholder="e.g. Eastern Postal Division" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type" id="kind"><Select id="kind" value={f.kind} onChange={set("kind")}><option value="postal_network">Postal network</option><option value="circle">Postal circle</option><option value="division">Postal division</option><option value="other">Other service network</option></Select></Field>
          <Field label="State" id="state"><Input id="state" value={f.state} onChange={set("state")} /></Field>
        </div>
        {errors.form && <p role="alert" className="text-sm text-clay">{errors.form}</p>}
        <Button variant="primary" className="w-full" loading={busy}>Create workspace</Button>
      </form>
      {!me && <p className="mt-4 text-sm text-muted">Already registered? <Link to="/login" className="text-navy-700 dark:text-navy-300 font-medium">Sign in</Link></p>}
    </Shell>
  );
}

export function AcceptInvite() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { me, setMe } = useAuth();
  const nav = useNavigate();
  const [info, setInfo] = useState<any>(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ display_name: "", password: "" });
  useEffect(() => {
    api(`/auth/invitation/?token=${encodeURIComponent(token)}`).then(setInfo).catch((e) => setErr(e.message));
  }, [token]);
  const accept = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setMe(me ? await api<Me>("/auth/accept-invite/", { body: { token } }) : await api<Me>("/auth/register/", { body: { email: info.email, ...f, invitation: token } }));
      nav("/");
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };
  return (
    <Shell>
      <h2 className="text-2xl font-semibold">Join {info?.organization ?? "an institution"}</h2>
      {err && <p role="alert" className="mt-3 text-sm text-clay">{err}</p>}
      {info && (
        <form onSubmit={accept} className="mt-6 space-y-4">
          <p className="text-sm text-muted">Invited as <strong>{info.roles.join(", ").replace(/_/g, " ")}</strong> ({info.email}).</p>
          {!me && (
            <>
              <Field label="Your name" id="n"><Input id="n" required value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
              <Field label="Choose a password" id="p"><Input id="p" type="password" minLength={10} required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
            </>
          )}
          <Button variant="primary" className="w-full">Accept invitation</Button>
        </form>
      )}
    </Shell>
  );
}

export function PublicCertificate() {
  const { code } = useParams();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api(`/certificates/verify/${code}/`).then(setD).catch((e) => setErr(e.message));
  }, [code]);
  return (
    <Shell>
      <h2 className="text-2xl font-semibold">Certificate check</h2>
      {err && <p className="mt-4 text-clay">{err}</p>}
      {d && (
        <div className="mt-6 surface p-5">
          <div className={cx("text-sm font-semibold", d.valid ? "text-navy-700" : "text-clay")}>{d.valid ? "Valid certificate" : "This certificate has been revoked"}</div>
          <div className="mt-3 font-display text-xl">{d.title}</div>
          <div className="text-sm mt-1">{d.recipient} · {d.institution}</div>
          <div className="text-sm text-muted mt-1">issued {d.issued_at}</div>
        </div>
      )}
    </Shell>
  );
}
