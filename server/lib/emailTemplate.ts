import { readFileSync } from "node:fs";
import type { MailAttachment } from "./mailer";

// Templates reference the logo by this relative path so they open standalone; mail uses the CID.
const LOGO_SRC = "../assets/mail-logo.png";
export const LOGO_CID = "brdysch-logo";

// Rendered from public/favicon.svg (white fill, 232px wide); regenerate if the mark changes.
export const mailLogoAttachment: MailAttachment = {
  filename: "brdysch-logo.png",
  content: readFileSync(new URL(LOGO_SRC, import.meta.url)),
  contentType: "image/png",
  cid: LOGO_CID,
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Reads an HTML template, swaps the logo to its inline CID and fills {{name}} placeholders (escaped). */
export function renderEmailHtml(templateUrl: URL, vars: Readonly<Record<string, string>>): string {
  return readFileSync(templateUrl, "utf8")
    .replaceAll(`src="${LOGO_SRC}"`, `src="cid:${LOGO_CID}"`)
    .replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
      const value = vars[key];
      if (value === undefined) throw new Error(`missing email template variable: ${key}`);
      return escapeHtml(value);
    });
}
