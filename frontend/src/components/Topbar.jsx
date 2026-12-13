import { Search, Bell, ChevronDown, CalendarDays, Plus } from 'lucide-react';

export default function Topbar({ activePage = 'Overview', onNewInvoice }) {
  return (
    <header className="topbar">
      <div className="breadcrumb">
        <span>Workspace</span>
        <span className="breadcrumb-divider">/</span>
        <strong>{activePage}</strong>
      </div>

      <div className="topbar-actions">
        <div className="search-box">
          <Search size={17} />
          <input placeholder="Search anything..." />
          <kbd>⌘ K</kbd>
        </div>

        <button className="icon-button notification-button" type="button">
          <Bell size={19} />
          <span className="notification-dot" />
        </button>

        <div className="topbar-divider" />

        <button className="date-button" type="button">
          <CalendarDays size={17} />
          <span>Dec 2026</span>
          <ChevronDown size={15} />
        </button>

        <button className="primary-button" onClick={onNewInvoice} type="button">
          <Plus size={18} />
          <span>New Payment</span>
        </button>
      </div>
    </header>
  );
}
