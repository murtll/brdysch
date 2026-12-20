import {
  generateVerificationCode,
  hashVerificationCode,
  isVerificationCode,
  VERIFICATION_CODE_TTL_MS,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_MS,
  verificationCodesMatch,
  verificationEmail,
} from "../auth/verification";
import type { UserPublic } from "../../shared/types";
import {
  deleteVerificationCode,
  findVerificationCode,
  incrementVerificationAttempts,
  upsertVerificationCode,
} from "../db/verificationCodes";
import { findCredentialByEmail, findUserByEmail, markEmailVerified } from "../db/users";
import type { Fail } from "../lib/errors";
import { fail } from "../lib/errors";
import { sendMail } from "../lib/mailer";

/** Issues a fresh code and emails it; on SMTP failure the previous code state is restored. */
export async function sendVerificationCode(
  user: Pick<UserPublic, "id" | "email" | "name">,
  options: { requireCooldown: boolean },
): Promise<{ ok: true } | Fail> {
  const now = Date.now();
  const previous = await findVerificationCode(user.id);
  if (options.requireCooldown && previous !== null && now - previous.sentAt < VERIFICATION_RESEND_COOLDOWN_MS) {
    return fail("too_many_attempts");
  }
  const code = generateVerificationCode();
  await upsertVerificationCode({
    userId: user.id,
    codeHash: hashVerificationCode(user.id, code),
    expiresAt: now + VERIFICATION_CODE_TTL_MS,
    sentAt: now,
  });
  try {
    await sendMail({ to: user.email, ...verificationEmail(user.name, code) });
  } catch (error) {
    if (previous === null) await deleteVerificationCode(user.id).catch(() => undefined);
    else
      await upsertVerificationCode(
        { userId: user.id, codeHash: previous.codeHash, expiresAt: previous.expiresAt, sentAt: previous.sentAt },
      ).catch(() => undefined);
    throw error;
  }
  return { ok: true };
}

/**
 * Unknown, already verified and cooling-down accounts are a silent no-op (no account enumeration);
 * a failed SMTP send is logged and the caller still answers 204 so the endpoint stays non-enumerating.
 */
export async function requestVerificationResend(email: string): Promise<void> {
  const credential = await findCredentialByEmail(email);
  if (!credential || credential.emailVerifiedAt !== null) return;
  try {
    await sendVerificationCode(credential.user, { requireCooldown: true });
  } catch (error) {
    console.error(`Failed to resend verification email to ${email}:`, error);
  }
}

export async function confirmEmail(input: {
  email: string;
  code: string;
}): Promise<{ ok: true; user: UserPublic } | Fail> {
  const code = input.code.trim();
  if (!isVerificationCode(code)) return fail("verification_invalid");
  const user = await findUserByEmail(input.email);
  if (!user) return fail("verification_invalid");
  const record = await findVerificationCode(user.id);
  if (record === null) return fail("verification_invalid");
  if (record.expiresAt <= Date.now()) {
    await deleteVerificationCode(user.id);
    return fail("verification_expired");
  }
  if (record.attempts >= VERIFICATION_MAX_ATTEMPTS) {
    await deleteVerificationCode(user.id);
    return fail("verification_invalid");
  }
  if (!verificationCodesMatch(record.codeHash, user.id, code)) {
    const attempts = await incrementVerificationAttempts(user.id);
    if (attempts >= VERIFICATION_MAX_ATTEMPTS) await deleteVerificationCode(user.id);
    return fail("verification_invalid");
  }
  await markEmailVerified(user.id, Date.now());
  await deleteVerificationCode(user.id);
  return { ok: true, user };
}
