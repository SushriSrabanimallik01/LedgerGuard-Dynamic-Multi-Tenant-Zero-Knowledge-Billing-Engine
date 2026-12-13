import {
  LayoutDashboard,
  ReceiptText,
  ArrowLeftRight,
  ChartNoAxesCombined,
  Users,
  Settings,
  ShieldCheck,
  CircleHelp,
  LogOut,
  ChevronLeft,
  Building2
} from 'lucide-react';

const menuItems = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'Invoices', icon: ReceiptText },
  { label: 'Transactions', icon: ArrowLeftRight },
  { label: 'Analytics', icon: ChartNoAxesCombined }
];

const managementItems = [
  { label: 'Team Members', icon: Users },
  { label: 'Audit Logs', icon: ShieldCheck },
  { label: 'Settings', icon: Settings }
];

export default function Sidebar({ activePage, setActivePage, user, onSignOut }) {
  const initials = (user?.email || 'AD').slice(0, 2).toUpperCase();

  const renderItems = (items) =>
    items.map(({ label, icon: Icon }) => (
      <button
        key={label}
        onClick={() => setActivePage(label)}
        className={`nav-item ${activePage === label ? 'active' : ''}`}
      >
        <Icon size={19} strokeWidth={1.8} />
        <span>{label}</span>
      </button>
    ));

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-icon">
          <ShieldCheck size={23} />
        </div>
        <div>
          <h2>LedgerGuard</h2>
          <span>FINANCIAL PLATFORM</span>
        </div>
      </div>

      <div className="organization">
        <div className="organization-icon">
          <Building2 size={19} />
        </div>
        <div className="organization-info">
          <strong>{user?.organizationId || 'Acme Corporation'}</strong>
          <span>Zero-Knowledge Tenant</span>
        </div>
      </div>

      <div className="nav-section">
        <p className="nav-heading">WORKSPACE</p>
        {renderItems(menuItems)}
      </div>

      <div className="nav-section">
        <p className="nav-heading">MANAGEMENT</p>
        {renderItems(managementItems)}
      </div>

      <div className="sidebar-bottom">
        <button className="nav-item" type="button">
          <CircleHelp size={19} />
          <span>Help & Support</span>
        </button>

        <button className="nav-item" onClick={onSignOut} type="button">
          <LogOut size={19} />
          <span>Sign Out</span>
        </button>

        <div className="sidebar-footer">
          <div className="avatar">{initials}</div>
          <div className="profile-info">
            <strong>{user?.email || 'Admin User'}</strong>
            <span>{user?.role || 'org_admin'}</span>
          </div>
          <ChevronLeft size={17} />
        </div>
      </div>
    </aside>
  );
}
