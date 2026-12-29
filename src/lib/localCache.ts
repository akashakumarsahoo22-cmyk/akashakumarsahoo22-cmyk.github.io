import type {
  Company,
  CompanyMember,
  Ledger,
  Quotation,
  StaffInvite,
  StockGroup,
  StockItem,
  UserCompanyLink,
  Voucher,
} from '../types.ts';

export interface CachedCompaniesState {
  companies: Company[];
  companyLinks: UserCompanyLink[];
  activeCompanyId: string;
}

export interface CachedCompanyData {
  ledgers: Ledger[];
  stockGroups: StockGroup[];
  stockItems: StockItem[];
  vouchers: Voucher[];
  quotations: Quotation[];
}

export interface CachedTeamData {
  members: CompanyMember[];
  invites: StaffInvite[];
}

const LAST_UID_KEY = 'fis_last_verified_uid';
const LEGACY_COMPANY_KEY = 'khataflow_active_company_id';
const ACTIVE_COMPANY_KEY = 'fis_active_company_id';

const memCompanies = new Map<string, CachedCompaniesState>();
const memCompanyData = new Map<string, CachedCompanyData>();
const memTeamData = new Map<string, CachedTeamData>();

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function getCachedLastUid(): string {
  try {
    return localStorage.getItem(LAST_UID_KEY) || '';
  } catch {
    return '';
  }
}

export function setCachedLastUid(uid: string | null) {
  try {
    if (uid) {
      localStorage.setItem(LAST_UID_KEY, uid);
    } else {
      localStorage.removeItem(LAST_UID_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getSavedActiveCompanyId(): string {
  try {
    return localStorage.getItem(ACTIVE_COMPANY_KEY) || localStorage.getItem(LEGACY_COMPANY_KEY) || '';
  } catch {
    return '';
  }
}

export function saveActiveCompanyId(companyId: string) {
  try {
    if (companyId) {
      localStorage.setItem(ACTIVE_COMPANY_KEY, companyId);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedCompanies(uid: string): CachedCompaniesState | null {
  if (!uid) return null;
  const inMem = memCompanies.get(uid);
  if (inMem) return inMem;
  const disk = safeReadJson<CachedCompaniesState>(`fis_cache_v1:${uid}:companies`);
  if (disk) {
    memCompanies.set(uid, disk);
  }
  return disk;
}

export function saveCachedCompanies(uid: string, state: CachedCompaniesState) {
  if (!uid) return;
  memCompanies.set(uid, state);
  safeWriteJson(`fis_cache_v1:${uid}:companies`, state);
}

export function loadCachedCompanyData(companyId: string): CachedCompanyData {
  if (!companyId) {
    return { ledgers: [], stockGroups: [], stockItems: [], vouchers: [], quotations: [] };
  }
  const inMem = memCompanyData.get(companyId);
  if (inMem) return inMem;
  const disk = safeReadJson<CachedCompanyData>(`fis_cache_v1:company:${companyId}`);
  if (disk) {
    memCompanyData.set(companyId, disk);
    return disk;
  }
  return { ledgers: [], stockGroups: [], stockItems: [], vouchers: [], quotations: [] };
}

export function saveCachedCompanyData(companyId: string, partial: Partial<CachedCompanyData>) {
  if (!companyId) return;
  const current = loadCachedCompanyData(companyId);
  const next: CachedCompanyData = { ...current, ...partial };
  memCompanyData.set(companyId, next);
  safeWriteJson(`fis_cache_v1:company:${companyId}`, next);
}

export function loadCachedTeam(companyId: string): CachedTeamData | null {
  if (!companyId) return null;
  const inMem = memTeamData.get(companyId);
  if (inMem) return inMem;
  const disk = safeReadJson<CachedTeamData>(`fis_cache_v1:team:${companyId}`);
  if (disk) {
    memTeamData.set(companyId, disk);
  }
  return disk;
}

export function saveCachedTeam(companyId: string, team: CachedTeamData) {
  if (!companyId) return;
  memTeamData.set(companyId, team);
  safeWriteJson(`fis_cache_v1:team:${companyId}`, team);
}

// --- Pure Optimistic State Helpers (0ms Local UI Mutations) ---

export function applyVoucherMutationToStock(
  stockItems: StockItem[],
  voucher: Voucher,
  direction: 1 | -1, // 1 = post voucher, -1 = reverse voucher
): StockItem[] {
  if (voucher.voucherType !== 'Sales' && voucher.voucherType !== 'Purchase') {
    return stockItems;
  }
  const deltaByItem = new Map<string, number>();
  for (const line of voucher.items) {
    if (!line.itemId) continue;
    const baseDelta = voucher.voucherType === 'Sales' ? -Math.abs(line.qty) : Math.abs(line.qty);
    deltaByItem.set(line.itemId, (deltaByItem.get(line.itemId) || 0) + baseDelta * direction);
  }
  if (deltaByItem.size === 0) return stockItems;
  return stockItems.map((item) => {
    const delta = deltaByItem.get(item.id);
    return delta ? { ...item, currentStock: item.currentStock + delta } : item;
  });
}

export function applyVoucherMutationToLedgers(
  ledgers: Ledger[],
  voucher: Voucher,
  direction: 1 | -1, // 1 = post voucher, -1 = reverse voucher
): Ledger[] {
  const amt = Number(voucher.totalAmount) || 0;
  if (amt <= 0) return ledgers;

  const deltaByLedger = new Map<string, number>();
  const addDelta = (id: string | undefined, delta: number) => {
    if (!id) return;
    deltaByLedger.set(id, (deltaByLedger.get(id) || 0) + delta * direction);
  };

  if (voucher.voucherType === 'Sales') {
    const target =
      voucher.paymentMode === 'Credit' || !voucher.paymentLedgerId
        ? voucher.partyLedgerId
        : voucher.paymentLedgerId;
    addDelta(target, amt);
  } else if (voucher.voucherType === 'Purchase') {
    const target =
      voucher.paymentMode === 'Credit' || !voucher.paymentLedgerId
        ? voucher.partyLedgerId
        : voucher.paymentLedgerId;
    addDelta(target, -amt);
  } else if (voucher.voucherType === 'Receipt') {
    addDelta(voucher.partyLedgerId, -amt);
    addDelta(voucher.paymentLedgerId, amt);
  } else if (voucher.voucherType === 'Payment') {
    addDelta(voucher.partyLedgerId, amt);
    addDelta(voucher.paymentLedgerId, -amt);
  }

  if (deltaByLedger.size === 0) return ledgers;
  return ledgers.map((l) => {
    const delta = deltaByLedger.get(l.id);
    return delta ? { ...l, currentBalance: l.currentBalance + delta } : l;
  });
}
