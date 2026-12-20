import { describe, expect, it } from "vitest";
import {
  generateVerificationCode,
  hashVerificationCode,
  isVerificationCode,
  verificationCodesMatch,
  verificationEmail,
} from "./verification";

describe("verification codes", () => {
  it("generates six-digit codes", () => {
    for (let i = 0; i < 50; i += 1) {
      const code = generateVerificationCode();
      expect(code).toMatch(/^\d{6}$/);
      expect(isVerificationCode(code)).toBe(true);
    }
  });

  it("rejects anything that is not six digits", () => {
    for (const bad of ["12345", "1234567", "12345a", "", " 123456", "123456\n"]) {
      expect(isVerificationCode(bad)).toBe(false);
    }
  });

  it("hashes codes per user so a stolen hash does not verify another account", () => {
    const code = "123456";
    expect(hashVerificationCode("user-a", code)).not.toBe(hashVerificationCode("user-b", code));
    expect(verificationCodesMatch(hashVerificationCode("user-a", code), "user-a", code)).toBe(true);
    expect(verificationCodesMatch(hashVerificationCode("user-a", code), "user-b", code)).toBe(false);
    expect(verificationCodesMatch(hashVerificationCode("user-a", code), "user-a", "654321")).toBe(false);
  });

  it("includes the code and the recipient's name in the email", () => {
    const mail = verificationEmail("Ms. Rivera", "654321");
    expect(mail.subject).toContain("654321");
    expect(mail.text).toContain("Ms. Rivera");
    expect(mail.text).toContain("654321");
  });

  it("sends an HTML version with the code, an inlined logo and escaped name", () => {
    const mail = verificationEmail('<Rivera & "Co">', "654321");
    expect(mail.html).toContain("654321");
    expect(mail.html).toContain("&lt;Rivera &amp; &quot;Co&quot;&gt;");
    expect(mail.html).not.toContain('<Rivera');
    const logo = mail.attachments?.find((attachment) => attachment.cid === "brdysch-logo");
    expect(logo?.contentType).toBe("image/png");
    expect(mail.html).toContain(`cid:${logo?.cid}`);
    expect(mail.html).not.toContain("../assets/mail-logo.png");
    expect(mail.html).not.toMatch(/\{\{\w+\}\}/);
  });
});
