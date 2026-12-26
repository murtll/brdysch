// Pixel measurement helpers shared by the import text fitter and the auto-sizing text element.
// Pure: callers supply a measurement function (canvas measureText in the browser, a stub in tests).

import type { FontFamilyId } from "./fonts";
import { normalizeLists, parseRuns, type TextListItem } from "./richtext";

export const DEFAULT_TEXT_LINE_HEIGHT = 1.35;
const LIST_INDENT_EM = 1.5;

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
export const WIDTH_PAD = 2;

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
function listLineSet(text: string, lists: unknown): Set<number> {
  return new Set(normalizeLists(text, lists).map((item) => item.line));
}

export function longestLineWidth(
  text: string,
  marks: unknown,
  fontSize: number,
  measure: TextMeasure,
  fontFamily?: FontFamilyId,
  lists?: unknown,
): number {
  const listLines = listLineSet(text, lists);
  const indent = Math.ceil(fontSize * LIST_INDENT_EM);
  let width = 0;
  let offset = 0;
  const lines = text.split("\n");
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? "";
    const start = offset;
    offset += line.length + 1;
    const lineWidth =
      rangeWidth(text, marks, start, start + line.length, fontSize, measure, fontFamily) +
      (listLines.has(lineIndex) ? indent : 0);
    width = Math.max(width, lineWidth);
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
  lists?: unknown,
): number {
  if (text.length === 0) return 1;
  const listLines = listLineSet(text, lists);
  const indent = Math.ceil(fontSize * LIST_INDENT_EM);
  const wordBreaks = /[^\s\u2014\u2013-]+|\s+/g;
  let lines = 0;
  let offset = 0;
  const paragraphs = text.split("\n");
  for (let lineIndex = 0; lineIndex < paragraphs.length; lineIndex += 1) {
    const paragraph = paragraphs[lineIndex] ?? "";
    const paragraphStart = offset;
    offset += paragraph.length + 1;
    if (paragraph.length === 0) {
      lines += 1;
      continue;
    }
    const lineMaxWidth = listLines.has(lineIndex) ? Math.max(fontSize, maxWidth - indent) : maxWidth;
    let lineStart = paragraphStart;
    let count = 1;
    let match: RegExpExecArray | null;
    wordBreaks.lastIndex = 0;
    while ((match = wordBreaks.exec(paragraph)) !== null) {
      const tokenStart = paragraphStart + match.index;
      const tokenEnd = tokenStart + match[0].length;
      if (match[0].trim().length === 0) continue;
      const width = rangeWidth(text, marks, lineStart, tokenEnd, fontSize, measure, fontFamily);
      if (width <= lineMaxWidth + EPSILON || lineStart === tokenStart) {
        if (lineStart === tokenStart && width > lineMaxWidth + EPSILON) {
          // A single token wider than the box breaks anywhere (CSS break-words).
          const tokenWidth = rangeWidth(text, marks, tokenStart, tokenEnd, fontSize, measure, fontFamily);
          count += Math.max(0, Math.ceil(tokenWidth / lineMaxWidth) - 1);
        }
        continue;
      }
      lineStart = tokenStart;
      count += 1;
      const tokenWidth = rangeWidth(text, marks, tokenStart, tokenEnd, fontSize, measure, fontFamily);
      if (tokenWidth > lineMaxWidth + EPSILON) count += Math.ceil(tokenWidth / lineMaxWidth) - 1;
    }
    lines += count;
  }
  return lines;
}

export interface AutoTextInput {
  text: string;
  marks?: unknown;
  lists?: readonly TextListItem[];
  fontSize: number;
  lineHeight?: number;
  fontFamily?: FontFamilyId;
  /** `false` keeps a fixed width and wraps; absent/true auto-fits the width to the longest line. */
  nowrap?: boolean;
  w: number;
  h: number;
}

export interface TextBoxSize {
  w: number;
  h: number;
}

/**
 * Exact box a text element needs for its current text: auto-width boxes fit the longest
 * explicit line and never wrap; fixed-width (`nowrap: false`) boxes keep their width, wrap at it
 * and only refit their height. Height always fits the rendered line count exactly (grow and shrink).
 */
export function fitTextBox(input: AutoTextInput, measure: TextMeasure, min: TextBoxSize): TextBoxSize {
  const fontSize = Number.isFinite(input.fontSize) && input.fontSize > 0 ? input.fontSize : 24;
  const lineHeight = input.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT;
  const autoWidth = input.nowrap !== false;
  const naturalWidth = Math.ceil(
    longestLineWidth(input.text, input.marks, fontSize, measure, input.fontFamily, input.lists),
  );
  const minW = autoWidth && input.text.length === 0 ? Math.max(min.w, 40) : min.w;
  const w = autoWidth ? Math.max(minW, naturalWidth + WIDTH_PAD) : Math.max(input.w, min.w);
  const lines = autoWidth
    ? Math.max(1, input.text.split("\n").length)
    : countWrappedLines(input.text, input.marks, w, fontSize, measure, input.fontFamily, input.lists);
  const h = Math.max(min.h, Math.ceil(lines * fontSize * lineHeight));
  return { w, h };
}


export function shapeTextBox(
  shape: "rect" | "ellipse" | "triangle" | "diamond",
  w: number,
  h: number,
  strokeWidth: number,
): { padTop: number; padRight: number; padBottom: number; padLeft: number } {
  const strokePad = Math.ceil(Math.max(0, strokeWidth));
  const minDim = Math.min(w, h);
  switch (shape) {
    case "ellipse": {
      const padX = Math.max(12, Math.round(w * 0.14));
      const padY = Math.max(10, Math.round(minDim * 0.14));
      return { padTop: padY, padRight: padX, padBottom: padY, padLeft: padX };
    }
    case "diamond": {
      const padX = Math.max(18, Math.round(w * 0.22));
      const padY = Math.max(14, Math.round(minDim * 0.2));
      return { padTop: padY, padRight: padX, padBottom: padY, padLeft: padX };
    }
    case "triangle": {
      const padX = Math.max(16, Math.round(w * 0.2));
      const padTop = Math.max(20, Math.round(minDim * 0.28));
      const padBottom = Math.max(10, strokePad + 8);
      return { padTop, padRight: padX, padBottom, padLeft: padX };
    }
    default: {
      const pad = Math.max(10, strokePad + 8);
      return { padTop: pad, padRight: pad, padBottom: pad, padLeft: pad };
    }
  }
}

export function shapeMinTextHeight(
  input: {
    shape: "rect" | "ellipse" | "triangle" | "diamond";
    w: number;
    h: number;
    strokeWidth: number;
    text: string;
    marks?: unknown;
    lists?: readonly TextListItem[];
    fontSize?: number;
    lineHeight?: number;
    fontFamily?: FontFamilyId;
  },
  measure: TextMeasure,
): number {
  if (input.text.length === 0) return 0;
  const fontSize = input.fontSize && Number.isFinite(input.fontSize) && input.fontSize > 0 ? input.fontSize : 16;
  const lineHeight = input.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT;
  const box = shapeTextBox(input.shape, input.w, input.h, input.strokeWidth);
  const innerW = Math.max(20, input.w - box.padLeft - box.padRight);
  const lines = countWrappedLines(
    input.text,
    input.marks,
    innerW,
    fontSize,
    measure,
    input.fontFamily,
    input.lists,
  );
  return Math.ceil(lines * fontSize * lineHeight) + box.padTop + box.padBottom;
}
