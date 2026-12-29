import { memo, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, Printer, Receipt, FileText, X } from 'lucide-react';
import type { Company } from '../types.ts';
import { buildWhatsAppShareUrl, formatCurrency } from '../lib/exportUtils.ts';

export interface PrintableDocument {
  docTitle: string;
  docNo: string;
  date: string;
  validUntil?: string;
  partyName: string;
  partyPhone?: string;
  paymentMode?: string;
  items: Array<{
    itemName: string;
    sku?: string;
    unit: string;
    qty: number;
    rate: number;
    gstRate: number;
    gstAmount: number;
    amount: number;
  }>;
  subtotal: number;
  gstTotal: number;
  discount: number;
  totalAmount: number;
  notes?: string;
  createdByName: string;
  isNonPostingEstimate?: boolean;
}

interface InvoicePreviewModalProps {
  company: Company;
  docData: PrintableDocument;
  onClose: () => void;
}

export const InvoicePreviewModal = memo(function InvoicePreviewModal({
  company,
  docData,
  onClose,
}: InvoicePreviewModalProps) {
  const [format, setFormat] = useState<'a4' | 'thermal'>('a4');
  const sym = company.currencySymbol || '₹';
  const waUrl = buildWhatsAppShareUrl(company, docData);

  useEffect(() => {
    document.body.classList.add('printing-invoice');
    return () => {
      document.body.classList.remove('printing-invoice');
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0">
      <div className="bg-white rounded-2xl border border-sky-200 max-w-4xl w-full shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Toolbar (no-print) */}
        <div className="no-print px-6 py-4 bg-sky-50 border-b border-sky-100 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 pr-3 border-r border-sky-200">
              <img
                src="/assets/aistudio/image_c9c4b518.png"
                alt="FISA Logo"
                className="w-7 h-7 rounded-[10px] object-contain bg-white border border-sky-200 p-0.5 shrink-0"
              />
              <div>
                <div className="font-display text-xs font-bold text-slate-900 leading-none">FISA</div>
                <div className="text-[10px] text-slate-500">Flow, Inventory, Stock &amp; Accounting</div>
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 bg-white rounded-xl border border-sky-200">
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setFormat('a4')}
                onClick={() => setFormat('a4')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                  format === 'a4' ? 'bg-sky-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>A4 Invoice</span>
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setFormat('thermal')}
                onClick={() => setFormat('thermal')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                  format === 'thermal' ? 'bg-sky-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>80mm Thermal</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-tactile px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Share WhatsApp</span>
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && onClose()}
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-100/70 flex justify-center">
          {format === 'a4' ? (
            <div className="bg-white w-full max-w-[760px] p-8 rounded-xl border border-slate-200 shadow-xs text-slate-900">
              <div className="flex items-start justify-between gap-6 border-b border-slate-200 pb-6">
                <div className="flex items-start gap-4">
                  <img
                    src={company.logoDataUrl || '/assets/aistudio/image_c9c4b518.png'}
                    alt={company.logoDataUrl ? company.name : 'FISA Logo'}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-xl object-contain border border-slate-200 bg-white p-1 shrink-0"
                  />
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">{company.name}</h2>
                    {company.address && <p className="text-xs text-slate-600 mt-1 max-w-sm">{company.address}</p>}
                    <div className="text-xs text-slate-600 mt-1 space-x-2">
                      {company.phone && <span>Phone: {company.phone}</span>}
                      {company.gstEnabled && company.gstin && <span>· GSTIN: {company.gstin}</span>}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-lg font-bold text-sky-700">{docData.docTitle}</div>
                  <div className="inline-flex items-center justify-end gap-1.5 text-[10px] font-medium text-slate-500 mt-0.5">
                    <img
                      src="/assets/aistudio/image_c9c4b518.png"
                      alt="FISA"
                      className="w-4 h-4 rounded-[4px] object-contain bg-white border border-slate-200"
                    />
                    <span>FISA · Flow, Inventory, Stock &amp; Accounting</span>
                  </div>
                  <div className="text-xs font-mono text-slate-700 mt-1">#{docData.docNo}</div>
                  <div className="text-xs text-slate-500 mt-1">Date: {docData.date}</div>
                  {docData.validUntil && (
                    <div className="text-xs text-slate-500">Valid Until: {docData.validUntil}</div>
                  )}
                </div>
              </div>

              {docData.isNonPostingEstimate && (
                <div className="mt-4 px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900">
                  Estimate / Demo Quotation only. Stock and accounting balances are not affected until converted to final invoice.
                </div>
              )}

              <div className="mt-5 grid grid-cols-2 gap-4 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                  <div className="text-slate-500">Billed To</div>
                  <div className="font-semibold text-slate-900 text-sm mt-0.5">{docData.partyName}</div>
                  {docData.partyPhone && <div className="text-slate-600 mt-0.5">Phone: {docData.partyPhone}</div>}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 text-right">
                  <div className="text-slate-500">Prepared By</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{docData.createdByName}</div>
                  {docData.paymentMode && <div className="text-slate-600 mt-0.5">Mode: {docData.paymentMode}</div>}
                </div>
              </div>

              {docData.items.length > 0 && (
                <div className="mt-6 overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-y border-slate-200 bg-slate-50 text-slate-600">
                        <th className="py-2.5 px-2 text-left font-semibold">#</th>
                        <th className="py-2.5 px-2 text-left font-semibold">Item Description</th>
                        <th className="py-2.5 px-2 text-right font-semibold">Qty</th>
                        <th className="py-2.5 px-2 text-right font-semibold">Rate</th>
                        {company.gstEnabled && <th className="py-2.5 px-2 text-right font-semibold">GST</th>}
                        <th className="py-2.5 px-2 text-right font-semibold">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {docData.items.map((item, idx) => (
                        <tr key={`${item.itemName}-${idx}`}>
                          <td className="py-2.5 px-2 text-slate-500 tabular-nums">{idx + 1}</td>
                          <td className="py-2.5 px-2 font-medium text-slate-900">
                            {item.itemName}
                            {item.sku && <span className="text-slate-400 ml-1.5 font-mono">({item.sku})</span>}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums">
                            {item.qty} {item.unit}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums font-mono">
                            {formatCurrency(item.rate, sym)}
                          </td>
                          {company.gstEnabled && (
                            <td className="py-2.5 px-2 text-right tabular-nums text-slate-600">
                              {item.gstRate}% ({formatCurrency(item.gstAmount, sym)})
                            </td>
                          )}
                          <td className="py-2.5 px-2 text-right tabular-nums font-mono font-semibold">
                            {formatCurrency(item.amount, sym)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="mt-6 flex flex-col sm:flex-row justify-between items-start gap-6 border-t border-slate-200 pt-5">
                <div className="text-xs text-slate-600 max-w-sm">
                  {docData.notes && (
                    <div>
                      <span className="font-semibold text-slate-800">Notes: </span>
                      {docData.notes}
                    </div>
                  )}
                </div>
                <div className="w-full sm:w-64 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">{formatCurrency(docData.subtotal, sym)}</span>
                  </div>
                  {docData.gstTotal > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Tax / GST</span>
                      <span className="font-mono tabular-nums">{formatCurrency(docData.gstTotal, sym)}</span>
                    </div>
                  )}
                  {docData.discount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount</span>
                      <span className="font-mono tabular-nums">-{formatCurrency(docData.discount, sym)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-bold text-slate-900 border-t border-slate-200 pt-2">
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">{formatCurrency(docData.totalAmount, sym)}</span>
                  </div>
                </div>
              </div>
              <div className="mt-6 pt-3 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[10px] text-slate-400">
                <img
                  src="/assets/aistudio/image_c9c4b518.png"
                  alt="FISA"
                  className="w-3.5 h-3.5 rounded-[4px] object-contain"
                />
                <span>Generated with FISA — Flow, Inventory, Stock &amp; Accounting</span>
              </div>
            </div>
          ) : (
            /* 80mm Thermal Receipt Layout */
            <div className="bg-white w-[320px] p-4 rounded-lg border border-slate-300 font-mono text-xs text-slate-900 shadow-xs">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <div className="font-bold text-sm">{company.name}</div>
                {company.address && <div className="text-[11px] text-slate-600 mt-0.5">{company.address}</div>}
                {company.phone && <div className="text-[11px] text-slate-600">Tel: {company.phone}</div>}
                {company.gstEnabled && company.gstin && (
                  <div className="text-[11px] text-slate-600">GSTIN: {company.gstin}</div>
                )}
              </div>

              <div className="py-2.5 border-b border-dashed border-slate-300 space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="font-semibold">{docData.docTitle}</span>
                  <span>#{docData.docNo}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Date: {docData.date}</span>
                  {docData.paymentMode && <span>{docData.paymentMode}</span>}
                </div>
                <div>Party: {docData.partyName}</div>
              </div>

              {docData.items.length > 0 && (
                <div className="py-2.5 border-b border-dashed border-slate-300 space-y-1.5">
                  {docData.items.map((item, idx) => (
                    <div key={`${item.itemName}-${idx}`}>
                      <div className="font-semibold">{item.itemName}</div>
                      <div className="flex justify-between text-[11px] text-slate-700">
                        <span>
                          {item.qty} {item.unit} × {sym}
                          {item.rate.toFixed(2)}
                        </span>
                        <span className="tabular-nums">{formatCurrency(item.amount, sym)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="py-2.5 space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{formatCurrency(docData.subtotal, sym)}</span>
                </div>
                {docData.gstTotal > 0 && (
                  <div className="flex justify-between">
                    <span>GST</span>
                    <span className="tabular-nums">{formatCurrency(docData.gstTotal, sym)}</span>
                  </div>
                )}
                {docData.discount > 0 && (
                  <div className="flex justify-between">
                    <span>Discount</span>
                    <span className="tabular-nums">-{formatCurrency(docData.discount, sym)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm border-t border-dashed border-slate-300 pt-2 mt-1">
                  <span>TOTAL</span>
                  <span className="tabular-nums">{formatCurrency(docData.totalAmount, sym)}</span>
                </div>
              </div>

              <div className="text-center text-[10px] text-slate-500 border-t border-dashed border-slate-300 pt-2 space-y-0.5">
                <div>{docData.isNonPostingEstimate ? 'ESTIMATE ONLY — NOT A TAX INVOICE' : 'Thank you for your business!'}</div>
                <div className="text-[9px] text-slate-400">FISA · Flow, Inventory, Stock &amp; Accounting</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
});
