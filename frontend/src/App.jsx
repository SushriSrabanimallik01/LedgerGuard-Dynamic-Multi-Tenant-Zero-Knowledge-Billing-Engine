import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { AuthProvider } from './context/AuthContext';
import { useAuth } from './context/useAuth';
import Sidebar from './components/Sidebar';
import Topbar from './components/Topbar';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import Register from './pages/Register';

function ProtectedWorkspace() {
  const { user, loading, logout } = useAuth();
  const [activePage, setActivePage] = useState('Overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);

  if (loading) {
    return (
      <main className="auth-page">
        <p>Verifying session...</p>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const handleNewInvoice = () => {
    setActivePage('Overview');
    setShowInvoiceModal(true);
  };

  return (
    <div className="app-shell">
      {sidebarOpen && <div className="mobile-overlay" onClick={() => setSidebarOpen(false)} />}

      <div className={`sidebar-container ${sidebarOpen ? 'mobile-open' : ''}`}>
        <Sidebar
          activePage={activePage}
          setActivePage={(page) => {
            setActivePage(page);
            setSidebarOpen(false);
          }}
          user={user}
          onSignOut={logout}
        />
      </div>

      <div className="main-area">
        <div className="mobile-header">
          <button
            className="icon-button"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            aria-label="Toggle navigation"
            type="button"
          >
            {sidebarOpen ? <X /> : <Menu />}
          </button>
          <strong>LedgerGuard</strong>
        </div>

        <Topbar activePage={activePage} onNewInvoice={handleNewInvoice} />

        {activePage === 'Overview' ? (
          <Dashboard
            showInvoiceModal={showInvoiceModal}
            setShowInvoiceModal={setShowInvoiceModal}
          />
        ) : (
          <main className="dashboard-content">
            <div className="page-heading">
              <div>
                <p className="eyebrow">WORKSPACE</p>
                <h1>{activePage}</h1>
                <p className="page-description">
                  Connected tenant: {user.organizationId} ({user.role})
                </p>
              </div>
            </div>
            <div className="panel coming-soon">
              <h3>{activePage} module</h3>
              <p>Use Overview to inspect live ledger entries, analytics, and process payments.</p>
            </div>
          </main>
        )}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/*" element={<ProtectedWorkspace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
