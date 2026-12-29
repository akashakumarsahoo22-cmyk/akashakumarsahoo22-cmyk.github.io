import emailjs from '@emailjs/browser';

export const EMAILJS_SERVICE_ID =
  (import.meta.env.VITE_EMAILJS_SERVICE_ID as string | undefined)?.trim() || 'service_geelhp2';
export const EMAILJS_TEMPLATE_ID =
  (import.meta.env.VITE_EMAILJS_TEMPLATE_ID as string | undefined)?.trim() || 'template_kj1zt0n';
export const EMAILJS_PUBLIC_KEY =
  (import.meta.env.VITE_EMAILJS_PUBLIC_KEY as string | undefined)?.trim() || 'gujSSOXNVj9X4Bc84';
export const EMAILJS_APP_NAME = 'FISA (Flow, Inventory, Stock & Accounting)';
export const OTP_EXPIRY_MINUTES = 10;
export const OTP_EXPIRY_MS = OTP_EXPIRY_MINUTES * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export interface PendingOtpChallenge {
  code: string;
  email: string;
  name: string;
  sentAt: number;
  expiresAt: number;
  attemptsLeft: number;
}

export function generateSixDigitOtp(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const code = 100000 + (arr[0] % 900000);
  return String(code);
}

export function isValidEmailFormat(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function isValidGmailAddress(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  if (!isValidEmailFormat(trimmed)) {
    return false;
  }
  return trimmed.endsWith('@gmail.com') || trimmed.endsWith('@googlemail.com');
}

export async function sendEmailJsOtp(params: {
  toEmail: string;
  toName: string;
  serviceId?: string;
  templateId?: string;
  publicKey?: string;
}): Promise<PendingOtpChallenge> {
  const cleanEmail = params.toEmail.trim().toLowerCase();
  const cleanName = params.toName.trim() || cleanEmail.split('@')[0] || 'User';
  const otpCode = generateSixDigitOtp();

  const serviceId = params.serviceId?.trim() || EMAILJS_SERVICE_ID;
  const templateId = params.templateId?.trim() || EMAILJS_TEMPLATE_ID;
  const publicKey = params.publicKey?.trim() || EMAILJS_PUBLIC_KEY;

  try {
    await emailjs.send(
      serviceId,
      templateId,
      {
        to_email: cleanEmail,
        to_name: cleanName,
        otp_code: otpCode,
        app_name: EMAILJS_APP_NAME,
        expiry_minutes: String(OTP_EXPIRY_MINUTES),
      },
      { publicKey },
    );
  } catch (err: unknown) {
    const text =
      err && typeof err === 'object' && 'text' in err
        ? String((err as { text?: unknown }).text || '')
        : err instanceof Error
          ? err.message
          : '';
    throw new Error(
      text && text.length < 200
        ? `Could not send OTP email (${text}). Please check your email address and try again.`
        : 'Could not send OTP email right now. Please check your email address and try again.',
    );
  }

  const now = Date.now();
  return {
    code: otpCode,
    email: cleanEmail,
    name: cleanName,
    sentAt: now,
    expiresAt: now + OTP_EXPIRY_MS,
    attemptsLeft: OTP_MAX_ATTEMPTS,
  };
}

export function verifyOtpChallenge(
  challenge: PendingOtpChallenge | null,
  enteredOtp: string,
  currentEmail: string,
): { ok: true } | { ok: false; error: string; exhausted?: boolean; nextAttemptsLeft?: number } {
  if (!challenge) {
    return { ok: false, error: 'Please click Send OTP first to receive your 6-digit code.' };
  }

  if (challenge.email !== currentEmail.trim().toLowerCase()) {
    return { ok: false, error: 'Email address changed. Please click Send OTP again for the updated Gmail.' };
  }

  if (Date.now() > challenge.expiresAt) {
    return {
      ok: false,
      error: 'Your 6-digit OTP has expired after 10 minutes. Please click Resend OTP for a new code.',
      exhausted: true,
    };
  }

  const sanitized = enteredOtp.replace(/\D/g, '').trim();
  if (sanitized.length !== 6) {
    return { ok: false, error: 'Please enter the complete 6-digit OTP sent to your Gmail.' };
  }

  if (sanitized !== challenge.code) {
    const remaining = Math.max(0, challenge.attemptsLeft - 1);
    if (remaining <= 0) {
      return {
        ok: false,
        error: 'Too many incorrect OTP attempts. Please request a fresh 6-digit OTP.',
        exhausted: true,
        nextAttemptsLeft: 0,
      };
    }
    return {
      ok: false,
      error: `Invalid 6-digit OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      nextAttemptsLeft: remaining,
    };
  }

  return { ok: true };
}
