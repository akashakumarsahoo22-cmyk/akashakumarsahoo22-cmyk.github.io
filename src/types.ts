export type UserRole = 'owner' | 'staff';

export type LedgerGroup =
  | 'Sundry Debtors'
  | 'Sundry Creditors'
  | 'Cash-in-Hand'
  | 'Bank Accounts'
  | 'Direct Expenses'
  | 'Indirect Expenses'
  | 'Direct Incomes'
  | 'Indirect Incomes'
  | 'Sales Accounts'
  | 'Purchase Accounts';

export type StockUnit =
  | 'Pcs'
  | 'Kg'
  | 'Box'
  | 'Ltr'
  | 'Mtr'
  | 'Set'
  | 'Dozen'
  | 'Bag'
  | 'Gm'
  | 'Ft';

export type VoucherType = 'Sales' | 'Purchase' | 'Receipt' | 'Payment';
export type PaymentMode = 'Cash' | 'UPI' | 'Bank Transfer' | 'Credit' | 'Cheque';
export type QuotationStatus = 'Draft' | 'Sent' | 'Converted';

export type UserStatus = 'Active' | 'Blocked';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  phone?: string;
  companyCount?: number;
  companyNames?: string;
  registeredDate?: string;
  lastLogin?: string;
  daysUsed?: number;
  status?: UserStatus;
  otpVerified?: boolean;
  otpVerifiedAt?: string;
}

export interface Company {
  id: string;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  gstEnabled: boolean;
  financialYear: string;
  currencySymbol: string;
  logoDataUrl?: string;
  ownerUid: string;
  ownerEmail: string;
}

export interface UserCompanyLink {
  companyId: string;
  companyName: string;
  role: UserRole;
  ownerUid: string;
}

export interface CompanyMember {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  inviteId?: string;
  addedByUid: string;
}

export interface StaffInvite {
  id: string;
  companyId: string;
  companyName: string;
  email: string;
  role: UserRole;
  status: 'pending' | 'accepted';
  ownerUid: string;
  acceptedByUid?: string;
}

export interface Ledger {
  id: string;
  name: string;
  group: LedgerGroup;
  phone?: string;
  email?: string;
  address?: string;
  gstin?: string;
  openingBalance: number;
  openingType: 'Dr' | 'Cr';
  currentBalance: number;
  createdByUid: string;
}

export interface StockGroup {
  id: string;
  name: string;
  description?: string;
  createdByUid: string;
}

export interface StockItem {
  id: string;
  name: string;
  sku?: string;
  groupName: string;
  unit: StockUnit | string;
  hsnCode?: string;
  gstRate: number;
  purchaseRate: number;
  sellingRate: number;
  openingStock: number;
  currentStock: number;
  lowStockLimit: number;
  createdByUid: string;
}

export interface VoucherLineItem {
  itemId: string;
  itemName: string;
  sku?: string;
  unit: string;
  qty: number;
  rate: number;
  gstRate: number;
  gstAmount: number;
  amount: number;
  purchaseRate: number;
}

export interface Voucher {
  id: string;
  voucherType: VoucherType;
  voucherNo: string;
  date: string; // YYYY-MM-DD
  timestampIso: string;
  partyLedgerId: string;
  partyName: string;
  partyPhone?: string;
  paymentLedgerId?: string;
  paymentLedgerName?: string;
  paymentMode: PaymentMode;
  items: VoucherLineItem[];
  subtotal: number;
  gstTotal: number;
  discount: number;
  totalAmount: number;
  profitAmount: number;
  narration?: string;
  sourceQuotationId?: string;
  createdByUid: string;
  createdByEmail: string;
  createdByName: string;
}

export interface Quotation {
  id: string;
  quotationNo: string;
  date: string; // YYYY-MM-DD
  validUntil: string; // YYYY-MM-DD
  partyLedgerId?: string;
  partyName: string;
  partyPhone?: string;
  items: VoucherLineItem[];
  subtotal: number;
  gstTotal: number;
  discount: number;
  totalAmount: number;
  notes?: string;
  status: QuotationStatus;
  convertedVoucherId?: string;
  convertedVoucherNo?: string;
  createdByUid: string;
  createdByEmail: string;
  createdByName: string;
}

export type ActiveTab =
  | 'dashboard'
  | 'vouchers'
  | 'quotations'
  | 'ledgers'
  | 'inventory'
  | 'reports'
  | 'companies'
  | 'admin';

export interface NikiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  mode?: 'fast' | 'smart' | 'deep';
  sources?: Array<{ title: string; uri: string }>;
}

export interface SemanticSearchResult {
  id: string;
  type: 'ledger' | 'stock' | 'voucher' | 'quotation';
  title: string;
  subtitle: string;
  score: number;
}
