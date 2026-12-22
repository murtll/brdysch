// Browser text measurement and auto-growth for text elements: the box widens to its longest
// explicit line and grows tall enough for every line. Growing only — a manual resize is kept.

import { MIN_SIZE } from "@shared/elements";
import { fontFamilyStack } from "@shared/fonts";
import { growTextBox, type TextMeasure } from "@shared/textMeasure";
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

/** Adds the `w`/`h` a text element needs after `patch`; non-text or non-text patches pass through. */
export function withAutoTextSize(
  element: Element,
  patch: ElementPatch,
  measure: TextMeasure | undefined = canvasTextMeasure(),
): ElementPatch {
  if (element.kind !== "text" || measure === undefined || !touchesText(patch)) return patch;
  const data = { ...(element.data as TextElement["data"]), ...(patch.data as Record<string, unknown>) };
  const size = growTextBox(
    {
      text: typeof data.text === "string" ? data.text : "",
      marks: data.marks,
      fontSize: data.fontSize,
      lineHeight: data.lineHeight,
      fontFamily: data.fontFamily,
      nowrap: data.nowrap,
      w: patch.w ?? element.w,
      h: patch.h ?? element.h,
    },
    measure,
    MIN_SIZE.text,
  );
  const next = { ...patch };
  if (size.w !== (patch.w ?? element.w)) next.w = size.w;
  if (size.h !== (patch.h ?? element.h)) next.h = size.h;
  return next;
}
