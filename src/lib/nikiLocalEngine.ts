import type { Company, Ledger, Quotation, StockItem, UserRole, Voucher } from '../types.ts';
import { formatCurrency, formatLedgerBalance } from './exportUtils.ts';

interface LocalNikiContext {
  company: Company | null;
  role: UserRole;
  ledgers: Ledger[];
  stockItems: StockItem[];
  vouchers: Voucher[];
  quotations: Quotation[];
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function isAppFounderQuery(lower: string): boolean {
  if (/akasha(\s+kumar\s+sahoo)?/i.test(lower)) return true;

  // Match explicit questions about who created/built/owns THIS app/software
  if (
    /(who\s+(created|made|built|developed|owns)|kisne\s+banaya|ke\s+banai|tume\s+kie|founder\s+kaun|owner\s+kaun|creator\s+kaun|developer\s+kaun|is\s+app\s+ka|this\s+app|\bfisa?\b|\bfist\b|flow[,\s]+inventory|niki\s+(ko|was))/i.test(
      lower,
    ) &&
    /(founder|creator|owner|developer|created|made|built|banaya|akasha|app|\bfisa?\b|\bfist\b|flow[,\s]+inventory)/i.test(lower)
  ) {
    // Avoid hijacking general world questions like "who created python" or "who is the founder of microsoft"
    if (/(founder|creator|owner)\s+of\s+(?!this\s+app|fisa|fis|fist|flow[,\s]+inventory|niki|the\s+app)[a-z0-9]+/i.test(lower)) {
      return false;
    }
    return true;
  }

  if (/^(who\s+is\s+the\s+(founder|owner|creator|developer)|founder\??|owner\??|creator\??)[?!. ]*$/i.test(lower)) {
    return true;
  }

  return false;
}

function parseRequestedDate(q: string, vouchers: Voucher[]): { isoDate: string; label: string } | null {
  const lower = q.toLowerCase();
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const yesterdayIso = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);

  if (/\b(today|today's|aaj|aajka|aaji|ajira)\b/.test(lower)) {
    return { isoDate: todayIso, label: `Today (${todayIso})` };
  }
  if (/\b(yesterday|yesterday's|kal|gata\s*kali|kali)\b/.test(lower)) {
    return { isoDate: yesterdayIso, label: `Yesterday (${yesterdayIso})` };
  }

  // ISO format YYYY-MM-DD
  const isoMatch = lower.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    const iso = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    return { isoDate: iso, label: iso };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = lower.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (dmyMatch) {
    const iso = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    return { isoDate: iso, label: iso };
  }

  // "12 December" or "December 12"
  const monthNames = Object.keys(MONTH_MAP).join('|');
  const dmText = lower.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})(?:\\s+(20\\d{2}))?\\b`));
  if (dmText) {
    const day = dmText[1].padStart(2, '0');
    const mon = MONTH_MAP[dmText[2]];
    const year = dmText[3] || vouchers[0]?.date.slice(0, 4) || String(now.getFullYear());
    const iso = `${year}-${mon}-${day}`;
    return { isoDate: iso, label: `${dmText[1]} ${dmText[2].charAt(0).toUpperCase() + dmText[2].slice(1)} ${year}` };
  }

  const mdText = lower.match(new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`));
  if (mdText) {
    const mon = MONTH_MAP[mdText[1]];
    const day = mdText[2].padStart(2, '0');
    const year = mdText[3] || vouchers[0]?.date.slice(0, 4) || String(now.getFullYear());
    const iso = `${year}-${mon}-${day}`;
    return { isoDate: iso, label: `${mdText[2]} ${mdText[1].charAt(0).toUpperCase() + mdText[1].slice(1)} ${year}` };
  }

  return null;
}

export function tryAnswerLocally(query: string, ctx: LocalNikiContext): string | null {
  const q = query.trim();
  const lower = q.toLowerCase();
  const sym = ctx.company?.currencySymbol || '₹';

  // Priority 1A: Founder & Creator knowledge (always works offline/zero quota)
  if (isAppFounderQuery(lower)) {
    return [
      'Founder & Creator Details:',
      '• Name: Akasha Kumar Sahoo',
      '• Father: Santosh Kumar Sahoo',
      '• Mother: Sanjubala Sahoo',
      '• Birth Place & Date: Nayagarh, Odisha — 06/03/2010',
    ].join('\n');
  }

  // Priority 1B: Active Company Name / Profile / Role
  if (
    /(company name|active company|which company|meri company|business name|my company|gstin|financial year)/i.test(
      lower,
    )
  ) {
    if (!ctx.company) {
      return 'No company is selected right now. Please create or select a company under "Companies & Team" so I can read your live business data.';
    }
    return [
      `Active Company: ${ctx.company.name}`,
      `• Financial Year: ${ctx.company.financialYear}`,
      `• Tax Mode: ${ctx.company.gstEnabled ? `GST Enabled${ctx.company.gstin ? ` (${ctx.company.gstin})` : ''}` : 'Non-GST'}`,
      `• Your Access Role: ${ctx.role === 'owner' ? 'Owner / Admin' : 'Staff / Operator'}`,
      `• Totals: ${ctx.ledgers.length} ledgers, ${ctx.stockItems.length} stock items, ${ctx.vouchers.length} vouchers`,
    ].join('\n');
  }

  // Priority 1C: Low Stock Alerts
  if (/(low stock|low-stock|kam stock|out of stock|stock alert|reorder|shortage)/i.test(lower)) {
    if (!ctx.company) {
      return 'No company is selected right now. Please create or select a company first to check low-stock alerts.';
    }
    const lowItems = ctx.stockItems.filter((i) => i.currentStock <= i.lowStockLimit);
    if (ctx.stockItems.length === 0) {
      return `No stock items have been added to ${ctx.company.name} yet.`;
    }
    if (lowItems.length === 0) {
      return `Great news! All ${ctx.stockItems.length} stock items in ${ctx.company.name} are comfortably above their low-stock limits.`;
    }
    const lines = lowItems
      .slice(0, 12)
      .map((i) => `• ${i.name}: ${i.currentStock} ${i.unit} left (Alert limit: ${i.lowStockLimit})`);
    return [
      `Low-Stock Items (${lowItems.length} total):`,
      ...lines,
      lowItems.length > 12 ? `...and ${lowItems.length - 12} more items.` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  // Priority 1D: Pending Customer Payments / Receivables / Payables / Balances
  if (
    /(pending\s*(balance|balances|payment|payments|amount|dues?|udhar|baki)|receivable|payable|customer\s*balance|party\s*balance|outstanding\s*(balance|payment|dues?)|paisa\s*lena|lena\s*hai|dena\s*hai)/i.test(
      lower,
    )
  ) {
    if (!ctx.company) {
      return 'No company is selected right now. Please select a company to view pending balances.';
    }
    const debtors = ctx.ledgers.filter((l) => l.group === 'Sundry Debtors' && l.currentBalance > 0);
    const creditors = ctx.ledgers.filter((l) => l.group === 'Sundry Creditors' && l.currentBalance < 0);
    const totalRecv = debtors.reduce((s, l) => s + l.currentBalance, 0);
    const totalPay = creditors.reduce((s, l) => s + Math.abs(l.currentBalance), 0);

    if (debtors.length === 0 && creditors.length === 0) {
      return `No pending customer receivables or supplier payables found in ${ctx.company.name}.`;
    }

    const parts: string[] = [];
    if (debtors.length > 0) {
      parts.push(`Pending Customer Receivables (Total ${formatCurrency(totalRecv, sym)}):`);
      debtors
        .sort((a, b) => b.currentBalance - a.currentBalance)
        .slice(0, 10)
        .forEach((d) => {
          parts.push(`• ${d.name}: ${formatCurrency(d.currentBalance, sym)}${d.phone ? ` (${d.phone})` : ''}`);
        });
    }
    if (creditors.length > 0) {
      parts.push(`\nSupplier Payables (Total ${formatCurrency(totalPay, sym)}):`);
      creditors
        .sort((a, b) => a.currentBalance - b.currentBalance)
        .slice(0, 8)
        .forEach((c) => {
          parts.push(`• ${c.name}: ${formatCurrency(Math.abs(c.currentBalance), sym)}`);
        });
    }
    return parts.join('\n');
  }

  if (!ctx.company) {
    return null;
  }

  // Priority 1E: Top-Selling Items
  if (/(top selling|top-selling|best selling|most sold|sabse jyada|highest selling)/i.test(lower)) {
    const salesMap = new Map<string, { name: string; qty: number; unit: string; revenue: number }>();
    ctx.vouchers
      .filter((v) => v.voucherType === 'Sales')
      .forEach((v) => {
        v.items.forEach((it) => {
          const key = it.itemId || it.itemName.toLowerCase();
          const prev = salesMap.get(key) || { name: it.itemName, qty: 0, unit: it.unit, revenue: 0 };
          prev.qty += it.qty;
          prev.revenue += it.amount;
          salesMap.set(key, prev);
        });
      });

    const ranked = Array.from(salesMap.values()).sort((a, b) => b.revenue - a.revenue);
    if (ranked.length === 0) {
      return `No sales items have been recorded in ${ctx.company.name} yet.`;
    }
    return [
      `Top-Selling Items in ${ctx.company.name}:`,
      ...ranked
        .slice(0, 8)
        .map((r, idx) => `${idx + 1}. ${r.name} — ${r.qty} ${r.unit} sold (${formatCurrency(r.revenue, sym)})`),
    ].join('\n');
  }

  // Priority 1F: Specific Stock Item Lookup or General Stock Levels / Summary
  const matchedStock = ctx.stockItems.find((item) => {
    const cleanName = item.name.trim().toLowerCase();
    const cleanSku = item.sku?.trim().toLowerCase() || '';
    const nameMatch =
      cleanName.length >= 2 &&
      new RegExp(`(^|[^a-z0-9])${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(lower);
    const skuMatch =
      cleanSku.length >= 2 &&
      new RegExp(`(^|[^a-z0-9])${cleanSku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(lower);
    return nameMatch || skuMatch;
  });
  if (matchedStock) {
    return [
      `Stock Details for ${matchedStock.name}:`,
      `• Live Closing Stock: ${matchedStock.currentStock} ${matchedStock.unit}`,
      `• Group: ${matchedStock.groupName}`,
      `• Selling Rate: ${formatCurrency(matchedStock.sellingRate, sym)}`,
      ...(ctx.role === 'owner' ? [`• Purchase Rate: ${formatCurrency(matchedStock.purchaseRate, sym)}`] : []),
      `• Low-Stock Alert Limit: ${matchedStock.lowStockLimit} ${matchedStock.unit}`,
    ].join('\n');
  }

  if (/(stock summary|stock level|stock levels|inventory|kitna stock|stock batao|total stock|all stock|live stock)/i.test(lower)) {
    if (ctx.stockItems.length === 0) {
      return `Your inventory in ${ctx.company.name} is currently empty. Add stock items from the Inventory tab.`;
    }
    const lowCount = ctx.stockItems.filter((i) => i.currentStock <= i.lowStockLimit).length;
    const saleValue = ctx.stockItems.reduce((s, i) => s + Math.max(0, i.currentStock) * i.sellingRate, 0);
    const lines = ctx.stockItems
      .slice(0, 10)
      .map((i) => `• ${i.name}: ${i.currentStock} ${i.unit} @ ${formatCurrency(i.sellingRate, sym)}`);
    return [
      `Live Stock Summary (${ctx.stockItems.length} items, ${lowCount} low-stock):`,
      `• Total Sale Valuation: ${formatCurrency(saleValue, sym)}`,
      ...lines,
      ctx.stockItems.length > 10 ? `...showing top 10 of ${ctx.stockItems.length} items.` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  // Priority 1G: Specific Party Ledger Lookup
  const matchedLedger = ctx.ledgers.find((l) => {
    const cleanName = l.name.trim().toLowerCase();
    return (
      cleanName.length >= 3 &&
      new RegExp(`(^|[^a-z0-9])${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(lower)
    );
  });
  if (matchedLedger && !/(sale|sales|purchase|bill|invoice|receipt|payment)/i.test(lower)) {
    return [
      `Ledger: ${matchedLedger.name} (${matchedLedger.group})`,
      `• Current Balance: ${formatLedgerBalance(matchedLedger.currentBalance, sym)}`,
      ...(matchedLedger.phone ? [`• Phone: ${matchedLedger.phone}`] : []),
    ].join('\n');
  }

  // Priority 1H: Date-Wise Sales / Purchase / Vouchers Query (only trigger when date OR clear local business voucher intent)
  const parsedDate = parseRequestedDate(q, ctx.vouchers);
  const hasBusinessVoucherIntent =
    /\b(sales?|becha|bikri|purchases?|kharid|kharidi|vouchers?|day\s*book|receipts?|payments?)\b/i.test(lower) ||
    (/(invoice|invoices|bill|bills|summary)/i.test(lower) &&
      /(today|aaj|yesterday|kal|my|our|mera|show|list|batao|total|sales|purchase|business|company)/i.test(lower));

  if ((parsedDate && hasBusinessVoucherIntent) || (parsedDate && /\b(kya\s+hua|report|data|entries)\b/i.test(lower)) || hasBusinessVoucherIntent) {
    const targetVouchers = parsedDate
      ? ctx.vouchers.filter((v) => v.date === parsedDate.isoDate)
      : ctx.vouchers;

    const wantPurchaseOnly = /(purchase|purchases|kharid|kharidi)/i.test(lower) && !/(sale|sales|becha|bikri)/i.test(lower);
    const wantSalesOnly = /(sale|sales|becha|bikri)/i.test(lower) && !/(purchase|purchases|kharid|kharidi)/i.test(lower);

    const filtered = targetVouchers.filter((v) => {
      if (wantSalesOnly) return v.voucherType === 'Sales';
      if (wantPurchaseOnly) return v.voucherType === 'Purchase';
      return true;
    });

    const dateHeading = parsedDate ? parsedDate.label : 'All Recorded Dates';

    if (filtered.length === 0) {
      return `No ${wantSalesOnly ? 'sales' : wantPurchaseOnly ? 'purchase' : 'voucher'} entries were found for ${dateHeading} in ${ctx.company.name}.`;
    }

    const salesSum = filtered.filter((v) => v.voucherType === 'Sales').reduce((s, v) => s + v.totalAmount, 0);
    const purchaseSum = filtered.filter((v) => v.voucherType === 'Purchase').reduce((s, v) => s + v.totalAmount, 0);
    const receiptSum = filtered.filter((v) => v.voucherType === 'Receipt').reduce((s, v) => s + v.totalAmount, 0);
    const paymentSum = filtered.filter((v) => v.voucherType === 'Payment').reduce((s, v) => s + v.totalAmount, 0);
    const profitSum = filtered.filter((v) => v.voucherType === 'Sales').reduce((s, v) => s + (v.profitAmount || 0), 0);

    const summaryLines: string[] = [`Summary for ${dateHeading} (${filtered.length} entries):`];
    if (salesSum > 0 || wantSalesOnly) summaryLines.push(`• Total Sales: ${formatCurrency(salesSum, sym)}`);
    if (purchaseSum > 0 || wantPurchaseOnly) summaryLines.push(`• Total Purchases: ${formatCurrency(purchaseSum, sym)}`);
    if (receiptSum > 0) summaryLines.push(`• Receipts Collected: ${formatCurrency(receiptSum, sym)}`);
    if (paymentSum > 0) summaryLines.push(`• Payments Made: ${formatCurrency(paymentSum, sym)}`);
    if (ctx.role === 'owner' && salesSum > 0) {
      summaryLines.push(`• Estimated Gross Profit: ${formatCurrency(profitSum, sym)}`);
    }

    summaryLines.push('\nDetails:');
    filtered.slice(0, 10).forEach((v) => {
      const itemStr =
        v.items.length > 0
          ? ` — ${v.items.map((i) => `${i.itemName} (${i.qty} ${i.unit})`).join(', ')}`
          : '';
      summaryLines.push(
        `• [${v.date}] ${v.voucherType} #${v.voucherNo} · ${v.partyName} · ${formatCurrency(v.totalAmount, sym)}${itemStr}`,
      );
    });
    if (filtered.length > 10) {
      summaryLines.push(`...and ${filtered.length - 10} more vouchers.`);
    }

    return summaryLines.join('\n');
  }

  // Priority 1I: Quotations / Estimates
  if (/(quotation|quotations|estimate|estimates)/i.test(lower)) {
    const open = ctx.quotations.filter((qt) => qt.status !== 'Converted');
    const converted = ctx.quotations.filter((qt) => qt.status === 'Converted');
    if (ctx.quotations.length === 0) {
      return `No quotations created yet in ${ctx.company.name}. Press F7 to create an estimate without affecting live stock.`;
    }
    return [
      `Quotations Summary for ${ctx.company.name}:`,
      `• Open Estimates: ${open.length}`,
      `• Converted to Sale: ${converted.length}`,
      ...open.slice(0, 6).map((qt) => `• ${qt.quotationNo} · ${qt.partyName} · ${formatCurrency(qt.totalAmount, sym)}`),
    ].join('\n');
  }

  // Return null so Priority 2 (Gemini 2.5 Flash) handles world knowledge, general chat, study/life advice, and multi-language queries
  return null;
}
