import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  BookOpen,
  Building2,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  Receipt,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { auth, isAppAdminEmail, isOtpSignupInProgress, logOut } from './lib/firebase.ts';
import {
  fetchCompaniesByLinks,
  getUserProfileFromServer,
  subscribeLedgers,
  subscribePendingInvitesForEmail,
  subscribeQuotations,
  subscribeStockGroups,
  subscribeStockItems,
  subscribeUserCompanyLinks,
  subscribeUserProfile,
  subscribeVouchers,
  syncUserCompanyStatsAndWebhook,
  syncUserProfile,
} from './lib/dbService.ts';
import {
  calculateDaysUsed,
  fetchUserStatusFromOwnerSheet,
  isBlockedStatus,
  syncUserToOwnerSheet,
} from './lib/ownerSheetWebhook.ts';
import {
  applyVoucherMutationToLedgers,
  applyVoucherMutationToStock,
  getCachedLastUid,
  getSavedActiveCompanyId,
  loadCachedCompanies,
  loadCachedCompanyData,
  saveActiveCompanyId,
  saveCachedCompanies,
  saveCachedCompanyData,
  setCachedLastUid,
} from './lib/localCache.ts';
import type {
  ActiveTab,
  Company,
  Ledger,
  Quotation,
  StaffInvite,
  StockGroup,
  StockItem,
  UserCompanyLink,
  UserProfile,
  UserRole,
  Voucher,
  VoucherType,
} from './types.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { CompaniesManager } from './components/CompaniesManager.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { LedgersView, InventoryView } from './components/MastersViews.tsx';
import { VouchersView } from './components/VouchersView.tsx';
import { QuotationsView } from './components/QuotationsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { AdminPanelView } from './components/AdminPanelView.tsx';
import { QuickCreateModal } from './components/QuickCreateModal.tsx';
import { SmartSearchModal } from './components/SmartSearchModal.tsx';
import { NikiAssistant } from './components/NikiAssistant.tsx';

export default function App() {
  const initialUid = auth.currentUser?.uid || getCachedLastUid();
  const initialCompCache = initialUid ? loadCachedCompanies(initialUid) : null;
  const initialActiveId = getSavedActiveCompanyId() || initialCompCache?.activeCompanyId || initialCompCache?.companies[0]?.id || '';
  const initialDataCache = loadCachedCompanyData(initialActiveId);

  const [authReady, setAuthReady] = useState(() => Boolean(auth.currentUser));
  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [checkingOtpStatus, setCheckingOtpStatus] = useState(false);
  const [isOtpVerified, setIsOtpVerified] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileServerVerified, setProfileServerVerified] = useState(false);
  const [sheetBlocked, setSheetBlocked] = useState(false);
  const [blockedEmail, setBlockedEmail] = useState<string | null>(null);

  const otpVerifiedUidsRef = useRef<Set<string>>(new Set());
  const loginWebhookSentUidRef = useRef<string | null>(null);

  const [companyLinks, setCompanyLinks] = useState<UserCompanyLink[]>(() => initialCompCache?.companyLinks || []);
  const [companies, setCompanies] = useState<Company[]>(() => initialCompCache?.companies || []);
  const companiesRef = useRef<Company[]>(companies);
  companiesRef.current = companies;
  const [activeCompanyId, setActiveCompanyId] = useState<string>(initialActiveId);
  const [pendingInvites, setPendingInvites] = useState<StaffInvite[]>([]);

  const [ledgers, setLedgers] = useState<Ledger[]>(() => initialDataCache.ledgers);
  const [stockGroups, setStockGroups] = useState<StockGroup[]>(() => initialDataCache.stockGroups);
  const [stockItems, setStockItems] = useState<StockItem[]>(() => initialDataCache.stockItems);
  const [vouchers, setVouchers] = useState<Voucher[]>(() => initialDataCache.vouchers);
  const [quotations, setQuotations] = useState<Quotation[]>(() => initialDataCache.quotations);

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [activeVoucherType, setActiveVoucherType] = useState<VoucherType>('Sales');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickCreateKind, setQuickCreateKind] = useState<'ledger' | 'item' | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string>('');

  const isVerifiedUser = Boolean(user && (user.emailVerified || isOtpVerified));
  const isAppAdmin = Boolean(user && isAppAdminEmail(user.email));
  const isBlocked = Boolean(
    blockedEmail || (user && (isBlockedStatus(userProfile?.status) || sheetBlocked)),
  );
  const needsPhoneCompletion = Boolean(
    user && isVerifiedUser && profileLoaded && !isBlocked && (!userProfile || !userProfile.phone),
  );

  const enforceBlockedSignOut = useCallback((emailHint?: string | null) => {
    setBlockedEmail(emailHint || 'your account');
    setSheetBlocked(true);
    setUserProfile(null);
    setCompanyLinks([]);
    setCompanies([]);
    setPendingInvites([]);
    setLedgers([]);
    setStockGroups([]);
    setStockItems([]);
    setVouchers([]);
    setQuotations([]);
    setQuickCreateKind(null);
    setSearchOpen(false);
    setMobileMenuOpen(false);
    void logOut();
  }, []);

  // 1. Auth readiness gate + instant cache hydration + EmailJS OTP profile check
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        otpVerifiedUidsRef.current.clear();
        loginWebhookSentUidRef.current = null;
        setCachedLastUid(null);
        setIsOtpVerified(false);
        setUserProfile(null);
        setProfileLoaded(false);
        setProfileServerVerified(false);
        setCheckingOtpStatus(false);
        return;
      }

      if (u.emailVerified) {
        setIsOtpVerified(false);
        setCheckingOtpStatus(false);
        setProfileServerVerified(false);
        setCachedLastUid(u.uid);
        const cached = loadCachedCompanies(u.uid);
        if (cached) {
          setCompanyLinks(cached.companyLinks);
          setCompanies(cached.companies);
          setActiveCompanyId((prev) => prev || cached.activeCompanyId || cached.companies[0]?.id || '');
        }
        return;
      }

      if (otpVerifiedUidsRef.current.has(u.uid) || isOtpSignupInProgress()) {
        return;
      }

      // Check if user completed EmailJS 6-digit OTP verification on registration (authoritative server read)
      setCheckingOtpStatus(true);
      try {
        const profile = await getUserProfileFromServer(u.uid);
        if (otpVerifiedUidsRef.current.has(u.uid)) {
          setIsOtpVerified(true);
          return;
        }
        setUserProfile(profile);
        setProfileLoaded(true);
        setProfileServerVerified(true);
        if (profile?.otpVerified) {
          otpVerifiedUidsRef.current.add(u.uid);
          setIsOtpVerified(true);
          setCachedLastUid(u.uid);
          const cached = loadCachedCompanies(u.uid);
          if (cached) {
            setCompanyLinks(cached.companyLinks);
            setCompanies(cached.companies);
            setActiveCompanyId((prev) => prev || cached.activeCompanyId || cached.companies[0]?.id || '');
          }
        } else {
          setIsOtpVerified(false);
        }
      } catch (err) {
        console.error(err);
        if (!otpVerifiedUidsRef.current.has(u.uid)) {
          setIsOtpVerified(false);
        }
      } finally {
        setCheckingOtpStatus(false);
      }
    });
    return unsub;
  }, []);

  // 1b. Real-time Firestore profile listener + dual Firestore/Google Sheet status checks (startup, login, focus, and 15s polling)
  useEffect(() => {
    if (!authReady || !user || !isVerifiedUser) {
      return;
    }
    let cancelled = false;

    const runDualStatusCheck = async () => {
      try {
        const [serverProfile, sheetStatus] = await Promise.all([
          getUserProfileFromServer(user.uid),
          fetchUserStatusFromOwnerSheet({ uid: user.uid, email: user.email }),
        ]);
        if (cancelled) return;

        if (isBlockedStatus(serverProfile?.status) || isBlockedStatus(sheetStatus)) {
          enforceBlockedSignOut(user.email || serverProfile?.email);
          return;
        }

        setSheetBlocked(false);
        setUserProfile(serverProfile);
        setProfileLoaded(true);
        setProfileServerVerified(true);
      } catch {
        if (!cancelled) {
          setProfileLoaded(true);
          setProfileServerVerified(true);
        }
      }
    };

    const unsubProfile = subscribeUserProfile(
      user.uid,
      (profile, meta) => {
        if (cancelled) return;
        if (isBlockedStatus(profile?.status)) {
          enforceBlockedSignOut(user.email || profile?.email);
          return;
        }
        setUserProfile(profile);
        setProfileLoaded(true);
        if (!meta.fromCache) {
          setProfileServerVerified(true);
        }
      },
      (err) => {
        console.error(err);
        if (!cancelled) {
          setProfileLoaded(true);
        }
      },
    );

    void runDualStatusCheck();

    const intervalId = window.setInterval(() => {
      void runDualStatusCheck();
    }, 15_000);

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void runDualStatusCheck();
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    return () => {
      cancelled = true;
      unsubProfile();
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [authReady, user, isVerifiedUser, enforceBlockedSignOut]);

  // 1c. Silent login tracking (waits for server status verification so a Blocked user never posts Active)
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !isVerifiedUser ||
      !profileLoaded ||
      !profileServerVerified ||
      isBlocked ||
      needsPhoneCompletion ||
      !userProfile ||
      loginWebhookSentUidRef.current === user.uid
    ) {
      return;
    }

    loginWebhookSentUidRef.current = user.uid;
    const nowIso = new Date().toISOString();
    const registeredDate = userProfile.registeredDate || nowIso;
    const daysUsed = calculateDaysUsed(registeredDate, nowIso);

    syncUserProfile(user, {
      displayNameOverride: userProfile.displayName,
      phone: userProfile.phone,
      companyCount: userProfile.companyCount ?? 0,
      companyNames: userProfile.companyNames || '',
      registeredDate,
      lastLogin: nowIso,
      daysUsed,
    })
      .then((updated) => {
        syncUserToOwnerSheet({
          userId: user.uid,
          fullName: updated.displayName,
          email: updated.email,
          phone: updated.phone || '',
          companyCount: updated.companyCount ?? 0,
          companyNames: updated.companyNames || '',
          registeredDate: updated.registeredDate || registeredDate,
          lastLogin: updated.lastLogin || nowIso,
          daysUsed: updated.daysUsed ?? daysUsed,
          status: updated.status || 'Active',
        });
      })
      .catch((err) => console.error(err));
  }, [
    authReady,
    user,
    isVerifiedUser,
    profileLoaded,
    profileServerVerified,
    isBlocked,
    needsPhoneCompletion,
    userProfile,
  ]);

  // 2. Subscribe to user's company links & pending invites (background sync, never blocking UI)
  useEffect(() => {
    if (!authReady || !user || !isVerifiedUser || isBlocked || needsPhoneCompletion) {
      if (authReady && !user) {
        setCompanyLinks([]);
        setCompanies([]);
        setPendingInvites([]);
      }
      return;
    }

    const unsubLinks = subscribeUserCompanyLinks(
      user.uid,
      async (links) => {
        setCompanyLinks(links);
        try {
          const loaded = await fetchCompaniesByLinks(links);
          setCompanies(loaded);
          setActiveCompanyId((prev) => {
            const nextId = prev && loaded.some((c) => c.id === prev) ? prev : loaded[0]?.id || '';
            saveCachedCompanies(user.uid, {
              companies: loaded,
              companyLinks: links,
              activeCompanyId: nextId,
            });
            return nextId;
          });
        } catch (err: unknown) {
          setRuntimeError(err instanceof Error ? err.message : 'Unable to load companies.');
        }
      },
      (err) => {
        setRuntimeError(err.message);
      },
    );

    const unsubInvites = user.email
      ? subscribePendingInvitesForEmail(
          user.email,
          (list) => setPendingInvites(list),
          (err) => console.error(err),
        )
      : () => {};

    return () => {
      unsubLinks();
      unsubInvites();
    };
  }, [authReady, user, isVerifiedUser, isBlocked, needsPhoneCompletion]);

  // Persist active company ID locally
  useEffect(() => {
    if (activeCompanyId) {
      saveActiveCompanyId(activeCompanyId);
    }
  }, [activeCompanyId]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) || companies[0] || null,
    [companies, activeCompanyId],
  );

  const activeRole: UserRole = useMemo(() => {
    if (!activeCompany || !user) return 'staff';
    if (activeCompany.ownerUid === user.uid) return 'owner';
    const link = companyLinks.find((l) => l.companyId === activeCompany.id);
    return link?.role || 'staff';
  }, [activeCompany, user, companyLinks]);

  // 3. Hydrate active company data instantly from memory/disk cache, then sync live in background
  useEffect(() => {
    if (!authReady || !isVerifiedUser || isBlocked || needsPhoneCompletion || !activeCompany?.id) {
      if (authReady && !user) {
        setLedgers([]);
        setStockGroups([]);
        setStockItems([]);
        setVouchers([]);
        setQuotations([]);
      }
      return;
    }

    const cid = activeCompany.id;
    const cached = loadCachedCompanyData(cid);
    setLedgers(cached.ledgers);
    setStockGroups(cached.stockGroups);
    setStockItems(cached.stockItems);
    setVouchers(cached.vouchers);
    setQuotations(cached.quotations);

    const onErr = (err: Error) => setRuntimeError(err.message);

    const u1 = subscribeLedgers(
      cid,
      (list) => {
        setLedgers(list);
        saveCachedCompanyData(cid, { ledgers: list });
      },
      onErr,
    );
    const u2 = subscribeStockGroups(
      cid,
      (list) => {
        setStockGroups(list);
        saveCachedCompanyData(cid, { stockGroups: list });
      },
      onErr,
    );
    const u3 = subscribeStockItems(
      cid,
      (list) => {
        setStockItems(list);
        saveCachedCompanyData(cid, { stockItems: list });
      },
      onErr,
    );
    const u4 = subscribeVouchers(
      cid,
      (list) => {
        setVouchers(list);
        saveCachedCompanyData(cid, { vouchers: list });
      },
      onErr,
    );
    const u5 = subscribeQuotations(
      cid,
      (list) => {
        setQuotations(list);
        saveCachedCompanyData(cid, { quotations: list });
      },
      onErr,
    );

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [authReady, isVerifiedUser, isBlocked, needsPhoneCompletion, user, activeCompany?.id]);

  // 4. Tally-style Keyboard Shortcuts
  useEffect(() => {
    if (!isVerifiedUser || isBlocked || needsPhoneCompletion || !activeCompany) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setQuickCreateKind('ledger');
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        setActiveVoucherType('Sales');
        setActiveTab('vouchers');
      } else if (e.key === 'F9') {
        e.preventDefault();
        setActiveVoucherType('Purchase');
        setActiveTab('vouchers');
      } else if (e.key === 'F6') {
        e.preventDefault();
        setActiveVoucherType('Receipt');
        setActiveTab('vouchers');
      } else if (e.key === 'F5') {
        e.preventDefault();
        setActiveVoucherType('Payment');
        setActiveTab('vouchers');
      } else if (e.key === 'F7') {
        e.preventDefault();
        setActiveTab('quotations');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isVerifiedUser, activeCompany]);

  // 5. Optimistic 0ms Mutators (UI + Local Cache update synchronously; Firestore syncs in background)
  const cid = activeCompany?.id || '';

  const handleOptimisticVoucherPost = useCallback(
    (voucher: Voucher) => {
      setVouchers((prev) => {
        const next = [voucher, ...prev.filter((v) => v.id !== voucher.id)];
        if (cid) saveCachedCompanyData(cid, { vouchers: next });
        return next;
      });
      setStockItems((prev) => {
        const next = applyVoucherMutationToStock(prev, voucher, 1);
        if (cid) saveCachedCompanyData(cid, { stockItems: next });
        return next;
      });
      setLedgers((prev) => {
        const next = applyVoucherMutationToLedgers(prev, voucher, 1);
        if (cid) saveCachedCompanyData(cid, { ledgers: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticVoucherDelete = useCallback(
    (voucher: Voucher) => {
      setVouchers((prev) => {
        const next = prev.filter((v) => v.id !== voucher.id);
        if (cid) saveCachedCompanyData(cid, { vouchers: next });
        return next;
      });
      setStockItems((prev) => {
        const next = applyVoucherMutationToStock(prev, voucher, -1);
        if (cid) saveCachedCompanyData(cid, { stockItems: next });
        return next;
      });
      setLedgers((prev) => {
        const next = applyVoucherMutationToLedgers(prev, voucher, -1);
        if (cid) saveCachedCompanyData(cid, { ledgers: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticQuotationSave = useCallback(
    (quotation: Quotation) => {
      setQuotations((prev) => {
        const exists = prev.some((q) => q.id === quotation.id);
        const next = exists
          ? prev.map((q) => (q.id === quotation.id ? quotation : q))
          : [quotation, ...prev];
        if (cid) saveCachedCompanyData(cid, { quotations: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticQuotationDelete = useCallback(
    (quotationId: string) => {
      setQuotations((prev) => {
        const next = prev.filter((q) => q.id !== quotationId);
        if (cid) saveCachedCompanyData(cid, { quotations: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticQuotationConvert = useCallback(
    (quotationId: string, voucher: Voucher) => {
      setQuotations((prev) => {
        const next = prev.map((q) =>
          q.id === quotationId
            ? {
                ...q,
                status: 'Converted' as const,
                convertedVoucherId: voucher.id,
                convertedVoucherNo: voucher.voucherNo,
              }
            : q,
        );
        if (cid) saveCachedCompanyData(cid, { quotations: next });
        return next;
      });
      handleOptimisticVoucherPost(voucher);
    },
    [cid, handleOptimisticVoucherPost],
  );

  const handleOptimisticLedgerSave = useCallback(
    (ledger: Ledger) => {
      setLedgers((prev) => {
        const exists = prev.some((l) => l.id === ledger.id);
        const next = (exists
          ? prev.map((l) => (l.id === ledger.id ? ledger : l))
          : [...prev, ledger]
        ).sort((a, b) => a.name.localeCompare(b.name));
        if (cid) saveCachedCompanyData(cid, { ledgers: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticLedgerDelete = useCallback(
    (ledgerId: string) => {
      setLedgers((prev) => {
        const next = prev.filter((l) => l.id !== ledgerId);
        if (cid) saveCachedCompanyData(cid, { ledgers: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticStockItemSave = useCallback(
    (item: StockItem) => {
      setStockItems((prev) => {
        const exists = prev.some((i) => i.id === item.id);
        const next = (exists
          ? prev.map((i) => (i.id === item.id ? item : i))
          : [...prev, item]
        ).sort((a, b) => a.name.localeCompare(b.name));
        if (cid) saveCachedCompanyData(cid, { stockItems: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticStockItemDelete = useCallback(
    (itemId: string) => {
      setStockItems((prev) => {
        const next = prev.filter((i) => i.id !== itemId);
        if (cid) saveCachedCompanyData(cid, { stockItems: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticStockGroupSave = useCallback(
    (group: StockGroup) => {
      setStockGroups((prev) => {
        const exists = prev.some((g) => g.id === group.id);
        const next = (exists
          ? prev.map((g) => (g.id === group.id ? group : g))
          : [...prev, group]
        ).sort((a, b) => a.name.localeCompare(b.name));
        if (cid) saveCachedCompanyData(cid, { stockGroups: next });
        return next;
      });
    },
    [cid],
  );

  const handleOptimisticStockGroupDelete = useCallback(
    (groupId: string) => {
      setStockGroups((prev) => {
        const next = prev.filter((g) => g.id !== groupId);
        if (cid) saveCachedCompanyData(cid, { stockGroups: next });
        return next;
      });
    },
    [cid],
  );

  const handleJumpVoucher = useCallback((vt: VoucherType) => {
    setActiveVoucherType(vt);
    setActiveTab('vouchers');
  }, []);

  const handleOpenQuickCreate = useCallback((kind: 'ledger' | 'item') => {
    setQuickCreateKind(kind);
  }, []);

  const handleCloseQuickCreate = useCallback(() => {
    setQuickCreateKind(null);
  }, []);

  const handleOpenSearch = useCallback(() => {
    setSearchOpen(true);
  }, []);

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
  }, []);

  const handleSelectCompany = useCallback((cidSelected: string) => {
    setActiveCompanyId(cidSelected);
    setActiveTab('dashboard');
  }, []);

  const handleCompanyCreated = useCallback(
    (created: Company) => {
      const nextCompanies = companiesRef.current.some((c) => c.id === created.id)
        ? companiesRef.current
        : [...companiesRef.current, created];
      setCompanies(nextCompanies);
      setActiveCompanyId(created.id);
      setActiveTab('dashboard');
      if (user) {
        const owned = nextCompanies.filter((c) => c.ownerUid === user.uid);
        void syncUserCompanyStatsAndWebhook(user, owned, userProfile);
      }
    },
    [user, userProfile],
  );

  const handleRefreshCompanies = useCallback(
    async (shouldSyncStats = false) => {
      if (!user) return;
      const loaded = await fetchCompaniesByLinks(companyLinks);
      setCompanies(loaded);
      saveCachedCompanies(user.uid, {
        companies: loaded,
        companyLinks,
        activeCompanyId,
      });
      if (shouldSyncStats) {
        const owned = loaded.filter((c) => c.ownerUid === user.uid);
        void syncUserCompanyStatsAndWebhook(user, owned, userProfile);
      }
    },
    [user, companyLinks, activeCompanyId, userProfile],
  );

  const handleCompanyDeleted = useCallback(
    (deletedId: string) => {
      const remaining = companiesRef.current.filter((c) => c.id !== deletedId);
      const remainingLinks = companyLinks.filter((l) => l.companyId !== deletedId);
      const nextActiveId =
        activeCompanyId === deletedId ? remaining[0]?.id || '' : activeCompanyId;
      setCompanies(remaining);
      setCompanyLinks(remainingLinks);
      setActiveCompanyId(nextActiveId);
      if (user) {
        saveCachedCompanies(user.uid, {
          companies: remaining,
          companyLinks: remainingLinks,
          activeCompanyId: nextActiveId,
        });
        const owned = remaining.filter((c) => c.ownerUid === user.uid);
        void syncUserCompanyStatsAndWebhook(user, owned, userProfile);
      }
    },
    [user, companyLinks, activeCompanyId, userProfile],
  );

  if (!authReady || checkingOtpStatus || (user && isVerifiedUser && !profileServerVerified && !isBlocked)) {
    // Wait briefly (~150ms) for server profile status verification so a blocked user never sees a dashboard flash
    return <div className="min-h-screen" />;
  }

  if (!user || !isVerifiedUser || isBlocked || needsPhoneCompletion) {
    return (
      <AuthGate
        user={user}
        userProfile={userProfile}
        isBlocked={isBlocked}
        blockedEmail={blockedEmail}
        needsPhoneCompletion={needsPhoneCompletion}
        onBlockedDetected={(em) => {
          enforceBlockedSignOut(em);
        }}
        onClearBlockedNotice={() => {
          setBlockedEmail(null);
          setSheetBlocked(false);
        }}
        onOtpRegistered={(createdUser, createdProfile) => {
          otpVerifiedUidsRef.current.add(createdUser.uid);
          loginWebhookSentUidRef.current = createdUser.uid;
          setBlockedEmail(null);
          setSheetBlocked(false);
          setCheckingOtpStatus(false);
          setIsOtpVerified(true);
          setUserProfile(createdProfile);
          setProfileLoaded(true);
          setProfileServerVerified(true);
          setUser(createdUser);
        }}
        onPhoneCompleted={(updatedProfile) => {
          loginWebhookSentUidRef.current = updatedProfile.uid;
          setBlockedEmail(null);
          setSheetBlocked(false);
          setUserProfile(updatedProfile);
          setProfileLoaded(true);
          setProfileServerVerified(true);
        }}
        onRefreshStatus={async () => {
          if (user) {
            const [fresh, sheetStatus] = await Promise.all([
              getUserProfileFromServer(user.uid),
              fetchUserStatusFromOwnerSheet({ uid: user.uid, email: user.email }),
            ]);
            if (isBlockedStatus(fresh?.status) || isBlockedStatus(sheetStatus)) {
              enforceBlockedSignOut(user.email || fresh?.email);
              return;
            }
            setSheetBlocked(false);
            setBlockedEmail(null);
            setUserProfile(fresh);
            setProfileLoaded(true);
            setProfileServerVerified(true);
          }
        }}
        onRefreshUser={async () => {
          if (auth.currentUser) {
            await auth.currentUser.reload();
            const refreshed = auth.currentUser;
            setUser(refreshed ? ({ ...refreshed } as User) : null);
            if (refreshed?.emailVerified) {
              await syncUserProfile(refreshed);
            }
          }
        }}
      />
    );
  }

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'vouchers', label: 'Vouchers', icon: Receipt },
    { id: 'quotations', label: 'Quotations', icon: FileSpreadsheet },
    { id: 'ledgers', label: 'Ledgers & Parties', icon: BookOpen },
    { id: 'inventory', label: 'Inventory', icon: Package },
    { id: 'reports', label: 'Reports & Day Book', icon: BarChart3 },
    { id: 'companies', label: 'Companies & Team', icon: Building2 },
    ...(isAppAdmin ? [{ id: 'admin' as ActiveTab, label: 'Owner Admin', icon: ShieldAlert }] : []),
  ];

  return (
    <div className="app-shell min-h-screen flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 glass-sidebar border-r border-sky-200/70 z-30">
        <div className="px-5 py-4 border-b border-sky-200/70 flex items-center gap-3">
          <img
            src="/assets/aistudio/image_c9c4b518.png"
            alt="FISA Logo"
            className="w-10 h-10 rounded-xl object-contain bg-white border border-sky-200/80 p-0.5 shadow-xs shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display text-lg font-bold tracking-tight text-slate-900 leading-none whitespace-nowrap">
              FISA
            </div>
            <div className="text-[10px] font-medium text-slate-500 mt-0.5 leading-tight">
              Flow, Inventory, Stock &amp; Accounting
            </div>
          </div>
        </div>

        {/* Active Company Selector */}
        <div className="px-4 py-4 border-b border-sky-200/60">
          <label className="block text-[11px] font-medium text-slate-500 mb-1.5">Active Business</label>
          {companies.length > 0 ? (
            <select
              value={activeCompany?.id || ''}
              onChange={(e) => setActiveCompanyId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-sky-200 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && setActiveTab('companies')}
              onClick={() => setActiveTab('companies')}
              className="w-full py-2 px-3 rounded-xl bg-sky-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Company</span>
            </button>
          )}
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const disabled = !activeCompany && item.id !== 'companies' && item.id !== 'admin';
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onPointerDown={(e) => {
                  if (e.button === 0 && !disabled) setActiveTab(item.id);
                }}
                onClick={() => setActiveTab(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-3 whitespace-nowrap ${
                  active
                    ? 'bg-sky-600 text-white shadow-xs'
                    : disabled
                      ? 'text-slate-400 cursor-not-allowed'
                      : 'text-slate-700 hover:bg-white/80 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-sky-200/60 space-y-2.5">
          <div className="text-xs">
            <div className="font-semibold text-slate-900 truncate">{user.displayName || user.email}</div>
            <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={() => logOut()}
            className="w-full py-2 px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar (3-zone contract) */}
        <header className="no-print sticky top-0 z-20 glass-surface border-b border-sky-200/70 px-4 md:px-8 py-3.5 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && setMobileMenuOpen(true)}
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 rounded-xl bg-white border border-sky-200 text-slate-700"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="font-display text-sm md:text-base font-bold text-slate-900 truncate whitespace-nowrap">
              {activeCompany ? activeCompany.name : 'FISA · Workspace Setup'}
            </span>
          </div>

          {activeCompany && (
            <button
              type="button"
              onPointerDown={(e) => e.button === 0 && handleOpenSearch()}
              onClick={handleOpenSearch}
              className="hidden sm:flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/90 border border-sky-200 text-xs text-slate-500 hover:text-slate-800 hover:border-sky-300 w-72 justify-between"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>Smart search &amp; match...</span>
              </span>
              <kbd className="font-mono text-[10px] text-slate-400">Alt+G</kbd>
            </button>
          )}

          <div className="flex items-center gap-2.5 shrink-0">
            {activeCompany ? (
              <button
                type="button"
                onPointerDown={(e) => e.button === 0 && handleOpenQuickCreate('ledger')}
                onClick={() => handleOpenQuickCreate('ledger')}
                className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Quick Create</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => logOut()}
                className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                Sign Out
              </button>
            )}
          </div>
        </header>

        {/* Pre-mounted Mobile Drawer (0ms open/close, no backdrop-blur lag) */}
        <div
          className={mobileMenuOpen ? 'fixed inset-0 z-50 lg:hidden bg-slate-900/40 flex' : 'hidden'}
          aria-hidden={!mobileMenuOpen}
        >
          <div className="w-72 glass-sidebar h-full p-5 flex flex-col justify-between border-r border-sky-200">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src="/assets/aistudio/image_c9c4b518.png"
                    alt="FISA Logo"
                    className="w-9 h-9 rounded-[10px] object-contain bg-white border border-sky-200/80 p-0.5 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="font-display text-lg font-bold text-slate-900 leading-none">FISA</div>
                    <div className="text-[10px] font-medium text-slate-500 mt-0.5 leading-tight">
                      Flow, Inventory, Stock &amp; Accounting
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onPointerDown={(e) => e.button === 0 && setMobileMenuOpen(false)}
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1.5 rounded-lg text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {companies.length > 0 && (
                <select
                  value={activeCompany?.id || ''}
                  onChange={(e) => setActiveCompanyId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-sky-200 text-xs font-semibold"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const disabled = !activeCompany && item.id !== 'companies' && item.id !== 'admin';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      onPointerDown={(e) => {
                        if (e.button === 0 && !disabled) {
                          setActiveTab(item.id);
                          setMobileMenuOpen(false);
                        }
                      }}
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-3 ${
                        active ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <button
              type="button"
              onClick={() => logOut()}
              className="w-full py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700"
            >
              Sign Out
            </button>
          </div>
          <div
            className="flex-1"
            onPointerDown={() => setMobileMenuOpen(false)}
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>

        {/* Viewport Container (All views pre-mounted for instant 0ms tab switching) */}
        <main className="flex-1 p-4 md:p-8 max-w-7xl w-full mx-auto">
          {runtimeError && (
            <div className="mb-5 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700 flex items-center justify-between gap-3">
              <span>{runtimeError}</span>
              <button
                type="button"
                onClick={() => setRuntimeError('')}
                className="font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {!activeCompany ? (
            isAppAdmin && activeTab === 'admin' ? (
              <AdminPanelView currentUserEmail={user.email} />
            ) : (
              <CompaniesManager
                user={user}
                companies={companies}
                activeCompany={null}
                activeRole={activeRole}
                pendingInvites={pendingInvites}
                onSelectCompany={handleSelectCompany}
                onCompanyCreated={handleCompanyCreated}
                onCompanyUpdated={handleRefreshCompanies}
                onCompanyDeleted={handleCompanyDeleted}
              />
            )
          ) : (
            <div key={activeCompany.id}>
              <div className={activeTab === 'dashboard' ? 'block' : 'hidden'}>
                <DashboardView
                  company={activeCompany}
                  role={activeRole}
                  ledgers={ledgers}
                  stockItems={stockItems}
                  vouchers={vouchers}
                  quotations={quotations}
                  onNavigate={setActiveTab}
                  onJumpVoucher={handleJumpVoucher}
                  onOpenQuickCreate={handleOpenQuickCreate}
                />
              </div>

              <div className={activeTab === 'vouchers' ? 'block' : 'hidden'}>
                <VouchersView
                  user={user}
                  company={activeCompany}
                  role={activeRole}
                  ledgers={ledgers}
                  stockItems={stockItems}
                  vouchers={vouchers}
                  activeVoucherType={activeVoucherType}
                  onChangeVoucherType={setActiveVoucherType}
                  onOpenQuickCreate={handleOpenQuickCreate}
                  onOptimisticVoucherPost={handleOptimisticVoucherPost}
                  onOptimisticVoucherDelete={handleOptimisticVoucherDelete}
                  onBackgroundSyncError={setRuntimeError}
                />
              </div>

              <div className={activeTab === 'quotations' ? 'block' : 'hidden'}>
                <QuotationsView
                  user={user}
                  company={activeCompany}
                  role={activeRole}
                  ledgers={ledgers}
                  stockItems={stockItems}
                  quotations={quotations}
                  vouchers={vouchers}
                  onOpenQuickCreate={handleOpenQuickCreate}
                  onOptimisticQuotationSave={handleOptimisticQuotationSave}
                  onOptimisticQuotationDelete={handleOptimisticQuotationDelete}
                  onOptimisticQuotationConvert={handleOptimisticQuotationConvert}
                  onBackgroundSyncError={setRuntimeError}
                />
              </div>

              <div className={activeTab === 'ledgers' ? 'block' : 'hidden'}>
                <LedgersView
                  user={user}
                  company={activeCompany}
                  role={activeRole}
                  ledgers={ledgers}
                  vouchers={vouchers}
                  onOptimisticLedgerSave={handleOptimisticLedgerSave}
                  onOptimisticLedgerDelete={handleOptimisticLedgerDelete}
                  onBackgroundSyncError={setRuntimeError}
                />
              </div>

              <div className={activeTab === 'inventory' ? 'block' : 'hidden'}>
                <InventoryView
                  user={user}
                  company={activeCompany}
                  role={activeRole}
                  stockGroups={stockGroups}
                  stockItems={stockItems}
                  vouchers={vouchers}
                  onOptimisticStockItemSave={handleOptimisticStockItemSave}
                  onOptimisticStockItemDelete={handleOptimisticStockItemDelete}
                  onOptimisticStockGroupSave={handleOptimisticStockGroupSave}
                  onOptimisticStockGroupDelete={handleOptimisticStockGroupDelete}
                  onBackgroundSyncError={setRuntimeError}
                />
              </div>

              <div className={activeTab === 'reports' ? 'block' : 'hidden'}>
                <ReportsView
                  company={activeCompany}
                  role={activeRole}
                  ledgers={ledgers}
                  stockItems={stockItems}
                  vouchers={vouchers}
                />
              </div>

              <div className={activeTab === 'companies' ? 'block' : 'hidden'}>
                <CompaniesManager
                  user={user}
                  companies={companies}
                  activeCompany={activeCompany}
                  activeRole={activeRole}
                  pendingInvites={pendingInvites}
                  onSelectCompany={handleSelectCompany}
                  onCompanyCreated={handleCompanyCreated}
                  onCompanyUpdated={handleRefreshCompanies}
                  onCompanyDeleted={handleCompanyDeleted}
                />
              </div>

              {isAppAdmin && (
                <div className={activeTab === 'admin' ? 'block' : 'hidden'}>
                  <AdminPanelView currentUserEmail={user.email} />
                </div>
              )}
            </div>
          )}
        </main>

        {/* Clean Brand Footer */}
        <footer className="no-print px-4 md:px-8 py-4 border-t border-sky-200/50 text-center text-[11px] text-slate-500">
          <span className="font-semibold text-slate-700">FISA</span> · Flow, Inventory, Stock &amp; Accounting
        </footer>
      </div>

      {/* Preloaded Quick Create Modal (Alt+C) */}
      {activeCompany && (
        <QuickCreateModal
          isOpen={Boolean(quickCreateKind)}
          user={user}
          company={activeCompany}
          role={activeRole}
          stockGroups={stockGroups}
          initialKind={quickCreateKind || 'ledger'}
          onOptimisticLedgerCreate={handleOptimisticLedgerSave}
          onOptimisticStockItemCreate={handleOptimisticStockItemSave}
          onBackgroundSyncError={setRuntimeError}
          onClose={handleCloseQuickCreate}
        />
      )}

      {/* Preloaded Smart Search & Semantic Match Modal (Alt+G) */}
      {activeCompany && (
        <SmartSearchModal
          isOpen={searchOpen}
          ledgers={ledgers}
          stockItems={stockItems}
          vouchers={vouchers}
          quotations={quotations}
          onNavigate={setActiveTab}
          onClose={handleCloseSearch}
        />
      )}

      {/* Floating NIKI AI Assistant */}
      <NikiAssistant
        company={activeCompany}
        role={activeRole}
        ledgers={ledgers}
        stockItems={stockItems}
        vouchers={vouchers}
        quotations={quotations}
      />
    </div>
  );
}
