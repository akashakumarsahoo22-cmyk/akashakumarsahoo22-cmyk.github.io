import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Building2,
  CheckCircle2,
  Search,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import { subscribeAllUsers, updateUserStatusByAdmin } from '../lib/dbService.ts';
import { calculateDaysUsed, normalizeUserStatus } from '../lib/ownerSheetWebhook.ts';
import type { UserProfile, UserStatus } from '../types.ts';

interface AdminPanelViewProps {
  currentUserEmail?: string | null;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export const AdminPanelView = memo(function AdminPanelView({ currentUserEmail }: AdminPanelViewProps) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | UserStatus>('all');
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const unsub = subscribeAllUsers(
      (list) => {
        setUsers(list);
        setErrorMsg('');
      },
      (err) => {
        setErrorMsg(err.message);
      },
    );
    return unsub;
  }, []);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const effectiveStatus: UserStatus = normalizeUserStatus(u.status);
      if (statusFilter !== 'all' && effectiveStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q) ||
        (u.companyNames || '').toLowerCase().includes(q)
      );
    });
  }, [users, search, statusFilter]);

  const stats = useMemo(() => {
    let active = 0;
    let blocked = 0;
    let totalCompanies = 0;
    for (const u of users) {
      if (normalizeUserStatus(u.status) === 'Blocked') blocked += 1;
      else active += 1;
      totalCompanies += u.companyCount ?? 0;
    }
    return {
      total: users.length,
      active,
      blocked,
      totalCompanies,
    };
  }, [users]);

  const handleSetStatus = async (target: UserProfile, nextStatus: UserStatus) => {
    if (
      currentUserEmail &&
      target.email.toLowerCase() === currentUserEmail.toLowerCase() &&
      nextStatus === 'Blocked'
    ) {
      setErrorMsg('You cannot block the currently signed-in Owner Admin account.');
      return;
    }

    setUpdatingUid(target.uid);
    setErrorMsg('');
    setStatusFeedback('');
    try {
      await updateUserStatusByAdmin(target, nextStatus);
      setStatusFeedback(
        `${target.displayName} (${target.email}) is now ${nextStatus} in Firestore and synced to your Google Sheet.`,
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update user status.');
    } finally {
      setUpdatingUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Owner Admin Panel</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Search users by Full Name, Gmail/Email, or Phone Number and instantly Block or Activate access.
            </p>
          </div>
        </div>
      </div>

      {statusFeedback && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800">
          {statusFeedback}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-surface rounded-2xl border border-sky-200/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Users</span>
            <Users className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{stats.total}</div>
        </div>
        <div className="glass-surface rounded-2xl border border-emerald-200/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Users</span>
            <UserCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">{stats.active}</div>
        </div>
        <div className="glass-surface rounded-2xl border border-rose-200/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Blocked Users</span>
            <Ban className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-700 tabular-nums">{stats.blocked}</div>
        </div>
        <div className="glass-surface rounded-2xl border border-sky-200/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Companies Created</span>
            <Building2 className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{stats.totalCompanies}</div>
        </div>
      </div>

      {/* Search & Filter */}
      <div className="glass-surface rounded-2xl border border-sky-200/80 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Full Name, Gmail / Email, or Phone Number..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-sky-50 rounded-xl border border-sky-100">
          {(['all', 'Active', 'Blocked'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                statusFilter === tab ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {tab === 'all' ? 'All Users' : tab}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table */}
      <div className="glass-surface rounded-2xl border border-sky-200/80 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-sky-50/70 border-b border-sky-200/70 text-slate-600">
              <tr>
                <th className="py-3 px-4 text-left font-semibold">User</th>
                <th className="py-3 px-4 text-left font-semibold">Mobile</th>
                <th className="py-3 px-4 text-left font-semibold">Companies</th>
                <th className="py-3 px-4 text-left font-semibold">Registered / Last Login</th>
                <th className="py-3 px-4 text-right font-semibold">Days Used</th>
                <th className="py-3 px-4 text-center font-semibold">Status</th>
                <th className="py-3 px-4 text-right font-semibold">Access Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No registered users match your search.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const status: UserStatus = normalizeUserStatus(u.status);
                  const daysUsed =
                    typeof u.daysUsed === 'number'
                      ? u.daysUsed
                      : calculateDaysUsed(u.registeredDate, u.lastLogin);
                  const isSelf =
                    Boolean(currentUserEmail) && u.email.toLowerCase() === currentUserEmail?.toLowerCase();
                  const busy = updatingUid === u.uid;

                  return (
                    <tr key={u.uid} className="hover:bg-sky-50/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{u.displayName}</div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700">{u.phone || '—'}</td>
                      <td className="py-3 px-4 max-w-[220px]">
                        <div className="font-semibold text-slate-900 tabular-nums">
                          {u.companyCount ?? 0} {(u.companyCount ?? 0) === 1 ? 'company' : 'companies'}
                        </div>
                        {u.companyNames && (
                          <div className="text-[11px] text-slate-500 truncate" title={u.companyNames}>
                            {u.companyNames}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        <div>Reg: {formatShortDate(u.registeredDate)}</div>
                        <div className="text-[11px] text-slate-400">Last: {formatShortDate(u.lastLogin)}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-800 tabular-nums">
                        {daysUsed}d
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                            status === 'Blocked'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {status === 'Blocked' ? (
                            <Ban className="w-3 h-3" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          <span>{status}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy || status === 'Active'}
                            onClick={() => handleSetStatus(u, 'Active')}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                              status === 'Active'
                                ? 'bg-emerald-100 text-emerald-800 cursor-default'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60'
                            }`}
                          >
                            {busy && status === 'Blocked' ? 'Saving...' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            disabled={busy || status === 'Blocked' || isSelf}
                            title={
                              isSelf
                                ? 'Cannot block your active Owner Admin account'
                                : 'Block this user immediately'
                            }
                            onClick={() => handleSetStatus(u, 'Blocked')}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                              status === 'Blocked'
                                ? 'bg-rose-100 text-rose-700 cursor-default'
                                : isSelf
                                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                  : 'bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-60'
                            }`}
                          >
                            {busy && status === 'Active' ? 'Saving...' : 'Block'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
});
