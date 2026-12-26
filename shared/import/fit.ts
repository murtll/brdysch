// UniDraw measured text boxes with its own (narrower) font. When rendered with our wider system
// font, single-line text overflows its box and wrapped text needs more lines than the box holds.
// Re-fit imported text to the box it was placed in: shrink the font just enough to fit the
// original width (nowrap) or both width and height (wrapped), and trim excess slack to match our
// auto-height text box model.
// The caller supplies a measurement function (canvas measureText in the browser, a stub in tests).

import { MIN_SIZE } from "../elements";
import { isFontFamilyId, type FontFamilyId } from "../fonts";
import {
  DEFAULT_TEXT_LINE_HEIGHT,
  WIDTH_PAD,
  countWrappedLines,
  rangeWidth,
  type TextMeasure,
  type TextMeasureStyle,
} from "../textMeasure";
import { round2, type ImportedElement } from "./types";

export type { TextMeasure, TextMeasureStyle };
export { countWrappedLines, rangeWidth };

const MIN_FONT_SIZE = 4;
const EPSILON = 0.01;

interface TextData {
  text: string;
  fontSize: number;
  align: "left" | "center" | "right";
  marks?: unknown;
  lists?: unknown;
  nowrap: boolean;
  lineHeight: number;
  fontFamily?: FontFamilyId;
}

function textData(element: ImportedElement): TextData | null {
  if (element.kind !== "text") return null;
  const data = element.data as Record<string, unknown>;
  const text = typeof data["text"] === "string" ? data["text"] : "";
  if (text.length === 0) return null;
  const fontSize = typeof data["fontSize"] === "number" && data["fontSize"] > 0 ? data["fontSize"] : 16;
  const lineHeight =
    typeof data["lineHeight"] === "number" && data["lineHeight"] >= 1 ? data["lineHeight"] : DEFAULT_TEXT_LINE_HEIGHT;
  const fontFamily = isFontFamilyId(data["fontFamily"]) ? data["fontFamily"] : undefined;
  const align = data["align"] === "center" || data["align"] === "right" ? data["align"] : "left";
  return {
    text,
    fontSize,
    align,
    marks: data["marks"],
    lists: data["lists"],
    nowrap: data["nowrap"] !== false,
    lineHeight,
    fontFamily,
  };
}

function fits(
  data: TextData,
  box: { w: number; h: number },
  fontSize: number,
  measure: TextMeasure,
): boolean {
  if (data.nowrap) return singleLineWidth(data, fontSize, measure) <= box.w + EPSILON;
  const lines = countWrappedLines(data.text, data.marks, box.w, fontSize, measure, data.fontFamily, data.lists);
  return lines * fontSize * data.lineHeight <= box.h + EPSILON;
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
 * Re-fits imported text elements to the boxes they were placed in:
 * shrinks overflowing fonts, trims excess vertical slack to the rendered line count, and trims
 * excess horizontal slack on auto-width (`nowrap`) boxes while keeping aligned text in place.
 */
export function fitImportedTextElements(elements: ImportedElement[], measure: TextMeasure): ImportedElement[] {
  return elements.map((element) => {
    const data = textData(element);
    if (!data) return element;
    const box = { w: Math.max(1, element.w), h: Math.max(1, element.h) };
    let fontSize = data.fontSize;
    if (!fits(data, box, data.fontSize, measure)) {
      if (!fits(data, box, MIN_FONT_SIZE, measure)) {
        fontSize = MIN_FONT_SIZE;
      } else {
        const fittedSize = largestFittingSize(data, box, measure);
        if (fittedSize < data.fontSize) fontSize = fittedSize;
      }
    }

    let nextX = element.x;
    let nextW = element.w;
    let lines: number;
    if (data.nowrap) {
      const naturalW = Math.ceil(singleLineWidth(data, fontSize, measure));
      if (naturalW > box.w + EPSILON) {
        nextW = round2(Math.max(MIN_SIZE.text.w, naturalW + WIDTH_PAD));
      } else {
        const minW = Math.min(box.w, MIN_SIZE.text.w);
        nextW = round2(Math.max(minW, Math.min(box.w, naturalW + WIDTH_PAD)));
      }
      if (nextW !== element.w) {
        const dx = data.align === "center" ? (element.w - nextW) / 2 : data.align === "right" ? element.w - nextW : 0;
        if (dx !== 0) nextX = round2(element.x + dx);
      }
      lines = Math.max(1, data.text.split("\n").length);
    } else {
      lines = countWrappedLines(
        data.text,
        data.marks,
        Math.max(1, nextW),
        fontSize,
        measure,
        data.fontFamily,
        data.lists,
      );
    }

    const nextH = Math.max(MIN_SIZE.text.h, Math.ceil(lines * fontSize * data.lineHeight));
    if (fontSize === data.fontSize && nextX === element.x && nextW === element.w && nextH === element.h) {
      return element;
    }
    return {
      ...element,
      x: nextX,
      w: nextW,
      h: nextH,
      data: fontSize === data.fontSize ? element.data : { ...element.data, fontSize },
    };
  });
}
