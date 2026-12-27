// Browser text measurement and auto-fit for text elements and shape text containers:
// for text, height always tracks line count and width tracks longest line while auto-width;
// for shapes with text, text wraps inside the shape's bounds and expands height when needed.

import { MIN_SIZE } from "@shared/elements";
import { fontFamilyStack } from "@shared/fonts";
import { fitTextBox, shapeMinTextHeight, type TextMeasure } from "@shared/textMeasure";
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
