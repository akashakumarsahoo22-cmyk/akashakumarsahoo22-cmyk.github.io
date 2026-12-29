import React, { memo, useMemo, useRef, useState } from 'react';
import { Bot, ExternalLink, Send, X } from 'lucide-react';
import type {
  Company,
  Ledger,
  NikiChatMessage,
  Quotation,
  StockItem,
  UserRole,
  Voucher,
} from '../types.ts';
import { authFetch } from '../lib/firebase.ts';
import { tryAnswerLocally } from '../lib/nikiLocalEngine.ts';

interface NikiAssistantProps {
  company: Company | null;
  role: UserRole;
  ledgers: Ledger[];
  stockItems: StockItem[];
  vouchers: Voucher[];
  quotations: Quotation[];
}

const POLITE_RETRY_MESSAGE =
  'I am receiving a lot of AI questions right now, so please try again in a little while! Meanwhile, you can still ask me anytime about your active company, sales, purchases, stock levels, or pending balances.';

function sanitizeUserVisibleError(raw?: string): string {
  if (!raw || typeof raw !== 'string') return POLITE_RETRY_MESSAGE;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    /\b(429|500|502|503|resource_exhausted|quota exceeded|error code|exception|stack)\b/i.test(trimmed)
  ) {
    return POLITE_RETRY_MESSAGE;
  }
  return trimmed;
}

export const NikiAssistant = memo(function NikiAssistant({
  company,
  role,
  ledgers,
  stockItems,
  vouchers,
  quotations,
}: NikiAssistantProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<NikiChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Namaste! Main NIKI hoon — your friendly FISA (Flow, Inventory, Stock & Accounting) business & multi-language AI assistant. Ask me about your sales, stock, or pending balances, or chat with me about anything in English, Hindi, Hinglish, Odia, or any language!',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const localContext = useMemo(
    () => ({ company, role, ledgers, stockItems, vouchers, quotations }),
    [company, role, ledgers, stockItems, vouchers, quotations],
  );

  const companySnapshot = useMemo(() => {
    if (!company) return null;
    return {
      userRole: role,
      company: {
        name: company.name,
        gstEnabled: company.gstEnabled,
        financialYear: company.financialYear,
        currencySymbol: company.currencySymbol,
      },
      summary: {
        totalLedgers: ledgers.length,
        totalStockItems: stockItems.length,
        lowStockItems: stockItems
          .filter((i) => i.currentStock <= i.lowStockLimit)
          .map((i) => ({ name: i.name, currentStock: i.currentStock, unit: i.unit, limit: i.lowStockLimit })),
        totalVouchers: vouchers.length,
        totalQuotations: quotations.length,
      },
      ledgers: ledgers.slice(0, 80).map((l) => ({
        name: l.name,
        group: l.group,
        phone: l.phone,
        currentBalance: l.currentBalance,
      })),
      stockItems: stockItems.slice(0, 100).map((i) => ({
        name: i.name,
        sku: i.sku,
        groupName: i.groupName,
        unit: i.unit,
        sellingRate: i.sellingRate,
        ...(role === 'owner' ? { purchaseRate: i.purchaseRate } : {}),
        currentStock: i.currentStock,
        lowStockLimit: i.lowStockLimit,
      })),
      vouchers: vouchers.slice(0, 120).map((v) => ({
        voucherType: v.voucherType,
        voucherNo: v.voucherNo,
        date: v.date,
        partyName: v.partyName,
        paymentMode: v.paymentMode,
        totalAmount: v.totalAmount,
        ...(role === 'owner' ? { profitAmount: v.profitAmount } : {}),
        items: v.items.map((it) => ({
          itemName: it.itemName,
          qty: it.qty,
          unit: it.unit,
          rate: it.rate,
          amount: it.amount,
        })),
        createdByName: v.createdByName,
      })),
      quotations: quotations.slice(0, 40).map((q) => ({
        quotationNo: q.quotationNo,
        date: q.date,
        partyName: q.partyName,
        totalAmount: q.totalAmount,
        status: q.status,
      })),
    };
  }, [company, role, ledgers, stockItems, vouchers, quotations]);

  const sendMessage = async (promptText?: string) => {
    const text = (promptText ?? input).trim();
    if (!text || sending) return;

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: NikiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      timestamp: nowTime,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (!promptText) setInput('');

    setTimeout(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }, 30);

    // Priority 1: Local Database & Founder Info (Zero API Quota Needed)
    const localReply = tryAnswerLocally(text, localContext);
    if (localReply) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now() + 1}`,
          role: 'assistant',
          text: localReply,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          mode: 'fast',
        },
      ]);
      setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      }, 40);
      return;
    }

    // Priority 2: World Knowledge, Web/Tech, Study/Life Advice, Personal Chat & Any Language via Gemini 2.5 Flash
    setSending(true);
    try {
      const res = await authFetch('/api/niki/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          history: nextMessages.slice(-8).map((m) => ({ role: m.role, text: m.text })),
          companyContext: companySnapshot,
        }),
      });

      let replyText = POLITE_RETRY_MESSAGE;
      let sources: Array<{ title: string; uri: string }> = [];

      try {
        const data = (await res.json()) as {
          reply?: string;
          error?: string;
          sources?: Array<{ title: string; uri: string }>;
        };
        if (res.ok && data.reply) {
          replyText = data.reply;
          sources = data.sources || [];
        } else {
          replyText = sanitizeUserVisibleError(data.error);
        }
      } catch {
        replyText = POLITE_RETRY_MESSAGE;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          mode: 'fast',
          sources,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: POLITE_RETRY_MESSAGE,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          mode: 'fast',
        },
      ]);
    } finally {
      setSending(false);
      setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      }, 60);
    }
  };

  return (
    <div className="no-print fixed bottom-5 right-5 z-40">
      {!open ? (
        <button
          type="button"
          onPointerDown={(e) => e.button === 0 && setOpen(true)}
          onClick={() => setOpen(true)}
          className="h-13 px-5 rounded-2xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white shadow-lg flex items-center gap-2.5"
        >
          <Bot className="w-5 h-5" />
          <span className="font-display text-sm font-bold tracking-tight whitespace-nowrap">Ask NIKI</span>
        </button>
      ) : (
        <div className="w-[370px] sm:w-[410px] max-w-[calc(100vw-2rem)] h-[560px] max-h-[calc(100vh-3rem)] glass-surface rounded-2xl border border-sky-200 shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3.5 bg-gradient-to-r from-sky-600 to-emerald-600 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/assets/aistudio/image_c9c4b518.png"
                alt="FISA"
                className="w-8 h-8 rounded-[10px] object-contain bg-white p-0.5 shrink-0 shadow-xs"
              />
              <div className="min-w-0">
                <div className="text-sm font-bold leading-tight">NIKI · FISA Assistant</div>
                <div className="text-[11px] text-white/85 truncate">
                  {company ? `${company.name} · Flow, Inventory, Stock & Accounting` : 'Flow, Inventory, Stock & Accounting AI'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && setOpen(false)}
              onClick={() => setOpen(false)}
              aria-label="Close NIKI"
              className="p-1.5 rounded-lg hover:bg-white/20"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-white/60">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-sky-600 text-white rounded-br-xs'
                      : 'bg-white border border-sky-100 text-slate-800 rounded-bl-xs shadow-2xs'
                  }`}
                >
                  {m.text}
                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-slate-100 space-y-1">
                      <div className="text-[10px] font-semibold text-slate-500">Sources</div>
                      {m.sources.map((s, idx) => (
                        <a
                          key={idx}
                          href={s.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 text-[11px] text-sky-700 hover:underline truncate"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{s.title || s.uri}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <span className="text-[10px] text-slate-400 mt-1 px-1">{m.timestamp}</span>
              </div>
            ))}
            {sending && <div className="text-xs text-slate-500 italic px-2">NIKI is thinking...</div>}
          </div>

          {/* Quick Prompts */}
          <div className="px-3 py-2 border-t border-sky-100 bg-sky-50/50 flex items-center gap-1.5 overflow-x-auto">
            {[
              'Today sales summary',
              'Low stock items',
              'Pending balances',
              'Active company name',
              'How are you?',
              'Who is the founder?',
            ].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendMessage(q)}
                className="px-2.5 py-1 rounded-lg bg-white border border-sky-200 text-[11px] text-slate-700 hover:bg-sky-50 whitespace-nowrap shrink-0"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 bg-white border-t border-sky-100 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask NIKI anything in Hindi, Odia, Hinglish, or English..."
              className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-sky-400"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send message"
              className="p-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
});
