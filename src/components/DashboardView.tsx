import { memo, useMemo } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  FileSpreadsheet,
  Package,
  Plus,
  Receipt,
  TrendingUp,
} from 'lucide-react';
import type {
  ActiveTab,
  Company,
  Ledger,
  Quotation,
  StockItem,
  UserRole,
  Voucher,
  VoucherType,
} from '../types.ts';
import { formatCurrency } from '../lib/exportUtils.ts';

interface DashboardViewProps {
  company: Company;
  role: UserRole;
  ledgers: Ledger[];
  stockItems: StockItem[];
  vouchers: Voucher[];
  quotations: Quotation[];
  onNavigate: (tab: ActiveTab) => void;
  onJumpVoucher: (type: VoucherType) => void;
  onOpenQuickCreate: (kind: 'ledger' | 'item') => void;
}

export const DashboardView = memo(function DashboardView({
  company,
  role,
  ledgers,
  stockItems,
  vouchers,
  quotations,
  onNavigate,
  onJumpVoucher,
  onOpenQuickCreate,
}: DashboardViewProps) {
  const sym = company.currencySymbol || '₹';
  const todayStr = new Date().toISOString().slice(0, 10);

  const {
    todaySales,
    totalSales,
    totalPurchases,
    totalProfit,
    receivables,
    payables,
    lowStockItems,
    openQuotations,
  } = useMemo(() => {
    let tSales = 0;
    let sumSales = 0;
    let sumPurchases = 0;
    let sumProfit = 0;
    for (const v of vouchers) {
      if (v.voucherType === 'Sales') {
        sumSales += v.totalAmount;
        sumProfit += v.profitAmount || 0;
        if (v.date === todayStr) tSales += v.totalAmount;
      } else if (v.voucherType === 'Purchase') {
        sumPurchases += v.totalAmount;
      }
    }

    let rec = 0;
    let pay = 0;
    for (const l of ledgers) {
      if (l.group === 'Sundry Debtors' && l.currentBalance > 0) rec += l.currentBalance;
      else if (l.group === 'Sundry Creditors' && l.currentBalance < 0) pay += Math.abs(l.currentBalance);
    }

    return {
      todaySales: tSales,
      totalSales: sumSales,
      totalPurchases: sumPurchases,
      totalProfit: sumProfit,
      receivables: rec,
      payables: pay,
      lowStockItems: stockItems.filter((i) => i.currentStock <= i.lowStockLimit),
      openQuotations: quotations.filter((q) => q.status !== 'Converted'),
    };
  }, [vouchers, ledgers, stockItems, quotations, todayStr]);

  return (
    <div className="space-y-6">
      {/* Header & Quick Shortcuts */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">{company.name}</h1>
          <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-2">
            <span>FY {company.financialYear}</span>
            <span aria-hidden="true">·</span>
            <span>{company.gstEnabled ? 'GST Active' : 'Non-GST Mode'}</span>
            <span aria-hidden="true">·</span>
            <span>{role === 'owner' ? 'Owner / Admin Access' : 'Staff / Operator Access'}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onPointerDown={(e) => e.button === 0 && onJumpVoucher('Sales')}
            onClick={() => onJumpVoucher('Sales')}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Sales (F8)</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.button === 0 && onJumpVoucher('Purchase')}
            onClick={() => onJumpVoucher('Purchase')}
            className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <ArrowDownLeft className="w-3.5 h-3.5" />
            <span>Purchase (F9)</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.button === 0 && onNavigate('quotations')}
            onClick={() => onNavigate('quotations')}
            className="px-3.5 py-2 rounded-xl bg-white border border-sky-200 hover:bg-sky-50 text-sky-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Quotation (F7)</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-surface rounded-2xl border border-emerald-200/80 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Today&apos;s Sales</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(todaySales, sym)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Total Sales: {formatCurrency(totalSales, sym)}
          </div>
        </div>

        <div className="glass-surface rounded-2xl border border-sky-200/80 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Purchases</span>
            <ArrowDownLeft className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatCurrency(totalPurchases, sym)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Payables: {formatCurrency(payables, sym)}
          </div>
        </div>

        <div className="glass-surface rounded-2xl border border-sky-200/80 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Customer Receivables</span>
            <ArrowUpRight className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {formatCurrency(receivables, sym)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {ledgers.length} active ledgers
          </div>
        </div>

        <div className="glass-surface rounded-2xl border border-emerald-200/80 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{role === 'owner' ? 'Estimated Gross Profit' : 'Live Stock Items'}</span>
            <Package className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {role === 'owner' ? formatCurrency(totalProfit, sym) : stockItems.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {lowStockItems.length} low-stock · {openQuotations.length} open estimates
          </div>
        </div>
      </div>

      {/* Quick Start Empty Checklist when brand new */}
      {ledgers.length === 0 && stockItems.length === 0 && (
        <div className="glass-surface rounded-2xl border border-sky-200 p-6">
          <h2 className="text-base font-bold text-slate-900">Ready to set up {company.name}</h2>
          <p className="text-xs text-slate-600 mt-1">
            Your workspace starts completely clean with zero pre-filled items. Add your first Party Ledger and Stock Item in seconds.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && onOpenQuickCreate('ledger')}
              onClick={() => onOpenQuickCreate('ledger')}
              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Ledger (Alt+C)</span>
            </button>
            {role === 'owner' && (
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && onOpenQuickCreate('item')}
                onClick={() => onOpenQuickCreate('item')}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Add First Stock Item</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Two-Column Recent Activity + Low Stock Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
          <div className="px-5 py-4 border-b border-sky-100 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Recent Transactions</h2>
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && onNavigate('reports')}
              onClick={() => onNavigate('reports')}
              className="text-xs font-semibold text-sky-700 hover:underline"
            >
              View Day Book
            </button>
          </div>
          {vouchers.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No vouchers posted yet. Press <strong>F8</strong> for Sales or <strong>F9</strong> for Purchase.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-sky-50/70 border-b border-sky-100 text-slate-600">
                    <th className="py-2.5 px-4 text-left font-semibold">Date &amp; No</th>
                    <th className="py-2.5 px-4 text-left font-semibold">Type</th>
                    <th className="py-2.5 px-4 text-left font-semibold">Party</th>
                    <th className="py-2.5 px-4 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vouchers.slice(0, 8).map((v) => (
                    <tr key={v.id} className="hover:bg-sky-50/40">
                      <td className="py-2.5 px-4 font-mono">
                        <div className="font-semibold text-slate-900">{v.voucherNo}</div>
                        <div className="text-[11px] text-slate-500">{v.date}</div>
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-700">{v.voucherType}</td>
                      <td className="py-2.5 px-4 text-slate-800">{v.partyName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                        {formatCurrency(v.totalAmount, sym)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 glass-surface rounded-2xl border border-amber-200/80 overflow-hidden">
          <div className="px-5 py-4 border-b border-amber-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h2 className="text-sm font-bold text-slate-900">Low-Stock Alerts</h2>
            </div>
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && onNavigate('inventory')}
              onClick={() => onNavigate('inventory')}
              className="text-xs font-semibold text-sky-700 hover:underline"
            >
              Inventory
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {lowStockItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {stockItems.length === 0
                  ? 'Add stock items to monitor minimum levels.'
                  : 'All stock items are above alert thresholds.'}
              </div>
            ) : (
              lowStockItems.slice(0, 6).map((item) => (
                <div key={item.id} className="px-5 py-3 flex items-center justify-between text-xs">
                  <div className="min-w-0 pr-2">
                    <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                    <div className="text-[11px] text-slate-500">Alert limit: {item.lowStockLimit} {item.unit}</div>
                  </div>
                  <div className="font-mono tabular-nums font-bold text-amber-700 shrink-0">
                    {item.currentStock} {item.unit}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Tally Shortcut Reference Strip */}
      <div className="glass-surface rounded-2xl border border-sky-200/60 px-5 py-3 text-xs text-slate-600 flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="font-semibold text-slate-900">Keyboard Shortcuts:</span>
        <span><kbd className="font-mono font-semibold text-sky-700">Alt+C</kbd> Quick Create</span>
        <span><kbd className="font-mono font-semibold text-sky-700">F8</kbd> Sales</span>
        <span><kbd className="font-mono font-semibold text-sky-700">F9</kbd> Purchase</span>
        <span><kbd className="font-mono font-semibold text-sky-700">F6</kbd> Receipt</span>
        <span><kbd className="font-mono font-semibold text-sky-700">F5</kbd> Payment</span>
        <span><kbd className="font-mono font-semibold text-sky-700">F7</kbd> Quotation</span>
        <span><kbd className="font-mono font-semibold text-sky-700">Alt+G</kbd> Smart Search</span>
      </div>
    </div>
  );
});
