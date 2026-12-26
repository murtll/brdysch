import { cssColor } from "@shared/color";
import { fontFamilyStack } from "@shared/fonts";
import { STICKY_COLORS } from "@shared/constants";
import type { StickyElement } from "@shared/types";
import { RichText } from "./TextView";

export function StickyView({ element, hideText }: { element: StickyElement; hideText?: boolean }) {
  return (
    <div
      className="h-full w-full overflow-hidden rounded-[4px] shadow-md"
      style={{
        backgroundColor: element.data.fill
          ? cssColor(element.data.fill, STICKY_COLORS[element.data.color])
          : STICKY_COLORS[element.data.color],
        padding: 12,
        fontSize: element.data.fontSize ?? 16,
        lineHeight: element.data.lineHeight ?? 1.375,
        textAlign: element.data.align ?? "left",
        fontFamily: fontFamilyStack(element.data.fontFamily),
      }}
    >
      {hideText ? null : (
        <div
          data-align={element.data.align ?? "left"}
          className="rt-content h-full w-full whitespace-pre-wrap break-words text-gray-900 [overflow-wrap:anywhere]"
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
