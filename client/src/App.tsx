import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './api/client';
import { Layout } from './components/Layout';
import { AdminPage } from './pages/AdminPage';
import { BatchPage } from './pages/BatchPage';
import { ComparePage } from './pages/ComparePage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { ReportPage } from './pages/ReportPage';
import { RulesPage } from './pages/RulesPage';
import type { User } from './types';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setUser(null);
  };

  if (checkingAuth) {
    return (
      <main style={{ padding: 32, textAlign: 'center' }} role="status">
        Loading AccessLens...
      </main>
    );
  }

  if (!user) {
    return <LoginPage onLogin={setUser} />;
  }

  return (
    <BrowserRouter>
      <Layout user={user} onLogout={handleLogout}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/history" element={<HistoryPage user={user} />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/batches/:batchId" element={<BatchPage />} />
          <Route path="/scans/:id" element={<ReportPage />} />
          <Route
            path="/rules"
            element={
              user.role === 'administrator' ? <RulesPage /> : <Navigate to="/" replace />
            }
          />
          <Route
            path="/admin"
            element={
              user.role === 'administrator' ? <AdminPage /> : <Navigate to="/" replace />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}

export default App;
