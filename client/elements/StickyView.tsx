import { clsx } from "clsx";
import { cssColor } from "@shared/color";
import { fontFamilyStack } from "@shared/fonts";
import { STICKY_COLORS } from "@shared/constants";
import type { StickyElement, TextVerticalAlign } from "@shared/types";
import { RichText } from "./TextView";

const VERTICAL_ALIGN_CLASS: Record<TextVerticalAlign, string> = {
  top: "justify-start",
  middle: "justify-center",
  bottom: "justify-end",
};

export function StickyView({ element, hideText }: { element: StickyElement; hideText?: boolean }) {
  const align = element.data.align ?? "center";
  const vAlign = element.data.vAlign ?? "middle";

  return (
    <div
      className={clsx(
        "flex h-full w-full flex-col overflow-hidden rounded-[4px] shadow-md",
        VERTICAL_ALIGN_CLASS[vAlign],
      )}
      style={{
        backgroundColor: element.data.fill
          ? cssColor(element.data.fill, STICKY_COLORS[element.data.color])
          : STICKY_COLORS[element.data.color],
        padding: 12,
        fontSize: element.data.fontSize ?? 16,
        lineHeight: element.data.lineHeight ?? 1.375,
        textAlign: align,
        fontFamily: fontFamilyStack(element.data.fontFamily),
      }}
    >
      {hideText ? null : (
        <div
          data-align={align}
          className="rt-content max-h-full w-full whitespace-pre-wrap break-words text-gray-900 [overflow-wrap:anywhere]"
        >
          <RichText
            text={element.data.text}
            marks={element.data.marks}
            lists={element.data.lists}
            color={element.data.textColor ?? "#111827"}
          />
        </div>
      )}
    </div>
  );
}
