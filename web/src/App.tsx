import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { LoadingBlock } from "./components/ui";
import { useAuth } from "./lib/auth";
import { Login, Register, AcceptInvite } from "./pages/Auth";

const CommandCentre = lazy(() => import("./pages/CommandCentre"));
const Network = lazy(() => import("./pages/Network"));
const Branches = lazy(() => import("./pages/Branches"));
const Brsr = lazy(() => import("./pages/Brsr"));
const Fleet = lazy(() => import("./pages/Fleet"));
const Resilience = lazy(() => import("./pages/Resilience"));
const Evidence = lazy(() => import("./pages/Evidence"));
const Assets = lazy(() => import("./pages/Assets"));
const Environment = lazy(() => import("./pages/Environment"));
const Social = lazy(() => import("./pages/Social"));
const Governance = lazy(() => import("./pages/Governance"));
const Finance = lazy(() => import("./pages/Finance"));
const Care = lazy(() => import("./pages/Care"));
const Services = lazy(() => import("./pages/Services"));
const Decisions = lazy(() => import("./pages/Decisions"));
const Projects = lazy(() => import("./pages/Projects"));
const Impact = lazy(() => import("./pages/Impact"));
const Research = lazy(() => import("./pages/Research"));
const Reports = lazy(() => import("./pages/Reports"));
const Admin = lazy(() => import("./pages/Admin"));
const Account = lazy(() => import("./pages/Account"));

function Protected({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="p-8 max-w-3xl mx-auto"><LoadingBlock rows={4} /></div>;
  if (!me) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (!me.memberships.length) return <Navigate to="/register?step=org" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route element={<Protected><AppShell /></Protected>}>
        {[
          ["/", CommandCentre], ["/network", Network], ["/branches", Branches], ["/brsr", Brsr], ["/fleet", Fleet], ["/resilience", Resilience], ["/evidence/*", Evidence], ["/assets", Assets], ["/environment", Environment],
          ["/social", Social], ["/governance/*", Governance], ["/finance", Finance], ["/care/*", Care], ["/services", Services],
          ["/decisions/*", Decisions], ["/projects/*", Projects], ["/tasks/:id", Projects], ["/impact", Impact], ["/research", Research],
          ["/reports", Reports], ["/admin", Admin], ["/account", Account],
        ].map(([path, C]: any) => (
          <Route key={path} path={path} element={<Suspense fallback={<LoadingBlock rows={5} />}><C /></Suspense>} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
