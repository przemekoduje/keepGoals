import { useEffect } from "react";
import { BrowserRouter as Router, Routes, Route, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { UserProfilesProvider } from "./contexts/UserProfilesContext";
import { Login } from "./pages/Login";
import { Landing } from "./pages/Landing";
import { Dashboard } from "./pages/Dashboard";
import { Goals } from "./pages/Goals";
import { Projects } from "./pages/Projects";
import { ProjectDetail } from "./pages/ProjectDetail";
import { Trash } from "./pages/Trash";
import { Settings } from "./pages/Settings";
import { Delegated } from "./pages/Delegated";
import { Admin } from "./pages/Admin";
import { SharedNoteView } from "./pages/SharedNoteView";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { MainLayout } from "./layouts/MainLayout";
import { CookieNotice } from "./components/CookieNotice";
import { trackPageView } from "./utils/analytics";

function RouteAnalyticsTracker() {
  const location = useLocation();
  useEffect(() => {
    trackPageView(`/keepgoals${location.pathname}${location.search}`, document.title);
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
          <CookieNotice />
        </Router>
      </UserProfilesProvider>
    </AuthProvider>
  );
}

export default App;
