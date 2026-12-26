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
