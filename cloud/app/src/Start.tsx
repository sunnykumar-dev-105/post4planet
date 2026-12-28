// Start screen: choose the fictional demo (browser only) or sign in to a cloud
// workspace. Cloud sign-in appears only when this build was configured with a
// Supabase URL and publishable key.
import { useState } from 'react';
import { Cloud, MonitorSmartphone } from 'lucide-react';
import { cloudConfigured, supabase } from './data/cloud/supabaseBackend';
import { explain } from './data/backend';
import { Field } from './ui/ui';

export function Start({ onDemo, notice }: { onDemo: () => void; notice?: string }) {
  const cloud = cloudConfigured();
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <a href="/" className="text-sm text-muted underline">← Project website</a>
      <h1 className="mt-4 text-3xl font-bold md:text-4xl">Post4Planet</h1>
      <p className="mt-2 max-w-2xl text-muted">A network console for postal sustainability: service continuity at rural offices, evidence-backed reporting, fleet and fuel, fair benchmarking and investment that keeps every service floor. Research software (v0.3 preview), not an India Post or government system.</p>
      {notice && <p className="mt-4 rounded-md bg-amber-soft p-3 text-sm text-amber" role="alert">{notice}</p>}
      <div className="mt-8 grid gap-4 md:grid-cols-2">
        <section className="card flex flex-col p-5">
          <MonitorSmartphone className="size-6 text-copper" aria-hidden />
          <h2 className="mt-2 text-xl font-semibold">Explore the demo network</h2>
          <p className="mt-1 flex-1 text-sm text-muted">Northfield Circle is fictional: 4 divisions and 29 offices. Act as nine people with different jurisdictions (network administrator, circle head, division manager, rural postmaster, field staff, fleet, finance, verifier, analyst). Everything stays in this browser and works offline; nothing is sent to a server.</p>
          <button className="btn btn-primary mt-4" onClick={onDemo}>Open the demo</button>
        </section>
        <section className="card flex flex-col p-5">
          <Cloud className="size-6 text-navy" aria-hidden />
          <h2 className="mt-2 text-xl font-semibold">Sign in to a workspace</h2>
          {cloud ? <SignIn /> : <p className="mt-1 text-sm text-muted">This copy of the app is not connected to a cloud workspace. An administrator can connect it to their own free Supabase project; see DEPLOYMENT.md in the repository.</p>}
        </section>
      </div>
    </div>
  );
}

function SignIn() {
  const [mode, setMode] = useState<'password' | 'link' | 'signup'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const redirect = `${location.origin}${import.meta.env.BASE_URL}${location.search}`;
  const go = async () => {
    setBusy(true); setMsg(null);
    try {
      const sb = supabase().auth;
      if (mode === 'password') { const { error } = await sb.signInWithPassword({ email, password }); if (error) throw error; }
      else if (mode === 'signup') {
        const { data, error } = await sb.signUp({ email, password, options: { emailRedirectTo: redirect } });
        if (error) throw error;
        if (!data.session) setMsg({ kind: 'ok', text: 'Check your email to confirm your address, then sign in.' });
      } else { const { error } = await sb.signInWithOtp({ email, options: { emailRedirectTo: redirect, shouldCreateUser: false } }); if (error) throw error; setMsg({ kind: 'ok', text: 'If that address has an account, a sign-in link is on its way.' }); }
    } catch (e) { setMsg({ kind: 'error', text: explain(e) }); } finally { setBusy(false); }
  };
  return (
    <form className="mt-2 space-y-3" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <div className="flex gap-1 text-xs" role="group" aria-label="Sign-in method">
        {(['password', 'link', 'signup'] as const).map((m) => <button type="button" key={m} aria-pressed={mode === m} className={`btn btn-sm ${mode === m ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setMode(m)}>{m === 'password' ? 'Password' : m === 'link' ? 'Email link' : 'Create account'}</button>)}
      </div>
      <Field label="Email" htmlFor="si-e"><input id="si-e" type="email" autoComplete="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      {mode !== 'link' && <Field label="Password" htmlFor="si-p" hint={mode === 'signup' ? 'At least 8 characters.' : undefined}><input id="si-p" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={mode === 'signup' ? 8 : undefined} required className="input" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
      {msg && <p className={`text-sm ${msg.kind === 'error' ? 'text-bad' : 'text-ok'}`} role={msg.kind === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
      <button className="btn btn-primary w-full" disabled={busy}>{mode === 'signup' ? 'Create account' : mode === 'link' ? 'Email me a link' : 'Sign in'}</button>
      <p className="text-xs text-muted">A new account sees nothing until an administrator invites it or it creates its own organisation.</p>
      {mode !== 'password' && <EmailLimits />}
    </form>
  );
}

/** Signed in, but not yet a member of any organisation. */
export function Onboarding({ email, invite, onDone }: { email: string; invite: string | null; onDone: () => void }) {
  const [name, setName] = useState('');
  const [org, setOrg] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const call = async (fn: () => Promise<{ error: unknown }>) => {
    setBusy(true); setMsg(null);
    const { error } = await fn();
    setBusy(false);
    if (error) setMsg(explain(error)); else onDone();
  };
  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <h1 className="text-3xl font-bold">Welcome</h1>
      <p className="mt-1 text-sm text-muted">Signed in as {email}. You are not a member of any organisation yet.</p>
      <Field label="Your name, as colleagues will see it" htmlFor="ob-n"><input id="ob-n" className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {invite ? (
        <section className="card mt-4 p-4">
          <h2 className="font-semibold">Accept your invitation</h2>
          <p className="text-sm text-muted">The invitation must have been sent to {email}.</p>
          <button className="btn btn-primary mt-3" disabled={busy} onClick={() => call(async () => supabase().rpc('accept_invitation', { p_token: invite, p_display_name: name }))}>Join the organisation</button>
        </section>
      ) : <p className="mt-4 text-sm">If you were invited, open the invitation link from the same browser.</p>}
      <section className="card mt-4 p-4">
        <h2 className="font-semibold">Or start a new organisation</h2>
        <p className="text-sm text-muted">You become its administrator and can invite others. Use fictional or your own data only.</p>
        <Field label="Organisation name" htmlFor="ob-o"><input id="ob-o" className="input" value={org} onChange={(e) => setOrg(e.target.value)} /></Field>
        <button className="btn btn-ghost mt-3" disabled={busy || org.trim().length < 3} onClick={() => call(async () => supabase().rpc('create_organization', { p_name: org.trim(), p_kind: 'postal_network', p_display_name: name }))}>Create organisation</button>
      </section>
      {msg && <p className="mt-3 text-sm text-bad" role="alert">{msg}</p>}
      <button className="btn btn-ghost btn-sm mt-6" onClick={async () => { await supabase().auth.signOut(); location.assign(import.meta.env.BASE_URL); }}>Sign out</button>
    </div>
  );
}

/** Honest note on email delivery: Supabase's built-in mailer is for testing, not for public signup. */
function EmailLimits() {
  return (
    <details className="rounded-lg bg-paper-2 p-3 text-xs text-muted">
      <summary className="cursor-pointer font-semibold text-ink">Email not arriving?</summary>
      <p className="mt-2">New accounts must confirm their email address, and sign-in links arrive by email. This free workspace still uses Supabase's built-in mailer, which only delivers to the project team's own addresses and sends just a few messages an hour. Until the administrator connects a mail service, ask them to create your account for you (it then needs no confirmation email) and to send you an invitation link.</p>
      <p className="mt-2">You don't need an account for the demo: <a className="underline" href={import.meta.env.BASE_URL}>open the fictional postal network demo</a>.</p>
    </details>
  );
}
