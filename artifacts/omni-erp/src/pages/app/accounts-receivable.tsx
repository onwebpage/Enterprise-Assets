import { useState } from 'react';
import { motion } from 'framer-motion';
import { TrendingUp, TrendingDown, Clock, Users, AlertCircle, DollarSign } from 'lucide-react';
import AppLayout from '@/components/app/AppLayout';
import { cn } from '@/lib/utils';
import { useARSummary, useARPermissions } from '@/hooks/useAccountsReceivable';
import { formatINR } from '@/lib/currency';
import CustomersTab from '@/components/app/ar/CustomersTab';
import InvoicesTab from '@/components/app/ar/InvoicesTab';
import PaymentsTab from '@/components/app/ar/PaymentsTab';
import AdvancedApArWorkflows from '@/components/app/finance/AdvancedApArWorkflows';

// ── Types ─────────────────────────────────────────────────────────────────────

type Tab = 'overview' | 'customers' | 'invoices' | 'payments' | 'advanced';

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtMoney(v: string | undefined) {
  return formatINR(v, true);
}

// ── KPI Card ──────────────────────────────────────────────────────────────────

interface KpiCardProps {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
  accent: string;
  loading?: boolean;
}

function KpiCard({ label, value, sub, icon: Icon, accent, loading }: KpiCardProps) {
  return (
    <div className="bg-[#0a0f1e] border border-white/[0.07] rounded-xl p-5 flex items-start gap-4">
      <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center shrink-0', accent)}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="min-w-0">
        <p className="text-xs text-white/40 font-medium">{label}</p>
        {loading ? (
          <div className="h-6 w-24 bg-white/[0.04] rounded animate-pulse mt-1" />
        ) : (
          <p className="text-2xl font-bold text-white mt-0.5 tabular-nums">{value}</p>
        )}
        {sub && !loading && (
          <p className="text-[11px] text-white/30 mt-0.5">{sub}</p>
        )}
      </div>
    </div>
  );
}

// ── Tab bar ───────────────────────────────────────────────────────────────────

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview',  label: 'Overview'  },
  { id: 'customers', label: 'Customers' },
  { id: 'invoices',  label: 'Invoices'  },
  { id: 'payments',  label: 'Payments'  },
  { id: 'advanced',  label: 'Advanced AR' },
];

// ── Overview Tab ──────────────────────────────────────────────────────────────

interface OverviewTabProps {
  onNavigate: (tab: Tab) => void;
}

function OverviewTab({ onNavigate }: OverviewTabProps) {
  const { data: summary, isLoading } = useARSummary();
  const s = summary?.data;

  const kpis: KpiCardProps[] = [
    {
      label: 'Total Receivable',
      value: fmtMoney(s?.totalReceivable),
      sub:   'Outstanding across all invoices',
      icon:  DollarSign,
      accent: 'bg-[#2563EB]/20 text-[#60a5fa]',
      loading: isLoading,
    },
    {
      label: 'Overdue',
      value: fmtMoney(s?.totalOverdue),
      sub:   s ? `${s.overdueCount} invoice${s.overdueCount !== 1 ? 's' : ''} past due` : '',
      icon:  AlertCircle,
      accent: 'bg-red-500/15 text-red-400',
      loading: isLoading,
    },
    {
      label: 'Collected This Month',
      value: fmtMoney(s?.paidThisMonth),
      sub:   'Payments received in current month',
      icon:  TrendingUp,
      accent: 'bg-emerald-500/15 text-emerald-400',
      loading: isLoading,
    },
    {
      label: 'Active Customers',
      value: isLoading ? '—' : String(s?.customerCount ?? 0),
      sub:   `${s?.draftCount ?? 0} draft invoice${(s?.draftCount ?? 0) !== 1 ? 's' : ''} pending`,
      icon:  Users,
      accent: 'bg-purple-500/15 text-purple-400',
      loading: isLoading,
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => (
          <motion.div key={k.label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
            <KpiCard {...k} />
          </motion.div>
        ))}
      </div>

      {/* Quick-access cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#0a0f1e] border border-white/[0.07] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-white/70 mb-3">Aging Summary</h3>
          <div className="space-y-3">
            {[
              { label: 'Current (0–30 days)',  color: 'bg-emerald-500' },
              { label: '31–60 days',           color: 'bg-amber-500' },
              { label: '61–90 days',           color: 'bg-orange-500' },
              { label: '90+ days',             color: 'bg-red-500' },
            ].map(({ label, color }) => (
              <div key={label} className="flex items-center gap-3">
                <div className={cn('w-2 h-2 rounded-full shrink-0', color)} />
                <span className="text-xs text-white/50 flex-1">{label}</span>
                <span className="text-xs text-white/25">—</span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-white/20 mt-4">Open the Invoices tab for full aging details.</p>
        </div>

        <div className="bg-[#0a0f1e] border border-white/[0.07] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-white/70 mb-3">Invoice Status Breakdown</h3>
          <div className="space-y-2.5">
            {[
              { label: 'Draft',   color: 'text-white/40' },
              { label: 'Sent',    color: 'text-blue-400'  },
              { label: 'Partial', color: 'text-amber-400' },
              { label: 'Paid',    color: 'text-emerald-400' },
              { label: 'Overdue', color: 'text-red-400'   },
            ].map(({ label, color }) => (
              <div key={label} className="flex items-center justify-between">
                <span className={cn('text-xs font-medium', color)}>{label}</span>
                <span className="text-xs text-white/25">Open Invoices tab →</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#0a0f1e] border border-white/[0.07] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-white/70 mb-3">Quick Actions</h3>
          <div className="space-y-2">
            {[
              { label: 'Create new invoice',     tab: 'invoices'  as Tab },
              { label: 'Record a payment',        tab: 'payments'  as Tab },
              { label: 'Add a customer',          tab: 'customers' as Tab },
              { label: 'View overdue invoices',   tab: 'invoices'  as Tab },
            ].map(({ label, tab }) => (
              <button key={label} onClick={() => onNavigate(tab)}
                className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 cursor-pointer transition-colors w-full text-left">
                <span className="w-1 h-1 rounded-full bg-[#2563EB]/60 shrink-0" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AccountsReceivable() {
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const { data: permsRes, isLoading: permsLoading } = useARPermissions();
  const perms = permsRes?.data;

  // Show access-denied if permissions loaded and canView is false
  if (!permsLoading && perms && !perms.canView) {
    return (
      <AppLayout breadcrumbs={[{ label: 'Finance' }, { label: 'Accounts Receivable' }]}>
        <div className="flex items-center justify-center h-64">
          <div className="text-center">
            <AlertCircle className="w-10 h-10 text-white/20 mx-auto mb-3" />
            <p className="text-sm text-white/40">You don't have permission to view Accounts Receivable.</p>
            <p className="text-xs text-white/25 mt-1">Contact your system administrator.</p>
          </div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout breadcrumbs={[{ label: 'Finance' }, { label: 'Accounts Receivable' }]}>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white">Accounts Receivable</h1>
            <p className="text-sm text-white/40 mt-1">Manage customers, invoices, and incoming payments</p>
          </div>
        </div>

        {/* Tab bar */}
        <div className="flex items-center gap-1 border-b border-white/[0.06] pb-0">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={cn(
                'px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors',
                activeTab === t.id
                  ? 'border-[#2563EB] text-white'
                  : 'border-transparent text-white/40 hover:text-white/70',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <motion.div key={activeTab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          {activeTab === 'overview'  && <OverviewTab onNavigate={setActiveTab} />}
          {activeTab === 'customers' && <CustomersTab />}
          {activeTab === 'invoices'  && <InvoicesTab />}
          {activeTab === 'payments'  && <PaymentsTab />}
          {activeTab === 'advanced' && <AdvancedApArWorkflows mode="ar" canCreate={!!perms?.canCreate} canEdit={!!perms?.canEdit} />}
        </motion.div>
      </div>
    </AppLayout>
  );
}
