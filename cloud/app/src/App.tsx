import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import type { Backend } from './data/backend';
import { explain } from './data/backend';
import { DataProvider } from './data/context';
import { LocalBackend } from './data/local/localBackend';
import { SupabaseBackend, cloudConfigured, supabase } from './data/cloud/supabaseBackend';
import { Shell } from './ui/Shell';
import { ErrorState, Loading } from './ui/ui';
import { Onboarding, Start } from './Start';
import Network from './pages/Network';
import Field from './pages/Field';

const Office = lazy(() => import('./pages/Office'));
const Continuity = lazy(() => import('./pages/Continuity'));
const Reporting = lazy(() => import('./pages/Reporting'));
const Evidence = lazy(() => import('./pages/Evidence'));
const Fleet = lazy(() => import('./pages/Fleet'));
const Benchmark = lazy(() => import('./pages/Benchmark'));
const Invest = lazy(() => import('./pages/Invest'));
const Approvals = lazy(() => import('./pages/Approvals'));
const Projects = lazy(() => import('./pages/Projects'));
const Verify = lazy(() => import('./pages/Verify'));
const Lab = lazy(() => import('./pages/Lab'));
const Workspace = lazy(() => import('./pages/Workspace'));

const MODE_KEY = 'post4planet-mode';
type State =
  | { kind: 'loading' }
  | { kind: 'start'; notice?: string }
  | { kind: 'onboarding'; email: string }
  | { kind: 'ready'; backend: Backend }
  | { kind: 'error'; message: string };

const params = new URLSearchParams(location.search);
if (params.has('invite')) sessionStorage.setItem('post4planet-invite', params.get('invite')!);
// The fictional demo is the default entry. ?signin (or the older ?start, or an invitation) opens the
// sign-in screen instead and forgets an earlier demo choice, so a confirmation link lands in the workspace.
const wantsSignIn = ['signin', 'start', 'invite'].some((k) => params.has(k));
if (wantsSignIn) localStorage.removeItem(MODE_KEY);

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const openCloud = useCallback(async (session: Session) => {
    try {
      const b = await SupabaseBackend.open(session);
      if (!b.identity()) { setState({ kind: 'onboarding', email: session.user.email ?? '' }); return; }
      sessionStorage.removeItem('post4planet-invite');
      localStorage.setItem(MODE_KEY, 'cloud');
      setState({ kind: 'ready', backend: b });
    } catch (e) { setState({ kind: 'error', message: explain(e) }); }
  }, []);

  const openDemo = useCallback(async () => {
    try {
      const b = await LocalBackend.open();
      localStorage.setItem(MODE_KEY, 'demo');
      setState({ kind: 'ready', backend: b });
    } catch (e) { setState({ kind: 'error', message: `The demo needs browser storage (IndexedDB), which is unavailable here: ${explain(e)}` }); }
  }, []);

  useEffect(() => {
    let unsub = () => {};
    (async () => {
      if (cloudConfigured()) {
        const sb = supabase();
        const { data } = await sb.auth.getSession();
        const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_IN' && session) openCloud(session);
          if (event === 'SIGNED_OUT') setState({ kind: 'start' });
        });
        unsub = () => sub.subscription.unsubscribe();
        if (data.session && localStorage.getItem(MODE_KEY) !== 'demo') return openCloud(data.session);
      }
      if (!wantsSignIn) return openDemo();
      setState({ kind: 'start', notice: sessionStorage.getItem('post4planet-invite') ? 'You have an invitation. Sign in (or create an account) with the email address it was sent to.' : undefined });
    })();
    return () => unsub();
  }, [openCloud, openDemo]);

  if (state.kind === 'loading') return <Loading label="Opening Post4Planet…" />;
  if (state.kind === 'error') return <div className="mx-auto max-w-xl p-6"><ErrorState message={state.message} onRetry={() => location.reload()} /></div>;
  if (state.kind === 'start') return <Start onDemo={openDemo} notice={state.notice} />;
  if (state.kind === 'onboarding') {
    return <Onboarding email={state.email} invite={sessionStorage.getItem('post4planet-invite')} onDone={async () => {
      const { data } = await supabase().auth.getSession();
      if (data.session) openCloud(data.session);
    }} />;
  }
  return (
    <DataProvider backend={state.backend}>
      <BrowserRouter basename="/app">
        <Shell>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<Network />} />
              <Route path="/office/:id" element={<Office />} />
              <Route path="/field" element={<Field />} />
              <Route path="/continuity" element={<Continuity />} />
              <Route path="/reporting" element={<Reporting />} />
              <Route path="/evidence" element={<Evidence />} />
              <Route path="/fleet" element={<Fleet />} />
              <Route path="/benchmark" element={<Benchmark />} />
              <Route path="/invest" element={<Invest />} />
              <Route path="/approvals" element={<Approvals />} />
              <Route path="/projects" element={<Projects />} />
              <Route path="/verify" element={<Verify />} />
              <Route path="/lab" element={<Lab />} />
              <Route path="/workspace" element={<Workspace />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </Shell>
      </BrowserRouter>
    </DataProvider>
  );
}

function NotFound(): ReactNode {
  return <div className="py-10 text-center"><h1 className="text-2xl font-semibold">Page not found</h1><p className="mt-2 text-sm text-muted">That address is not part of the app.</p><Navigate to="/" replace /></div>;
}
