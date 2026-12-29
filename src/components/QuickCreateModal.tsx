import React, { memo, useLayoutEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { X } from 'lucide-react';
import type { Company, Ledger, LedgerGroup, StockGroup, StockItem, UserRole } from '../types.ts';
import { generateDocId, saveLedger, saveStockItem } from '../lib/dbService.ts';

interface QuickCreateModalProps {
  isOpen: boolean;
  user: User;
  company: Company;
  role: UserRole;
  stockGroups: StockGroup[];
  initialKind: 'ledger' | 'item';
  onOptimisticLedgerCreate: (ledger: Ledger) => void;
  onOptimisticStockItemCreate: (item: StockItem) => void;
  onBackgroundSyncError: (msg: string) => void;
  onClose: () => void;
}

export const QuickCreateModal = memo(function QuickCreateModal({
  isOpen,
  user,
  company,
  role,
  stockGroups,
  initialKind,
  onOptimisticLedgerCreate,
  onOptimisticStockItemCreate,
  onBackgroundSyncError,
  onClose,
}: QuickCreateModalProps) {
  const [kind, setKind] = useState<'ledger' | 'item'>(role === 'owner' ? initialKind : 'ledger');
  const [errorMsg, setErrorMsg] = useState('');

  // Ledger state
  const [ledgerName, setLedgerName] = useState('');
  const [ledgerGroup, setLedgerGroup] = useState<LedgerGroup>('Sundry Debtors');
  const [ledgerPhone, setLedgerPhone] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [openingType, setOpeningType] = useState<'Dr' | 'Cr'>('Dr');

  // Stock item state
  const [itemName, setItemName] = useState('');
  const [sku, setSku] = useState('');
  const [groupName, setGroupName] = useState(stockGroups[0]?.name || 'General');
  const [unit, setUnit] = useState('Pcs');
  const [purchaseRate, setPurchaseRate] = useState('0');
  const [sellingRate, setSellingRate] = useState('0');
  const [openingStock, setOpeningStock] = useState('0');
  const [lowStockLimit, setLowStockLimit] = useState('5');
  const [gstRate, setGstRate] = useState(company.gstEnabled ? '18' : '0');

  const ledgerInputRef = useRef<HTMLInputElement | null>(null);
  const itemInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  useLayoutEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const targetKind = role === 'owner' ? initialKind : 'ledger';
      setKind(targetKind);
      setErrorMsg('');
      setGroupName(stockGroups[0]?.name || 'General');
      setGstRate(company.gstEnabled ? '18' : '0');
      if (targetKind === 'ledger') {
        ledgerInputRef.current?.focus({ preventScroll: true });
      } else {
        itemInputRef.current?.focus({ preventScroll: true });
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialKind, role, company.gstEnabled, stockGroups]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (kind === 'ledger') {
      if (!ledgerName.trim()) {
        setErrorMsg('Please enter a Ledger / Party name.');
        return;
      }
      const newId = generateDocId('led');
      const openBal = Math.abs(Number(openingBalance) || 0);
      const signedBalance = openingType === 'Dr' ? openBal : -openBal;
      const optimisticLedger: Ledger = {
        id: newId,
        name: ledgerName.trim().slice(0, 160),
        group: ledgerGroup,
        phone: ledgerPhone.trim().slice(0, 32) || undefined,
        openingBalance: openBal,
        openingType,
        currentBalance: signedBalance,
        createdByUid: user.uid,
      };

      // Instant 0ms UI update & close
      onOptimisticLedgerCreate(optimisticLedger);
      setLedgerName('');
      setLedgerPhone('');
      setOpeningBalance('0');
      setOpeningType('Dr');
      onClose();

      // Background Firestore sync
      saveLedger(company.id, user.uid, {
        id: newId,
        isNew: true,
        name: optimisticLedger.name,
        group: optimisticLedger.group,
        phone: optimisticLedger.phone,
        openingBalance: openBal,
        openingType,
      }).catch((err: unknown) => {
        onBackgroundSyncError(err instanceof Error ? err.message : 'Background ledger sync failed.');
      });
    } else {
      if (!itemName.trim()) {
        setErrorMsg('Please enter a Stock Item name.');
        return;
      }
      const newId = generateDocId('itm');
      const openQty = Number(openingStock) || 0;
      const optimisticItem: StockItem = {
        id: newId,
        name: itemName.trim().slice(0, 160),
        sku: sku.trim().slice(0, 64) || undefined,
        groupName: groupName.trim() || 'General',
        unit,
        gstRate: Number(gstRate) || 0,
        purchaseRate: Number(purchaseRate) || 0,
        sellingRate: Number(sellingRate) || 0,
        openingStock: openQty,
        currentStock: openQty,
        lowStockLimit: Number(lowStockLimit) || 0,
        createdByUid: user.uid,
      };

      // Instant 0ms UI update & close
      onOptimisticStockItemCreate(optimisticItem);
      setItemName('');
      setSku('');
      setPurchaseRate('0');
      setSellingRate('0');
      setOpeningStock('0');
      setLowStockLimit('5');
      onClose();

      // Background Firestore sync
      saveStockItem(company.id, user.uid, {
        ...optimisticItem,
        id: newId,
        isNew: true,
      }).catch((err: unknown) => {
        onBackgroundSyncError(err instanceof Error ? err.message : 'Background stock item sync failed.');
      });
    }
  };

  return (
    <div
      className={
        isOpen
          ? 'fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4'
          : 'hidden'
      }
      aria-hidden={!isOpen}
    >
      <form
        onSubmit={handleSave}
        className="bg-white rounded-2xl border border-sky-200 max-w-md w-full p-6 shadow-xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">Quick Create (Alt+C)</h3>
          <button
            type="button"
            onPointerDown={(e) => e.button === 0 && onClose()}
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {role === 'owner' && (
          <div className="flex items-center gap-1 p-1 bg-sky-50 rounded-xl border border-sky-100">
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && setKind('ledger')}
              onClick={() => setKind('ledger')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-semibold ${
                kind === 'ledger' ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Party / Ledger
            </button>
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && setKind('item')}
              onClick={() => setKind('item')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-semibold ${
                kind === 'item' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Stock Item
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{errorMsg}</div>
        )}

        {kind === 'ledger' ? (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Ledger / Party Name *</label>
              <input
                ref={ledgerInputRef}
                type="text"
                required
                value={ledgerName}
                onChange={(e) => setLedgerName(e.target.value)}
                placeholder="Customer, Supplier, or Cash Account"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Group</label>
              <select
                value={ledgerGroup}
                onChange={(e) => setLedgerGroup(e.target.value as LedgerGroup)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              >
                <option value="Sundry Debtors">Sundry Debtors (Customer)</option>
                <option value="Sundry Creditors">Sundry Creditors (Supplier)</option>
                <option value="Cash-in-Hand">Cash-in-Hand</option>
                <option value="Bank Accounts">Bank Accounts</option>
                <option value="Indirect Expenses">Indirect Expenses</option>
                <option value="Indirect Incomes">Indirect Incomes</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mobile</label>
                <input
                  type="text"
                  value={ledgerPhone}
                  onChange={(e) => setLedgerPhone(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.01"
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                  <select
                    value={openingType}
                    onChange={(e) => setOpeningType(e.target.value as 'Dr' | 'Cr')}
                    className="px-2 py-2 rounded-xl border border-slate-200 text-xs"
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Stock Item Name *</label>
              <input
                ref={itemInputRef}
                type="text"
                required
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SKU</label>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              >
                {['Pcs', 'Kg', 'Box', 'Ltr', 'Mtr', 'Set', 'Dozen', 'Bag', 'Gm', 'Ft'].map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Rate</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={purchaseRate}
                onChange={(e) => setPurchaseRate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Selling Rate</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={sellingRate}
                onChange={(e) => setSellingRate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Opening Stock</label>
              <input
                type="number"
                step="0.01"
                value={openingStock}
                onChange={(e) => setOpeningStock(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Low Alert Limit</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={lowStockLimit}
                onChange={(e) => setLowStockLimit(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div className="col-span-2 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Group</label>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              {company.gstEnabled && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">GST %</label>
                  <select
                    value={gstRate}
                    onChange={(e) => setGstRate(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                  >
                    <option value="0">0%</option>
                    <option value="5">5%</option>
                    <option value="12">12%</option>
                    <option value="18">18%</option>
                    <option value="28">28%</option>
                  </select>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onPointerDown={(e) => e.button === 0 && onClose()}
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
          >
            Create
          </button>
        </div>
      </form>
    </div>
  );
});
