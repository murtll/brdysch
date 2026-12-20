// Invite token shape and usability rules (§5, §7, §16 D16).

import type { Invite } from "./types";

// 32 random bytes base64url, unpadded = 43 chars.
export const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function isValidInviteToken(value: unknown): value is string {
  return typeof value === "string" && INVITE_TOKEN_RE.test(value);
}

// Email invites are single-use; shareable link invites cap at 50.
export function inviteMaxUses(email?: string | null): number {
  return typeof email === "string" && email.trim().length > 0 ? 1 : 50;
}

export type InviteUsability = "ok" | "expired" | "revoked" | "exhausted";

export function isInviteUsable(
  invite: Pick<Invite, "expiresAt" | "uses" | "maxUses" | "revoked">,
  now: number,
): InviteUsability {
  if (invite.revoked) return "revoked";
  if (invite.expiresAt !== null && now >= invite.expiresAt) return "expired";
  if (invite.uses >= invite.maxUses) return "exhausted";
  return "ok";
}
