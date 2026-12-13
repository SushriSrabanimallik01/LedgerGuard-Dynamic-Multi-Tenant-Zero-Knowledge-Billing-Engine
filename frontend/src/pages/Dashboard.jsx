import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  ArrowDownRight,
  Plus,
  FileText,
  CreditCard,
  X
} from 'lucide-react';
import {
  dashboardStats,
  invoiceSummary,
  transactions as fallbackTransactions
} from '../data/dashboardData';
import StatCard from '../components/StatCard';
import RevenueChart from '../components/RevenueChart';
import TransactionsTable from '../components/TransactionsTable';
import api from '../services/api';
import { useAuth } from '../context/useAuth';

export default function Dashboard({ showInvoiceModal, setShowInvoiceModal }) {
  const { user } = useAuth();
  const [analytics, setAnalytics] = useState(null);
  const [ledgerRows, setLedgerRows] = useState(fallbackTransactions);
  const [amount, setAmount] = useState('250');
  const [transactionId, setTransactionId] = useState(`txn_${Date.now()}`);
  const [paymentError, setPaymentError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadTenantData = useCallback(async () => {
    if (!user?.organizationId) return;
    try {
      const [analyticsRes, ledgerRes] = await Promise.allSettled([
        api.get(`/analytics/${user.organizationId}`),
        api.get(`/ledger/${user.organizationId}`)
      ]);

      if (analyticsRes.status === 'fulfilled' && analyticsRes.value.data?.data) {
        setAnalytics(analyticsRes.value.data.data);
      }

      if (
        ledgerRes.status === 'fulfilled' &&
        Array.isArray(ledgerRes.value.data?.data) &&
        ledgerRes.value.data.data.length > 0
      ) {
        setLedgerRows(
          ledgerRes.value.data.data.map((entry) => ({
            id: entry.transactionId || entry._id,
            customer: entry.tenantId,
            email: entry.description || 'Ledger entry',
            amount: entry.amount,
            date: entry.createdAt ? new Date(entry.createdAt).toLocaleDateString() : 'Today',
            status: 'Completed',
            method: entry.type || 'CREDIT'
          }))
        );
      }
    } catch {
      // Preserve UI gracefully if backend metrics are not yet populated
    }
  }, [user?.organizationId]);

  useEffect(() => {
    loadTenantData();
  }, [loadTenantData]);

  const computedStats = analytics
    ? [
        {
          ...dashboardStats[0],
          value: `$${Number(analytics.totalSpent || 0).toLocaleString('en-US')}`,
          description: `live tenant (${analytics.tenantId})`
        },
        {
          ...dashboardStats[1],
          value: String(analytics.totalTransactions ?? 0),
          description: 'verified transactions'
        },
        dashboardStats[2],
        dashboardStats[3]
      ]
    : dashboardStats;

  const handlePaymentSubmit = async (e) => {
    e.preventDefault();
    setPaymentError('');
    setSubmitting(true);

    try {
      await api.post('/billing/payment', {
        amount: Number(amount),
        transactionId: transactionId.trim()
      });
      setShowInvoiceModal(false);
      setTransactionId(`txn_${Date.now()}`);
      await loadTenantData();
    } catch (err) {
      setPaymentError(err.response?.data?.message || 'Payment request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="dashboard-content">
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            {new Date()
              .toLocaleDateString('en-US', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric'
              })
              .toUpperCase()}
          </p>
          <h1>
            Welcome back, {user?.email || 'Admin'} <span>✦</span>
          </h1>
          <p className="page-description">
            Tenant workspace <strong>{user?.organizationId}</strong> — role{' '}
            <strong>{user?.role}</strong>.
          </p>
        </div>

        <button
          className="primary-button mobile-create"
          onClick={() => setShowInvoiceModal(true)}
          type="button"
        >
          <Plus size={18} />
          New Payment
        </button>
      </div>

      <section className="stats-grid">
        {computedStats.map((stat) => (
          <StatCard key={stat.title} stat={stat} />
        ))}
      </section>

      <section className="main-grid">
        <RevenueChart />

        <div className="panel invoice-panel">
          <div className="panel-header">
            <div>
              <h3>Invoice Status</h3>
              <p>Payment distribution</p>
            </div>
            <button className="more-button" type="button">
              •••
            </button>
          </div>

          <div className="invoice-total">
            <h2>{analytics ? analytics.totalTransactions : 1284}</h2>
            <span>{analytics ? 'Tenant Transactions' : 'Total Invoices'}</span>
          </div>

          <div className="invoice-bars">
            {invoiceSummary.map((item) => {
              const percentage = (item.value / 1284) * 100;
              return (
                <div className="invoice-bar-group" key={item.label}>
                  <div
                    className="invoice-bar"
                    style={{
                      width: `${percentage}%`,
                      background: item.color
                    }}
                  />
                </div>
              );
            })}
          </div>

          <div className="invoice-legend">
            {invoiceSummary.map((item) => (
              <div className="invoice-legend-item" key={item.label}>
                <div>
                  <i style={{ background: item.color }} />
                  {item.label}
                </div>
                <strong>{item.value}</strong>
              </div>
            ))}
          </div>

          <button
            className="view-all-button"
            onClick={() => setShowInvoiceModal(true)}
            type="button"
          >
            <Plus size={16} />
            Process Tenant Payment
          </button>
        </div>
      </section>

      <section className="bottom-grid">
        <TransactionsTable rows={ledgerRows} />

        <div className="panel activity-panel">
          <div className="panel-header">
            <div>
              <h3>Financial Activity</h3>
              <p>Latest account movements</p>
            </div>
          </div>

          <div className="activity-list">
            <div className="activity-item">
              <div className="activity-icon green">
                <ArrowDownRight size={19} />
              </div>
              <div className="activity-details">
                <strong>Payment received</strong>
                <span>{user?.organizationId || 'Acme Technologies'}</span>
                <small>Verified via JWT + Tenant Guard</small>
              </div>
              <strong className="activity-amount positive">+$12,450</strong>
            </div>

            <div className="activity-item">
              <div className="activity-icon blue">
                <FileText size={18} />
              </div>
              <div className="activity-details">
                <strong>Ledger Entry Created</strong>
                <span>Double-entry ACID record</span>
                <small>Redis Idempotency Guard</small>
              </div>
              <strong className="activity-amount">$8,200</strong>
            </div>

            <div className="activity-item">
              <div className="activity-icon red">
                <ArrowUpRight size={18} />
              </div>
              <div className="activity-details">
                <strong>Duplicate Replay Blocked</strong>
                <span>Idempotency Protection</span>
                <small>Distributed Mutex Active</small>
              </div>
              <strong className="activity-amount negative">Blocked</strong>
            </div>

            <div className="activity-item">
              <div className="activity-icon purple">
                <CreditCard size={18} />
              </div>
              <div className="activity-details">
                <strong>Zero-Knowledge Isolation</strong>
                <span>Strict Tenant Boundary</span>
                <small>JWT claim authoritative</small>
              </div>
              <strong className="activity-amount">Active</strong>
            </div>
          </div>
        </div>
      </section>

      {showInvoiceModal && (
        <div className="modal-overlay" onClick={() => setShowInvoiceModal(false)}>
          <div className="invoice-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Process Billing Payment</h3>
                <p>Submits an authenticated, idempotent charge for {user?.organizationId}.</p>
              </div>
              <button
                className="icon-button"
                onClick={() => setShowInvoiceModal(false)}
                type="button"
              >
                <X size={19} />
              </button>
            </div>

            {paymentError && <div className="auth-error">{paymentError}</div>}

            <form onSubmit={handlePaymentSubmit} className="modal-form">
              <label htmlFor="tx-id">Idempotency Transaction ID</label>
              <input
                id="tx-id"
                value={transactionId}
                onChange={(e) => setTransactionId(e.target.value)}
                required
              />

              <label htmlFor="tx-amount">Amount (USD)</label>
              <input
                id="tx-amount"
                type="number"
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />

              <button className="primary-button modal-close" type="submit" disabled={submitting}>
                {submitting ? 'Processing...' : 'Submit Payment'}
              </button>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
