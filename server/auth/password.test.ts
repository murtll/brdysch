import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password";

describe("password hashing", () => {
  it("round-trips a password", () => {
    const stored = hashPassword("teach1234");
    expect(stored.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(verifyPassword("teach1234", stored)).toBe(true);
  });

  it("rejects the wrong password", () => {
    expect(verifyPassword("learn1234", hashPassword("teach1234"))).toBe(false);
  });

  it("hashes the same password differently because the salt is random", () => {
    expect(hashPassword("teach1234")).not.toBe(hashPassword("teach1234"));
  });

  it("returns false for a malformed stored hash instead of throwing", () => {
    for (const stored of [
      "",
      "nonsense",
      "scrypt$16384$8$1$only-salt",
      "scrypt$x$8$1$AAAA$AAAA",
      "scrypt$16384$8$1$notbase64$notbase64",
      "bcrypt$16384$8$1$AAAA$AAAA",
    ]) {
      expect(verifyPassword("teach1234", stored)).toBe(false);
    }
  });
});
