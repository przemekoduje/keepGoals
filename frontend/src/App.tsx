import { Suspense, lazy, useEffect } from "react";
import { BrowserRouter as Router, Routes, Route, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { UserProfilesProvider } from "./contexts/UserProfilesContext";
import { Dashboard } from "./pages/Dashboard";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { MainLayout } from "./layouts/MainLayout";
import { CookieNotice } from "./components/CookieNotice";
import { PwaInstallBanner } from "./components/PwaInstallBanner";
import { ReminderToastHost } from "./components/ReminderToastHost";
import { trackPageView } from "./utils/analytics";
import {
  installMobileViewportGuard,
  resetViewportZoomIfAutomatic,
} from "./utils/mobileViewportGuard";

const Login = lazy(() => import("./pages/Login").then((m) => ({ default: m.Login })));
const Landing = lazy(() => import("./pages/Landing").then((m) => ({ default: m.Landing })));
const Goals = lazy(() => import("./pages/Goals").then((m) => ({ default: m.Goals })));
const Projects = lazy(() => import("./pages/Projects").then((m) => ({ default: m.Projects })));
const ProjectDetail = lazy(() =>
  import("./pages/ProjectDetail").then((m) => ({ default: m.ProjectDetail }))
);
const Trash = lazy(() => import("./pages/Trash").then((m) => ({ default: m.Trash })));
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
const Delegated = lazy(() => import("./pages/Delegated").then((m) => ({ default: m.Delegated })));
const Admin = lazy(() => import("./pages/Admin").then((m) => ({ default: m.Admin })));
const SharedNoteView = lazy(() =>
  import("./pages/SharedNoteView").then((m) => ({ default: m.SharedNoteView }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center font-sans">
      <div className="animate-spin rounded-full h-8 w-8 border-2 border-slate-300 border-t-slate-800 dark:border-slate-700 dark:border-t-slate-300" />
    </div>
  );
}

function RouteAnalyticsTracker() {
  const location = useLocation();
  useEffect(() => {
    return installMobileViewportGuard();
  }, []);
  useEffect(() => {
    trackPageView(`/keepgoals${location.pathname}${location.search}`, document.title);
    resetViewportZoomIfAutomatic();
  }, [location.pathname, location.search]);
  return null;
}

function HomeEntry() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] dark:bg-slate-900 flex items-center justify-center font-sans">
        <div className="flex flex-col items-center space-y-4">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-slate-300 border-t-slate-800 dark:border-slate-700 dark:border-t-slate-300"></div>
          <p className="text-sm font-semibold text-slate-500 dark:text-slate-400 animate-pulse">
            Ładowanie KeepGoals...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Landing />;
  }

  return <MainLayout />;
}

function App() {
  const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || undefined;

  return (
    <AuthProvider>
      <UserProfilesProvider>
        <Router basename={basename}>
          <RouteAnalyticsTracker />
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/welcome" element={<Landing />} />
              <Route path="/" element={<HomeEntry />}>
                <Route index element={<Dashboard />} />
              </Route>
              <Route
                element={
                  <ProtectedRoute>
                    <MainLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/projects" element={<Projects />} />
                <Route path="/projects/:id" element={<ProjectDetail />} />
                <Route path="/goals" element={<Goals />} />
                <Route path="/trash" element={<Trash />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/delegated" element={<Delegated />} />
                <Route path="/admin" element={<Admin />} />
              </Route>
              <Route path="/shared/:shareToken" element={<SharedNoteView />} />
            </Routes>
          </Suspense>
          <CookieNotice />
          <PwaInstallBanner />
          <ReminderToastHost />
        </Router>
      </UserProfilesProvider>
    </AuthProvider>
  );
}

export default App;
