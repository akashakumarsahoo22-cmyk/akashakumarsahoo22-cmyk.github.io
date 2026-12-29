import React, { memo, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRightCircle,
  CheckCircle2,
  FileSpreadsheet,
  MessageCircle,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Company,
  Ledger,
  PaymentMode,
  Quotation,
  StockItem,
  UserRole,
  Voucher,
  VoucherLineItem,
} from '../types.ts';
import {
  convertQuotationToFinalSale,
  deleteQuotation,
  generateDocId,
  saveQuotation,
} from '../lib/dbService.ts';
import {
  buildWhatsAppShareUrl,
  formatCurrency,
  generateNextNumber,
  getInvoicePrintableData,
  getQuotationPrintableData,
} from '../lib/exportUtils.ts';
import { InvoicePreviewModal, type PrintableDocument } from './InvoicePreviewModal.tsx';

interface QuotationsViewProps {
  user: User;
  company: Company;
  role: UserRole;
  ledgers: Ledger[];
  stockItems: StockItem[];
  quotations: Quotation[];
  vouchers: Voucher[];
  onOpenQuickCreate: (kind: 'ledger' | 'item') => void;
  onOptimisticQuotationSave: (quotation: Quotation) => void;
  onOptimisticQuotationDelete: (quotationId: string) => void;
  onOptimisticQuotationConvert: (quotationId: string, voucher: Voucher) => void;
  onBackgroundSyncError: (msg: string) => void;
}

export const QuotationsView = memo(function QuotationsView({
  user,
  company,
  role,
  ledgers,
  stockItems,
  quotations,
  vouchers,
  onOpenQuickCreate,
  onOptimisticQuotationSave,
  onOptimisticQuotationDelete,
  onOptimisticQuotationConvert,
  onBackgroundSyncError,
}: QuotationsViewProps) {
  const sym = company.currencySymbol || '₹';
  const today = new Date().toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);

  const suggestedQtnNo = useMemo(
    () => generateNextNumber('QTN', quotations.map((q) => q.quotationNo)),
    [quotations],
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [quotationNo, setQuotationNo] = useState('');
  const [date, setDate] = useState(today);
  const [validUntil, setValidUntil] = useState(nextWeek);
  const [partyLedgerId, setPartyLedgerId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [discount, setDiscount] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ itemId: string; qty: string; rate: string }>>([
    { itemId: '', qty: '1', rate: '' },
  ]);

  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [previewDoc, setPreviewDoc] = useState<PrintableDocument | null>(null);

  // 1-Click Convert modal state
  const [convertTarget, setConvertTarget] = useState<Quotation | null>(null);
  const [convertLedgerId, setConvertLedgerId] = useState('');
  const [convertPaymentMode, setConvertPaymentMode] = useState<PaymentMode>('Cash');
  const [convertCashLedgerId, setConvertCashLedgerId] = useState('');

  const stockById = useMemo(() => new Map(stockItems.map((i) => [i.id, i])), [stockItems]);
  const ledgerById = useMemo(() => new Map(ledgers.map((l) => [l.id, l])), [ledgers]);
  const cashBankLedgers = useMemo(
    () => ledgers.filter((l) => l.group === 'Cash-in-Hand' || l.group === 'Bank Accounts'),
    [ledgers],
  );

  const computedLines: VoucherLineItem[] = useMemo(() => {
    const out: VoucherLineItem[] = [];
    for (const row of lines) {
      const item = stockById.get(row.itemId);
      if (!item) continue;
      const qty = Math.max(0, Number(row.qty) || 0);
      if (qty <= 0) continue;
      const rate = row.rate !== '' ? Number(row.rate) || 0 : item.sellingRate;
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
  }, [lines, stockById, company.gstEnabled]);

  const subtotal = computedLines.reduce((s, l) => s + l.qty * l.rate, 0);
  const gstTotal = computedLines.reduce((s, l) => s + l.gstAmount, 0);
  const discountNum = Math.max(0, Number(discount) || 0);
  const totalAmount = Math.max(0, subtotal + gstTotal - discountNum);

  const resetForm = () => {
    setEditingId(null);
    setQuotationNo('');
    setDate(today);
    setValidUntil(nextWeek);
    setPartyLedgerId('');
    setPartyName('');
    setPartyPhone('');
    setDiscount('0');
    setNotes('');
    setLines([{ itemId: '', qty: '1', rate: '' }]);
  };

  const loadForEdit = (q: Quotation) => {
    setEditingId(q.id);
    setQuotationNo(q.quotationNo);
    setDate(q.date);
    setValidUntil(q.validUntil);
    setPartyLedgerId(q.partyLedgerId || '');
    setPartyName(q.partyName);
    setPartyPhone(q.partyPhone || '');
    setDiscount(String(q.discount || 0));
    setNotes(q.notes || '');
    setLines(
      q.items.length > 0
        ? q.items.map((i) => ({ itemId: i.itemId, qty: String(i.qty), rate: String(i.rate) }))
        : [{ itemId: '', qty: '1', rate: '' }],
    );
    setErrorMsg('');
    setInfoMsg('');
  };

  const handleSaveQuotation = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    const finalPartyName = (partyName || ledgerById.get(partyLedgerId)?.name || '').trim();
    if (!finalPartyName) {
      setErrorMsg('Please enter or select a customer/party name.');
      return;
    }
    if (computedLines.length === 0) {
      setErrorMsg('Please add at least one item to the quotation.');
      return;
    }

    const qtnId = editingId || generateDocId('qtn');
    const isNew = !editingId;
    const finalQtnNo = (quotationNo || suggestedQtnNo).trim();
    const finalPhone = partyPhone || ledgerById.get(partyLedgerId)?.phone;
    const createdByEmail = (user.email || 'user@fisa.app').toLowerCase().slice(0, 254);
    const createdByName = (user.displayName || createdByEmail.split('@')[0] || 'User').slice(0, 120);

    const optimisticQuotation: Quotation = {
      id: qtnId,
      quotationNo: finalQtnNo,
      date,
      validUntil,
      partyLedgerId: partyLedgerId || undefined,
      partyName: finalPartyName,
      partyPhone: finalPhone,
      items: computedLines,
      subtotal,
      gstTotal,
      discount: discountNum,
      totalAmount,
      notes: notes.trim() || undefined,
      status: 'Sent',
      createdByUid: user.uid,
      createdByEmail,
      createdByName,
    };

    // Instant 0ms UI update
    onOptimisticQuotationSave(optimisticQuotation);
    setInfoMsg(
      `Estimate ${finalQtnNo} saved. Live stock and accounting balances were NOT modified.`,
    );
    resetForm();

    // Background cloud sync
    saveQuotation(company.id, user, {
      id: qtnId,
      isNew,
      quotationNo: finalQtnNo,
      date,
      validUntil,
      partyLedgerId: partyLedgerId || undefined,
      partyName: finalPartyName,
      partyPhone: finalPhone,
      items: computedLines,
      subtotal,
      gstTotal,
      discount: discountNum,
      totalAmount,
      notes,
      status: 'Sent',
    }).catch((err: unknown) => {
      onBackgroundSyncError(err instanceof Error ? err.message : 'Failed to sync quotation to cloud.');
    });
  };

  const startConvert = (q: Quotation) => {
    setConvertTarget(q);
    setConvertLedgerId(q.partyLedgerId || ledgers[0]?.id || '');
    setConvertPaymentMode('Cash');
    setConvertCashLedgerId(cashBankLedgers[0]?.id || '');
    setErrorMsg('');
  };

  const confirmConvert = () => {
    if (!convertTarget) return;
    const chosenParty = ledgerById.get(convertLedgerId);
    if (!chosenParty) {
      setErrorMsg('Please select a Party Ledger (or create one via Quick Party) to post the final sale.');
      return;
    }

    const targetQtn = convertTarget;
    const nextInvNo = generateNextNumber(
      'INV',
      vouchers.filter((v) => v.voucherType === 'Sales').map((v) => v.voucherNo),
    );
    const payLedger = convertPaymentMode === 'Credit' ? undefined : ledgerById.get(convertCashLedgerId);
    const voucherId = generateDocId('vch');
    const timestampIso = new Date().toISOString();
    const createdByEmail = (user.email || 'user@fisa.app').toLowerCase().slice(0, 254);
    const createdByName = (user.displayName || createdByEmail.split('@')[0] || 'User').slice(0, 120);

    let profitAmount = 0;
    const enrichedItems = targetQtn.items.map((line) => {
      const liveItem = stockById.get(line.itemId);
      const pRate = liveItem ? liveItem.purchaseRate : line.purchaseRate || 0;
      profitAmount += (line.rate - pRate) * line.qty;
      return { ...line, purchaseRate: pRate };
    });
    profitAmount -= targetQtn.discount || 0;

    const optimisticVoucher: Voucher = {
      id: voucherId,
      voucherType: 'Sales',
      voucherNo: nextInvNo,
      date: today,
      timestampIso,
      partyLedgerId: chosenParty.id,
      partyName: chosenParty.name,
      partyPhone: targetQtn.partyPhone || chosenParty.phone,
      paymentLedgerId: payLedger?.id,
      paymentLedgerName: payLedger?.name,
      paymentMode: convertPaymentMode,
      items: enrichedItems,
      subtotal: targetQtn.subtotal,
      gstTotal: targetQtn.gstTotal,
      discount: targetQtn.discount,
      totalAmount: targetQtn.totalAmount,
      profitAmount,
      narration: `Converted from Quotation ${targetQtn.quotationNo}`,
      sourceQuotationId: targetQtn.id,
      createdByUid: user.uid,
      createdByEmail,
      createdByName,
    };

    // Instant 0ms UI update, stock deduction, and preview
    onOptimisticQuotationConvert(targetQtn.id, optimisticVoucher);
    setConvertTarget(null);
    setInfoMsg(`Converted ${targetQtn.quotationNo} into final Sales Invoice ${nextInvNo} and deducted live stock.`);
    setPreviewDoc(getInvoicePrintableData(optimisticVoucher));

    // Background cloud commit
    convertQuotationToFinalSale(company.id, user, targetQtn, {
      voucherId,
      timestampIso,
      voucherNo: nextInvNo,
      partyLedgerId: chosenParty.id,
      partyName: chosenParty.name,
      partyPhone: targetQtn.partyPhone || chosenParty.phone,
      paymentMode: convertPaymentMode,
      paymentLedgerId: payLedger?.id,
      paymentLedgerName: payLedger?.name,
      stockItemsById: stockById,
    }).catch((err: unknown) => {
      onBackgroundSyncError(err instanceof Error ? err.message : 'Failed to sync converted sale to cloud.');
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Quotation / Demo Estimate Mode</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Share pricing estimates before buying — zero impact on live inventory or accounting until converted.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenQuickCreate('ledger')}
          className="px-3.5 py-2 rounded-xl bg-white border border-sky-200 text-xs font-semibold text-sky-700 hover:bg-sky-50 whitespace-nowrap"
        >
          + Quick Party (Alt+C)
        </button>
      </div>

      {/* Non-posting guarantee callout */}
      <div className="rounded-2xl bg-sky-50/90 border border-sky-200 px-5 py-3.5 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Non-Posting Estimate Mode:</strong> Creating, editing, or printing a Quotation never deducts live stock or changes party balances. Click <strong>Convert to Final Sale</strong> when the customer confirms.
        </span>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}
      {infoMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800">
          {infoMsg}
        </div>
      )}

      {/* Quotation Builder */}
      <form onSubmit={handleSaveQuotation} className="glass-surface rounded-2xl border border-sky-200/80 p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200/70 pb-3">
          <h3 className="text-base font-bold text-slate-900">
            {editingId ? `Edit Estimate ${quotationNo}` : 'Create New Quotation'}
          </h3>
          <span className="text-xs font-mono text-slate-500">No: {quotationNo || suggestedQtnNo}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Link Existing Party (Optional)</label>
            <select
              value={partyLedgerId}
              onChange={(e) => {
                const id = e.target.value;
                setPartyLedgerId(id);
                const l = ledgerById.get(id);
                if (l) {
                  setPartyName(l.name);
                  if (l.phone) setPartyPhone(l.phone);
                }
              }}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
            >
              <option value="">Walk-in / Custom Customer</option>
              {ledgers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name *</label>
            <input
              type="text"
              required
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              placeholder="Customer name"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer Phone</label>
            <input
              type="text"
              value={partyPhone}
              onChange={(e) => setPartyPhone(e.target.value)}
              placeholder="WhatsApp / Mobile"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-2.5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Valid Until</label>
              <input
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="w-full px-2.5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white/80">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-sky-50/70 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-3 text-left font-semibold min-w-[220px]">Item</th>
                <th className="py-2.5 px-3 text-right font-semibold w-28">Qty</th>
                <th className="py-2.5 px-3 text-right font-semibold w-32">Quoted Rate ({sym})</th>
                {company.gstEnabled && <th className="py-2.5 px-3 text-right font-semibold w-24">GST</th>}
                <th className="py-2.5 px-3 text-right font-semibold w-32">Total</th>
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
                        onChange={(e) => {
                          const chosen = stockById.get(e.target.value);
                          setLines((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? { ...r, itemId: e.target.value, rate: chosen ? String(chosen.sellingRate) : '' }
                                : r,
                            ),
                          );
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                      >
                        <option value="">Select Item...</option>
                        {stockItems.map((si) => (
                          <option key={si.id} value={si.id}>
                            {si.name} (Ref Stock: {si.currentStock} {si.unit})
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
                          setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))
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
                          setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, rate: e.target.value } : r)))
                        }
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 text-right font-mono text-xs"
                      />
                    </td>
                    {company.gstEnabled && (
                      <td className="p-2 text-right font-mono text-slate-600 tabular-nums">{gstPct}%</td>
                    )}
                    <td className="p-2 text-right font-mono font-semibold tabular-nums">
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
          <span>Add Item</span>
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-200/70 items-end">
          <div className="lg:col-span-6">
            <label className="block text-xs font-medium text-slate-700 mb-1">Estimate Terms / Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Delivery timeline, validity terms..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
            />
          </div>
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
          <div className="lg:col-span-4 flex flex-wrap items-center justify-between gap-3 bg-white/80 rounded-xl border border-sky-200 px-4 py-3">
            <div>
              <div className="text-[11px] text-slate-500">Estimated Total</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatCurrency(totalAmount, sym)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                {editingId ? 'Update Estimate' : 'Save Quotation'}
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Quotations List */}
      <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
        <div className="p-4 border-b border-sky-100">
          <h3 className="text-sm font-bold text-slate-900">Saved Quotations ({quotations.length})</h3>
        </div>
        {quotations.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            <FileSpreadsheet className="w-8 h-8 text-sky-400 mx-auto mb-2" />
            No quotations created yet. Build an estimate above to show customers total pricing before billing.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-sky-50/70 border-b border-sky-100 text-slate-600">
                  <th className="py-2.5 px-4 text-left font-semibold">Estimate No</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Customer</th>
                  <th className="py-2.5 px-4 text-left font-semibold">Status</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Estimated Total</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quotations.map((q) => {
                  const isConverted = q.status === 'Converted';
                  const waUrl = buildWhatsAppShareUrl(company, {
                    docTitle: 'Quotation / Estimate',
                    docNo: q.quotationNo,
                    date: q.date,
                    partyName: q.partyName,
                    partyPhone: q.partyPhone,
                    items: q.items,
                    subtotal: q.subtotal,
                    gstTotal: q.gstTotal,
                    discount: q.discount,
                    totalAmount: q.totalAmount,
                  });
                  return (
                    <tr key={q.id} className="hover:bg-sky-50/40">
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900">{q.quotationNo}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {q.date} · Valid {q.validUntil}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{q.partyName}</div>
                        <div className="text-[11px] text-slate-500">
                          {q.items.length} items · by {q.createdByName}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {isConverted ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Converted ({q.convertedVoucherNo})
                          </span>
                        ) : (
                          <span className="text-sky-700 font-medium">{q.status} (Non-Posting)</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                        {formatCurrency(q.totalAmount, sym)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          {!isConverted && (
                            <button
                              type="button"
                              onClick={() => startConvert(q)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <ArrowRightCircle className="w-3.5 h-3.5" />
                              <span>Convert to Final Sale</span>
                            </button>
                          )}
                          {!isConverted && (
                            <button
                              type="button"
                              onClick={() => loadForEdit(q)}
                              className="px-2.5 py-1.5 rounded-lg text-slate-700 hover:bg-slate-100 font-medium"
                            >
                              Edit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDoc({
                                ...getQuotationPrintableData(q),
                                isNonPostingEstimate: true,
                              })
                            }
                            className="p-1.5 rounded-lg text-sky-700 hover:bg-sky-100"
                            title="Print Estimate"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-tactile p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100"
                            title="Share Estimate on WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          {role === 'owner' && (
                            <button
                              type="button"
                              onClick={() => {
                                onOptimisticQuotationDelete(q.id);
                                deleteQuotation(company.id, q.id).catch((err: unknown) => {
                                  onBackgroundSyncError(
                                    err instanceof Error ? err.message : 'Failed to delete quotation in cloud.',
                                  );
                                });
                              }}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50"
                              title="Delete Quotation"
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

      {/* 1-Click Convert Confirmation Modal */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-emerald-200 max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Convert to Final Sale</h3>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setConvertTarget(null)}
                onClick={() => setConvertTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Converting <strong>{convertTarget.quotationNo}</strong> ({formatCurrency(convertTarget.totalAmount, sym)}) will create a final Sales Invoice and automatically deduct the quoted quantities from live inventory.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Post To Party Ledger *</label>
              <select
                value={convertLedgerId}
                onChange={(e) => setConvertLedgerId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              >
                <option value="">Select Party Ledger...</option>
                {ledgers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.group})
                  </option>
                ))}
              </select>
              {ledgers.length === 0 && (
                <button
                  type="button"
                  onPointerDown={(e) => e.button === 0 && onOpenQuickCreate('ledger')}
                  onClick={() => onOpenQuickCreate('ledger')}
                  className="mt-1.5 text-xs text-sky-700 font-semibold hover:underline"
                >
                  + Create a Party Ledger first
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode</label>
              <select
                value={convertPaymentMode}
                onChange={(e) => setConvertPaymentMode(e.target.value as PaymentMode)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              >
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Credit">Credit (On Account)</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>

            {convertPaymentMode !== 'Credit' && cashBankLedgers.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Deposit Account</label>
                <select
                  value={convertCashLedgerId || cashBankLedgers[0]?.id || ''}
                  onChange={(e) => setConvertCashLedgerId(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                >
                  {cashBankLedgers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setConvertTarget(null)}
                onClick={() => setConvertTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmConvert}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                Confirm &amp; Deduct Stock
              </button>
            </div>
          </div>
        </div>
      )}

      {previewDoc && (
        <InvoicePreviewModal company={company} docData={previewDoc} onClose={() => setPreviewDoc(null)} />
      )}
    </div>
  );
});
