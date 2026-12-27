import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api/client';
import { useAuth } from './context/AuthContext';
import Login from './pages/Login';
import Register from './pages/Register';
import Chat from './pages/Chat';
import ResumeJd from './pages/ResumeJd';

/** Gate for signed-in pages: wait for session restore, then redirect. */
function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" aria-label="Loading" />
        <p>Loading Sarthi…</p>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}

/**
 * Shell for signed-in pages: demo-mode banner (from GET /health) on top,
 * privacy note in the footer. The page itself fills the middle and owns
 * its own scrolling.
 */
function AppShell() {
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .health()
      .then((health) => {
        if (!cancelled) setDemoMode(health.demoMode);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="app-shell">
      {demoMode && (
        <div className="demo-banner" role="status">
          Demo mode: no AI provider keys are configured on the server, so replies come from a
          built-in demo model. Add a free Gemini, Groq or OpenRouter key on the server for real
          answers.
        </div>
      )}
      <div className="app-shell-body">
        <Outlet />
      </div>
      <footer className="app-footer">
        Privacy note: free-tier AI providers may use prompts to improve their models — please
        don't paste sensitive personal data (passwords, Aadhaar/PAN numbers, bank details).
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route
        element={
          <ProtectedRoute>
            <AppShell />
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<Chat />} />
        <Route path="/resume-jd" element={<ResumeJd />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
