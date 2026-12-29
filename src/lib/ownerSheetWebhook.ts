export const OWNER_SHEET_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbykI6bAO07tJevox38ny1asS8kL-CGtIHs4ud3RH_fNRW1wjIzInm_3Vt6PBztNTaFq/exec';

export interface OwnerSheetUserPayload {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  companyCount: number;
  companyNames: string;
  registeredDate: string;
  lastLogin: string;
  daysUsed: number;
  status: 'Active' | 'Blocked';
}

export type NormalizedUserStatus = 'Active' | 'Blocked';

export function normalizeUserStatus(raw?: unknown): NormalizedUserStatus {
  if (typeof raw === 'string' && raw.trim().toLowerCase() === 'blocked') {
    return 'Blocked';
  }
  return 'Active';
}

export function isBlockedStatus(raw?: unknown): boolean {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'blocked';
}

export function normalizePhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '').slice(0, 15);
}

export function isValidMobileNumber(phone: string): boolean {
  const digits = normalizePhoneDigits(phone);
  return digits.length >= 10 && digits.length <= 15;
}

export function calculateDaysUsed(registeredDateIso?: string, lastLoginIso?: string): number {
  if (!registeredDateIso) return 0;
  const start = new Date(registeredDateIso).getTime();
  const end = lastLoginIso ? new Date(lastLoginIso).getTime() : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

export interface OwnerSheetUserMatch {
  userId: string;
  fullName: string;
  email: string;
  status: NormalizedUserStatus;
}

export async function fetchUserRecordFromOwnerSheet(params: {
  uid?: string | null;
  email?: string | null;
}): Promise<OwnerSheetUserMatch | null> {
  const targetUid = params.uid?.trim() || '';
  const targetEmail = params.email?.trim().toLowerCase() || '';
  if (!targetUid && !targetEmail) return null;

  try {
    const res = await fetch(`${OWNER_SHEET_WEBHOOK_URL}?_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;

    let rows: Array<Record<string, unknown>> = [];
    if (Array.isArray(data)) {
      rows = data as Array<Record<string, unknown>>;
    } else if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      if (Array.isArray(obj.users)) {
        rows = obj.users as Array<Record<string, unknown>>;
      } else if (typeof obj.status === 'string') {
        return {
          userId: targetUid,
          fullName: '',
          email: targetEmail,
          status: normalizeUserStatus(obj.status),
        };
      }
    }

    const match = rows.find((row) => {
      const rowUid = row.userId != null ? String(row.userId).trim() : '';
      const rowEmail = row.email != null ? String(row.email).trim().toLowerCase() : '';
      if (targetUid && rowUid && rowUid === targetUid) return true;
      if (targetEmail && rowEmail && rowEmail === targetEmail) return true;
      return false;
    });

    if (!match) return null;
    return {
      userId: match.userId != null ? String(match.userId).trim() : '',
      fullName: match.fullName != null ? String(match.fullName).trim() : '',
      email: match.email != null ? String(match.email).trim().toLowerCase() : targetEmail,
      status: normalizeUserStatus(match.status),
    };
  } catch {
    return null;
  }
}

export async function fetchUserStatusFromOwnerSheet(params: {
  uid?: string | null;
  email?: string | null;
}): Promise<NormalizedUserStatus | null> {
  const match = await fetchUserRecordFromOwnerSheet(params);
  return match ? match.status : null;
}

export async function syncUserToOwnerSheet(payload: OwnerSheetUserPayload): Promise<void> {
  try {
    await fetch(OWNER_SHEET_WEBHOOK_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Silent background sync fallback
  }
}
