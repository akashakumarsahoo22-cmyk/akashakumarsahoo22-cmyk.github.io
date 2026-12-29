import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  logOut,
  resendVerificationEmail,
  setOtpSignupInProgress,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmailOtpVerified,
} from '../lib/firebase.ts';
import { claimUniquePhone, getUserProfileFromServer, syncUserProfile } from '../lib/dbService.ts';
import {
  isValidGmailAddress,
  sendEmailJsOtp,
  verifyOtpChallenge,
  type PendingOtpChallenge,
} from '../lib/emailjsOtp.ts';
import {
  calculateDaysUsed,
  fetchUserStatusFromOwnerSheet,
  isBlockedStatus,
  isValidMobileNumber,
  normalizePhoneDigits,
  syncUserToOwnerSheet,
} from '../lib/ownerSheetWebhook.ts';
import type { UserProfile } from '../types.ts';
import { ForgotPasswordModal } from './ForgotPasswordModal.tsx';

interface AuthGateProps {
  user: User | null;
  userProfile?: UserProfile | null;
  isBlocked?: boolean;
  blockedEmail?: string | null;
  needsPhoneCompletion?: boolean;
  onRefreshUser: () => Promise<void>;
  onRefreshStatus?: () => Promise<void>;
  onBlockedDetected?: (email: string) => void;
  onClearBlockedNotice?: () => void;
  onOtpRegistered?: (user: User, profile: UserProfile) => void;
  onPhoneCompleted?: (profile: UserProfile) => void;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AuthGate({
  user,
  userProfile,
  isBlocked,
  blockedEmail,
  needsPhoneCompletion,
  onRefreshUser,
  onRefreshStatus,
  onBlockedDetected,
  onClearBlockedNotice,
  onOtpRegistered,
  onPhoneCompleted,
}: AuthGateProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  // EmailJS 6-digit OTP state
  const [otpChallenge, setOtpChallenge] = useState<PendingOtpChallenge | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resendCooldownUntil, setResendCooldownUntil] = useState(0);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    if (!otpChallenge) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [otpChallenge]);

  const otpRemainingMs = otpChallenge ? Math.max(0, otpChallenge.expiresAt - nowMs) : 0;
  const otpExpired = Boolean(otpChallenge && otpRemainingMs === 0);
  const resendCooldownSec = Math.max(0, Math.ceil((resendCooldownUntil - nowMs) / 1000));

  const resetOtpFlow = () => {
    setOtpChallenge(null);
    setOtpInput('');
    setResendCooldownUntil(0);
  };

  const handleGoogle = async () => {
    setBusy(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      const cred = await signInWithGoogle();
      const signedEmail = cred.user.email || '';
      const [serverProfile, sheetStatus] = await Promise.all([
        getUserProfileFromServer(cred.user.uid),
        fetchUserStatusFromOwnerSheet({ uid: cred.user.uid, email: signedEmail }),
      ]);
      if (isBlockedStatus(serverProfile?.status) || isBlockedStatus(sheetStatus)) {
        await logOut();
        onBlockedDetected?.(signedEmail);
        return;
      }
      onClearBlockedNotice?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async () => {
    setErrorMsg('');
    setInfoMsg('');
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) {
      setErrorMsg('Please enter your full name.');
      return;
    }
    if (!isValidGmailAddress(cleanEmail)) {
      setErrorMsg('Please enter a valid Gmail address (e.g. yourname@gmail.com).');
      return;
    }
    if (!isValidMobileNumber(phone)) {
      setErrorMsg('Please enter a valid 10 to 15 digit mobile number.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      const sheetStatus = await fetchUserStatusFromOwnerSheet({ email: cleanEmail });
      if (isBlockedStatus(sheetStatus)) {
        onBlockedDetected?.(cleanEmail);
        return;
      }
      const challenge = await sendEmailJsOtp({
        toEmail: cleanEmail,
        toName: cleanName,
      });
      setOtpChallenge(challenge);
      setOtpInput('');
      setNowMs(Date.now());
      setResendCooldownUntil(Date.now() + 30_000);
      setInfoMsg(`A 6-digit OTP has been sent to ${cleanEmail}. It expires in 10 minutes.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not send OTP to your Gmail.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtpAndCreate = async () => {
    setErrorMsg('');
    setInfoMsg('');
    const verification = verifyOtpChallenge(otpChallenge, otpInput, email);
    if (!verification.ok) {
      if ('exhausted' in verification && verification.exhausted) {
        setOtpChallenge((prev) => (prev ? { ...prev, attemptsLeft: 0 } : null));
      } else if ('nextAttemptsLeft' in verification && typeof verification.nextAttemptsLeft === 'number') {
        setOtpChallenge((prev) =>
          prev ? { ...prev, attemptsLeft: verification.nextAttemptsLeft as number } : null,
        );
      }
      setErrorMsg(verification.error);
      return;
    }

    setBusy(true);
    let createdUser: User | null = null;
    try {
      const cleanName = name.trim();
      const cleanEmail = email.trim().toLowerCase();
      const verifiedAtIso = new Date().toISOString();

      // Only create user in Firebase Auth + Firestore AFTER 6-digit OTP is verified before expiry
      createdUser = await signUpWithEmailOtpVerified(cleanEmail, password, cleanName);

      // Reserve unique mobile number atomically
      const normalizedPhone = await claimUniquePhone(createdUser.uid, phone);

      const createdProfile = await syncUserProfile(createdUser, {
        displayNameOverride: cleanName,
        phone: normalizedPhone,
        companyCount: 0,
        companyNames: '',
        registeredDate: verifiedAtIso,
        lastLogin: verifiedAtIso,
        daysUsed: 0,
        otpVerified: true,
        otpVerifiedAt: verifiedAtIso,
      });

      // Silent automatic background sync to Owner Google Sheet (no user popup)
      syncUserToOwnerSheet({
        userId: createdUser.uid,
        fullName: cleanName,
        email: cleanEmail,
        phone: normalizedPhone,
        companyCount: 0,
        companyNames: '',
        registeredDate: verifiedAtIso,
        lastLogin: verifiedAtIso,
        daysUsed: 0,
        status: 'Active',
      });

      resetOtpFlow();
      if (onOtpRegistered) {
        onOtpRegistered(createdUser, createdProfile);
      }
    } catch (err: unknown) {
      if (createdUser) {
        await createdUser.delete().catch(() => {});
      }
      const raw = err instanceof Error ? err.message : 'Account creation failed.';
      if (raw.includes('auth/email-already-in-use')) {
        setErrorMsg('An account with this Gmail already exists. Please switch to Sign In.');
      } else if (raw.includes('auth/operation-not-allowed')) {
        setErrorMsg(
          'Email/Password sign-in is not enabled in Firebase Console yet. Enable Email/Password under Authentication → Sign-in method, or use Sign in with Google above.',
        );
      } else {
        setErrorMsg(raw.replace('Firebase: ', ''));
      }
    } finally {
      setOtpSignupInProgress(false);
      setBusy(false);
    }
  };

  const handleCompletePhoneForGoogleUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setErrorMsg('');
    if (!isValidMobileNumber(phone)) {
      setErrorMsg('Please enter a valid 10 to 15 digit unique mobile number.');
      return;
    }

    setBusy(true);
    try {
      const normalizedPhone = await claimUniquePhone(user.uid, phone);
      const nowIso = new Date().toISOString();
      const registeredDate = userProfile?.registeredDate || nowIso;
      const updated = await syncUserProfile(user, {
        displayNameOverride: name.trim() || userProfile?.displayName || user.displayName || undefined,
        phone: normalizedPhone,
        registeredDate,
        lastLogin: nowIso,
        daysUsed: calculateDaysUsed(registeredDate, nowIso),
      });

      syncUserToOwnerSheet({
        userId: user.uid,
        fullName: updated.displayName,
        email: updated.email,
        phone: normalizedPhone,
        companyCount: updated.companyCount ?? 0,
        companyNames: updated.companyNames || '',
        registeredDate: updated.registeredDate || registeredDate,
        lastLogin: updated.lastLogin || nowIso,
        daysUsed: updated.daysUsed ?? 0,
        status: updated.status || 'Active',
      });

      onPhoneCompleted?.(updated);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save mobile number.');
    } finally {
      setBusy(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'signin') {
      const cleanEmail = email.trim().toLowerCase();
      setBusy(true);
      setErrorMsg('');
      setInfoMsg('');
      try {
        const preSheetStatus = await fetchUserStatusFromOwnerSheet({ email: cleanEmail });
        if (isBlockedStatus(preSheetStatus)) {
          onBlockedDetected?.(cleanEmail);
          return;
        }
        const cred = await signInWithEmail(email, password);
        const signedEmail = cred.user.email || cleanEmail;
        const [serverProfile, sheetStatus] = await Promise.all([
          getUserProfileFromServer(cred.user.uid),
          fetchUserStatusFromOwnerSheet({ uid: cred.user.uid, email: signedEmail }),
        ]);
        if (isBlockedStatus(serverProfile?.status) || isBlockedStatus(sheetStatus)) {
          await logOut();
          onBlockedDetected?.(signedEmail);
          return;
        }
        onClearBlockedNotice?.();
      } catch (err: unknown) {
        const raw = err instanceof Error ? err.message : 'Authentication failed.';
        if (raw.includes('auth/operation-not-allowed')) {
          setErrorMsg(
            'Email/Password sign-in is not enabled in Firebase Console yet. Enable Email/Password under Authentication → Sign-in method, or use Sign in with Google above.',
          );
        } else {
          setErrorMsg(raw.replace('Firebase: ', ''));
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!otpChallenge) {
      await handleSendOtp();
    } else {
      await handleVerifyOtpAndCreate();
    }
  };

  const handleResend = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      await resendVerificationEmail();
      setInfoMsg('Verification email sent. Check your inbox and spam folder.');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setBusy(false);
    }
  };

  // Account Blocked by Owner Admin Panel or Google Sheet — immediately prevents access
  const effectiveBlockedEmail = blockedEmail || (user && isBlocked ? user.email : null);
  if ((user && isBlocked) || blockedEmail) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="glass-surface max-w-md w-full rounded-2xl border border-rose-200 p-8 shadow-sm text-center">
          <div className="w-12 h-12 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto mb-4">
            <Ban className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Account Blocked</h1>
          <p className="mt-2.5 text-sm text-slate-700 leading-relaxed font-medium">
            Your FISA account has been blocked by the administrator. Please contact support.
          </p>
          {effectiveBlockedEmail && (
            <div className="mt-3 text-xs text-slate-500">
              Account: <span className="font-semibold text-slate-800">{effectiveBlockedEmail}</span>
            </div>
          )}
          {errorMsg && (
            <div className="mt-4 rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 leading-relaxed">
              {errorMsg}
            </div>
          )}
          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setErrorMsg('');
                try {
                  if (user && onRefreshStatus) {
                    await onRefreshStatus();
                  }
                  const sheetStatus = await fetchUserStatusFromOwnerSheet({
                    uid: user?.uid,
                    email: effectiveBlockedEmail,
                  });
                  if (isBlockedStatus(sheetStatus)) {
                    setErrorMsg('Your account is still blocked by the administrator.');
                  } else if (!user) {
                    onClearBlockedNotice?.();
                    setInfoMsg('Your FISA account is Active. Please sign in to continue.');
                  } else {
                    const serverProfile = await getUserProfileFromServer(user.uid);
                    if (isBlockedStatus(serverProfile?.status)) {
                      setErrorMsg('Your account is still blocked by the administrator.');
                    } else {
                      onClearBlockedNotice?.();
                    }
                  }
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              <span>Check Access Status</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                onClearBlockedNotice?.();
                if (user) {
                  void logOut();
                }
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold"
            >
              {user ? 'Sign Out' : 'Back to Sign In'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // First-time Google Sign-In user adding their unique mobile number
  if (user && needsPhoneCompletion) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="glass-surface max-w-md w-full rounded-2xl border border-sky-200/80 p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-5">
            <img
              src="/assets/aistudio/image_c9c4b518.png"
              alt="FISA Logo"
              className="w-10 h-10 rounded-xl object-contain bg-white border border-sky-200/80 p-0.5 shrink-0"
            />
            <div>
              <h1 className="text-lg font-bold text-slate-900">Complete Your Profile</h1>
              <p className="text-xs text-slate-500">{user.email}</p>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed mb-5">
            Enter your unique mobile number once to finish setting up your FISA business workspace.
          </p>

          <form onSubmit={handleCompletePhoneForGoogleUser} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                <input
                  type="text"
                  required
                  value={name || userProfile?.displayName || user.displayName || ''}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/90 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Unique Mobile Number</label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 9876543210"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/90 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 leading-relaxed">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-xs disabled:opacity-60"
            >
              <span>{busy ? 'Saving Profile...' : 'Continue to Workspace'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => logOut()}
              className="w-full py-2 text-xs text-slate-500 hover:text-slate-800"
            >
              Sign out and switch account
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Signed in via older unverified Email/Password account awaiting verification
  if (user && !user.emailVerified && !userProfile?.otpVerified) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="glass-surface max-w-md w-full rounded-2xl border border-sky-200/80 p-8 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center mb-5">
            <Mail className="w-5 h-5" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900">Verify your email address</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Your account <span className="font-medium text-slate-900">{user.email}</span> is awaiting email
            verification before unlocking encrypted cloud accounting sync.
          </p>

          {errorMsg && (
            <div className="mt-4 rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div className="mt-4 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-700">
              {infoMsg}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await onRefreshUser();
                setBusy(false);
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              <span>I&apos;ve Verified — Continue</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleResend}
              className="w-full py-2.5 px-4 rounded-xl bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 text-sm font-medium transition-colors"
            >
              Resend Verification Email
            </button>
            <button
              type="button"
              onClick={() => logOut()}
              className="w-full py-2 text-xs text-slate-500 hover:text-slate-800 transition-colors"
            >
              Sign out and switch account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 md:p-8">
      <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Value Panel */}
        <div className="lg:col-span-6 glass-surface rounded-2xl border border-sky-200/80 p-8 md:p-10 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center gap-3.5">
              <img
                src="/assets/aistudio/image_c9c4b518.png"
                alt="FISA Logo"
                className="w-12 h-12 rounded-xl object-contain bg-white border border-sky-200/80 p-0.5 shadow-sm shrink-0"
              />
              <div>
                <div className="font-display text-2xl font-bold tracking-tight text-slate-900 leading-none">FISA</div>
                <div className="text-xs font-medium text-slate-500 mt-1">Flow, Inventory, Stock &amp; Accounting</div>
              </div>
            </div>

            <h1 className="mt-8 text-3xl md:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              Precision business accounting, billing, and live inventory.
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed">
              Built for fast keyboard-first voucher entry, multi-company management, non-posting customer quotations, and
              real-time cloud persistence.
            </p>

            <div className="mt-8 space-y-4 border-t border-sky-200/70 pt-6">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Gmail OTP verified registration</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Every new account verifies a 6-digit Gmail OTP and unique mobile number before activation.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Non-posting quotations with 1-click sale</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Share estimates without affecting stock, then convert to final invoice when approved.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Owner &amp; Staff role protection</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Assign staff operators with billing permissions while protecting company settings and deletions.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-sky-100 text-xs text-slate-500 flex flex-wrap items-center gap-2">
            <span>Tally Shortcuts</span>
            <span aria-hidden="true">·</span>
            <span>A4 &amp; 80mm Thermal Print</span>
            <span aria-hidden="true">·</span>
            <span>NIKI AI Assistant</span>
          </div>
        </div>

        {/* Right Auth Form */}
        <div className="lg:col-span-6 glass-surface rounded-2xl border border-emerald-200/80 p-8 md:p-10 flex flex-col justify-center shadow-sm">
          <h2 className="text-2xl font-bold text-slate-900">
            {mode === 'signin'
              ? 'Sign in to your workspace'
              : otpChallenge
                ? 'Verify Gmail 6-digit OTP'
                : 'Create your business account'}
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            {mode === 'signup'
              ? 'Enter your name, Gmail, unique mobile number, and verify via 6-digit OTP.'
              : 'Your session stays securely persisted across reloads.'}
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={handleGoogle}
            className="mt-6 w-full py-3 px-4 rounded-xl bg-white hover:bg-sky-50 border border-slate-300 text-slate-800 font-medium text-sm flex items-center justify-center gap-3 shadow-xs transition-colors disabled:opacity-60"
          >
            <svg className="w-5 h-5" viewBox="0 0 48 48" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
              />
            </svg>
            <span>Sign in with Google</span>
          </button>

          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-xs font-medium text-slate-400">or use Gmail &amp; password</span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          <div className="flex items-center gap-1 p-1 bg-sky-50/90 rounded-xl border border-sky-100 mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                resetOtpFlow();
                setErrorMsg('');
                setInfoMsg('');
              }}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'signin' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                resetOtpFlow();
                setErrorMsg('');
                setInfoMsg('');
              }}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'signup' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create Account (Gmail OTP)
            </button>
          </div>

          <form onSubmit={handleFormSubmit} className="space-y-4">
            {mode === 'signup' && otpChallenge ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-sky-50 border border-sky-200 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-500">Verification code sent to</div>
                    <div className="text-xs font-semibold text-slate-900 truncate">{otpChallenge.email}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Mobile: {normalizePhoneDigits(phone)}
                    </div>
                  </div>
                  <div
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold flex items-center gap-1 shrink-0 ${
                      otpExpired
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    <span>{otpExpired ? 'Expired' : formatCountdown(otpRemainingMs)}</span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Enter 6-Digit OTP from Gmail
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-4 py-3 rounded-xl bg-white border border-sky-300 text-center font-mono text-xl font-bold tracking-[0.4em] text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 leading-relaxed">
                    {errorMsg}
                  </div>
                )}
                {infoMsg && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-700 leading-relaxed">
                    {infoMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || otpExpired || otpChallenge.attemptsLeft <= 0}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-xs disabled:opacity-60"
                >
                  <span>{busy ? 'Verifying & Creating Account...' : 'Verify OTP & Create Account'}</span>
                  <CheckCircle2 className="w-4 h-4" />
                </button>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      resetOtpFlow();
                      setErrorMsg('');
                      setInfoMsg('');
                    }}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Edit Gmail / Details</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy || (!otpExpired && resendCooldownSec > 0)}
                    onClick={handleSendOtp}
                    className="text-xs font-semibold text-sky-700 hover:text-sky-900 disabled:text-slate-400 inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                    <span>
                      {!otpExpired && resendCooldownSec > 0
                        ? `Resend OTP (${resendCooldownSec}s)`
                        : 'Resend OTP'}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {mode === 'signup' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Your full name"
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/90 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    {mode === 'signup' ? 'Gmail Address' : 'Email Address'}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={mode === 'signup' ? 'yourname@gmail.com' : 'name@company.com'}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/90 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                    />
                  </div>
                </div>

                {mode === 'signup' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Mobile Number</label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 9876543210"
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/90 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-white/90 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      title={showPassword ? 'Hide password' : 'Show password'}
                      className="!absolute right-2 inset-y-0 my-auto h-8 w-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50 focus:outline-none focus:ring-2 focus:ring-sky-400"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {mode === 'signin' && (
                    <div className="mt-1.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg('');
                          setInfoMsg('');
                          setForgotOpen(true);
                        }}
                        className="text-xs font-semibold text-sky-700 hover:text-sky-900 hover:underline"
                      >
                        Forgot Password?
                      </button>
                    </div>
                  )}
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 leading-relaxed">
                    {errorMsg}
                  </div>
                )}
                {infoMsg && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-700 leading-relaxed">
                    {infoMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-xs disabled:opacity-60"
                >
                  <span>
                    {busy
                      ? mode === 'signin'
                        ? 'Signing In...'
                        : 'Sending OTP...'
                      : mode === 'signin'
                        ? 'Sign In'
                        : 'Send OTP'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}
          </form>
        </div>
      </div>

      <ForgotPasswordModal
        isOpen={forgotOpen}
        initialEmail={email}
        onClose={() => setForgotOpen(false)}
        onBlockedDetected={(blockedTarget) => {
          setForgotOpen(false);
          onBlockedDetected?.(blockedTarget);
        }}
        onResetSuccess={(resetEmail) => {
          setForgotOpen(false);
          setMode('signin');
          setEmail(resetEmail);
          setPassword('');
          setErrorMsg('');
          setInfoMsg('Password reset successfully! Please log in.');
        }}
      />
    </div>
  );
}
