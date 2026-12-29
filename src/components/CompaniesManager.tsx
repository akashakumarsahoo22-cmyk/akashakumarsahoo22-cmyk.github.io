import React, { memo, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Building2,
  Check,
  ImagePlus,
  MailPlus,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import type { Company, CompanyMember, StaffInvite, UserRole } from '../types.ts';
import {
  acceptStaffInvite,
  createCompany,
  createStaffInvite,
  deleteCompanyByOwner,
  deleteStaffInvite,
  fetchCompanyTeam,
  removeCompanyMember,
  updateCompanySettings,
  updateMemberRole,
} from '../lib/dbService.ts';
import { loadCachedTeam, saveCachedTeam } from '../lib/localCache.ts';

interface CompaniesManagerProps {
  user: User;
  companies: Company[];
  activeCompany: Company | null;
  activeRole: UserRole;
  pendingInvites: StaffInvite[];
  onSelectCompany: (companyId: string) => void;
  onCompanyCreated: (company: Company) => void;
  onCompanyUpdated: (shouldSyncStats?: boolean) => void;
  onCompanyDeleted: (companyId: string) => void;
}

function compressLogoImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 280;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png', 0.85));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export const CompaniesManager = memo(function CompaniesManager({
  user,
  companies,
  activeCompany,
  activeRole,
  pendingInvites,
  onSelectCompany,
  onCompanyCreated,
  onCompanyUpdated,
  onCompanyDeleted,
}: CompaniesManagerProps) {
  const [showCreateForm, setShowCreateForm] = useState(companies.length === 0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [gstEnabled, setGstEnabled] = useState(true);
  const [financialYear, setFinancialYear] = useState('2026-27');
  const [currencySymbol, setCurrencySymbol] = useState('₹');
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Team & Staff management
  const cachedTeam = activeCompany ? loadCachedTeam(activeCompany.id) : null;
  const [members, setMembers] = useState<CompanyMember[]>(cachedTeam?.members || []);
  const [sentInvites, setSentInvites] = useState<StaffInvite[]>(cachedTeam?.invites || []);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('staff');

  const loadTeam = async () => {
    if (!activeCompany || activeRole !== 'owner') return;
    const cached = loadCachedTeam(activeCompany.id);
    if (cached) {
      setMembers(cached.members);
      setSentInvites(cached.invites);
    }
    try {
      const data = await fetchCompanyTeam(activeCompany.id, activeCompany.ownerUid);
      setMembers(data.members);
      setSentInvites(data.invites);
      saveCachedTeam(activeCompany.id, data);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    loadTeam();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCompany?.id, activeRole]);

  const startEdit = (comp: Company) => {
    setEditingId(comp.id);
    setName(comp.name);
    setAddress(comp.address || '');
    setPhone(comp.phone || '');
    setEmail(comp.email || '');
    setGstin(comp.gstin || '');
    setGstEnabled(comp.gstEnabled);
    setFinancialYear(comp.financialYear);
    setCurrencySymbol(comp.currencySymbol || '₹');
    setLogoDataUrl(comp.logoDataUrl);
    setShowCreateForm(true);
    setFeedback('');
    setErrorMsg('');
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setAddress('');
    setPhone('');
    setEmail('');
    setGstin('');
    setGstEnabled(true);
    setFinancialYear('2026-27');
    setCurrencySymbol('₹');
    setLogoDataUrl(undefined);
    setShowCreateForm(false);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressLogoImage(file);
      setLogoDataUrl(compressed);
    } catch {
      setErrorMsg('Please select a valid PNG or JPG image.');
    }
  };

  const handleSubmitCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setErrorMsg('');
    setFeedback('');
    try {
      if (editingId) {
        await updateCompanySettings(editingId, user.uid, {
          name,
          address,
          phone,
          email,
          gstin,
          gstEnabled,
          financialYear,
          currencySymbol,
          logoDataUrl,
        });
        setFeedback('Company profile updated.');
        onCompanyUpdated(true);
        resetForm();
      } else {
        const created = await createCompany(user, {
          name,
          address,
          phone,
          email,
          gstin,
          gstEnabled,
          financialYear,
          currencySymbol,
          logoDataUrl,
        });
        setFeedback(`Company "${created.name}" created and selected.`);
        onCompanyCreated(created);
        resetForm();
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save company.');
    } finally {
      setSaving(false);
    }
  };

  const handleInviteStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !inviteEmail.trim()) return;
    setSaving(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await createStaffInvite(activeCompany, user.uid, inviteEmail, inviteRole);
      setInviteEmail('');
      setFeedback('Staff invitation created. They can accept it right after signing in.');
      await loadTeam();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not send invite.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pending Invites for current user */}
      {pendingInvites.length > 0 && (
        <div className="glass-surface rounded-2xl border border-emerald-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900">Pending Workspace Invitations</h3>
          <div className="mt-3 space-y-2.5">
            {pendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/80 border border-emerald-200/80 px-4 py-3"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900">{inv.companyName}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Assigned Role: {inv.role === 'owner' ? 'Owner / Admin' : 'Staff / Operator'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await acceptStaffInvite(user, inv);
                    onCompanyUpdated(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Accept &amp; Join</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Companies &amp; Team Access</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Create, configure, and switch between multiple businesses with Owner and Staff permissions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (showCreateForm) {
              resetForm();
            } else {
              setEditingId(null);
              setShowCreateForm(true);
            }
          }}
          className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{showCreateForm ? 'Close Form' : 'Create Company'}</span>
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Create / Alter Company Form */}
      {showCreateForm && (
        <form
          onSubmit={handleSubmitCompany}
          className="glass-surface rounded-2xl border border-sky-200/80 p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">
              {editingId ? 'Alter Company Settings' : 'Create New Company'}
            </h3>
            <span className="text-xs text-slate-500">Saved permanently in cloud database</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="md:col-span-2 lg:col-span-1">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Company / Business Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Horizon Traders Pvt Ltd"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Phone Number</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98XXXXXXXX"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Business Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="billing@company.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Registered Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, City, State, PIN"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Financial Year</label>
              <input
                type="text"
                required
                value={financialYear}
                onChange={(e) => setFinancialYear(e.target.value)}
                placeholder="2026-27"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Tax Mode</label>
              <div className="flex items-center gap-1 p-1 bg-sky-50 rounded-xl border border-sky-100">
                <button
                  type="button"
                  onClick={() => setGstEnabled(true)}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
                    gstEnabled ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  GST Enabled
                </button>
                <button
                  type="button"
                  onClick={() => setGstEnabled(false)}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
                    !gstEnabled ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Non-GST
                </button>
              </div>
            </div>

            {gstEnabled && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">GSTIN / Tax ID</label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="21ABCDE1234F1Z5"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Currency Symbol</label>
              <select
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <option value="₹">₹ (INR)</option>
                <option value="$">$ (USD)</option>
                <option value="€">€ (EUR)</option>
                <option value="£">£ (GBP)</option>
                <option value="AED">AED</option>
              </select>
            </div>

            <div className="md:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-4 pt-1">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-sky-200 text-xs font-medium text-slate-700 hover:bg-sky-50 cursor-pointer transition-colors">
                <ImagePlus className="w-4 h-4 text-sky-600" />
                <span>{logoDataUrl ? 'Change Company Logo' : 'Upload Company Logo'}</span>
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
              </label>
              {logoDataUrl && (
                <div className="flex items-center gap-3">
                  <img
                    src={logoDataUrl}
                    alt="Company logo preview"
                    className="w-10 h-10 rounded-lg object-contain border border-slate-200 bg-white p-0.5"
                  />
                  <button
                    type="button"
                    onClick={() => setLogoDataUrl(undefined)}
                    className="text-xs text-rose-600 hover:underline"
                  >
                    Remove Logo
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200/70">
            {companies.length > 0 && (
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Company'}
            </button>
          </div>
        </form>
      )}

      {/* Company Switcher Grid */}
      {companies.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {companies.map((comp) => {
            const isSelected = activeCompany?.id === comp.id;
            const isOwner = comp.ownerUid === user.uid;
            return (
              <div
                key={comp.id}
                className={`glass-surface rounded-2xl border p-5 ${
                  isSelected
                    ? 'border-sky-500 ring-2 ring-sky-400/25'
                    : 'border-sky-200/70 hover:border-sky-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {comp.logoDataUrl ? (
                      <img
                        src={comp.logoDataUrl}
                        alt={comp.name}
                        className="w-11 h-11 rounded-xl object-contain border border-slate-200 bg-white p-1 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                        <Building2 className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-slate-900 truncate">{comp.name}</h4>
                      <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                        <span>FY {comp.financialYear}</span>
                        <span aria-hidden="true">·</span>
                        <span>{comp.gstEnabled ? 'GST' : 'Non-GST'}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 text-xs text-slate-600 space-y-1 min-h-[36px]">
                  {comp.address && <p className="truncate">{comp.address}</p>}
                  {comp.gstEnabled && comp.gstin && <p className="font-mono text-slate-500">GSTIN: {comp.gstin}</p>}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200/70 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectCompany(comp.id)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-emerald-600 text-white'
                        : 'bg-sky-50 text-sky-700 hover:bg-sky-100'
                    }`}
                  >
                    {isSelected ? 'Active Company' : 'Switch to Company'}
                  </button>

                  {isOwner && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(comp)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                      >
                        Alter
                      </button>
                      {confirmDeleteId === comp.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingId === comp.id}
                            onClick={async () => {
                              setDeletingId(comp.id);
                              setErrorMsg('');
                              setFeedback('');
                              try {
                                await deleteCompanyByOwner(comp.id, user.uid);
                                if (editingId === comp.id) resetForm();
                                setConfirmDeleteId(null);
                                setFeedback(`Company "${comp.name}" deleted.`);
                                onCompanyDeleted(comp.id);
                              } catch (err: unknown) {
                                setErrorMsg(err instanceof Error ? err.message : 'Failed to delete company.');
                              } finally {
                                setDeletingId(null);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-60"
                          >
                            {deletingId === comp.id ? 'Deleting...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === comp.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(comp.id)}
                          aria-label={`Delete ${comp.name}`}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Owner-only Staff Access Section */}
      {activeCompany && activeRole === 'owner' && (
        <div className="glass-surface rounded-2xl border border-emerald-200/80 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-emerald-700" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Team &amp; Staff Permissions — {activeCompany.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Staff / Operators can create Sales, Purchases, and Quotations, and view stock, without deleting permanent records or changing settings.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleInviteStaff} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Staff Google or verified email address"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            <div className="sm:col-span-3">
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              >
                <option value="staff">Staff / Operator</option>
                <option value="owner">Co-Owner / Admin</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <MailPlus className="w-4 h-4" />
                <span>Assign Staff</span>
              </button>
            </div>
          </form>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-3 text-left font-semibold">User</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Email</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Role</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {members.map((m) => (
                    <tr key={m.uid}>
                      <td className="py-2.5 px-3 font-medium text-slate-900 flex items-center gap-2">
                        <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{m.displayName}</span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{m.email}</td>
                      <td className="py-2.5 px-3">
                        {m.uid === activeCompany.ownerUid ? (
                          <span className="font-semibold text-sky-700 inline-flex items-center gap-1">
                            <Shield className="w-3.5 h-3.5" />
                            Primary Owner
                          </span>
                        ) : (
                          <select
                            value={m.role}
                            onChange={async (e) => {
                              await updateMemberRole(activeCompany.id, m.uid, e.target.value as UserRole);
                              await loadTeam();
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-medium"
                          >
                            <option value="staff">Staff / Operator</option>
                            <option value="owner">Owner / Admin</option>
                          </select>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {m.uid !== activeCompany.ownerUid && (
                          <button
                            type="button"
                            onClick={async () => {
                              await removeCompanyMember(activeCompany.id, m.uid);
                              await loadTeam();
                            }}
                            className="text-rose-600 hover:text-rose-800 inline-flex items-center gap-1 font-medium"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {sentInvites.map((inv) => (
                    <tr key={inv.id} className="bg-sky-50/40">
                      <td className="py-2.5 px-3 text-slate-500 italic">Pending Invite</td>
                      <td className="py-2.5 px-3 text-slate-600">{inv.email}</td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {inv.role === 'owner' ? 'Owner / Admin' : 'Staff / Operator'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteStaffInvite(inv.id);
                            await loadTeam();
                          }}
                          className="text-rose-600 hover:text-rose-800 font-medium"
                        >
                          Cancel Invite
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        </div>
      )}

    </div>
  );
});
