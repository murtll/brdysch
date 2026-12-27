// Browser text measurement and auto-fit for text elements and shape text containers:
// for text, height always tracks line count and width tracks longest line while auto-width;
// for shapes with text, text wraps inside the shape's bounds and expands height when needed.

import { MIN_SIZE } from "@shared/elements";
import { fontFamilyStack, type FontFamilyId } from "@shared/fonts";
import type { RichTextValue, TextListItem } from "@shared/richtext";
import { DEFAULT_TEXT_LINE_HEIGHT, fitTextBox, shapeMinTextHeight, type TextMeasure } from "@shared/textMeasure";
import type { Element, ElementPatch, ShapeElement, TextElement } from "@shared/types";

const TEXT_FIELDS = ["text", "marks", "lists", "fontSize", "lineHeight", "fontFamily", "nowrap"] as const;
const SHAPE_TEXT_FIELDS = [
  "text",
  "marks",
  "lists",
  "fontSize",
  "lineHeight",
  "fontFamily",
  "shape",
  "strokeWidth",
] as const;

let cachedContext: CanvasRenderingContext2D | null | undefined;

/** Measures text with a canvas using the same font stack the board renders with. */
export function canvasTextMeasure(): TextMeasure | undefined {
  if (typeof document === "undefined") return undefined;
  if (cachedContext === undefined) {
    cachedContext = document.createElement("canvas").getContext("2d");
  }
  const context = cachedContext;
  if (!context) return undefined;
  return (text, { fontSize, bold, italic, fontFamily }) => {
    context.font = `${italic ? "italic " : ""}${bold ? "700 " : ""}${fontSize}px ${fontFamilyStack(fontFamily)}`;
    return context.measureText(text).width;
  };
}

function touchesFields(patch: ElementPatch, fields: readonly string[]): boolean {
  if (patch.data === undefined) return false;
  const data = patch.data as Record<string, unknown>;
  return fields.some((key) => key in data);
}

function widthSetByHand(element: Element, patch: ElementPatch): boolean {
  return patch.w !== undefined && Math.abs(patch.w - element.w) > 0.001;
}

/**
 * Adds the `w`/`h` a text element needs after `patch`, or expands a shape's height when its
 * wrapped text exceeds the current bounds.
 */
export function withAutoTextSize(
  element: Element,
  patch: ElementPatch,
  measure: TextMeasure | undefined = canvasTextMeasure(),
): ElementPatch {
  if (measure === undefined) return patch;

  if (element.kind === "shape") {
    const manualWidth = widthSetByHand(element, patch);
    if (!touchesFields(patch, SHAPE_TEXT_FIELDS) && !manualWidth && patch.h === undefined) return patch;
    const data = { ...(element.data as ShapeElement["data"]), ...(patch.data as Record<string, unknown>) };
    const text = typeof data.text === "string" ? data.text : "";
    if (text.length === 0) return patch;
    const w = patch.w ?? element.w;
    const h = patch.h ?? element.h;
    const neededH = shapeMinTextHeight(
      {
        shape: data.shape,
        w,
        h,
        strokeWidth: data.strokeWidth,
        text,
        marks: data.marks,
        lists: data.lists,
        fontSize: data.fontSize,
        lineHeight: data.lineHeight,
        fontFamily: data.fontFamily,
      },
      measure,
    );
    if (neededH > h) return { ...patch, h: neededH };
    return patch;
  }

  if (element.kind !== "text") return patch;
  const manualWidth = widthSetByHand(element, patch);
  if (!touchesFields(patch, TEXT_FIELDS) && !manualWidth) return patch;
  const data = { ...(element.data as TextElement["data"]), ...(patch.data as Record<string, unknown>) };
  const nowrap = manualWidth ? false : data.nowrap !== false;
  const size = fitTextBox(
    {
      text: typeof data.text === "string" ? data.text : "",
      marks: data.marks,
      lists: data.lists,
      fontSize: data.fontSize,
      lineHeight: data.lineHeight,
      fontFamily: data.fontFamily,
      nowrap,
      w: patch.w ?? element.w,
      h: patch.h ?? element.h,
    },
    measure,
    MIN_SIZE.text,
  );
  const next = { ...patch };
  if (manualWidth || size.w !== (patch.w ?? element.w)) next.w = size.w;
  if (size.h !== (patch.h ?? element.h)) next.h = size.h;
  if (manualWidth) next.data = { ...(next.data ?? {}), nowrap: false };
  return next;
}

const MAX_TEXT_FONT_SIZE = 400;

export interface VerticalTextScaleResult {
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
}

/**
 * Scales a text element's fontSize proportionally to vertical handle drag (`n` or `s`) while
 * keeping the opposite edge anchored and auto-fitting the box to the resulting fontSize.
 */
export function scaleTextFromVerticalResize(
  element: TextElement,
  handle: "n" | "s",
  dyWorld: number,
  measure: TextMeasure | undefined = canvasTextMeasure(),
): VerticalTextScaleResult {
  const startH = Math.max(1, element.h);
  const startFontSize =
    Number.isFinite(element.data.fontSize) && element.data.fontSize > 0 ? element.data.fontSize : 16;
  const rawTargetH = handle === "s" ? element.h + dyWorld : element.h - dyWorld;
  const ratio = Math.max(0, rawTargetH) / startH;
  const fontSize = Math.max(1, Math.min(MAX_TEXT_FONT_SIZE, Math.round(startFontSize * ratio)));

  const autoWidth = element.data.nowrap !== false;
  let w: number;
  let h: number;
  if (measure) {
    const size = fitTextBox(
      {
        text: element.data.text,
        marks: element.data.marks,
        lists: element.data.lists,
        fontSize,
        lineHeight: element.data.lineHeight,
        fontFamily: element.data.fontFamily,
        nowrap: autoWidth,
        w: element.w,
        h: element.h,
      },
      measure,
      MIN_SIZE.text,
    );
    w = size.w;
    h = size.h;
  } else {
    const scale = fontSize / startFontSize;
    w = autoWidth ? Math.max(MIN_SIZE.text.w, Math.round(element.w * scale)) : Math.max(MIN_SIZE.text.w, element.w);
    h = Math.max(MIN_SIZE.text.h, Math.ceil(element.h * scale));
  }

  let x = element.x;
  if (autoWidth) {
    if (element.data.align === "center") x = element.x + (element.w - w) / 2;
    else if (element.data.align === "right") x = element.x + (element.w - w);
  }
  const y = handle === "n" ? element.y + element.h - h : element.y;
  return { x, y, w, h, fontSize };
}

export const PASTE_TEXT_MAX_VIEWPORT_FRACTION = 0.3;
const FALLBACK_VIEWPORT_WIDTH = 1280;

/** Maximum world width for a pasted text box: 30% of the visible board viewport width. */
export function maxPastedTextWidth(viewportWidthPx: number, zoom: number): number {
  const k = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const screenW =
    Number.isFinite(viewportWidthPx) && viewportWidthPx > 0
      ? viewportWidthPx
      : FALLBACK_VIEWPORT_WIDTH;
  return Math.max(MIN_SIZE.text.w, Math.round((screenW * PASTE_TEXT_MAX_VIEWPORT_FRACTION) / k));
}

export interface PastedTextBoxResult {
  w: number;
  h: number;
  nowrap: boolean;
}

/**
 * Fits pasted text to its natural single-line width up to `maxWidth`; beyond that, caps width
 * at `maxWidth` and enables wrapping (`nowrap: false`).
 */
export function fitPastedTextBox(
  input: {
    text: string;
    marks?: unknown;
    lists?: readonly TextListItem[];
    fontSize: number;
    lineHeight?: number;
    fontFamily?: FontFamilyId;
  },
  maxWidth: number,
  measure: TextMeasure | undefined = canvasTextMeasure(),
): PastedTextBoxResult {
  const fontSize = Number.isFinite(input.fontSize) && input.fontSize > 0 ? input.fontSize : 16;
  const lineHeight = input.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT;
  const cap = Math.max(MIN_SIZE.text.w, maxWidth);
  if (!measure) {
    const lines = input.text.split("\n");
    const longestChars = lines.reduce((max, line) => Math.max(max, line.length), 0);
    const approxW = Math.max(MIN_SIZE.text.w, Math.ceil(longestChars * fontSize * 0.6) + 2);
    if (approxW <= cap) {
      return {
        w: approxW,
        h: Math.max(MIN_SIZE.text.h, Math.ceil(lines.length * fontSize * lineHeight)),
        nowrap: true,
      };
    }
    const charsPerLine = Math.max(1, Math.floor(cap / (fontSize * 0.6)));
    const wrappedLines = lines.reduce(
      (sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)),
      0,
    );
    return {
      w: cap,
      h: Math.max(MIN_SIZE.text.h, Math.ceil(wrappedLines * fontSize * lineHeight)),
      nowrap: false,
    };
  }

  const auto = fitTextBox(
    { ...input, fontSize, lineHeight, nowrap: true, w: 0, h: 0 },
    measure,
    MIN_SIZE.text,
  );
  if (auto.w <= cap) {
    return { w: auto.w, h: auto.h, nowrap: true };
  }
  const wrapped = fitTextBox(
    { ...input, fontSize, lineHeight, nowrap: false, w: cap, h: 0 },
    measure,
    MIN_SIZE.text,
  );
  return { w: wrapped.w, h: wrapped.h, nowrap: false };
}

/**
 * Builds the element patch after pasting into an existing text element: preserves auto-width
 * when the text still fits within `maxWidth`, otherwise pins width to `maxWidth` with wrapping.
 */
export function buildPastedTextPatch(
  element: TextElement,
  value: RichTextValue,
  maxWidth: number,
  measure: TextMeasure | undefined = canvasTextMeasure(),
): ElementPatch {
  const data: Record<string, unknown> = {
    text: value.text,
    marks: value.marks,
    lists: value.lists ?? [],
  };
  if (element.data.nowrap !== false) {
    const box = fitPastedTextBox(
      {
        text: value.text,
        marks: value.marks,
        lists: value.lists,
        fontSize: element.data.fontSize,
        lineHeight: element.data.lineHeight,
        fontFamily: element.data.fontFamily,
      },
      maxWidth,
      measure,
    );
    if (!box.nowrap) {
      return {
        w: box.w,
        h: box.h,
        data: { ...data, nowrap: false },
      };
    }
  }
  return { data };
}
