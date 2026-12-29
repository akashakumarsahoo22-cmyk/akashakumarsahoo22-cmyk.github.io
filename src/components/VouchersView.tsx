import React, { memo, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  MessageCircle,
  Plus,
  Printer,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  Company,
  Ledger,
  PaymentMode,
  StockItem,
  UserRole,
  Voucher,
  VoucherLineItem,
  VoucherType,
} from '../types.ts';
import { deleteVoucherWithReversal, generateDocId, postVoucher } from '../lib/dbService.ts';
import {
  buildWhatsAppShareUrl,
  formatCurrency,
  generateNextNumber,
  getInvoicePrintableData,
} from '../lib/exportUtils.ts';
import { InvoicePreviewModal, type PrintableDocument } from './InvoicePreviewModal.tsx';

interface VouchersViewProps {
  user: User;
  company: Company;
  role: UserRole;
  ledgers: Ledger[];
  stockItems: StockItem[];
  vouchers: Voucher[];
  activeVoucherType: VoucherType;
  onChangeVoucherType: (vt: VoucherType) => void;
  onOpenQuickCreate: (kind: 'ledger' | 'item') => void;
  onOptimisticVoucherPost: (voucher: Voucher) => void;
  onOptimisticVoucherDelete: (voucher: Voucher) => void;
  onBackgroundSyncError: (msg: string) => void;
}

const VOUCHER_TABS: Array<{ type: VoucherType; shortcut: string; desc: string }> = [
  { type: 'Sales', shortcut: 'F8', desc: 'Deducts live stock & updates balance' },
  { type: 'Purchase', shortcut: 'F9', desc: 'Adds to live stock & updates balance' },
  { type: 'Receipt', shortcut: 'F6', desc: 'Cash / Bank received from party' },
  { type: 'Payment', shortcut: 'F5', desc: 'Cash / Bank paid to party' },
];

export const VouchersView = memo(function VouchersView({
  user,
  company,
  role,
  ledgers,
  stockItems,
  vouchers,
  activeVoucherType,
  onChangeVoucherType,
  onOpenQuickCreate,
  onOptimisticVoucherPost,
  onOptimisticVoucherDelete,
  onBackgroundSyncError,
}: VouchersViewProps) {
  const sym = company.currencySymbol || '₹';
  const today = new Date().toISOString().slice(0, 10);

  const prefixMap: Record<VoucherType, string> = {
    Sales: 'INV',
    Purchase: 'PUR',
    Receipt: 'RCT',
    Payment: 'PMT',
  };

  const suggestedNo = useMemo(
    () =>
      generateNextNumber(
        prefixMap[activeVoucherType],
        vouchers.filter((v) => v.voucherType === activeVoucherType).map((v) => v.voucherNo),
      ),
    [activeVoucherType, vouchers],
  );

  const [voucherNo, setVoucherNo] = useState('');
  const [date, setDate] = useState(today);
  const [partyLedgerId, setPartyLedgerId] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('Cash');
  const [paymentLedgerId, setPaymentLedgerId] = useState('');
  const [discount, setDiscount] = useState('0');
  const [cashAmount, setCashAmount] = useState('');
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState<Array<{ itemId: string; qty: string; rate: string }>>([
    { itemId: '', qty: '1', rate: '' },
  ]);

  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [regSearch, setRegSearch] = useState('');
  const [previewDoc, setPreviewDoc] = useState<PrintableDocument | null>(null);

  const cashBankLedgers = useMemo(
    () => ledgers.filter((l) => l.group === 'Cash-in-Hand' || l.group === 'Bank Accounts'),
    [ledgers],
  );

  const stockById = useMemo(() => new Map(stockItems.map((i) => [i.id, i])), [stockItems]);
  const ledgerById = useMemo(() => new Map(ledgers.map((l) => [l.id, l])), [ledgers]);

  const computedLines: VoucherLineItem[] = useMemo(() => {
    if (activeVoucherType === 'Receipt' || activeVoucherType === 'Payment') return [];
    const out: VoucherLineItem[] = [];
    for (const row of lines) {
      const item = stockById.get(row.itemId);
      if (!item) continue;
      const qty = Math.max(0, Number(row.qty) || 0);
      if (qty <= 0) continue;
      const rate = row.rate !== '' ? Number(row.rate) || 0 : activeVoucherType === 'Sales' ? item.sellingRate : item.purchaseRate;
      const base = qty * rate;
      const gstRate = company.gstEnabled ? item.gstRate : 0;
      const gstAmount = (base * gstRate) / 100;
      out.push({
        itemId: item.id,
        itemName: item.name,
        sku: item.sku,
        unit: item.unit,
        qty,
        rate,
        gstRate,
        gstAmount,
        amount: base + gstAmount,
        purchaseRate: item.purchaseRate,
      });
    }
    return out;
  }, [lines, stockById, activeVoucherType, company.gstEnabled]);

  const { subtotal, gstTotal, discountNum, totalAmount, profitAmount } = useMemo(() => {
    const sub = computedLines.reduce((s, l) => s + l.qty * l.rate, 0);
    const gst = computedLines.reduce((s, l) => s + l.gstAmount, 0);
    const disc = Math.max(0, Number(discount) || 0);
    const total =
      activeVoucherType === 'Receipt' || activeVoucherType === 'Payment'
        ? Math.max(0, Number(cashAmount) || 0)
        : Math.max(0, sub + gst - disc);
    const profit =
      activeVoucherType === 'Sales'
        ? computedLines.reduce((s, l) => s + (l.rate - l.purchaseRate) * l.qty, 0) - disc
        : 0;
    return { subtotal: sub, gstTotal: gst, discountNum: disc, totalAmount: total, profitAmount: profit };
  }, [computedLines, discount, activeVoucherType, cashAmount]);

  const handleSelectItem = (idx: number, itemId: string) => {
    const item = stockById.get(itemId);
    setLines((prev) =>
      prev.map((r, i) =>
        i === idx
          ? {
              ...r,
              itemId,
              rate: item
                ? String(activeVoucherType === 'Sales' ? item.sellingRate : item.purchaseRate)
                : '',
            }
          : r,
      ),
    );
  };

  const handlePost = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const party = ledgerById.get(partyLedgerId);
    if (!party) {
      setErrorMsg('Please select a Party Ledger (or press Alt+C to create one).');
      return;
    }

    if ((activeVoucherType === 'Sales' || activeVoucherType === 'Purchase') && computedLines.length === 0) {
      setErrorMsg('Please add at least one stock item with quantity > 0.');
      return;
    }

    if ((activeVoucherType === 'Receipt' || activeVoucherType === 'Payment') && totalAmount <= 0) {
      setErrorMsg('Please enter an amount greater than 0.');
      return;
    }

    const payLedger = paymentLedgerId ? ledgerById.get(paymentLedgerId) : cashBankLedgers[0];
    const finalNo = (voucherNo || suggestedNo).trim();
    const voucherId = generateDocId('vch');
    const timestampIso = new Date().toISOString();
    const createdByEmail = (user.email || 'user@fisa.app').toLowerCase().slice(0, 254);
    const createdByName = (user.displayName || createdByEmail.split('@')[0] || 'User').slice(0, 120);

    const optimisticVoucher: Voucher = {
      id: voucherId,
      voucherType: activeVoucherType,
      voucherNo: finalNo,
      date,
      timestampIso,
      partyLedgerId: party.id,
      partyName: party.name,
      partyPhone: party.phone,
      paymentLedgerId: paymentMode === 'Credit' ? undefined : payLedger?.id,
      paymentLedgerName: paymentMode === 'Credit' ? undefined : payLedger?.name,
      paymentMode,
      items: computedLines,
      subtotal,
      gstTotal,
      discount: discountNum,
      totalAmount,
      profitAmount,
      narration: narration.trim() || undefined,
      createdByUid: user.uid,
      createdByEmail,
      createdByName,
    };

    // Instant 0ms optimistic UI & stock/ledger update
    onOptimisticVoucherPost(optimisticVoucher);
    setSuccessMsg(`${activeVoucherType} voucher ${finalNo} posted! Syncing in background...`);
    setVoucherNo('');
    setDiscount('0');
    setCashAmount('');
    setNarration('');
    setLines([{ itemId: '', qty: '1', rate: '' }]);
    setPreviewDoc(getInvoicePrintableData(optimisticVoucher));

    // Background cloud commit
    postVoucher(company.id, user, {
      id: voucherId,
      timestampIso,
      voucherType: optimisticVoucher.voucherType,
      voucherNo: finalNo,
      date,
      partyLedgerId: party.id,
      partyName: party.name,
      partyPhone: party.phone,
      paymentLedgerId: optimisticVoucher.paymentLedgerId,
      paymentLedgerName: optimisticVoucher.paymentLedgerName,
      paymentMode,
      items: computedLines,
      subtotal,
      gstTotal,
      discount: discountNum,
      totalAmount,
      profitAmount,
      narration,
    }).catch((err: unknown) => {
      onBackgroundSyncError(err instanceof Error ? err.message : 'Failed to sync voucher to cloud.');
    });
  };

  const filteredVouchers = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return vouchers
      .filter((v) => v.voucherType === activeVoucherType)
      .filter((v) => {
        if (!q) return true;
        return (
          v.voucherNo.toLowerCase().includes(q) ||
          v.partyName.toLowerCase().includes(q) ||
          v.date.includes(q)
        );
      });
  }, [vouchers, activeVoucherType, regSearch]);

  return (
    <div className="space-y-6">
      {/* Voucher Type Switcher (Tally F5/F6/F8/F9) */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 glass-surface rounded-2xl border border-sky-200/80">
          {VOUCHER_TABS.map((tab) => {
            const active = tab.type === activeVoucherType;
            return (
              <button
                key={tab.type}
                type="button"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  onChangeVoucherType(tab.type);
                  setErrorMsg('');
                  setSuccessMsg('');
                }}
                onClick={() => {
                  onChangeVoucherType(tab.type);
                  setErrorMsg('');
                  setSuccessMsg('');
                }}
                className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-2 ${
                  active
                    ? tab.type === 'Sales' || tab.type === 'Receipt'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white/70'
                }`}
              >
                <span>{tab.type}</span>
                <span className={`font-mono text-[10px] ${active ? 'text-white/80' : 'text-slate-400'}`}>
                  {tab.shortcut}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onPointerDown={(e) => e.button === 0 && onOpenQuickCreate('ledger')}
            onClick={() => onOpenQuickCreate('ledger')}
            className="px-3 py-2 rounded-xl bg-white border border-sky-200 text-xs font-semibold text-sky-700 hover:bg-sky-50 whitespace-nowrap"
          >
            + Quick Party (Alt+C)
          </button>
          {role === 'owner' && (
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && onOpenQuickCreate('item')}
              onClick={() => onOpenQuickCreate('item')}
              className="px-3 py-2 rounded-xl bg-white border border-emerald-200 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 whitespace-nowrap"
            >
              + Quick Stock Item
            </button>
          )}
        </div>
      </div>

      {/* Voucher Entry Form */}
      <form onSubmit={handlePost} className="glass-surface rounded-2xl border border-sky-200/80 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">New {activeVoucherType} Voucher</h2>
            <p className="text-xs text-slate-500">
              {VOUCHER_TABS.find((t) => t.type === activeVoucherType)?.desc}
            </p>
          </div>
          <div className="text-xs text-slate-500 font-mono">
            Next No: <span className="font-semibold text-slate-900">{voucherNo || suggestedNo}</span>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800">
            {successMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Party / Customer / Supplier *</label>
            <select
              required
              value={partyLedgerId}
              onChange={(e) => setPartyLedgerId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <option value="">Select Party Ledger...</option>
              {ledgers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.group})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Voucher No.</label>
            <input
              type="text"
              value={voucherNo}
              onChange={(e) => setVoucherNo(e.target.value)}
              placeholder={suggestedNo}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Entry Date *</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode</label>
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <option value="Cash">Cash</option>
              <option value="UPI">UPI</option>
              <option value="Bank Transfer">Bank Transfer</option>
              {(activeVoucherType === 'Sales' || activeVoucherType === 'Purchase') && (
                <option value="Credit">Credit (On Account)</option>
              )}
              <option value="Cheque">Cheque</option>
            </select>
          </div>

          {paymentMode !== 'Credit' && cashBankLedgers.length > 0 && (
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Cash / Bank Account</label>
              <select
                value={paymentLedgerId || cashBankLedgers[0]?.id || ''}
                onChange={(e) => setPaymentLedgerId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
              >
                {cashBankLedgers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.group})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Item Grid for Sales & Purchase */}
        {(activeVoucherType === 'Sales' || activeVoucherType === 'Purchase') ? (
          <div className="space-y-3">
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white/80">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-sky-50/70 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 text-left font-semibold min-w-[220px]">Stock Item</th>
                    <th className="py-2.5 px-3 text-right font-semibold w-28">Qty</th>
                    <th className="py-2.5 px-3 text-right font-semibold w-32">Rate ({sym})</th>
                    {company.gstEnabled && <th className="py-2.5 px-3 text-right font-semibold w-24">GST</th>}
                    <th className="py-2.5 px-3 text-right font-semibold w-32">Line Total</th>
                    <th className="py-2.5 px-3 w-12"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((row, idx) => {
                    const item = stockById.get(row.itemId);
                    const qty = Math.max(0, Number(row.qty) || 0);
                    const rate = row.rate !== '' ? Number(row.rate) || 0 : 0;
                    const gstPct = company.gstEnabled && item ? item.gstRate : 0;
                    const lineTotal = qty * rate * (1 + gstPct / 100);

                    return (
                      <tr key={idx}>
                        <td className="p-2">
                          <select
                            value={row.itemId}
                            onChange={(e) => handleSelectItem(idx, e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                          >
                            <option value="">Select Stock Item...</option>
                            {stockItems.map((si) => (
                              <option key={si.id} value={si.id}>
                                {si.name} (Avail: {si.currentStock} {si.unit})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={row.qty}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)),
                              )
                            }
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-200 text-right font-mono text-xs"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.rate}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, rate: e.target.value } : r)),
                              )
                            }
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-200 text-right font-mono text-xs"
                          />
                        </td>
                        {company.gstEnabled && (
                          <td className="p-2 text-right font-mono text-slate-600 tabular-nums">
                            {gstPct}%
                          </td>
                        )}
                        <td className="p-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatCurrency(lineTotal, sym)}
                        </td>
                        <td className="p-2 text-center">
                          {lines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                              className="p-1 text-rose-500 hover:text-rose-700"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              onClick={() => setLines((prev) => [...prev, { itemId: '', qty: '1', rate: '' }])}
              className="px-3.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Line Item</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {activeVoucherType} Amount ({sym}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={cashAmount}
                onChange={(e) => setCashAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-base font-mono font-bold"
              />
            </div>
          </div>
        )}

        {/* Totals & Narration */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-200/70 items-end">
          <div className="lg:col-span-6">
            <label className="block text-xs font-medium text-slate-700 mb-1">Narration / Notes</label>
            <input
              type="text"
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              placeholder="Optional reference, vehicle no, UPI ref..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
            />
          </div>

          {(activeVoucherType === 'Sales' || activeVoucherType === 'Purchase') && (
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Discount ({sym})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-mono"
              />
            </div>
          )}

          <div
            className={`${
              activeVoucherType === 'Sales' || activeVoucherType === 'Purchase' ? 'lg:col-span-4' : 'lg:col-span-6'
            } flex flex-wrap items-center justify-between gap-4 bg-white/80 rounded-xl border border-emerald-200 px-4 py-3`}
          >
            <div>
              <div className="text-[11px] text-slate-500">
                Total {activeVoucherType}
                {company.gstEnabled && gstTotal > 0 ? ` (incl. ${formatCurrency(gstTotal, sym)} GST)` : ''}
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatCurrency(totalAmount, sym)}
              </div>
            </div>

            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-xs font-semibold shadow-xs whitespace-nowrap"
            >
              {`Post ${activeVoucherType}`}
            </button>
          </div>
        </div>
      </form>

      {/* Register Table */}
      <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
        <div className="p-4 border-b border-sky-100 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            Recent {activeVoucherType} Vouchers ({filteredVouchers.length})
          </h3>
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={regSearch}
              onChange={(e) => setRegSearch(e.target.value)}
              placeholder="Filter voucher no, party, date..."
              className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs"
            />
          </div>
        </div>

        {filteredVouchers.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No {activeVoucherType.toLowerCase()} vouchers recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-sky-50/70 border-b border-sky-100 text-slate-600">
                  <th className="py-2.5 px-4 text-left font-semibold">Date &amp; No</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Party</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Mode / By</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Total</th>
                  {role === 'owner' && activeVoucherType === 'Sales' && (
                    <th className="py-2.5 px-4 text-right font-semibold">Profit</th>
                  )}
                  <th className="py-2.5 px-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredVouchers.map((v) => {
                  const waUrl = buildWhatsAppShareUrl(company, {
                    docTitle: `${v.voucherType} Invoice`,
                    docNo: v.voucherNo,
                    date: v.date,
                    partyName: v.partyName,
                    partyPhone: v.partyPhone,
                    items: v.items,
                    subtotal: v.subtotal,
                    gstTotal: v.gstTotal,
                    discount: v.discount,
                    totalAmount: v.totalAmount,
                  });

                  return (
                    <tr key={v.id} className="hover:bg-sky-50/40">
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900">{v.voucherNo}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{v.date}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{v.partyName}</div>
                        {v.items.length > 0 && (
                          <div className="text-[11px] text-slate-500 truncate max-w-xs">
                            {v.items.map((i) => `${i.itemName} × ${i.qty}`).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        <div>{v.paymentMode}</div>
                        <div className="text-[11px] text-slate-400">by {v.createdByName}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                        {formatCurrency(v.totalAmount, sym)}
                      </td>
                      {role === 'owner' && activeVoucherType === 'Sales' && (
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                          {formatCurrency(v.profitAmount, sym)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(getInvoicePrintableData(v))}
                            className="p-1.5 rounded-lg text-sky-700 hover:bg-sky-100"
                            title="Print A4 / Thermal Invoice"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-tactile p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100"
                            title="Share on WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          {role === 'owner' && (
                            <button
                              type="button"
                              onClick={() => {
                                onOptimisticVoucherDelete(v);
                                deleteVoucherWithReversal(company.id, v).catch((err: unknown) => {
                                  onBackgroundSyncError(
                                    err instanceof Error ? err.message : 'Failed to reverse voucher in cloud.',
                                  );
                                });
                              }}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50"
                              title="Delete voucher & reverse stock/ledger"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {previewDoc && (
        <InvoicePreviewModal company={company} docData={previewDoc} onClose={() => setPreviewDoc(null)} />
      )}
    </div>
  );
});
