import type { Company, Quotation, Voucher } from '../types.ts';

export function formatCurrency(amount: number, symbol = '₹'): string {
  const abs = Math.abs(amount || 0);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function formatLedgerBalance(balance: number, symbol = '₹'): string {
  const abs = Math.abs(balance || 0);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (balance === 0) return `${symbol}0.00`;
  return balance > 0 ? `${symbol}${formatted} Dr` : `${symbol}${formatted} Cr`;
}

export function exportToCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (cell: string | number) => {
    const s = String(cell ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildWhatsAppShareUrl(
  company: Company,
  docInfo: {
    docTitle: string;
    docNo: string;
    date: string;
    partyName: string;
    partyPhone?: string;
    items: Array<{ itemName: string; qty: number; unit: string; rate: number; amount: number }>;
    subtotal: number;
    gstTotal: number;
    discount: number;
    totalAmount: number;
  },
): string {
  const sym = company.currencySymbol || '₹';
  const lines = [
    `*${company.name}*`,
    `${docInfo.docTitle}: *${docInfo.docNo}*`,
    `Date: ${docInfo.date}`,
    `Party: ${docInfo.partyName}`,
    '',
    ...docInfo.items.map(
      (i, idx) => `${idx + 1}. ${i.itemName} (${i.qty} ${i.unit} × ${sym}${i.rate}) = ${sym}${i.amount.toFixed(2)}`,
    ),
    '',
    `Subtotal: ${sym}${docInfo.subtotal.toFixed(2)}`,
  ];
  if (docInfo.gstTotal > 0) lines.push(`Tax/GST: ${sym}${docInfo.gstTotal.toFixed(2)}`);
  if (docInfo.discount > 0) lines.push(`Discount: -${sym}${docInfo.discount.toFixed(2)}`);
  lines.push(`*Total: ${sym}${docInfo.totalAmount.toFixed(2)}*`);
  if (company.phone) lines.push(`Contact: ${company.phone}`);

  const cleanPhone = (docInfo.partyPhone || '').replace(/[^0-9]/g, '');
  const text = encodeURIComponent(lines.join('\n'));
  return cleanPhone ? `https://wa.me/${cleanPhone}?text=${text}` : `https://wa.me/?text=${text}`;
}

export function generateNextNumber(prefix: string, existingNumbers: string[]): string {
  const year = new Date().getFullYear();
  let maxSeq = 0;
  for (const num of existingNumbers) {
    const match = num.match(/(\d+)$/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (parsed > maxSeq) maxSeq = parsed;
    }
  }
  return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, '0')}`;
}

export function getInvoicePrintableData(voucher: Voucher) {
  return {
    docTitle: `${voucher.voucherType} Invoice`,
    docNo: voucher.voucherNo,
    date: voucher.date,
    partyName: voucher.partyName,
    partyPhone: voucher.partyPhone,
    items: voucher.items,
    subtotal: voucher.subtotal,
    gstTotal: voucher.gstTotal,
    discount: voucher.discount,
    totalAmount: voucher.totalAmount,
    notes: voucher.narration,
    paymentMode: voucher.paymentMode,
    createdByName: voucher.createdByName,
  };
}

export function getQuotationPrintableData(qtn: Quotation) {
  return {
    docTitle: 'Quotation / Estimate',
    docNo: qtn.quotationNo,
    date: qtn.date,
    validUntil: qtn.validUntil,
    partyName: qtn.partyName,
    partyPhone: qtn.partyPhone,
    items: qtn.items,
    subtotal: qtn.subtotal,
    gstTotal: qtn.gstTotal,
    discount: qtn.discount,
    totalAmount: qtn.totalAmount,
    notes: qtn.notes,
    createdByName: qtn.createdByName,
  };
}
