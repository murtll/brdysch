// UniDraw measured text boxes with its own (narrower) font. When rendered with our wider system
// font, single-line text overflows its box and wrapped text needs more lines than the box holds.
// Re-fit imported text to the box it was placed in: shrink the font just enough to fit the
// original width (nowrap) or both width and height (wrapped), keeping the layout intact.
// The caller supplies a measurement function (canvas measureText in the browser, a stub in tests).

import { fontFamilyFromName, type FontFamilyId } from "../fonts";
import { parseRuns } from "../richtext";
import type { ImportedElement } from "./types";

export interface TextMeasureStyle {
  fontSize: number;
  bold: boolean;
  italic: boolean;
  fontFamily?: FontFamilyId;
}

/** Pixel width of `text` at the given style; mirrors CSS `measureText` for our text font stack. */
export type TextMeasure = (text: string, style: TextMeasureStyle) => number;

const MIN_FONT_SIZE = 4;
const EPSILON = 0.01;

interface TextData {
  text: string;
  fontSize: number;
  marks?: unknown;
  nowrap?: boolean;
  lineHeight?: number;
  fontFamily?: FontFamilyId;
}

function textData(element: ImportedElement): TextData | null {
  if (element.kind !== "text") return null;
  const data = element.data as Record<string, unknown>;
  const text = typeof data["text"] === "string" ? data["text"] : "";
  if (text.length === 0) return null;
  const fontSize = typeof data["fontSize"] === "number" && data["fontSize"] > 0 ? data["fontSize"] : 16;
  const lineHeight = typeof data["lineHeight"] === "number" && data["lineHeight"] >= 1 ? data["lineHeight"] : 1.35;
  const fontFamily = typeof data["fontFamily"] === "string" ? fontFamilyFromName(data["fontFamily"]) : undefined;
  return { text, fontSize, marks: data["marks"], nowrap: data["nowrap"] === true, lineHeight, fontFamily };
}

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

function fits(
  data: TextData,
  box: { w: number; h: number },
  fontSize: number,
  measure: TextMeasure,
): boolean {
  if (data.nowrap) return singleLineWidth(data, fontSize, measure) <= box.w + EPSILON;
  const lines = countWrappedLines(data.text, data.marks, box.w, fontSize, measure, data.fontFamily);
  return lines * fontSize * (data.lineHeight ?? 1.35) <= box.h + EPSILON;
}

function singleLineWidth(data: TextData, fontSize: number, measure: TextMeasure): number {
  let width = 0;
  let offset = 0;
  for (const line of data.text.split("\n")) {
    const start = offset;
    offset += line.length + 1;
    width = Math.max(width, rangeWidth(data.text, data.marks, start, start + line.length, fontSize, measure, data.fontFamily));
  }
  return width;
}

function largestFittingSize(
  data: TextData,
  box: { w: number; h: number },
  measure: TextMeasure,
): number {
  let low = MIN_FONT_SIZE;
  let high = data.fontSize;
  for (let i = 0; i < 16; i += 1) {
    const mid = (low + high) / 2;
    if (fits(data, box, mid, measure)) low = mid;
    else high = mid;
  }
  // Round down so the rounded size never spills past the box the unrounded one just fit.
  return Math.floor(low * 100) / 100;
}

/**
 * Re-fits imported text elements to the boxes they were placed in.
 * `overflow: "shrink"` keeps every box exactly where UniDraw put it; text that still cannot fit
 * at the minimum size grows its box downwards as a last resort.
 */
export function fitImportedTextElements(elements: ImportedElement[], measure: TextMeasure): ImportedElement[] {
  return elements.map((element) => {
    const data = textData(element);
    if (!data) return element;
    const box = { w: Math.max(1, element.w), h: Math.max(1, element.h) };
    if (fits(data, box, data.fontSize, measure)) return element;
    const lineHeight = data.lineHeight ?? 1.35;
    if (!fits(data, box, MIN_FONT_SIZE, measure)) {
      // Even the minimum size overflows: keep it and grow the box so nothing is clipped.
      const needed = data.nowrap
        ? MIN_FONT_SIZE * lineHeight
        : Math.ceil(countWrappedLines(data.text, data.marks, box.w, MIN_FONT_SIZE, measure, data.fontFamily) * MIN_FONT_SIZE * lineHeight + 2);
      return {
        ...element,
        h: Math.max(element.h, Math.ceil(needed)),
        data: { ...element.data, fontSize: MIN_FONT_SIZE },
      };
    }
    const fontSize = largestFittingSize(data, box, measure);
    if (fontSize >= data.fontSize) return element;
    return { ...element, data: { ...element.data, fontSize } };
  });
}
