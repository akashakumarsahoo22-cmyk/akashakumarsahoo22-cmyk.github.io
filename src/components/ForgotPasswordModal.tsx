import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { verifyRegisteredEmailExists } from '../lib/dbService.ts';
import {
  isValidEmailFormat,
  sendEmailJsOtp,
  verifyOtpChallenge,
  type PendingOtpChallenge,
} from '../lib/emailjsOtp.ts';
import { sendPasswordResetEmailForAccount } from '../lib/firebase.ts';

interface ForgotPasswordModalProps {
  isOpen: boolean;
  initialEmail?: string;
  onClose: () => void;
  onBlockedDetected?: (email: string) => void;
  onResetSuccess: (email: string) => void;
}

type ResetStep = 'email' | 'otp' | 'reset';

const RESEND_COOLDOWN_MS = 60_000;

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ForgotPasswordModal({
  isOpen,
  initialEmail = '',
  onClose,
  onBlockedDetected,
  onResetSuccess,
}: ForgotPasswordModalProps) {
  const [step, setStep] = useState<ResetStep>('email');
  const [email, setEmail] = useState(initialEmail);
  const [otpChallenge, setOtpChallenge] = useState<PendingOtpChallenge | null>(null);
  const [otpInput, setOtpInput] = useState('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resendCooldownUntil, setResendCooldownUntil] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      setStep('email');
      setEmail(initialEmail);
      setOtpChallenge(null);
      setOtpInput('');
      setNewPassword('');
      setConfirmPassword('');
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setResendCooldownUntil(0);
      setErrorMsg('');
      setInfoMsg('');
    }
  }, [isOpen, initialEmail]);

  useEffect(() => {
    if (!isOpen || step !== 'otp') return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [isOpen, step]);

  if (!isOpen) return null;

  const otpRemainingMs = otpChallenge ? Math.max(0, otpChallenge.expiresAt - nowMs) : 0;
  const otpExpired = Boolean(otpChallenge && otpRemainingMs === 0);
  const resendCooldownSec = Math.max(0, Math.ceil((resendCooldownUntil - nowMs) / 1000));

  const passwordsLongEnough = newPassword.length >= 6;
  const passwordsMatch = passwordsLongEnough && newPassword === confirmPassword;
  const showMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const handleSendResetOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmailFormat(cleanEmail)) {
      setErrorMsg('Please enter a valid registered email address.');
      return;
    }

    setBusy(true);
    try {
      const accountCheck = await verifyRegisteredEmailExists(cleanEmail);
      if (accountCheck.blocked) {
        onClose();
        onBlockedDetected?.(cleanEmail);
        return;
      }
      if (!accountCheck.exists) {
        setErrorMsg('No registered FISA account found with this email address.');
        return;
      }

      const challenge = await sendEmailJsOtp({
        toEmail: cleanEmail,
        toName: accountCheck.fullName || cleanEmail.split('@')[0] || 'User',
      });

      const now = Date.now();
      setOtpChallenge(challenge);
      setOtpInput('');
      setNowMs(now);
      setResendCooldownUntil(now + RESEND_COOLDOWN_MS);
      setStep('otp');
      setInfoMsg(`A 6-digit OTP has been sent to ${cleanEmail}. Please enter it below.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not send reset OTP email.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    const verification = verifyOtpChallenge(otpChallenge, otpInput, email);
    if (!verification.ok) {
      if ('exhausted' in verification && verification.exhausted) {
        setOtpChallenge((prev) => (prev ? { ...prev, attemptsLeft: 0 } : null));
      } else if (
        'nextAttemptsLeft' in verification &&
        typeof verification.nextAttemptsLeft === 'number'
      ) {
        setOtpChallenge((prev) =>
          prev ? { ...prev, attemptsLeft: verification.nextAttemptsLeft as number } : null,
        );
      }
      setErrorMsg(verification.error);
      return;
    }

    setInfoMsg('');
    setErrorMsg('');
    setStep('reset');
  };

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordsMatch) return;

    const cleanEmail = email.trim().toLowerCase();
    setBusy(true);
    setErrorMsg('');
    try {
      await sendPasswordResetEmailForAccount(cleanEmail);
      onResetSuccess(cleanEmail);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not complete password reset.';
      if (msg.includes('auth/user-not-found')) {
        setErrorMsg('No password-enabled login record was found for this email.');
      } else {
        setErrorMsg(msg.replace('Firebase: ', ''));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forgot-password-title"
    >
      <div className="bg-white rounded-2xl border border-sky-200 max-w-md w-full p-6 shadow-xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 id="forgot-password-title" className="text-base font-bold text-slate-900">
                Reset Your Password
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {step === 'email' && 'Step 1 of 3 · Verify registered email'}
                {step === 'otp' && 'Step 2 of 3 · Enter 6-digit OTP code'}
                {step === 'reset' && 'Step 3 of 3 · Create new password'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close password reset modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Progress Bar */}
        <div className="grid grid-cols-3 gap-2 my-4">
          <div className="h-1.5 rounded-full bg-sky-600" />
          <div
            className={`h-1.5 rounded-full ${
              step === 'otp' || step === 'reset' ? 'bg-sky-600' : 'bg-slate-200'
            }`}
          />
          <div className={`h-1.5 rounded-full ${step === 'reset' ? 'bg-emerald-600' : 'bg-slate-200'}`} />
        </div>

        {/* Step 1: Enter Registered Email */}
        {step === 'email' && (
          <form onSubmit={handleSendResetOtp} className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed">
              Enter your registered FISA email address. We will verify your account and send a 6-digit OTP code.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Registered Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="yourname@gmail.com"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 leading-relaxed">
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-60"
              >
                <span>{busy ? 'Checking & Sending...' : 'Send 6-Digit OTP'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        )}

        {/* Step 2: Verify 6-Digit OTP */}
        {step === 'otp' && otpChallenge && (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500">6-digit code sent to</div>
                <div className="text-xs font-semibold text-slate-900 truncate">{otpChallenge.email}</div>
              </div>
              <div
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold flex items-center gap-1 shrink-0 ${
                  otpExpired ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                <Clock className="w-3 h-3" />
                <span>{otpExpired ? 'Expired' : formatCountdown(otpRemainingMs)}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Enter 6-Digit OTP Code
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                autoFocus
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
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <span>Verify OTP</span>
              <CheckCircle2 className="w-4 h-4" />
            </button>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setStep('email');
                  setOtpChallenge(null);
                  setOtpInput('');
                  setErrorMsg('');
                  setInfoMsg('');
                }}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Change Email</span>
              </button>

              <button
                type="button"
                disabled={busy || (!otpExpired && resendCooldownSec > 0)}
                onClick={() => handleSendResetOtp()}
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
          </form>
        )}

        {/* Step 3: Create New Password & Confirm Password (with Eye Toggles) */}
        {step === 'reset' && (
          <form onSubmit={handleSaveNewPassword} className="space-y-4">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>OTP verified for {email.trim().toLowerCase()}. Create your new password below.</span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Create New Password
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoFocus
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                  aria-pressed={showNewPassword}
                  title={showNewPassword ? 'Hide new password' : 'Show new password'}
                  className="!absolute right-2 inset-y-0 my-auto h-8 w-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50 focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Confirm New Password
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  aria-pressed={showConfirmPassword}
                  title={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="!absolute right-2 inset-y-0 my-auto h-8 w-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50 focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Real-time Password Match Feedback */}
              <div className="mt-2 min-h-[18px]">
                {newPassword.length > 0 && newPassword.length < 6 ? (
                  <p className="text-xs text-amber-700 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Password must be at least 6 characters.</span>
                  </p>
                ) : passwordsMatch ? (
                  <p className="text-xs font-medium text-emerald-700 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Passwords match</span>
                  </p>
                ) : showMismatch ? (
                  <p className="text-xs font-medium text-rose-600 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Passwords do not match</span>
                  </p>
                ) : null}
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 leading-relaxed">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={!passwordsMatch || busy}
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 hover:from-sky-700 hover:to-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>{busy ? 'Saving New Password...' : 'Save & Update Password'}</span>
              <CheckCircle2 className="w-4 h-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
