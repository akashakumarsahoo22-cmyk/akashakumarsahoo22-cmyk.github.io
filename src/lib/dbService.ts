import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from './firebase.ts';
import { handleFirestoreError, OperationType } from './firestoreError.ts';
import {
  calculateDaysUsed,
  fetchUserRecordFromOwnerSheet,
  isBlockedStatus,
  normalizePhoneDigits,
  normalizeUserStatus,
  syncUserToOwnerSheet,
} from './ownerSheetWebhook.ts';
import type {
  Company,
  CompanyMember,
  Ledger,
  Quotation,
  StaffInvite,
  StockGroup,
  StockItem,
  UserCompanyLink,
  UserProfile,
  UserRole,
  UserStatus,
  Voucher,
} from '../types.ts';

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function cleanOptional<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== '') {
      out[k] = v;
    }
  }
  return out as Partial<T>;
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    return null;
  }
}

export async function hashEmailSha256(rawEmail: string): Promise<string> {
  const normalized = rawEmail.trim().toLowerCase();
  const data = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifyRegisteredEmailExists(rawEmail: string): Promise<{
  exists: boolean;
  blocked: boolean;
  fullName?: string;
}> {
  const cleanEmail = rawEmail.trim().toLowerCase();
  const [sheetMatch, registrySnap] = await Promise.all([
    fetchUserRecordFromOwnerSheet({ email: cleanEmail }),
    hashEmailSha256(cleanEmail)
      .then((hash) => getDoc(doc(db, 'emailRegistry', hash)))
      .catch(() => null),
  ]);

  if (sheetMatch) {
    return {
      exists: true,
      blocked: isBlockedStatus(sheetMatch.status),
      fullName: sheetMatch.fullName,
    };
  }

  if (registrySnap && registrySnap.exists()) {
    return {
      exists: true,
      blocked: false,
    };
  }

  return {
    exists: false,
    blocked: false,
  };
}

export async function getUserProfileFromServer(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDocFromServer(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch {
    return getUserProfile(uid);
  }
}

export async function claimUniquePhone(uid: string, rawPhone: string): Promise<string> {
  const normalized = normalizePhoneDigits(rawPhone);
  if (normalized.length < 10 || normalized.length > 15) {
    throw new Error('Please enter a valid 10 to 15 digit mobile number.');
  }
  const phoneRef = doc(db, 'phoneRegistry', normalized);
  try {
    const existingSnap = await getDoc(phoneRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as { uid?: string };
      if (existingData.uid !== uid) {
        throw new Error('This mobile number is already registered with another FISA account.');
      }
      return normalized;
    }
    await setDoc(phoneRef, {
      uid,
      createdAt: serverTimestamp(),
    });
    return normalized;
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('already registered')) {
      throw err;
    }
    throw new Error('This mobile number is already registered with another FISA account.');
  }
}

export async function syncUserProfile(
  user: User,
  extras?: {
    displayNameOverride?: string;
    phone?: string;
    companyCount?: number;
    companyNames?: string;
    registeredDate?: string;
    lastLogin?: string;
    daysUsed?: number;
    otpVerified?: boolean;
    otpVerifiedAt?: string;
  },
): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const displayName = (
      extras?.displayNameOverride ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'User'
    ).slice(0, 120);
    const email = (user.email || '').toLowerCase().slice(0, 254);
    const nowIso = new Date().toISOString();

    if (!snap.exists()) {
      const registeredDate = (extras?.registeredDate || nowIso).slice(0, 40);
      const lastLogin = (extras?.lastLogin || nowIso).slice(0, 40);
      const daysUsed =
        typeof extras?.daysUsed === 'number'
          ? extras.daysUsed
          : calculateDaysUsed(registeredDate, lastLogin);
      const companyCount = typeof extras?.companyCount === 'number' ? extras.companyCount : 0;
      const companyNames = (extras?.companyNames || '').slice(0, 1000);

      await setDoc(
        ref,
        cleanOptional({
          uid: user.uid,
          email,
          displayName,
          photoUrl: user.photoURL ? user.photoURL.slice(0, 1000) : undefined,
          phone: extras?.phone ? normalizePhoneDigits(extras.phone) : undefined,
          companyCount,
          companyNames: companyNames || undefined,
          registeredDate,
          lastLogin,
          daysUsed,
          status: 'Active',
          otpVerified: extras?.otpVerified,
          otpVerifiedAt: extras?.otpVerifiedAt?.slice(0, 40),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );

      if (email) {
        hashEmailSha256(email)
          .then((emailHash) =>
            setDoc(doc(db, 'emailRegistry', emailHash), {
              uid: user.uid,
              updatedAt: serverTimestamp(),
            }),
          )
          .catch(() => {});
      }

      return {
        uid: user.uid,
        email,
        displayName,
        photoUrl: user.photoURL || undefined,
        phone: extras?.phone ? normalizePhoneDigits(extras.phone) : undefined,
        companyCount,
        companyNames,
        registeredDate,
        lastLogin,
        daysUsed,
        status: 'Active',
        otpVerified: extras?.otpVerified,
        otpVerifiedAt: extras?.otpVerifiedAt,
      };
    } else {
      const existing = snap.data() as UserProfile;
      const registeredDate = (existing.registeredDate || extras?.registeredDate || nowIso).slice(0, 40);
      const lastLogin = (extras?.lastLogin || nowIso).slice(0, 40);
      const daysUsed =
        typeof extras?.daysUsed === 'number'
          ? extras.daysUsed
          : calculateDaysUsed(registeredDate, lastLogin);

      const updatePayload: Record<string, unknown> = {
        email,
        displayName,
        registeredDate,
        lastLogin,
        daysUsed,
        updatedAt: serverTimestamp(),
      };
      if (user.photoURL) updatePayload.photoUrl = user.photoURL.slice(0, 1000);
      if (extras?.phone) updatePayload.phone = normalizePhoneDigits(extras.phone);
      if (typeof extras?.companyCount === 'number') updatePayload.companyCount = extras.companyCount;
      if (typeof extras?.companyNames === 'string') updatePayload.companyNames = extras.companyNames.slice(0, 1000);
      if (typeof extras?.otpVerified === 'boolean') updatePayload.otpVerified = extras.otpVerified;
      if (extras?.otpVerifiedAt) updatePayload.otpVerifiedAt = extras.otpVerifiedAt.slice(0, 40);

      // Note: never update 'status' from regular user path (enforced by Firestore rules)
      if (!isBlockedStatus(existing.status)) {
        await updateDoc(ref, updatePayload);
        if (email) {
          hashEmailSha256(email)
            .then((emailHash) =>
              setDoc(doc(db, 'emailRegistry', emailHash), {
                uid: user.uid,
                updatedAt: serverTimestamp(),
              }),
            )
            .catch(() => {});
        }
      }

      return {
        ...existing,
        email,
        displayName,
        photoUrl: user.photoURL || existing.photoUrl,
        phone: extras?.phone ? normalizePhoneDigits(extras.phone) : existing.phone,
        companyCount:
          typeof extras?.companyCount === 'number' ? extras.companyCount : existing.companyCount ?? 0,
        companyNames:
          typeof extras?.companyNames === 'string'
            ? extras.companyNames.slice(0, 1000)
            : existing.companyNames ?? '',
        registeredDate,
        lastLogin,
        daysUsed,
        status: normalizeUserStatus(existing.status),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
    return {
      uid: user.uid,
      email: (user.email || '').toLowerCase(),
      displayName: user.displayName || 'User',
    };
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null, meta: { fromCache: boolean }) => void,
  onError: (err: Error) => void,
) {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    { includeMetadataChanges: true },
    (snap) => {
      onData(snap.exists() ? (snap.data() as UserProfile) : null, {
        fromCache: snap.metadata.fromCache,
      });
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export function subscribeAllUsers(
  onData: (users: UserProfile[]) => void,
  onError: (err: Error) => void,
) {
  const path = 'users';
  const q = query(collection(db, 'users'), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as UserProfile);
      list.sort((a, b) => (b.registeredDate || '').localeCompare(a.registeredDate || ''));
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export async function updateUserStatusByAdmin(targetUser: UserProfile, status: UserStatus) {
  const path = `users/${targetUser.uid}`;
  const normalizedStatus = normalizeUserStatus(status);
  try {
    await updateDoc(doc(db, 'users', targetUser.uid), {
      status: normalizedStatus,
      updatedAt: serverTimestamp(),
    });
    const registeredDate = targetUser.registeredDate || new Date().toISOString();
    const lastLogin = targetUser.lastLogin || registeredDate;
    await syncUserToOwnerSheet({
      userId: targetUser.uid,
      fullName: targetUser.displayName,
      email: targetUser.email,
      phone: targetUser.phone || '',
      companyCount: targetUser.companyCount ?? 0,
      companyNames: targetUser.companyNames || '',
      registeredDate,
      lastLogin,
      daysUsed: calculateDaysUsed(registeredDate, lastLogin),
      status: normalizedStatus,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncUserCompanyStatsAndWebhook(
  user: User,
  ownedCompanies: Company[],
  currentProfile: UserProfile | null,
) {
  const companyCount = ownedCompanies.length;
  const companyNames = ownedCompanies
    .map((c) => c.name.trim())
    .filter(Boolean)
    .join(', ')
    .slice(0, 1000);
  const nowIso = new Date().toISOString();
  const registeredDate = currentProfile?.registeredDate || nowIso;
  const daysUsed = calculateDaysUsed(registeredDate, nowIso);

  const updated = await syncUserProfile(user, {
    displayNameOverride: currentProfile?.displayName || user.displayName || undefined,
    phone: currentProfile?.phone,
    companyCount,
    companyNames,
    registeredDate,
    lastLogin: nowIso,
    daysUsed,
  });

  syncUserToOwnerSheet({
    userId: user.uid,
    fullName: updated.displayName,
    email: updated.email,
    phone: updated.phone || '',
    companyCount,
    companyNames,
    registeredDate: updated.registeredDate || registeredDate,
    lastLogin: updated.lastLogin || nowIso,
    daysUsed: updated.daysUsed ?? daysUsed,
    status: updated.status || 'Active',
  });

  return updated;
}

export function subscribeUserCompanyLinks(
  uid: string,
  onData: (links: UserCompanyLink[]) => void,
  onError: (err: Error) => void,
) {
  const path = `userMemberships/${uid}/companies`;
  const q = query(collection(db, 'userMemberships', uid, 'companies'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const links = snap.docs.map((d) => d.data() as UserCompanyLink);
      onData(links);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export async function fetchCompaniesByLinks(links: UserCompanyLink[]): Promise<Company[]> {
  const results: Company[] = [];
  for (const link of links) {
    const path = `companies/${link.companyId}`;
    try {
      const snap = await getDoc(doc(db, 'companies', link.companyId));
      if (snap.exists()) {
        results.push({ id: snap.id, ...(snap.data() as Omit<Company, 'id'>) });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }
  }
  return results;
}

export async function createCompany(
  user: User,
  payload: {
    name: string;
    address?: string;
    phone?: string;
    email?: string;
    gstin?: string;
    gstEnabled: boolean;
    financialYear: string;
    currencySymbol: string;
    logoDataUrl?: string;
  },
): Promise<Company> {
  const companyId = generateDocId('comp');
  const path = `companies/${companyId}`;
  try {
    const batch = writeBatch(db);
    const ownerEmail = (user.email || '').toLowerCase().slice(0, 254);
    const displayName = (user.displayName || ownerEmail.split('@')[0] || 'Owner').slice(0, 120);

    const companyData = cleanOptional({
      name: payload.name.trim().slice(0, 160),
      address: payload.address?.trim().slice(0, 400),
      phone: payload.phone?.trim().slice(0, 32),
      email: payload.email?.trim().slice(0, 254),
      gstin: payload.gstin?.trim().toUpperCase().slice(0, 32),
      gstEnabled: payload.gstEnabled,
      financialYear: payload.financialYear.trim().slice(0, 32),
      currencySymbol: payload.currencySymbol.trim().slice(0, 8) || '₹',
      logoDataUrl: payload.logoDataUrl?.slice(0, 350000),
      ownerUid: user.uid,
      ownerEmail,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'companies', companyId), companyData);
    batch.set(doc(db, 'companies', companyId, 'members', user.uid), {
      uid: user.uid,
      email: ownerEmail,
      displayName,
      role: 'owner',
      addedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'userMemberships', user.uid, 'companies', companyId), {
      companyId,
      companyName: payload.name.trim().slice(0, 160),
      role: 'owner',
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      id: companyId,
      name: payload.name.trim(),
      address: payload.address?.trim(),
      phone: payload.phone?.trim(),
      email: payload.email?.trim(),
      gstin: payload.gstin?.trim().toUpperCase(),
      gstEnabled: payload.gstEnabled,
      financialYear: payload.financialYear.trim(),
      currencySymbol: payload.currencySymbol.trim() || '₹',
      logoDataUrl: payload.logoDataUrl,
      ownerUid: user.uid,
      ownerEmail,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCompanySettings(
  companyId: string,
  userUid: string,
  payload: {
    name: string;
    address?: string;
    phone?: string;
    email?: string;
    gstin?: string;
    gstEnabled: boolean;
    financialYear: string;
    currencySymbol: string;
    logoDataUrl?: string;
  },
) {
  const path = `companies/${companyId}`;
  try {
    const batch = writeBatch(db);
    batch.update(
      doc(db, 'companies', companyId),
      cleanOptional({
        name: payload.name.trim().slice(0, 160),
        address: payload.address?.trim().slice(0, 400),
        phone: payload.phone?.trim().slice(0, 32),
        email: payload.email?.trim().slice(0, 254),
        gstin: payload.gstin?.trim().toUpperCase().slice(0, 32),
        gstEnabled: payload.gstEnabled,
        financialYear: payload.financialYear.trim().slice(0, 32),
        currencySymbol: payload.currencySymbol.trim().slice(0, 8) || '₹',
        logoDataUrl: payload.logoDataUrl?.slice(0, 350000),
        updatedAt: serverTimestamp(),
      }),
    );
    batch.update(doc(db, 'userMemberships', userUid, 'companies', companyId), {
      companyName: payload.name.trim().slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCompanyByOwner(companyId: string, ownerUid: string) {
  const path = `companies/${companyId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'companies', companyId));
    batch.delete(doc(db, 'userMemberships', ownerUid, 'companies', companyId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Staff Invites & Members ---
export function subscribePendingInvitesForEmail(
  email: string,
  onData: (invites: StaffInvite[]) => void,
  onError: (err: Error) => void,
) {
  const normalized = email.trim().toLowerCase();
  const path = 'staffInvites';
  const q = query(collection(db, 'staffInvites'), where('email', '==', normalized), limit(25));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }))
        .filter((inv) => inv.status === 'pending');
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export async function createStaffInvite(
  company: Company,
  ownerUid: string,
  staffEmail: string,
  role: UserRole,
) {
  const inviteId = generateDocId('inv');
  const path = `staffInvites/${inviteId}`;
  try {
    await setDoc(doc(db, 'staffInvites', inviteId), {
      companyId: company.id,
      companyName: company.name.slice(0, 160),
      email: staffEmail.trim().toLowerCase().slice(0, 254),
      role,
      status: 'pending',
      ownerUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function acceptStaffInvite(user: User, invite: StaffInvite) {
  const path = `staffInvites/${invite.id}`;
  try {
    const batch = writeBatch(db);
    const email = (user.email || '').toLowerCase().slice(0, 254);
    const displayName = (user.displayName || email.split('@')[0] || 'Staff').slice(0, 120);

    batch.set(doc(db, 'companies', invite.companyId, 'members', user.uid), {
      uid: user.uid,
      email,
      displayName,
      role: invite.role,
      inviteId: invite.id,
      addedByUid: invite.ownerUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'userMemberships', user.uid, 'companies', invite.companyId), {
      companyId: invite.companyId,
      companyName: invite.companyName.slice(0, 160),
      role: invite.role,
      ownerUid: invite.ownerUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'staffInvites', invite.id), {
      status: 'accepted',
      acceptedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchCompanyTeam(companyId: string, ownerUid: string) {
  const membersPath = `companies/${companyId}/members`;
  try {
    const [membersSnap, invitesSnap] = await Promise.all([
      getDocs(query(collection(db, 'companies', companyId, 'members'), limit(50))),
      getDocs(query(collection(db, 'staffInvites'), where('ownerUid', '==', ownerUid), limit(50))),
    ]);
    const members = membersSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CompanyMember, 'id'>),
    }));
    const invites = invitesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }))
      .filter((inv) => inv.companyId === companyId && inv.status === 'pending');
    return { members, invites };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, membersPath);
  }
}

export async function updateMemberRole(companyId: string, memberUid: string, role: UserRole) {
  const path = `companies/${companyId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'members', memberUid), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeCompanyMember(companyId: string, memberUid: string) {
  const path = `companies/${companyId}/members/${memberUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'companies', companyId, 'members', memberUid));
    batch.delete(doc(db, 'userMemberships', memberUid, 'companies', companyId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteStaffInvite(inviteId: string) {
  const path = `staffInvites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'staffInvites', inviteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Real-time Company Subcollection Listeners ---
export function subscribeLedgers(
  companyId: string,
  onData: (items: Ledger[]) => void,
  onError: (err: Error) => void,
) {
  const path = `companies/${companyId}/ledgers`;
  const q = query(collection(db, 'companies', companyId, 'ledgers'), orderBy('name', 'asc'), limit(250));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ledger, 'id'>) }))),
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export function subscribeStockGroups(
  companyId: string,
  onData: (items: StockGroup[]) => void,
  onError: (err: Error) => void,
) {
  const path = `companies/${companyId}/stockGroups`;
  const q = query(collection(db, 'companies', companyId, 'stockGroups'), orderBy('name', 'asc'), limit(150));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockGroup, 'id'>) }))),
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export function subscribeStockItems(
  companyId: string,
  onData: (items: StockItem[]) => void,
  onError: (err: Error) => void,
) {
  const path = `companies/${companyId}/stockItems`;
  const q = query(collection(db, 'companies', companyId, 'stockItems'), orderBy('name', 'asc'), limit(350));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockItem, 'id'>) }))),
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export function subscribeVouchers(
  companyId: string,
  onData: (items: Voucher[]) => void,
  onError: (err: Error) => void,
) {
  const path = `companies/${companyId}/vouchers`;
  const q = query(collection(db, 'companies', companyId, 'vouchers'), orderBy('timestampIso', 'desc'), limit(350));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Voucher, 'id'>) }))),
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export function subscribeQuotations(
  companyId: string,
  onData: (items: Quotation[]) => void,
  onError: (err: Error) => void,
) {
  const path = `companies/${companyId}/quotations`;
  const q = query(collection(db, 'companies', companyId, 'quotations'), orderBy('date', 'desc'), limit(250));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Quotation, 'id'>) }))),
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

// --- Ledgers CRUD ---
export async function saveLedger(
  companyId: string,
  uid: string,
  data: Omit<Ledger, 'id' | 'currentBalance' | 'createdByUid'> & { id?: string; isNew?: boolean; currentBalance?: number },
): Promise<string> {
  const ledgerId = data.id || generateDocId('led');
  const isUpdate = Boolean(data.id && !data.isNew);
  const path = `companies/${companyId}/ledgers/${ledgerId}`;
  try {
    const signedOpening = data.openingType === 'Dr' ? Math.abs(data.openingBalance) : -Math.abs(data.openingBalance);
    if (isUpdate) {
      await updateDoc(
        doc(db, 'companies', companyId, 'ledgers', ledgerId),
        cleanOptional({
          name: data.name.trim().slice(0, 160),
          group: data.group,
          phone: data.phone?.trim().slice(0, 32),
          email: data.email?.trim().slice(0, 254),
          address: data.address?.trim().slice(0, 400),
          gstin: data.gstin?.trim().toUpperCase().slice(0, 32),
          openingBalance: Math.abs(Number(data.openingBalance) || 0),
          openingType: data.openingType,
          currentBalance: typeof data.currentBalance === 'number' ? data.currentBalance : signedOpening,
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await setDoc(
        doc(db, 'companies', companyId, 'ledgers', ledgerId),
        cleanOptional({
          name: data.name.trim().slice(0, 160),
          group: data.group,
          phone: data.phone?.trim().slice(0, 32),
          email: data.email?.trim().slice(0, 254),
          address: data.address?.trim().slice(0, 400),
          gstin: data.gstin?.trim().toUpperCase().slice(0, 32),
          openingBalance: Math.abs(Number(data.openingBalance) || 0),
          openingType: data.openingType,
          currentBalance: signedOpening,
          createdByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    return ledgerId;
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteLedger(companyId: string, ledgerId: string) {
  const path = `companies/${companyId}/ledgers/${ledgerId}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'ledgers', ledgerId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Stock Groups & Items CRUD ---
export async function saveStockGroup(companyId: string, uid: string, data: { id?: string; isNew?: boolean; name: string; description?: string }) {
  const groupId = data.id || generateDocId('grp');
  const isUpdate = Boolean(data.id && !data.isNew);
  const path = `companies/${companyId}/stockGroups/${groupId}`;
  try {
    if (isUpdate) {
      await updateDoc(
        doc(db, 'companies', companyId, 'stockGroups', groupId),
        cleanOptional({
          name: data.name.trim().slice(0, 120),
          description: data.description?.trim().slice(0, 300),
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await setDoc(
        doc(db, 'companies', companyId, 'stockGroups', groupId),
        cleanOptional({
          name: data.name.trim().slice(0, 120),
          description: data.description?.trim().slice(0, 300),
          createdByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    return groupId;
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteStockGroup(companyId: string, groupId: string) {
  const path = `companies/${companyId}/stockGroups/${groupId}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'stockGroups', groupId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveStockItem(
  companyId: string,
  uid: string,
  data: Omit<StockItem, 'id' | 'createdByUid'> & { id?: string; isNew?: boolean },
) {
  const itemId = data.id || generateDocId('itm');
  const isUpdate = Boolean(data.id && !data.isNew);
  const path = `companies/${companyId}/stockItems/${itemId}`;
  try {
    if (isUpdate) {
      await updateDoc(
        doc(db, 'companies', companyId, 'stockItems', itemId),
        cleanOptional({
          name: data.name.trim().slice(0, 160),
          sku: data.sku?.trim().slice(0, 64),
          groupName: data.groupName.trim().slice(0, 120) || 'General',
          unit: data.unit.trim().slice(0, 24) || 'Pcs',
          hsnCode: data.hsnCode?.trim().slice(0, 32),
          gstRate: Number(data.gstRate) || 0,
          purchaseRate: Number(data.purchaseRate) || 0,
          sellingRate: Number(data.sellingRate) || 0,
          openingStock: Number(data.openingStock) || 0,
          currentStock: Number(data.currentStock) || 0,
          lowStockLimit: Number(data.lowStockLimit) || 0,
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await setDoc(
        doc(db, 'companies', companyId, 'stockItems', itemId),
        cleanOptional({
          name: data.name.trim().slice(0, 160),
          sku: data.sku?.trim().slice(0, 64),
          groupName: data.groupName.trim().slice(0, 120) || 'General',
          unit: data.unit.trim().slice(0, 24) || 'Pcs',
          hsnCode: data.hsnCode?.trim().slice(0, 32),
          gstRate: Number(data.gstRate) || 0,
          purchaseRate: Number(data.purchaseRate) || 0,
          sellingRate: Number(data.sellingRate) || 0,
          openingStock: Number(data.openingStock) || 0,
          currentStock: Number(data.openingStock) || 0,
          lowStockLimit: Number(data.lowStockLimit) || 0,
          createdByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    return itemId;
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteStockItem(companyId: string, itemId: string) {
  const path = `companies/${companyId}/stockItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'stockItems', itemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Vouchers (Atomic Posting: Live Stock + Ledger Balances) ---
export async function postVoucher(
  companyId: string,
  user: User,
  payload: Omit<Voucher, 'id' | 'timestampIso' | 'createdByUid' | 'createdByEmail' | 'createdByName'> & {
    id?: string;
    timestampIso?: string;
  },
): Promise<Voucher> {
  const voucherId = payload.id || generateDocId('vch');
  const path = `companies/${companyId}/vouchers/${voucherId}`;
  const timestampIso = payload.timestampIso || new Date().toISOString();
  const createdByEmail = (user.email || 'user@fisa.app').toLowerCase().slice(0, 254);
  const createdByName = (user.displayName || createdByEmail.split('@')[0] || 'User').slice(0, 120);

  try {
    const batch = writeBatch(db);
    const voucherDoc = cleanOptional({
      voucherType: payload.voucherType,
      voucherNo: payload.voucherNo.trim().slice(0, 64),
      date: payload.date,
      timestampIso,
      partyLedgerId: payload.partyLedgerId,
      partyName: payload.partyName.trim().slice(0, 160),
      partyPhone: payload.partyPhone?.trim().slice(0, 32),
      paymentLedgerId: payload.paymentLedgerId,
      paymentLedgerName: payload.paymentLedgerName?.trim().slice(0, 160),
      paymentMode: payload.paymentMode,
      items: payload.items,
      subtotal: Number(payload.subtotal) || 0,
      gstTotal: Number(payload.gstTotal) || 0,
      discount: Number(payload.discount) || 0,
      totalAmount: Number(payload.totalAmount) || 0,
      profitAmount: Number(payload.profitAmount) || 0,
      narration: payload.narration?.trim().slice(0, 500),
      sourceQuotationId: payload.sourceQuotationId,
      createdByUid: user.uid,
      createdByEmail,
      createdByName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'companies', companyId, 'vouchers', voucherId), voucherDoc);

    // Stock mutations for Sales (DEDUCT) and Purchase (ADD)
    if (payload.voucherType === 'Sales' || payload.voucherType === 'Purchase') {
      const qtyByItem = new Map<string, number>();
      for (const line of payload.items) {
        if (!line.itemId) continue;
        const delta = payload.voucherType === 'Sales' ? -Math.abs(line.qty) : Math.abs(line.qty);
        qtyByItem.set(line.itemId, (qtyByItem.get(line.itemId) || 0) + delta);
      }
      for (const [itemId, delta] of qtyByItem.entries()) {
        batch.update(doc(db, 'companies', companyId, 'stockItems', itemId), {
          currentStock: increment(delta),
          updatedAt: serverTimestamp(),
        });
      }
    }

    // Ledger balance updates
    const amt = Number(payload.totalAmount) || 0;
    if (amt > 0) {
      if (payload.voucherType === 'Sales') {
        if (payload.paymentMode === 'Credit' || !payload.paymentLedgerId) {
          batch.update(doc(db, 'companies', companyId, 'ledgers', payload.partyLedgerId), {
            currentBalance: increment(amt),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(doc(db, 'companies', companyId, 'ledgers', payload.paymentLedgerId), {
            currentBalance: increment(amt),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (payload.voucherType === 'Purchase') {
        if (payload.paymentMode === 'Credit' || !payload.paymentLedgerId) {
          batch.update(doc(db, 'companies', companyId, 'ledgers', payload.partyLedgerId), {
            currentBalance: increment(-amt),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(doc(db, 'companies', companyId, 'ledgers', payload.paymentLedgerId), {
            currentBalance: increment(-amt),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (payload.voucherType === 'Receipt') {
        batch.update(doc(db, 'companies', companyId, 'ledgers', payload.partyLedgerId), {
          currentBalance: increment(-amt),
          updatedAt: serverTimestamp(),
        });
        if (payload.paymentLedgerId) {
          batch.update(doc(db, 'companies', companyId, 'ledgers', payload.paymentLedgerId), {
            currentBalance: increment(amt),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (payload.voucherType === 'Payment') {
        batch.update(doc(db, 'companies', companyId, 'ledgers', payload.partyLedgerId), {
          currentBalance: increment(amt),
          updatedAt: serverTimestamp(),
        });
        if (payload.paymentLedgerId) {
          batch.update(doc(db, 'companies', companyId, 'ledgers', payload.paymentLedgerId), {
            currentBalance: increment(-amt),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    await batch.commit();
    return {
      id: voucherId,
      ...payload,
      timestampIso,
      createdByUid: user.uid,
      createdByEmail,
      createdByName,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteVoucherWithReversal(companyId: string, voucher: Voucher) {
  const path = `companies/${companyId}/vouchers/${voucher.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'companies', companyId, 'vouchers', voucher.id));

    // Reverse stock changes cleanly when owner deletes a Sales or Purchase voucher
    if (voucher.voucherType === 'Sales' || voucher.voucherType === 'Purchase') {
      const qtyByItem = new Map<string, number>();
      for (const line of voucher.items) {
        if (!line.itemId) continue;
        const reversal = voucher.voucherType === 'Sales' ? Math.abs(line.qty) : -Math.abs(line.qty);
        qtyByItem.set(line.itemId, (qtyByItem.get(line.itemId) || 0) + reversal);
      }
      for (const [itemId, delta] of qtyByItem.entries()) {
        batch.update(doc(db, 'companies', companyId, 'stockItems', itemId), {
          currentStock: increment(delta),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const amt = Number(voucher.totalAmount) || 0;
    if (amt > 0) {
      if (voucher.voucherType === 'Sales') {
        const targetLedger =
          voucher.paymentMode === 'Credit' || !voucher.paymentLedgerId
            ? voucher.partyLedgerId
            : voucher.paymentLedgerId;
        batch.update(doc(db, 'companies', companyId, 'ledgers', targetLedger), {
          currentBalance: increment(-amt),
          updatedAt: serverTimestamp(),
        });
      } else if (voucher.voucherType === 'Purchase') {
        const targetLedger =
          voucher.paymentMode === 'Credit' || !voucher.paymentLedgerId
            ? voucher.partyLedgerId
            : voucher.paymentLedgerId;
        batch.update(doc(db, 'companies', companyId, 'ledgers', targetLedger), {
          currentBalance: increment(amt),
          updatedAt: serverTimestamp(),
        });
      } else if (voucher.voucherType === 'Receipt') {
        batch.update(doc(db, 'companies', companyId, 'ledgers', voucher.partyLedgerId), {
          currentBalance: increment(amt),
          updatedAt: serverTimestamp(),
        });
        if (voucher.paymentLedgerId) {
          batch.update(doc(db, 'companies', companyId, 'ledgers', voucher.paymentLedgerId), {
            currentBalance: increment(-amt),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (voucher.voucherType === 'Payment') {
        batch.update(doc(db, 'companies', companyId, 'ledgers', voucher.partyLedgerId), {
          currentBalance: increment(-amt),
          updatedAt: serverTimestamp(),
        });
        if (voucher.paymentLedgerId) {
          batch.update(doc(db, 'companies', companyId, 'ledgers', voucher.paymentLedgerId), {
            currentBalance: increment(amt),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Quotations (Strictly Non-Posting until 1-Click Convert to Final Sale) ---
export async function saveQuotation(
  companyId: string,
  user: User,
  data: Omit<Quotation, 'id' | 'createdByUid' | 'createdByEmail' | 'createdByName'> & { id?: string; isNew?: boolean },
): Promise<string> {
  const quotationId = data.id || generateDocId('qtn');
  const isUpdate = Boolean(data.id && !data.isNew);
  const path = `companies/${companyId}/quotations/${quotationId}`;
  const createdByEmail = (user.email || 'user@fisa.app').toLowerCase().slice(0, 254);
  const createdByName = (user.displayName || createdByEmail.split('@')[0] || 'User').slice(0, 120);

  try {
    if (isUpdate) {
      await updateDoc(
        doc(db, 'companies', companyId, 'quotations', quotationId),
        cleanOptional({
          date: data.date,
          validUntil: data.validUntil,
          partyLedgerId: data.partyLedgerId,
          partyName: data.partyName.trim().slice(0, 160),
          partyPhone: data.partyPhone?.trim().slice(0, 32),
          items: data.items,
          subtotal: Number(data.subtotal) || 0,
          gstTotal: Number(data.gstTotal) || 0,
          discount: Number(data.discount) || 0,
          totalAmount: Number(data.totalAmount) || 0,
          notes: data.notes?.trim().slice(0, 500),
          status: data.status,
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await setDoc(
        doc(db, 'companies', companyId, 'quotations', quotationId),
        cleanOptional({
          quotationNo: data.quotationNo.trim().slice(0, 64),
          date: data.date,
          validUntil: data.validUntil,
          partyLedgerId: data.partyLedgerId,
          partyName: data.partyName.trim().slice(0, 160),
          partyPhone: data.partyPhone?.trim().slice(0, 32),
          items: data.items,
          subtotal: Number(data.subtotal) || 0,
          gstTotal: Number(data.gstTotal) || 0,
          discount: Number(data.discount) || 0,
          totalAmount: Number(data.totalAmount) || 0,
          notes: data.notes?.trim().slice(0, 500),
          status: data.status || 'Draft',
          createdByUid: user.uid,
          createdByEmail,
          createdByName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    return quotationId;
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteQuotation(companyId: string, quotationId: string) {
  const path = `companies/${companyId}/quotations/${quotationId}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'quotations', quotationId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function convertQuotationToFinalSale(
  companyId: string,
  user: User,
  quotation: Quotation,
  options: {
    voucherId?: string;
    timestampIso?: string;
    voucherNo: string;
    partyLedgerId: string;
    partyName: string;
    partyPhone?: string;
    paymentMode: Voucher['paymentMode'];
    paymentLedgerId?: string;
    paymentLedgerName?: string;
    stockItemsById: Map<string, StockItem>;
  },
): Promise<Voucher> {
  const voucherId = options.voucherId || generateDocId('vch');
  const path = `companies/${companyId}/quotations/${quotation.id}`;
  const today = new Date().toISOString().slice(0, 10);
  const timestampIso = options.timestampIso || new Date().toISOString();
  const createdByEmail = (user.email || 'user@fisa.app').toLowerCase().slice(0, 254);
  const createdByName = (user.displayName || createdByEmail.split('@')[0] || 'User').slice(0, 120);

  let profitAmount = 0;
  const enrichedItems = quotation.items.map((line) => {
    const liveItem = options.stockItemsById.get(line.itemId);
    const pRate = liveItem ? liveItem.purchaseRate : line.purchaseRate || 0;
    profitAmount += (line.rate - pRate) * line.qty;
    return {
      ...line,
      purchaseRate: pRate,
    };
  });
  profitAmount -= quotation.discount || 0;

  try {
    const batch = writeBatch(db);
    const voucherPayload = cleanOptional({
      voucherType: 'Sales' as const,
      voucherNo: options.voucherNo.trim().slice(0, 64),
      date: today,
      timestampIso,
      partyLedgerId: options.partyLedgerId,
      partyName: options.partyName.trim().slice(0, 160),
      partyPhone: options.partyPhone?.trim().slice(0, 32),
      paymentLedgerId: options.paymentLedgerId,
      paymentLedgerName: options.paymentLedgerName?.trim().slice(0, 160),
      paymentMode: options.paymentMode,
      items: enrichedItems,
      subtotal: quotation.subtotal,
      gstTotal: quotation.gstTotal,
      discount: quotation.discount,
      totalAmount: quotation.totalAmount,
      profitAmount,
      narration: `Converted from Quotation ${quotation.quotationNo}`,
      sourceQuotationId: quotation.id,
      createdByUid: user.uid,
      createdByEmail,
      createdByName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'companies', companyId, 'vouchers', voucherId), voucherPayload);

    // Deduct sold quantities from live stock
    const qtyByItem = new Map<string, number>();
    for (const line of enrichedItems) {
      if (!line.itemId) continue;
      qtyByItem.set(line.itemId, (qtyByItem.get(line.itemId) || 0) + Math.abs(line.qty));
    }
    for (const [itemId, qty] of qtyByItem.entries()) {
      batch.update(doc(db, 'companies', companyId, 'stockItems', itemId), {
        currentStock: increment(-qty),
        updatedAt: serverTimestamp(),
      });
    }

    // Update customer or cash/bank ledger balance
    if (quotation.totalAmount > 0) {
      if (options.paymentMode === 'Credit' || !options.paymentLedgerId) {
        batch.update(doc(db, 'companies', companyId, 'ledgers', options.partyLedgerId), {
          currentBalance: increment(quotation.totalAmount),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(doc(db, 'companies', companyId, 'ledgers', options.paymentLedgerId), {
          currentBalance: increment(quotation.totalAmount),
          updatedAt: serverTimestamp(),
        });
      }
    }

    // Lock quotation as Converted
    batch.update(doc(db, 'companies', companyId, 'quotations', quotation.id), {
      status: 'Converted',
      convertedVoucherId: voucherId,
      convertedVoucherNo: options.voucherNo.trim().slice(0, 64),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    return {
      id: voucherId,
      voucherType: 'Sales',
      voucherNo: options.voucherNo.trim(),
      date: today,
      timestampIso,
      partyLedgerId: options.partyLedgerId,
      partyName: options.partyName.trim(),
      partyPhone: options.partyPhone,
      paymentLedgerId: options.paymentLedgerId,
      paymentLedgerName: options.paymentLedgerName,
      paymentMode: options.paymentMode,
      items: enrichedItems,
      subtotal: quotation.subtotal,
      gstTotal: quotation.gstTotal,
      discount: quotation.discount,
      totalAmount: quotation.totalAmount,
      profitAmount,
      narration: `Converted from Quotation ${quotation.quotationNo}`,
      sourceQuotationId: quotation.id,
      createdByUid: user.uid,
      createdByEmail,
      createdByName,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
