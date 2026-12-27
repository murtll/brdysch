import type { Vec2 } from "@shared/canvas";
import { defaultTextFontSizeForZoom } from "@shared/elements";
import { clipboardRichText } from "@shared/richtext";
import type { TextMeasure } from "@shared/textMeasure";
import { canvasTextMeasure, fitPastedTextBox, maxPastedTextWidth } from "./textSize";

export interface PreparedPastedText {
  origin: Vec2;
  size: { w: number; h: number };
  data: Record<string, unknown>;
}

/**
 * Prepares a new text element from clipboard HTML/plain text: uses default text font settings
 * (zoom-scaled fontSize, default fontFamily), preserves rich marks/lists, and caps width at 30%
 * of the viewport width.
 */
export function preparePastedTextElement(input: {
  html: string;
  plainText: string;
  world: Vec2;
  viewportWidthPx: number;
  zoom: number;
  measure?: TextMeasure;
}): PreparedPastedText | null {
  const rich = clipboardRichText(input.html, input.plainText);
  if (rich.text.trim().length === 0) return null;

  const fontSize = defaultTextFontSizeForZoom(input.zoom);
  const maxWidth = maxPastedTextWidth(input.viewportWidthPx, input.zoom);
  const measure = input.measure ?? canvasTextMeasure();
  const box = fitPastedTextBox(
    {
      text: rich.text,
      marks: rich.marks,
      ...(rich.lists ? { lists: rich.lists } : {}),
      fontSize,
    },
    maxWidth,
    measure,
  );

  return {
    origin: { x: input.world.x - box.w / 2, y: input.world.y - box.h / 2 },
    size: { w: box.w, h: box.h },
    data: {
      text: rich.text,
      fontSize,
      marks: rich.marks,
      ...(rich.lists && rich.lists.length > 0 ? { lists: rich.lists } : {}),
      ...(box.nowrap ? {} : { nowrap: false }),
    },
  };
}
