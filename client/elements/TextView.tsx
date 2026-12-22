import { cssColor } from "@shared/color";
import { fontFamilyStack } from "@shared/fonts";
import { parseRuns, readRichText } from "@shared/richtext";
import type { TextElement } from "@shared/types";

export function RichText({
  text,
  marks,
  color,
}: {
  text: string;
  marks?: unknown;
  color?: string;
}) {
  const rich = readRichText({ text, marks });
  return (
    <>
      {parseRuns(rich.text, rich.marks).map((run, index) => (
        <span
          key={index}
          style={{
            fontWeight: run.bold ? 700 : undefined,
            fontStyle: run.italic ? "italic" : undefined,
            textDecoration: [run.underline ? "underline" : "", run.strike ? "line-through" : ""]
              .filter((part) => part.length > 0)
              .join(" ") || undefined,
            color: run.color ?? (color ? cssColor(color, undefined) : undefined) ?? undefined,
          }}
        >
          {run.text}
        </span>
      ))}
    </>
  );
}

export function TextView({ element, hideText }: { element: TextElement; hideText?: boolean }) {
  const { text, marks, fontSize, align, color, nowrap, lineHeight, fontFamily } = element.data;
  return (
    <div
      className={
        nowrap === false
          ? "h-full w-full overflow-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
          : "h-full w-full overflow-visible whitespace-pre"
      }
      style={{
        fontSize,
        lineHeight: lineHeight ?? 1.35,
        fontFamily: fontFamilyStack(fontFamily),
        color: cssColor(color, "#111827"),
        textAlign: align,
        visibility: hideText ? "hidden" : "visible",
      }}
    >
      <RichText text={text} marks={marks} color={color} />
    </div>
  );
}
