import { cssColor } from "@shared/color";
import { fontFamilyStack } from "@shared/fonts";
import { groupRichTextBlocks, parseRuns, readRichText, type TextRun } from "@shared/richtext";
import type { TextElement } from "@shared/types";

function renderRuns(runs: readonly TextRun[], resolvedColor: string | undefined) {
  return runs.map((run, index) => (
    <span
      key={index}
      style={{
        fontWeight: run.bold ? 700 : undefined,
        fontStyle: run.italic ? "italic" : undefined,
        textDecoration:
          [run.underline ? "underline" : "", run.strike ? "line-through" : ""]
            .filter((part) => part.length > 0)
            .join(" ") || undefined,
        color: run.color ?? resolvedColor ?? undefined,
      }}
    >
      {run.text}
    </span>
  ));
}

export function RichText({
  text,
  marks,
  lists,
  color,
}: {
  text: string;
  marks?: unknown;
  lists?: unknown;
  color?: string;
}) {
  const rich = readRichText({ text, marks, lists });
  const resolvedColor = color ? cssColor(color, undefined) : undefined;
  if (!rich.lists || rich.lists.length === 0) {
    return <>{renderRuns(parseRuns(rich.text, rich.marks), resolvedColor)}</>;
  }
  const blocks = groupRichTextBlocks(rich);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.kind === "line") {
          return (
            <div key={index}>
              {block.line.runs.length > 0 ? renderRuns(block.line.runs, resolvedColor) : <br />}
            </div>
          );
        }
        const Tag = block.kind === "ordered" ? "ol" : "ul";
        return (
          <Tag key={index}>
            {block.lines.map((line) => (
              <li key={line.lineIndex}>
                {line.runs.length > 0 ? renderRuns(line.runs, resolvedColor) : <br />}
              </li>
            ))}
          </Tag>
        );
      })}
    </>
  );
}

export function TextView({ element, hideText }: { element: TextElement; hideText?: boolean }) {
  const { text, marks, lists, fontSize, align, color, nowrap, lineHeight, fontFamily } = element.data;
  return (
    <div
      data-align={align}
      className={
        nowrap === false
          ? "rt-content h-full w-full overflow-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
          : "rt-content h-full w-full overflow-visible whitespace-pre"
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
      <RichText text={text} marks={marks} lists={lists} color={color} />
    </div>
  );
}
