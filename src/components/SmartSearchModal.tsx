import React, { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Search, Sparkles, X } from 'lucide-react';
import type { ActiveTab, Ledger, Quotation, SemanticSearchResult, StockItem, Voucher } from '../types.ts';
import { authFetch } from '../lib/firebase.ts';

interface SmartSearchModalProps {
  isOpen: boolean;
  ledgers: Ledger[];
  stockItems: StockItem[];
  vouchers: Voucher[];
  quotations: Quotation[];
  onNavigate: (tab: ActiveTab) => void;
  onClose: () => void;
}

export const SmartSearchModal = memo(function SmartSearchModal({
  isOpen,
  ledgers,
  stockItems,
  vouchers,
  quotations,
  onNavigate,
  onClose,
}: SmartSearchModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [queryText, setQueryText] = useState('');
  const wasOpenRef = useRef(false);

  useLayoutEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      inputRef.current?.focus({ preventScroll: true });
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | undefined>(undefined);
  const [imageMimeType, setImageMimeType] = useState<string | undefined>(undefined);
  const [aiResults, setAiResults] = useState<SemanticSearchResult[]>([]);
  const [searchingAi, setSearchingAi] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Instant keyword match
  const instantMatches = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return [];
    const list: SemanticSearchResult[] = [];
    for (const i of stockItems) {
      if (i.name.toLowerCase().includes(q) || (i.sku || '').toLowerCase().includes(q) || i.groupName.toLowerCase().includes(q)) {
        list.push({
          id: i.id,
          type: 'stock',
          title: i.name,
          subtitle: `Stock: ${i.currentStock} ${i.unit} · Rate: ${i.sellingRate}`,
          score: 1,
        });
      }
    }
    for (const l of ledgers) {
      if (l.name.toLowerCase().includes(q) || l.group.toLowerCase().includes(q) || (l.phone || '').includes(q)) {
        list.push({
          id: l.id,
          type: 'ledger',
          title: l.name,
          subtitle: `${l.group}${l.phone ? ` · ${l.phone}` : ''}`,
          score: 1,
        });
      }
    }
    for (const v of vouchers) {
      if (
        v.voucherNo.toLowerCase().includes(q) ||
        v.partyName.toLowerCase().includes(q) ||
        v.date.includes(q)
      ) {
        list.push({
          id: v.id,
          type: 'voucher',
          title: `${v.voucherType} ${v.voucherNo}`,
          subtitle: `${v.partyName} · ${v.date} · ${v.totalAmount}`,
          score: 1,
        });
      }
    }
    for (const qtn of quotations) {
      if (qtn.quotationNo.toLowerCase().includes(q) || qtn.partyName.toLowerCase().includes(q)) {
        list.push({
          id: qtn.id,
          type: 'quotation',
          title: `Quotation ${qtn.quotationNo}`,
          subtitle: `${qtn.partyName} · ${qtn.status}`,
          score: 1,
        });
      }
    }
    return list.slice(0, 12);
  }, [queryText, stockItems, ledgers, vouchers, quotations]);

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      setImagePreview(dataUrl);
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        setImageBase64(dataUrl.slice(commaIdx + 1));
        setImageMimeType(file.type || 'image/jpeg');
      }
    };
    reader.readAsDataURL(file);
  };

  const runSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!queryText.trim() && !imageBase64) return;
    setSearchingAi(true);
    setErrorMsg('');

    const candidates = [
      ...stockItems.slice(0, 15).map((i) => ({
        id: i.id,
        type: 'stock' as const,
        title: i.name,
        subtitle: `${i.groupName} · Stock ${i.currentStock} ${i.unit} · Rate ${i.sellingRate}`,
        text: `SKU ${i.sku || ''} HSN ${i.hsnCode || ''} Group ${i.groupName} Unit ${i.unit}`,
      })),
      ...ledgers.slice(0, 12).map((l) => ({
        id: l.id,
        type: 'ledger' as const,
        title: l.name,
        subtitle: `${l.group}${l.phone ? ` · ${l.phone}` : ''}`,
        text: `${l.group} ${l.address || ''} ${l.phone || ''}`,
      })),
      ...vouchers.slice(0, 10).map((v) => ({
        id: v.id,
        type: 'voucher' as const,
        title: `${v.voucherType} ${v.voucherNo}`,
        subtitle: `${v.partyName} · ${v.date}`,
        text: `${v.voucherType} ${v.partyName} ${v.items.map((it) => it.itemName).join(', ')} ${v.narration || ''}`,
      })),
      ...quotations.slice(0, 5).map((qtn) => ({
        id: qtn.id,
        type: 'quotation' as const,
        title: `Estimate ${qtn.quotationNo}`,
        subtitle: `${qtn.partyName} · ${qtn.status}`,
        text: `${qtn.partyName} ${qtn.items.map((it) => it.itemName).join(', ')} ${qtn.notes || ''}`,
      })),
    ];

    try {
      const res = await authFetch('/api/search/semantic', {
        method: 'POST',
        body: JSON.stringify({
          queryText,
          imageBase64,
          imageMimeType,
          candidates,
        }),
      });
      const data = (await res.json()) as { results?: SemanticSearchResult[]; error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Semantic match failed.');
      } else {
        setAiResults(data.results || []);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Semantic search unavailable.');
    } finally {
      setSearchingAi(false);
    }
  };

  const goToResult = (type: SemanticSearchResult['type']) => {
    if (type === 'stock') onNavigate('inventory');
    else if (type === 'ledger') onNavigate('ledgers');
    else if (type === 'voucher') onNavigate('vouchers');
    else onNavigate('quotations');
    onClose();
  };

  return (
    <div
      className={
        isOpen
          ? 'fixed inset-0 z-50 bg-slate-900/45 flex items-start justify-center pt-16 p-4'
          : 'hidden'
      }
      aria-hidden={!isOpen}
    >
      <div className="bg-white rounded-2xl border border-sky-200 max-w-2xl w-full shadow-2xl overflow-hidden">
        <form onSubmit={runSemanticSearch} className="p-4 border-b border-slate-100 space-y-3">
          <div className="flex items-center gap-3">
            <Search className="w-5 h-5 text-sky-600 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search items, parties, invoices, or describe what you need..."
              className="flex-1 text-sm text-slate-900 focus:outline-none"
            />
            <label className="p-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 cursor-pointer" title="Match by image">
              <ImagePlus className="w-4 h-4" />
              <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
            </label>
            <button
              type="submit"
              disabled={searchingAi}
              className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{searchingAi ? 'Matching...' : 'Smart Match'}</span>
            </button>
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && onClose()}
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {imagePreview && (
            <div className="flex items-center gap-3 text-xs text-slate-600 bg-sky-50/70 rounded-xl p-2">
              <img src={imagePreview} alt="Visual search query" className="w-10 h-10 rounded-lg object-cover" />
              <span>Image attached for multimodal similarity matching</span>
              <button
                type="button"
                onClick={() => {
                  setImagePreview(null);
                  setImageBase64(undefined);
                }}
                className="ml-auto text-rose-600 hover:underline"
              >
                Remove
              </button>
            </div>
          )}
        </form>

        <div className="max-h-96 overflow-y-auto p-3 space-y-3">
          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          {aiResults.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[11px] font-semibold text-emerald-700">
                AI Semantic Similarity Matches
              </div>
              <div className="space-y-1">
                {aiResults.map((r) => (
                  <button
                    key={`ai-${r.type}-${r.id}`}
                    type="button"
                    onPointerDown={(e) => e.button === 0 && goToResult(r.type)}
                    onClick={() => goToResult(r.type)}
                    className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-emerald-50/70 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{r.title}</div>
                      <div className="text-xs text-slate-500">
                        {r.type.toUpperCase()} · {r.subtitle}
                      </div>
                    </div>
                    <span className="text-xs font-mono text-emerald-700 font-semibold">
                      {Math.round(r.score * 100)}%
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {instantMatches.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[11px] font-semibold text-sky-700">Instant Matches</div>
              <div className="space-y-1">
                {instantMatches.map((r) => (
                  <button
                    key={`inst-${r.type}-${r.id}`}
                    type="button"
                    onPointerDown={(e) => e.button === 0 && goToResult(r.type)}
                    onClick={() => goToResult(r.type)}
                    className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-sky-50 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{r.title}</div>
                      <div className="text-xs text-slate-500">
                        {r.type.toUpperCase()} · {r.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {instantMatches.length === 0 && aiResults.length === 0 && (
            <div className="py-10 text-center text-xs text-slate-500">
              Type a keyword for instant results, or click <strong>Smart Match</strong> for semantic &amp; image similarity search.
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
