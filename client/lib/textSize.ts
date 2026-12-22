// Browser text measurement and auto-fit for text elements: height always tracks the rendered line
// count; width tracks the longest line while the element is auto-width (nowrap absent/true).
// A manual width sets `nowrap: false`, pinning the width and letting text wrap inside it.

import { MIN_SIZE } from "@shared/elements";
import { fontFamilyStack } from "@shared/fonts";
import { fitTextBox, type TextMeasure } from "@shared/textMeasure";
import type { Element, ElementPatch, TextElement } from "@shared/types";

const TEXT_FIELDS = ["text", "marks", "fontSize", "lineHeight", "fontFamily", "nowrap"] as const;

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

function touchesText(patch: ElementPatch): boolean {
  if (patch.data === undefined) return false;
  const data = patch.data as Record<string, unknown>;
  return TEXT_FIELDS.some((key) => key in data);
}

function widthSetByHand(element: Element, patch: ElementPatch): boolean {
  return patch.w !== undefined && Math.abs(patch.w - element.w) > 0.001;
}

/**
 * Adds the `w`/`h` a text element needs after `patch`. Height always refits; width refits only
 * while the box is auto-width. A manual width change pins the width (`nowrap: false`) so the
 * text wraps inside it instead of stretching the box again.
 */
export function withAutoTextSize(
  element: Element,
  patch: ElementPatch,
  measure: TextMeasure | undefined = canvasTextMeasure(),
): ElementPatch {
  if (element.kind !== "text" || measure === undefined) return patch;
  const manualWidth = widthSetByHand(element, patch);
  if (!touchesText(patch) && !manualWidth) return patch;
  const data = { ...(element.data as TextElement["data"]), ...(patch.data as Record<string, unknown>) };
  const nowrap = manualWidth ? false : data.nowrap !== false;
  const size = fitTextBox(
    {
      text: typeof data.text === "string" ? data.text : "",
      marks: data.marks,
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
