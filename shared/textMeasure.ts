// Pixel measurement helpers shared by the import text fitter and the auto-sizing text element.
// Pure: callers supply a measurement function (canvas measureText in the browser, a stub in tests).

import type { FontFamilyId } from "./fonts";
import { parseRuns } from "./richtext";

export const DEFAULT_TEXT_LINE_HEIGHT = 1.35;

export interface TextMeasureStyle {
  fontSize: number;
  bold: boolean;
  italic: boolean;
  fontFamily?: FontFamilyId;
}

/** Pixel width of `text` at the given style; mirrors CSS `measureText` for our text font stack. */
export type TextMeasure = (text: string, style: TextMeasureStyle) => number;

const EPSILON = 0.01;
// Keeps a measured line from wrapping on sub-pixel font rounding.
const WIDTH_PAD = 2;

/** Width of the character range [from, to) taking per-run bold/italic styles into account. */
export function rangeWidth(
  text: string,
  marks: unknown,
  from: number,
  to: number,
  fontSize: number,
  measure: TextMeasure,
  fontFamily?: FontFamilyId,
): number {
  if (to <= from) return 0;
  const runs = parseRuns(text, Array.isArray(marks) ? marks : []);
  let width = 0;
  let cursor = 0;
  for (const run of runs) {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;
    const start = Math.max(from, runStart);
    const end = Math.min(to, runEnd);
    if (end <= start) continue;
    width += measure(text.slice(start, end), {
      fontSize,
      bold: run.bold,
      italic: run.italic,
      ...(fontFamily === undefined ? {} : { fontFamily }),
    });
  }
  return width;
}

/** Width of the widest of the text's explicit lines (no word wrapping). */
export function longestLineWidth(
  text: string,
  marks: unknown,
  fontSize: number,
  measure: TextMeasure,
  fontFamily?: FontFamilyId,
): number {
  let width = 0;
  let offset = 0;
  for (const line of text.split("\n")) {
    const start = offset;
    offset += line.length + 1;
    width = Math.max(width, rangeWidth(text, marks, start, start + line.length, fontSize, measure, fontFamily));
  }
  return width;
}

export function countWrappedLines(
  text: string,
  marks: unknown,
  maxWidth: number,
  fontSize: number,
  measure: TextMeasure,
  fontFamily?: FontFamilyId,
): number {
  if (text.length === 0) return 1;
  const wordBreaks = /[^\s\u2014\u2013-]+|\s+/g;
  let lines = 0;
  let offset = 0;
  for (const paragraph of text.split("\n")) {
    const paragraphStart = offset;
    offset += paragraph.length + 1;
    if (paragraph.length === 0) {
      lines += 1;
      continue;
    }
    let lineStart = paragraphStart;
    let count = 1;
    let match: RegExpExecArray | null;
    wordBreaks.lastIndex = 0;
    while ((match = wordBreaks.exec(paragraph)) !== null) {
      const tokenStart = paragraphStart + match.index;
      const tokenEnd = tokenStart + match[0].length;
      if (match[0].trim().length === 0) continue;
      const width = rangeWidth(text, marks, lineStart, tokenEnd, fontSize, measure, fontFamily);
      if (width <= maxWidth + EPSILON || lineStart === tokenStart) {
        if (lineStart === tokenStart && width > maxWidth + EPSILON) {
          // A single token wider than the box breaks anywhere (CSS break-words).
          const tokenWidth = rangeWidth(text, marks, tokenStart, tokenEnd, fontSize, measure, fontFamily);
          count += Math.max(0, Math.ceil(tokenWidth / maxWidth) - 1);
        }
        continue;
      }
      lineStart = tokenStart;
      count += 1;
      const tokenWidth = rangeWidth(text, marks, tokenStart, tokenEnd, fontSize, measure, fontFamily);
      if (tokenWidth > maxWidth + EPSILON) count += Math.ceil(tokenWidth / maxWidth) - 1;
    }
    lines += count;
  }
  return lines;
}

export interface AutoTextInput {
  text: string;
  marks?: unknown;
  fontSize: number;
  lineHeight?: number;
  fontFamily?: FontFamilyId;
  /** Explicit `false` marks a fixed-width (wrapping) box: only its height grows. */
  nowrap?: boolean;
  w: number;
  h: number;
}

export interface TextBoxSize {
  w: number;
  h: number;
}

/**
 * Exact box a text element needs for its current text: wide enough for the longest explicit line
 * and exactly as tall as the lines it renders to. Text changes refit it both ways (grow and
 * shrink) so no stale slack is left behind. Fixed-width (`nowrap: false`) boxes keep their width
 * and only refit their height; `w`/`h` are ignored for the auto dimension.
 */
export function fitTextBox(input: AutoTextInput, measure: TextMeasure, min: TextBoxSize): TextBoxSize {
  const fontSize = Number.isFinite(input.fontSize) && input.fontSize > 0 ? input.fontSize : 24;
  const lineHeight = input.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT;
  const fixedWidth = input.nowrap === false;
  const naturalWidth = Math.ceil(longestLineWidth(input.text, input.marks, fontSize, measure, input.fontFamily));
  const w = fixedWidth ? Math.max(input.w, min.w) : Math.max(min.w, naturalWidth + WIDTH_PAD);
  // Auto-width boxes never wrap (CSS white-space: pre), so only explicit breaks count;
  // fixed-width boxes wrap at `w` and need every wrapped row included.
  const lines = fixedWidth
    ? countWrappedLines(input.text, input.marks, w, fontSize, measure, input.fontFamily)
    : Math.max(1, input.text.split("\n").length);
  const h = Math.max(min.h, Math.ceil(lines * fontSize * lineHeight));
  return { w, h };
}

