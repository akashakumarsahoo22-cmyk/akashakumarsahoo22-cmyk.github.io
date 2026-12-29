import React, { memo, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Download,
  Edit3,
  FolderPlus,
  History,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Company,
  Ledger,
  LedgerGroup,
  StockGroup,
  StockItem,
  UserRole,
  Voucher,
} from '../types.ts';
import {
  deleteLedger,
  deleteStockGroup,
  deleteStockItem,
  generateDocId,
  saveLedger,
  saveStockGroup,
  saveStockItem,
} from '../lib/dbService.ts';
import { exportToCsv, formatCurrency, formatLedgerBalance } from '../lib/exportUtils.ts';

const LEDGER_GROUPS: LedgerGroup[] = [
  'Sundry Debtors',
  'Sundry Creditors',
  'Cash-in-Hand',
  'Bank Accounts',
  'Direct Expenses',
  'Indirect Expenses',
  'Direct Incomes',
  'Indirect Incomes',
  'Sales Accounts',
  'Purchase Accounts',
];

const STOCK_UNITS = ['Pcs', 'Kg', 'Box', 'Ltr', 'Mtr', 'Set', 'Dozen', 'Bag', 'Gm', 'Ft'];

interface LedgersViewProps {
  user: User;
  company: Company;
  role: UserRole;
  ledgers: Ledger[];
  vouchers: Voucher[];
  onOptimisticLedgerSave: (ledger: Ledger) => void;
  onOptimisticLedgerDelete: (ledgerId: string) => void;
  onBackgroundSyncError: (msg: string) => void;
}

export const LedgersView = memo(function LedgersView({
  user,
  company,
  role,
  ledgers,
  vouchers,
  onOptimisticLedgerSave,
  onOptimisticLedgerDelete,
  onBackgroundSyncError,
}: LedgersViewProps) {
  const sym = company.currencySymbol || '₹';
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Ledger | null>(null);
  const [statementLedger, setStatementLedger] = useState<Ledger | null>(null);

  const [name, setName] = useState('');
  const [group, setGroup] = useState<LedgerGroup>('Sundry Debtors');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [gstin, setGstin] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [openingType, setOpeningType] = useState<'Dr' | 'Cr'>('Dr');
  const [errorMsg, setErrorMsg] = useState('');

  const openCreate = () => {
    setEditing(null);
    setName('');
    setGroup('Sundry Debtors');
    setPhone('');
    setEmail('');
    setAddress('');
    setGstin('');
    setOpeningBalance('0');
    setOpeningType('Dr');
    setErrorMsg('');
    setShowModal(true);
  };

  const openEdit = (l: Ledger) => {
    setEditing(l);
    setName(l.name);
    setGroup(l.group);
    setPhone(l.phone || '');
    setEmail(l.email || '');
    setAddress(l.address || '');
    setGstin(l.gstin || '');
    setOpeningBalance(String(l.openingBalance));
    setOpeningType(l.openingType);
    setErrorMsg('');
    setShowModal(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setErrorMsg('');

    const ledgerId = editing?.id || generateDocId('led');
    const isNew = !editing;
    const openAmt = Math.abs(Number(openingBalance) || 0);
    const signedOpening = openingType === 'Dr' ? openAmt : -openAmt;
    const optimisticLedger: Ledger = {
      id: ledgerId,
      name: name.trim().slice(0, 160),
      group,
      phone: phone.trim().slice(0, 32) || undefined,
      email: email.trim().slice(0, 254) || undefined,
      address: address.trim().slice(0, 400) || undefined,
      gstin: gstin.trim().toUpperCase().slice(0, 32) || undefined,
      openingBalance: openAmt,
      openingType,
      currentBalance: editing ? editing.currentBalance : signedOpening,
      createdByUid: editing?.createdByUid || user.uid,
    };

    onOptimisticLedgerSave(optimisticLedger);
    setShowModal(false);

    saveLedger(company.id, user.uid, {
      id: ledgerId,
      isNew,
      name: optimisticLedger.name,
      group,
      phone: optimisticLedger.phone,
      email: optimisticLedger.email,
      address: optimisticLedger.address,
      gstin: optimisticLedger.gstin,
      openingBalance: openAmt,
      openingType,
      currentBalance: optimisticLedger.currentBalance,
    }).catch((err: unknown) => {
      onBackgroundSyncError(err instanceof Error ? err.message : 'Failed to sync ledger to cloud.');
    });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledgers.filter((l) => {
      if (groupFilter !== 'ALL' && l.group !== groupFilter) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.group.toLowerCase().includes(q) ||
        (l.phone || '').toLowerCase().includes(q) ||
        (l.gstin || '').toLowerCase().includes(q)
      );
    });
  }, [ledgers, search, groupFilter]);

  const statementRows = useMemo(() => {
    if (!statementLedger) return [];
    return vouchers
      .filter((v) => v.partyLedgerId === statementLedger.id || v.paymentLedgerId === statementLedger.id)
      .sort((a, b) => a.timestampIso.localeCompare(b.timestampIso));
  }, [statementLedger, vouchers]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Ledgers &amp; Parties</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Customers, suppliers, cash, bank, and expense/income accounts with live Dr/Cr balances.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              exportToCsv(
                `${company.name}-ledgers`,
                ['Name', 'Group', 'Phone', 'GSTIN', 'Opening Balance', 'Type', 'Current Balance'],
                filtered.map((l) => [
                  l.name,
                  l.group,
                  l.phone || '',
                  l.gstin || '',
                  l.openingBalance,
                  l.openingType,
                  formatLedgerBalance(l.currentBalance, sym),
                ]),
              )
            }
            className="px-3.5 py-2 rounded-xl bg-white border border-sky-200 text-xs font-semibold text-slate-700 hover:bg-sky-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.button === 0 && openCreate()}
            onClick={openCreate}
            className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Create Ledger</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="glass-surface rounded-2xl border border-sky-200/70 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search party name, phone, group, GSTIN..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          />
        </div>
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-400"
        >
          <option value="ALL">All Groups ({ledgers.length})</option>
          {LEDGER_GROUPS.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </div>

      {/* Ledgers Table */}
      <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <BookOpen className="w-10 h-10 text-sky-400 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900">No ledgers found</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Create your Customers (Sundry Debtors), Suppliers (Sundry Creditors), Cash, or Bank accounts to begin posting vouchers.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
            >
              Create First Ledger
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-sky-50/70 border-b border-sky-100 text-xs text-slate-600">
                  <th className="py-3 px-4 text-left font-semibold">Ledger Name</th>
                  <th className="py-3 px-4 text-left font-semibold">Group</th>
                  <th className="py-3 px-4 text-left font-semibold">Contact</th>
                  <th className="py-3 px-4 text-right font-semibold">Opening</th>
                  <th className="py-3 px-4 text-right font-semibold">Closing Balance</th>
                  <th className="py-3 px-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((l) => (
                  <tr key={l.id} className="hover:bg-sky-50/40 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900">
                      <div>{l.name}</div>
                      {l.gstin && <div className="text-[11px] font-mono text-slate-500">{l.gstin}</div>}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{l.group}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {l.phone || l.email || '—'}
                    </td>
                    <td className="py-3 px-4 text-right text-xs font-mono tabular-nums text-slate-500">
                      {formatCurrency(l.openingBalance, sym)} {l.openingType}
                    </td>
                    <td
                      className={`py-3 px-4 text-right text-xs font-mono tabular-nums font-semibold ${
                        l.currentBalance > 0
                          ? 'text-emerald-700'
                          : l.currentBalance < 0
                            ? 'text-rose-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {formatLedgerBalance(l.currentBalance, sym)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setStatementLedger(l)}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium text-sky-700 hover:bg-sky-100"
                        >
                          Statement
                        </button>
                        {role === 'owner' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(l)}
                              aria-label={`Alter ${l.name}`}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onOptimisticLedgerDelete(l.id);
                                deleteLedger(company.id, l.id).catch((err: unknown) => {
                                  onBackgroundSyncError(
                                    err instanceof Error ? err.message : 'Failed to delete ledger in cloud.',
                                  );
                                });
                              }}
                              aria-label={`Delete ${l.name}`}
                              className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create/Alter Ledger Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-2xl border border-sky-200 max-w-lg w-full p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">{editing ? 'Alter Ledger' : 'Create Ledger'}</h3>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setShowModal(false)}
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{errorMsg}</div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Ledger / Party Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Cash Account, Apex Distributors, Walk-in Customer"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Under Group *</label>
                <select
                  value={group}
                  onChange={(e) => {
                    const next = e.target.value as LedgerGroup;
                    setGroup(next);
                    if (next === 'Sundry Creditors' || next === 'Sales Accounts' || next.includes('Income')) {
                      setOpeningType('Cr');
                    } else {
                      setOpeningType('Dr');
                    }
                  }}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  {LEDGER_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mobile / Phone</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="98XXXXXXXX"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN (Optional)</label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="21ABCDE1234F1Z5"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance</label>
                <input
                  type="number"
                  step="0.01"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dr / Cr</label>
                <select
                  value={openingType}
                  onChange={(e) => setOpeningType(e.target.value as 'Dr' | 'Cr')}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                >
                  <option value="Dr">Dr (Receivable / Asset)</option>
                  <option value="Cr">Cr (Payable / Liability)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="City / Address"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setShowModal(false)}
                onClick={() => setShowModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
              >
                {editing ? 'Update Ledger' : 'Save Ledger'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Party Ledger Statement Modal */}
      {statementLedger && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-sky-200 max-w-3xl w-full p-6 shadow-xl max-h-[88vh] flex flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Ledger Statement — {statementLedger.name}</h3>
                <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                  <span>{statementLedger.group}</span>
                  <span aria-hidden="true">·</span>
                  <span>Current Balance: {formatLedgerBalance(statementLedger.currentBalance, sym)}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportToCsv(
                      `${statementLedger.name}-statement`,
                      ['Date', 'Voucher No', 'Type', 'Mode', 'Amount', 'Narration'],
                      statementRows.map((v) => [
                        v.date,
                        v.voucherNo,
                        v.voucherType,
                        v.paymentMode,
                        v.totalAmount,
                        v.narration || '',
                      ]),
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-semibold hover:bg-emerald-100"
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => e.button === 0 && setStatementLedger(null)}
                  onClick={() => setStatementLedger(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto mt-4">
              {statementRows.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No vouchers recorded for this ledger yet.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 text-left font-semibold">Date</th>
                      <th className="py-2.5 px-3 text-left font-semibold">Voucher</th>
                      <th className="py-2.5 px-3 text-left font-semibold">Mode / Narration</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statementRows.map((v) => (
                      <tr key={v.id}>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{v.date}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {v.voucherType} · <span className="font-mono">{v.voucherNo}</span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {v.paymentMode} {v.narration ? `— ${v.narration}` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(v.totalAmount, sym)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

interface InventoryViewProps {
  user: User;
  company: Company;
  role: UserRole;
  stockGroups: StockGroup[];
  stockItems: StockItem[];
  vouchers: Voucher[];
  onOptimisticStockItemSave: (item: StockItem) => void;
  onOptimisticStockItemDelete: (itemId: string) => void;
  onOptimisticStockGroupSave: (group: StockGroup) => void;
  onOptimisticStockGroupDelete: (groupId: string) => void;
  onBackgroundSyncError: (msg: string) => void;
}

export const InventoryView = memo(function InventoryView({
  user,
  company,
  role,
  stockGroups,
  stockItems,
  vouchers,
  onOptimisticStockItemSave,
  onOptimisticStockItemDelete,
  onOptimisticStockGroupSave,
  onOptimisticStockGroupDelete,
  onBackgroundSyncError,
}: InventoryViewProps) {
  const sym = company.currencySymbol || '₹';
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [lowOnly, setLowOnly] = useState(false);

  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<StockItem | null>(null);
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [historyItem, setHistoryItem] = useState<StockItem | null>(null);

  // Item form fields
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [groupName, setGroupName] = useState('General');
  const [unit, setUnit] = useState('Pcs');
  const [hsnCode, setHsnCode] = useState('');
  const [gstRate, setGstRate] = useState('18');
  const [purchaseRate, setPurchaseRate] = useState('0');
  const [sellingRate, setSellingRate] = useState('0');
  const [openingStock, setOpeningStock] = useState('0');
  const [lowStockLimit, setLowStockLimit] = useState('5');
  const [errorMsg, setErrorMsg] = useState('');

  // Stock Group fields
  const [grpName, setGrpName] = useState('');
  const [grpDesc, setGrpDesc] = useState('');

  const openCreateItem = () => {
    setEditingItem(null);
    setName('');
    setSku('');
    setGroupName(stockGroups[0]?.name || 'General');
    setUnit('Pcs');
    setHsnCode('');
    setGstRate(company.gstEnabled ? '18' : '0');
    setPurchaseRate('0');
    setSellingRate('0');
    setOpeningStock('0');
    setLowStockLimit('5');
    setErrorMsg('');
    setShowItemModal(true);
  };

  const openEditItem = (item: StockItem) => {
    setEditingItem(item);
    setName(item.name);
    setSku(item.sku || '');
    setGroupName(item.groupName);
    setUnit(item.unit);
    setHsnCode(item.hsnCode || '');
    setGstRate(String(item.gstRate));
    setPurchaseRate(String(item.purchaseRate));
    setSellingRate(String(item.sellingRate));
    setOpeningStock(String(item.openingStock));
    setLowStockLimit(String(item.lowStockLimit));
    setErrorMsg('');
    setShowItemModal(true);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setErrorMsg('');

    const itemId = editingItem?.id || generateDocId('itm');
    const isNew = !editingItem;
    const openQty = Number(openingStock) || 0;
    const optimisticItem: StockItem = {
      id: itemId,
      name: name.trim().slice(0, 160),
      sku: sku.trim().slice(0, 64) || undefined,
      groupName: groupName.trim().slice(0, 120) || 'General',
      unit: unit.trim().slice(0, 24) || 'Pcs',
      hsnCode: hsnCode.trim().slice(0, 32) || undefined,
      gstRate: Number(gstRate) || 0,
      purchaseRate: Number(purchaseRate) || 0,
      sellingRate: Number(sellingRate) || 0,
      openingStock: openQty,
      currentStock: editingItem ? editingItem.currentStock : openQty,
      lowStockLimit: Number(lowStockLimit) || 0,
      createdByUid: editingItem?.createdByUid || user.uid,
    };

    onOptimisticStockItemSave(optimisticItem);
    setShowItemModal(false);

    saveStockItem(company.id, user.uid, {
      ...optimisticItem,
      id: itemId,
      isNew,
    }).catch((err: unknown) => {
      onBackgroundSyncError(err instanceof Error ? err.message : 'Failed to sync stock item to cloud.');
    });
  };

  const handleSaveGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!grpName.trim()) return;

    const groupId = generateDocId('grp');
    const optimisticGroup: StockGroup = {
      id: groupId,
      name: grpName.trim().slice(0, 120),
      description: grpDesc.trim().slice(0, 300) || undefined,
      createdByUid: user.uid,
    };

    onOptimisticStockGroupSave(optimisticGroup);
    setGrpName('');
    setGrpDesc('');
    setShowGroupModal(false);

    saveStockGroup(company.id, user.uid, {
      id: groupId,
      isNew: true,
      name: optimisticGroup.name,
      description: optimisticGroup.description,
    }).catch((err: unknown) => {
      onBackgroundSyncError(err instanceof Error ? err.message : 'Failed to sync stock group to cloud.');
    });
  };

  const groupNames = useMemo(() => {
    const set = new Set<string>(['General']);
    stockGroups.forEach((g) => set.add(g.name));
    stockItems.forEach((i) => set.add(i.groupName));
    return Array.from(set);
  }, [stockGroups, stockItems]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockItems.filter((item) => {
      if (groupFilter !== 'ALL' && item.groupName !== groupFilter) return false;
      if (lowOnly && item.currentStock > item.lowStockLimit) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.sku || '').toLowerCase().includes(q) ||
        item.groupName.toLowerCase().includes(q) ||
        (item.hsnCode || '').toLowerCase().includes(q)
      );
    });
  }, [stockItems, search, groupFilter, lowOnly]);

  const itemMovements = useMemo(() => {
    if (!historyItem) return [];
    const rows: Array<{
      date: string;
      voucherNo: string;
      voucherType: string;
      partyName: string;
      qtyIn: number;
      qtyOut: number;
      rate: number;
      createdByName: string;
    }> = [];
    for (const v of vouchers) {
      if (v.voucherType !== 'Sales' && v.voucherType !== 'Purchase') continue;
      for (const line of v.items) {
        if (line.itemId === historyItem.id) {
          rows.push({
            date: v.date,
            voucherNo: v.voucherNo,
            voucherType: v.voucherType,
            partyName: v.partyName,
            qtyIn: v.voucherType === 'Purchase' ? line.qty : 0,
            qtyOut: v.voucherType === 'Sales' ? line.qty : 0,
            rate: line.rate,
            createdByName: v.createdByName,
          });
        }
      }
    }
    return rows;
  }, [historyItem, vouchers]);

  const totalCostValuation = useMemo(
    () => stockItems.reduce((acc, i) => acc + Math.max(0, i.currentStock) * i.purchaseRate, 0),
    [stockItems],
  );
  const lowStockCount = useMemo(
    () => stockItems.filter((i) => i.currentStock <= i.lowStockLimit).length,
    [stockItems],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Stock Groups &amp; Live Inventory</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            {stockItems.length} items · {lowStockCount} low-stock alerts
            {role === 'owner' && ` · Stock Valuation: ${formatCurrency(totalCostValuation, sym)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              exportToCsv(
                `${company.name}-stock-summary`,
                ['Item', 'SKU', 'Group', 'Unit', 'Selling Rate', 'Opening Stock', 'Live Closing Stock', 'Low Limit'],
                filtered.map((i) => [
                  i.name,
                  i.sku || '',
                  i.groupName,
                  i.unit,
                  i.sellingRate,
                  i.openingStock,
                  i.currentStock,
                  i.lowStockLimit,
                ]),
              )
            }
            className="px-3.5 py-2 rounded-xl bg-white border border-sky-200 text-xs font-semibold text-slate-700 hover:bg-sky-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          {role === 'owner' && (
            <>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setShowGroupModal(true)}
                onClick={() => setShowGroupModal(true)}
                className="px-3.5 py-2 rounded-xl bg-white border border-emerald-200 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 flex items-center gap-1.5 whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Stock Groups</span>
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && openCreateItem()}
                onClick={openCreateItem}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Stock Item</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="glass-surface rounded-2xl border border-sky-200/70 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search item name, SKU, HSN, group..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          />
        </div>
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-700"
        >
          <option value="ALL">All Groups</option>
          {groupNames.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setLowOnly((v) => !v)}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap flex items-center gap-1.5 ${
            lowOnly
              ? 'bg-amber-50 border-amber-300 text-amber-800'
              : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>Low Stock ({lowStockCount})</span>
        </button>
      </div>

      {/* Stock Table */}
      <div className="glass-surface rounded-2xl border border-sky-200/70 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Package className="w-10 h-10 text-emerald-500 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900">No stock items yet</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Add your products or services from scratch with custom units, purchase/selling rates, and low-stock alert limits.
            </p>
            {role === 'owner' && (
              <button
                type="button"
                onClick={openCreateItem}
                className="mt-4 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
              >
                Add First Stock Item
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-sky-50/70 border-b border-sky-100 text-xs text-slate-600">
                  <th className="py-3 px-4 text-left font-semibold">Item &amp; SKU</th>
                  <th className="py-3 px-4 text-left font-semibold">Group</th>
                  {role === 'owner' && <th className="py-3 px-4 text-right font-semibold">Purchase Rate</th>}
                  <th className="py-3 px-4 text-right font-semibold">Selling Rate</th>
                  {company.gstEnabled && <th className="py-3 px-4 text-right font-semibold">GST</th>}
                  <th className="py-3 px-4 text-right font-semibold">Live Stock</th>
                  <th className="py-3 px-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const isLow = item.currentStock <= item.lowStockLimit;
                  return (
                    <tr key={item.id} className="hover:bg-sky-50/40 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{item.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {item.sku || 'No SKU'} {item.hsnCode ? `· HSN ${item.hsnCode}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{item.groupName}</td>
                      {role === 'owner' && (
                        <td className="py-3 px-4 text-right text-xs font-mono tabular-nums text-slate-600">
                          {formatCurrency(item.purchaseRate, sym)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right text-xs font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(item.sellingRate, sym)}
                      </td>
                      {company.gstEnabled && (
                        <td className="py-3 px-4 text-right text-xs tabular-nums text-slate-600">
                          {item.gstRate}%
                        </td>
                      )}
                      <td className="py-3 px-4 text-right">
                        <span
                          className={`font-mono tabular-nums text-xs font-bold ${
                            item.currentStock <= 0
                              ? 'text-rose-700'
                              : isLow
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {item.currentStock} {item.unit}
                        </span>
                        {isLow && (
                          <div className="text-[10px] text-amber-700 font-medium">
                            Low (Min {item.lowStockLimit})
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setHistoryItem(item)}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium text-sky-700 hover:bg-sky-100 inline-flex items-center gap-1"
                          >
                            <History className="w-3.5 h-3.5" />
                            <span>History</span>
                          </button>
                          {role === 'owner' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditItem(item)}
                                aria-label={`Edit ${item.name}`}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onOptimisticStockItemDelete(item.id);
                                  deleteStockItem(company.id, item.id).catch((err: unknown) => {
                                    onBackgroundSyncError(
                                      err instanceof Error ? err.message : 'Failed to delete stock item in cloud.',
                                    );
                                  });
                                }}
                                aria-label={`Delete ${item.name}`}
                                className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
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

      {/* Add/Edit Stock Item Modal */}
      {showItemModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveItem}
            className="bg-white rounded-2xl border border-emerald-200 max-w-xl w-full p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editingItem ? 'Alter Stock Item' : 'Create Stock Item'}
              </h3>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setShowItemModal(false)}
                onClick={() => setShowItemModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{errorMsg}</div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Item Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter product or material name"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SKU / Item Code</label>
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="SKU-001"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category / Group</label>
                <select
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                >
                  {groupNames.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Unit *</label>
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                >
                  {STOCK_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">HSN / SAC Code</label>
                <input
                  type="text"
                  value={hsnCode}
                  onChange={(e) => setHsnCode(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Rate ({sym}) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={purchaseRate}
                  onChange={(e) => setPurchaseRate(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Selling Rate ({sym}) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={sellingRate}
                  onChange={(e) => setSellingRate(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {editingItem ? 'Opening Stock (Qty)' : 'Opening Stock Qty *'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={openingStock}
                  onChange={(e) => setOpeningStock(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Low-Stock Alert Limit</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={lowStockLimit}
                  onChange={(e) => setLowStockLimit(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              {company.gstEnabled && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">GST Rate (%)</label>
                  <select
                    value={gstRate}
                    onChange={(e) => setGstRate(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
                  >
                    <option value="0">0% (Exempt)</option>
                    <option value="5">5%</option>
                    <option value="12">12%</option>
                    <option value="18">18%</option>
                    <option value="28">28%</option>
                  </select>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setShowItemModal(false)}
                onClick={() => setShowItemModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                {editingItem ? 'Update Item' : 'Save Stock Item'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stock Groups Manager Modal */}
      {showGroupModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-sky-200 max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Stock Groups</h3>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setShowGroupModal(false)}
                onClick={() => setShowGroupModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveGroup} className="space-y-3">
              <input
                type="text"
                required
                value={grpName}
                onChange={(e) => setGrpName(e.target.value)}
                placeholder="New Stock Group name"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              />
              <input
                type="text"
                value={grpDesc}
                onChange={(e) => setGrpDesc(e.target.value)}
                placeholder="Description (optional)"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              />
              <button
                type="submit"
                className="w-full py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
              >
                Add Stock Group
              </button>
            </form>

            <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto pt-2">
              {stockGroups.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No custom stock groups yet.</p>
              ) : (
                stockGroups.map((g) => (
                  <div key={g.id} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{g.name}</div>
                      {g.description && <div className="text-slate-500">{g.description}</div>}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onOptimisticStockGroupDelete(g.id);
                        deleteStockGroup(company.id, g.id).catch((err: unknown) => {
                          onBackgroundSyncError(
                            err instanceof Error ? err.message : 'Failed to delete stock group in cloud.',
                          );
                        });
                      }}
                      className="text-rose-600 hover:text-rose-800 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Item Movement History Drawer */}
      {historyItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-sky-200 max-w-3xl w-full p-6 shadow-xl max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Stock Movement — {historyItem.name}</h3>
                <div className="text-xs text-slate-500 mt-1 flex items-center gap-2">
                  <span>Opening: {historyItem.openingStock} {historyItem.unit}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-emerald-700">
                    Closing: {historyItem.currentStock} {historyItem.unit}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && setHistoryItem(null)}
                onClick={() => setHistoryItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto mt-4">
              {itemMovements.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No inward (Purchase) or outward (Sales) movement recorded yet.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 text-left font-semibold">Date</th>
                      <th className="py-2.5 px-3 text-left font-semibold">Voucher</th>
                      <th className="py-2.5 px-3 text-left font-semibold">Party</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Inward</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Outward</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {itemMovements.map((m, idx) => (
                      <tr key={`${m.voucherNo}-${idx}`}>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{m.date}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {m.voucherType} · <span className="font-mono">{m.voucherNo}</span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{m.partyName}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                          {m.qtyIn > 0 ? (
                            <span className="inline-flex items-center gap-0.5">
                              <ArrowDownLeft className="w-3 h-3" />+{m.qtyIn}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-700">
                          {m.qtyOut > 0 ? (
                            <span className="inline-flex items-center gap-0.5">
                              <ArrowUpRight className="w-3 h-3" />-{m.qtyOut}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatCurrency(m.rate, sym)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
