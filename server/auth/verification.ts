import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { mailLogoAttachment, renderEmailHtml } from "../lib/emailTemplate";
import type { MailMessage } from "../lib/mailer";

export const VERIFICATION_CODE_TTL_MS = 15 * 60 * 1000;
export const VERIFICATION_RESEND_COOLDOWN_MS = 60 * 1000;
export const VERIFICATION_MAX_ATTEMPTS = 5;

const CODE_RE = /^\d{6}$/;

export function generateVerificationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function isVerificationCode(value: string): boolean {
  return CODE_RE.test(value);
}

/** Only the hash is stored; the user id is mixed in so a leaked hash is not portable across accounts. */
export function hashVerificationCode(userId: string, code: string): string {
  return createHash("sha256").update(`${userId}:${code}`).digest("hex");
}

export function verificationCodesMatch(expectedHash: string, userId: string, code: string): boolean {
  const actual = Buffer.from(hashVerificationCode(userId, code), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const VERIFICATION_TEMPLATE = new URL("../emails/verification.html", import.meta.url);
const EMAIL_CHANGE_TEMPLATE = new URL("../emails/email-change.html", import.meta.url);

export function verificationEmail(name: string, code: string): Omit<MailMessage, "to"> {
  return {
    subject: `Your Brdysch confirmation code: ${code}`,
    text: [
      `Hi ${name},`,
      "",
      `Your email confirmation code is ${code}.`,
      "It expires in 15 minutes.",
      "",
      "If you did not create a Brdysch account, you can ignore this email.",
    ].join("\n"),
    html: renderEmailHtml(VERIFICATION_TEMPLATE, { name, code }),
    attachments: [mailLogoAttachment],
  };
}

/** Code sent to the NEW address; only after entering it does the account switch emails. */
export function emailChangeEmail(name: string, code: string, newEmail: string): Omit<MailMessage, "to"> {
  return {
    subject: `Confirm your new Brdysch email address: ${code}`,
    text: [
      `Hi ${name},`,
      "",
      `Use code ${code} to confirm ${newEmail} as the new email address for your Brdysch account.`,
      "It expires in 15 minutes.",
      "",
      "If you did not ask for this change, ignore this email and your address stays the same.",
    ].join("\n"),
    html: renderEmailHtml(EMAIL_CHANGE_TEMPLATE, { name, code, email: newEmail }),
    attachments: [mailLogoAttachment],
  };
}
