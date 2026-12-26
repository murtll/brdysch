// HTML fragments from Miro / UniDraw rich text → our plain text + marks model. Pure, no DOM.

import { normalizeColor } from "../color";
import type { TextMark } from "../richtext";
import { parseCssColor } from "./color";
import { decodeEntities } from "./entities";

export interface HtmlTextDefaults {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string | null;
}

interface StyleState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string | null;
}

interface Segment {
  text: string;
  style: StyleState;
}

const MAX_MARKS = 500;
const SKIP_CONTENT = new Set(["script", "style", "head", "title"]);
const BLOCK_TAGS = new Set([
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "table",
  "tr",
]);
const BOLD_TAGS = new Set(["b", "strong"]);
const ITALIC_TAGS = new Set(["i", "em"]);
const UNDERLINE_TAGS = new Set(["u", "ins"]);
const STRIKE_TAGS = new Set(["s", "strike", "del"]);

export function plainStyle(defaults?: HtmlTextDefaults): StyleState {
  return {
    bold: defaults?.bold === true,
    italic: defaults?.italic === true,
    underline: defaults?.underline === true,
    strike: defaults?.strike === true,
    color: defaults?.color ?? null,
  };
}

function sameStyle(a: StyleState, b: StyleState): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.color === b.color
  );
}

function parseStyleAttr(style: string, base: StyleState): StyleState {
  const next = { ...base };
  for (const declaration of style.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon === -1) continue;
    const key = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().toLowerCase();
    if (key === "color" && value.length > 0) {
      const parsed = parseCssColor(value);
      if (parsed !== null) next.color = parsed;
    }
    if (key === "font-weight") {
      if (value === "bold" || value === "bolder" || Number(value) >= 600) next.bold = true;
      if (value === "normal" || value === "lighter" || (Number.isFinite(Number(value)) && Number(value) < 600)) {
        next.bold = false;
      }
    }
    if (key === "font-style") {
      if (value === "italic" || value === "oblique") next.italic = true;
      if (value === "normal") next.italic = false;
    }
    if (key === "text-decoration" || key === "text-decoration-line") {
      if (value.includes("underline")) next.underline = true;
      if (value.includes("line-through")) next.strike = true;
      if (value === "none") {
        next.underline = false;
        next.strike = false;
      }
    }
  }
  return next;
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    const name = (match[1] ?? "").toLowerCase();
    const value = match[3] ?? match[4] ?? match[5] ?? "";
    if (name.length > 0) attrs[name] = decodeEntities(value);
  }
  return attrs;
}

function findTagEnd(html: string, start: number): number {
  let quote: string | null = null;
  for (let i = start + 1; i < html.length; i += 1) {
    const ch = html[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function htmlToRichText(
  html: string,
  defaults?: HtmlTextDefaults,
): { text: string; marks: TextMark[] } {
  if (typeof html !== "string" || html.length === 0) return { text: "", marks: [] };
  const base = plainStyle(defaults);
  const segments: Segment[] = [];

  const emit = (text: string, style: StyleState): void => {
    if (text.length === 0) return;
    const last = segments[segments.length - 1];
    if (last && sameStyle(last.style, style)) {
      last.text += text;
      return;
    }
    segments.push({ text, style: { ...style } });
  };
  const emittedText = (): string => {
    let out = "";
    for (const segment of segments) out += segment.text;
    return out;
  };
  const breakLine = (): void => {
    const current = emittedText();
    if (current.length > 0 && !current.endsWith("\n")) emit("\n", base);
  };

  /** Tags currently open; `style` is the effective style inside the tag. */
  const stack: { tag: string; style: StyleState; itemIndex?: number }[] = [{ tag: "#root", style: base }];
  let skipDepth = 0;
  const currentStyle = (): StyleState => stack[stack.length - 1]?.style ?? base;

  const appendText = (raw: string): void => {
    if (skipDepth > 0 || raw.length === 0) return;
    const decoded = decodeEntities(raw).replace(/\u00a0/g, " ").replace(/\s+/g, " ");
    if (decoded.length === 0) return;
    if (decoded === " " && emittedText().endsWith("\n")) return;
    emit(decoded, currentStyle());
  };

  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      appendText(html.slice(i));
      break;
    }
    if (lt > i) appendText(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const gt = findTagEnd(html, lt);
    if (gt === -1) {
      appendText(html.slice(lt));
      break;
    }
    const inner = html.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (inner.length === 0) continue;

    if (inner.startsWith("/")) {
      const name = inner.slice(1).trim().toLowerCase();
      if (skipDepth > 0) {
        if (stack.some((entry) => entry.tag === name && SKIP_CONTENT.has(entry.tag))) {
          while (stack.length > 0 && stack[stack.length - 1]?.tag !== name) stack.pop();
          stack.pop();
          skipDepth = Math.max(0, skipDepth - 1);
          continue;
        }
        continue;
      }
      // Close back to the matching tag (tolerates unclosed inner markup).
      const index = stack.map((entry) => entry.tag).lastIndexOf(name);
      if (index > 0) {
        const popped = stack.splice(index);
        if (popped.some((entry) => BLOCK_TAGS.has(entry.tag))) breakLine();
      }
      continue;
    }

    const selfClosing = /\/\s*$/.test(inner);
    const content = selfClosing ? inner.replace(/\/\s*$/, "") : inner;
    const nameMatch = /^([^\s/>]+)/.exec(content);
    if (!nameMatch?.[1]) continue;
    const tag = nameMatch[1].toLowerCase();
    const rest = content.slice(nameMatch[1].length);
    const attrs = parseAttrs(rest);

    if (tag === "br") {
      if (skipDepth === 0) emit("\n", base);
      continue;
    }
    if (SKIP_CONTENT.has(tag)) {
      if (!selfClosing) skipDepth += 1;
      continue;
    }
    if (skipDepth > 0) continue;

    if (BLOCK_TAGS.has(tag) && !selfClosing) breakLine();
    if (tag === "li" && !selfClosing) {
      const list = stack[stack.length - 1];
      if (list?.tag === "ol") {
        list.itemIndex = (list.itemIndex ?? 0) + 1;
        emit(`${list.itemIndex}. `, base);
      } else {
        emit("\u2022 ", base);
      }
    }

    if (selfClosing) continue;
    let nextStyle = currentStyle();
    if (BOLD_TAGS.has(tag)) nextStyle = { ...nextStyle, bold: true };
    else if (ITALIC_TAGS.has(tag)) nextStyle = { ...nextStyle, italic: true };
    else if (UNDERLINE_TAGS.has(tag)) nextStyle = { ...nextStyle, underline: true };
    else if (STRIKE_TAGS.has(tag)) nextStyle = { ...nextStyle, strike: true };
    if (attrs["style"]) nextStyle = parseStyleAttr(attrs["style"], nextStyle);
    if ((tag === "span" || tag === "font") && attrs["color"]) {
      const parsed = parseCssColor(attrs["color"]);
      if (parsed !== null) nextStyle = { ...nextStyle, color: parsed };
    }
    stack.push({ tag, style: nextStyle });
  }

  let text = emittedText().replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
  text = text.replace(/^\s+/, "").replace(/\s+$/, "");

  const marks: TextMark[] = [];
  let cursor = 0;
  const baseStyle = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    color: null as string | null,
  };
  for (const segment of segments) {
    const start = cursor;
    cursor += segment.text.length;
    if (cursor <= start) continue;
    const style = segment.style;
    const hasStyle =
      style.bold !== baseStyle.bold ||
      style.italic !== baseStyle.italic ||
      style.underline !== baseStyle.underline ||
      style.strike !== baseStyle.strike ||
      style.color !== baseStyle.color;
    if (!hasStyle) continue;
    const mark: TextMark = { start, end: cursor };
    if (style.bold) mark.bold = true;
    if (style.italic) mark.italic = true;
    if (style.underline) mark.underline = true;
    if (style.strike) mark.strike = true;
    if (style.color !== null) {
      const normalized = normalizeColor(style.color);
      if (normalized !== "") mark.color = normalized;
    }
    if (mark.bold || mark.italic || mark.underline || mark.strike || mark.color !== undefined) {
      marks.push(mark);
    }
  }

  // Re-clamp against the trimmed text: leading/trailing whitespace may have been stripped above.
  const sourceText = emittedText();
  const trimStart = sourceText.length - sourceText.replace(/^\s+/, "").length;
  const clamped: TextMark[] = [];
  for (const mark of marks.slice(0, MAX_MARKS)) {
    const start = Math.max(0, mark.start - trimStart);
    const end = Math.min(text.length, mark.end - trimStart);
    if (end <= start) continue;
    clamped.push({ ...mark, start, end });
  }
  return { text, marks: clamped };
}

/** Visible text of an HTML fragment with entities resolved, for labels that stay plain text. */
export function htmlToPlainText(html: string): string {
  return htmlToRichText(html).text;
}
