import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { INVITE_TOKEN_RE, inviteMaxUses, isInviteUsable, isValidInviteToken } from "./invite";

const link = { expiresAt: null, uses: 0, maxUses: 50, revoked: false };

describe("isValidInviteToken", () => {
  it("accepts a 43-char base64url token", () => {
    const token = randomBytes(32).toString("base64url");
    expect(token).toHaveLength(43);
    expect(isValidInviteToken(token)).toBe(true);
    expect(INVITE_TOKEN_RE.test("A".repeat(43))).toBe(true);
    expect(isValidInviteToken("_".repeat(43))).toBe(true);
    expect(isValidInviteToken("-".repeat(43))).toBe(true);
  });

  it("rejects wrong lengths", () => {
    expect(isValidInviteToken("a".repeat(42))).toBe(false);
    expect(isValidInviteToken("a".repeat(44))).toBe(false);
    expect(isValidInviteToken("")).toBe(false);
  });

  it("rejects standard-base64 characters and non-strings", () => {
    expect(isValidInviteToken(`${"+".repeat(43)}`)).toBe(false);
    expect(isValidInviteToken(`${"/".repeat(43)}`)).toBe(false);
    expect(isValidInviteToken(`abc+dEF${"a".repeat(37)}`)).toBe(false);
    expect(isValidInviteToken(`${"a".repeat(42)}=`)).toBe(false);
    expect(isValidInviteToken(undefined)).toBe(false);
    expect(isValidInviteToken(null)).toBe(false);
    expect(isValidInviteToken(123)).toBe(false);
  });
});

describe("inviteMaxUses", () => {
  it("email invites are single-use", () => {
    expect(inviteMaxUses("student@example.com")).toBe(1);
  });

  it("link invites allow 50 uses", () => {
    expect(inviteMaxUses()).toBe(50);
    expect(inviteMaxUses(null)).toBe(50);
    expect(inviteMaxUses("")).toBe(50);
    expect(inviteMaxUses("   ")).toBe(50);
  });
});

describe("isInviteUsable", () => {
  it("a fresh link invite is ok", () => {
    expect(isInviteUsable(link, 1_000)).toBe("ok");
  });

  it("expires at the exact expiry instant", () => {
    const invite = { ...link, expiresAt: 2_000 };
    expect(isInviteUsable(invite, 1_999)).toBe("ok");
    expect(isInviteUsable(invite, 2_000)).toBe("expired");
    expect(isInviteUsable(invite, 5_000)).toBe("expired");
  });

  it("exhausts when uses reach maxUses", () => {
    expect(isInviteUsable({ ...link, uses: 49 }, 0)).toBe("ok");
    expect(isInviteUsable({ ...link, uses: 50 }, 0)).toBe("exhausted");
    expect(isInviteUsable({ ...link, uses: 51 }, 0)).toBe("exhausted");
    expect(isInviteUsable({ ...link, maxUses: 1, uses: 1 }, 0)).toBe("exhausted");
  });

  it("revoked wins over expired and exhausted", () => {
    expect(isInviteUsable({ ...link, revoked: true }, 0)).toBe("revoked");
    expect(isInviteUsable({ ...link, revoked: true, expiresAt: 1 }, 10)).toBe("revoked");
    expect(isInviteUsable({ ...link, revoked: true, uses: 50 }, 0)).toBe("revoked");
  });
});
