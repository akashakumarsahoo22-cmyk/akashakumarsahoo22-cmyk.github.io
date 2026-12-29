import React, { memo, useMemo, useState } from 'react';
import { Calendar, Download, Printer } from 'lucide-react';
import type { Company, Ledger, StockItem, UserRole, Voucher } from '../types.ts';
import { exportToCsv, formatCurrency, formatLedgerBalance } from '../lib/exportUtils.ts';

interface ReportsViewProps {
  company: Company;
  role: UserRole;
  ledgers: Ledger[];
  stockItems: StockItem[];
  vouchers: Voucher[];
}

type ReportTab = 'register' | 'stock' | 'daybook' | 'party';
type DatePreset = 'today' | 'yesterday' | 'specific' | 'range' | 'all';

export const ReportsView = memo(function ReportsView({ company, role, ledgers, stockItems, vouchers }: ReportsViewProps) {
  const sym = company.currencySymbol || '₹';
  const todayStr = new Date().toISOString().slice(0, 10);
  const yesterdayStr = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);

  const [tab, setTab] = useState<ReportTab>('register');
  const [preset, setPreset] = useState<DatePreset>('all');
  const [specificDate, setSpecificDate] = useState(todayStr);
  const [fromDate, setFromDate] = useState(yesterdayStr);
  const [toDate, setToDate] = useState(todayStr);
  const [registerType, setRegisterType] = useState<'ALL' | 'Sales' | 'Purchase'>('ALL');
  const [selectedPartyId, setSelectedPartyId] = useState(ledgers[0]?.id || '');

  const dateFilteredVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (preset === 'today') return v.date === todayStr;
      if (preset === 'yesterday') return v.date === yesterdayStr;
      if (preset === 'specific') return v.date === specificDate;
      if (preset === 'range') return v.date >= fromDate && v.date <= toDate;
      return true;
    });
  }, [vouchers, preset, todayStr, yesterdayStr, specificDate, fromDate, toDate]);

  const registerRows = useMemo(() => {
    return dateFilteredVouchers.filter((v) => {
      if (registerType === 'ALL') return v.voucherType === 'Sales' || v.voucherType === 'Purchase';
      return v.voucherType === registerType;
    });
  }, [dateFilteredVouchers, registerType]);

  const registerTotals = useMemo(() => {
    let sales = 0;
    let purchases = 0;
    let profit = 0;
    for (const v of registerRows) {
      if (v.voucherType === 'Sales') {
        sales += v.totalAmount;
        profit += v.profitAmount || 0;
      } else if (v.voucherType === 'Purchase') {
        purchases += v.totalAmount;
      }
    }
    return { sales, purchases, profit };
  }, [registerRows]);

  const stockSummaryRows = useMemo(() => {
    return stockItems.map((item) => {
      let inward = 0;
      let outward = 0;
      for (const v of dateFilteredVouchers) {
        if (v.voucherType !== 'Sales' && v.voucherType !== 'Purchase') continue;
        for (const line of v.items) {
          if (line.itemId === item.id) {
            if (v.voucherType === 'Purchase') inward += line.qty;
            if (v.voucherType === 'Sales') outward += line.qty;
          }
        }
      }
      return {
        ...item,
        inward,
        outward,
        costValue: Math.max(0, item.currentStock) * item.purchaseRate,
        saleValue: Math.max(0, item.currentStock) * item.sellingRate,
      };
    });
  }, [stockItems, dateFilteredVouchers]);

  const selectedParty = useMemo(
    () => ledgers.find((l) => l.id === selectedPartyId) || ledgers[0] || null,
    [ledgers, selectedPartyId],
  );

  const partyStatement = useMemo(() => {
    if (!selectedParty) return [];
    return dateFilteredVouchers
      .filter((v) => v.partyLedgerId === selectedParty.id || v.paymentLedgerId === selectedParty.id)
      .sort((a, b) => a.timestampIso.localeCompare(b.timestampIso));
  }, [selectedParty, dateFilteredVouchers]);

  const handleExportCurrent = () => {
    if (tab === 'register') {
      exportToCsv(
        `${company.name}-sales-purchase-register`,
        ['Date', 'Voucher No', 'Type', 'Party', 'Items', 'Mode', 'Total', ...(role === 'owner' ? ['Profit'] : [])],
        registerRows.map((v) => [
          v.date,
          v.voucherNo,
          v.voucherType,
          v.partyName,
          v.items.map((i) => `${i.itemName} (${i.qty} ${i.unit})`).join('; '),
          v.paymentMode,
          v.totalAmount,
          ...(role === 'owner' ? [v.profitAmount] : []),
        ]),
      );
    } else if (tab === 'stock') {
      exportToCsv(
        `${company.name}-live-stock-summary`,
        ['Item', 'SKU', 'Group', 'Opening', 'Inward', 'Outward', 'Closing Stock', 'Unit', 'Sale Value'],
        stockSummaryRows.map((s) => [
          s.name,
          s.sku || '',
          s.groupName,
          s.openingStock,
          s.inward,
          s.outward,
          s.currentStock,
          s.unit,
          s.saleValue,
        ]),
      );
    } else if (tab === 'daybook') {
      exportToCsv(
        `${company.name}-day-book`,
        ['Date', 'Timestamp', 'Voucher No', 'Type', 'Party', 'Mode', 'Amount', 'Created By'],
        dateFilteredVouchers.map((v) => [
          v.date,
          v.timestampIso,
          v.voucherNo,
          v.voucherType,
          v.partyName,
          v.paymentMode,
          v.totalAmount,
          v.createdByName,
        ]),
      );
    } else if (tab === 'party' && selectedParty) {
      exportToCsv(
        `${selectedParty.name}-ledger-statement`,
        ['Date', 'Voucher No', 'Type', 'Mode', 'Amount', 'Narration'],
        partyStatement.map((v) => [
          v.date,
          v.voucherNo,
          v.voucherType,
          v.paymentMode,
          v.totalAmount,
          v.narration || '',
        ]),
      );
    }
  };

  return (
    <div className="space-y-5">
      <div className="hidden print:flex items-center justify-between border-b border-slate-300 pb-3 mb-2">
        <div className="flex items-center gap-2.5">
          <img
            src="/assets/aistudio/image_c9c4b518.png"
            alt="FISA Logo"
            className="w-8 h-8 rounded-[10px] object-contain border border-slate-200 bg-white p-0.5"
          />
          <div>
            <div className="font-display text-sm font-bold text-slate-900 leading-none">
              {company.name}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">FISA · Flow, Inventory, Stock &amp; Accounting</div>
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-500">FY {company.financialYear}</div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Reports, Registers &amp; Day Book</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Date-wise sales and purchase tracking, live stock valuation, chronological day book, and party statements.
          </p>
        </div>
        <div className="no-print flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCurrent}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV / Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl bg-white border border-sky-200 text-xs font-semibold text-slate-700 hover:bg-sky-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / PDF</span>
          </button>
        </div>
      </div>

      {/* Report Tabs & Date Filter Bar */}
      <div className="no-print glass-surface rounded-2xl border border-sky-200/70 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-sky-50 rounded-xl border border-sky-100">
            {(
              [
                ['register', 'Sales & Purchase Register'],
                ['stock', 'Live Stock Summary'],
                ['daybook', 'Day Book'],
                ['party', 'Party Statement'],
              ] as Array<[ReportTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onPointerDown={(e) => e.button === 0 && setTab(id)}
                onClick={() => setTab(id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  tab === id ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Date Preset Selector */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-4 h-4 text-sky-600 mr-1" />
            {(
              [
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['specific', 'Specific Date'],
                ['range', 'Custom Range'],
                ['all', 'All Dates'],
              ] as Array<[DatePreset, string]>
            ).map(([p, label]) => (
              <button
                key={p}
                type="button"
                onPointerDown={(e) => e.button === 0 && setPreset(p)}
                onClick={() => setPreset(p)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                  preset === p
                    ? 'bg-sky-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {(preset === 'specific' || preset === 'range') && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
            {preset === 'specific' ? (
              <div className="flex items-center gap-2">
                <span className="text-slate-600 font-medium">Select Date:</span>
                <input
                  type="date"
                  value={specificDate}
                  onChange={(e) => setSpecificDate(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 font-mono"
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-600 font-medium">From:</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 font-mono"
                />
                <span className="text-slate-600 font-medium">To:</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 font-mono"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Report Content */}
      {tab === 'register' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="glass-surface rounded-2xl border border-emerald-200/80 p-4">
              <div className="text-xs text-slate-500">Total Sales (Filtered)</div>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                {formatCurrency(registerTotals.sales, sym)}
              </div>
            </div>
            <div className="glass-surface rounded-2xl border border-sky-200/80 p-4">
              <div className="text-xs text-slate-500">Total Purchases (Filtered)</div>
              <div className="text-xl font-bold font-mono tabular-nums text-sky-700 mt-1">
                {formatCurrency(registerTotals.purchases, sym)}
              </div>
            </div>
            {role === 'owner' && (
              <div className="glass-surface rounded-2xl border border-emerald-200/80 p-4">
                <div className="text-xs text-slate-500">Gross Trading Profit</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatCurrency(registerTotals.profit, sym)}
                </div>
              </div>
            )}
          </div>

          <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
            <div className="p-4 border-b border-sky-100 flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">Date-Wise Sales &amp; Purchase Register</h3>
              <select
                value={registerType}
                onChange={(e) => setRegisterType(e.target.value as 'ALL' | 'Sales' | 'Purchase')}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium"
              >
                <option value="ALL">Sales + Purchases</option>
                <option value="Sales">Sales Only</option>
                <option value="Purchase">Purchases Only</option>
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-sky-50/70 border-b border-sky-100 text-slate-600">
                    <th className="py-2.5 px-4 text-left font-semibold">Date &amp; No</th>
                    <th className="py-2.5 px-4 text-left font-semibold">Type</th>
                    <th className="py-2.5 px-4 text-left font-semibold">Party</th>
                    <th className="py-2.5 px-4 text-left font-semibold">Items &amp; Quantities</th>
                    <th className="py-2.5 px-4 text-right font-semibold">Total</th>
                    {role === 'owner' && <th className="py-2.5 px-4 text-right font-semibold">Profit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {registerRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        No sales or purchase entries match the selected date filter.
                      </td>
                    </tr>
                  ) : (
                    registerRows.map((v) => (
                      <tr key={v.id} className="hover:bg-sky-50/40">
                        <td className="py-3 px-4 font-mono">
                          <div className="font-semibold text-slate-900">{v.voucherNo}</div>
                          <div className="text-[11px] text-slate-500">{v.date}</div>
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-700">{v.voucherType}</td>
                        <td className="py-3 px-4 text-slate-900 font-medium">{v.partyName}</td>
                        <td className="py-3 px-4 text-slate-600">
                          {v.items.map((i) => `${i.itemName} (${i.qty} ${i.unit})`).join(', ') || '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-bold">
                          {formatCurrency(v.totalAmount, sym)}
                        </td>
                        {role === 'owner' && (
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                            {v.voucherType === 'Sales' ? formatCurrency(v.profitAmount, sym) : '—'}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'stock' && (
        <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
          <div className="p-4 border-b border-sky-100">
            <h3 className="text-sm font-bold text-slate-900">Live Stock Summary &amp; Valuation</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-sky-50/70 border-b border-sky-100 text-slate-600">
                  <th className="py-2.5 px-4 text-left font-semibold">Item Name</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Group</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Opening</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Inward</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Outward</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Closing Stock</th>
                  {role === 'owner' && <th className="py-2.5 px-4 text-right font-semibold">Cost Value</th>}
                  <th className="py-2.5 px-4 text-right font-semibold">Sale Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockSummaryRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      No stock items created yet.
                    </td>
                  </tr>
                ) : (
                  stockSummaryRows.map((s) => (
                    <tr key={s.id} className="hover:bg-sky-50/40">
                      <td className="py-3 px-4 font-semibold text-slate-900">{s.name}</td>
                      <td className="py-3 px-4 text-slate-600">{s.groupName}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{s.openingStock}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">+{s.inward}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-sky-700">-{s.outward}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                        {s.currentStock} {s.unit}
                      </td>
                      {role === 'owner' && (
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                          {formatCurrency(s.costValue, sym)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        {formatCurrency(s.saleValue, sym)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'daybook' && (
        <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
          <div className="p-4 border-b border-sky-100">
            <h3 className="text-sm font-bold text-slate-900">
              Chronological Day Book ({dateFilteredVouchers.length} entries)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-sky-50/70 border-b border-sky-100 text-slate-600">
                  <th className="py-2.5 px-4 text-left font-semibold">Date &amp; Time</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Voucher</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Party</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Mode / User</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dateFilteredVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      No transactions in this period.
                    </td>
                  </tr>
                ) : (
                  dateFilteredVouchers.map((v) => (
                    <tr key={v.id} className="hover:bg-sky-50/40">
                      <td className="py-3 px-4 font-mono text-slate-600">
                        <div>{v.date}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(v.timestampIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {v.voucherType} · <span className="font-mono">{v.voucherNo}</span>
                      </td>
                      <td className="py-3 px-4 text-slate-800 font-medium">{v.partyName}</td>
                      <td className="py-3 px-4 text-slate-600">
                        {v.paymentMode} · {v.createdByName}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold">
                        {formatCurrency(v.totalAmount, sym)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'party' && (
        <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
          <div className="p-4 border-b border-sky-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Party Ledger Statement</h3>
              {selectedParty && (
                <p className="text-xs text-slate-500 mt-0.5">
                  Closing Balance: {formatLedgerBalance(selectedParty.currentBalance, sym)}
                </p>
              )}
            </div>
            <select
              value={selectedParty?.id || ''}
              onChange={(e) => setSelectedPartyId(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium"
            >
              {ledgers.length === 0 && <option value="">No ledgers created</option>}
              {ledgers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.group})
                </option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-sky-50/70 border-b border-sky-100 text-slate-600">
                  <th className="py-2.5 px-4 text-left font-semibold">Date</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Voucher</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Mode / Narration</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {partyStatement.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-500">
                      No transactions for this party in the selected dates.
                    </td>
                  </tr>
                ) : (
                  partyStatement.map((v) => (
                    <tr key={v.id} className="hover:bg-sky-50/40">
                      <td className="py-3 px-4 font-mono text-slate-600">{v.date}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {v.voucherType} · <span className="font-mono">{v.voucherNo}</span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {v.paymentMode} {v.narration ? `— ${v.narration}` : ''}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold">
                        {formatCurrency(v.totalAmount, sym)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
});
