import type { SVGProps } from "react";
import { clsx } from "clsx";
import { cssColor } from "@shared/color";
import { shapeCornerRadiusPx, shapeHasFill } from "@shared/elements";
import { fontFamilyStack } from "@shared/fonts";
import { strokePaintStyle } from "@shared/stroke";
import { shapeTextBox } from "@shared/textMeasure";
import type { ShapeElement, TextVerticalAlign } from "@shared/types";
import { useViewportStore } from "@/store/viewportStore";
import { RichText } from "./TextView";

interface ShapeDims {
  w: number;
  h: number;
  inset: number;
  innerW: number;
  innerH: number;
  rx: number | undefined;
}

function renderShapePrimitive(
  shape: ShapeElement["data"]["shape"],
  { w, h, inset, innerW, innerH, rx }: ShapeDims,
  props: SVGProps<SVGElement>,
) {
  switch (shape) {
    case "rect":
      return <rect x={inset} y={inset} width={innerW} height={innerH} rx={rx} {...(props as SVGProps<SVGRectElement>)} />;
    case "ellipse":
      return (
        <ellipse
          cx={w / 2}
          cy={h / 2}
          rx={innerW / 2}
          ry={innerH / 2}
          {...(props as SVGProps<SVGEllipseElement>)}
        />
      );
    case "triangle":
      return (
        <polygon
          points={`${w / 2},${inset} ${w - inset},${h - inset} ${inset},${h - inset}`}
          {...(props as SVGProps<SVGPolygonElement>)}
        />
      );
    case "diamond":
      return (
        <polygon
          points={`${w / 2},${inset} ${w - inset},${h / 2} ${w / 2},${h - inset} ${inset},${h / 2}`}
          {...(props as SVGProps<SVGPolygonElement>)}
        />
      );
  }
}

export function ShapeView({ element, hideText }: { element: ShapeElement; hideText?: boolean }) {
  const { shape, strokeWidth, strokeDash, text, marks, lists, fontSize, lineHeight, align, vAlign, fontFamily, textColor } =
    element.data;
  const k = useViewportStore((s) => s.k);
  // Absent flags mean enabled, so elements stored before the toggles keep their look.
  const hasFill = shapeHasFill(element.data);
  const fill = hasFill ? element.data.fill : "none";
  const hasStroke = element.data.strokeEnabled !== false && strokeWidth > 0;
  const stroke = element.data.stroke;
  const w = Math.max(1, element.w);
  const h = Math.max(1, element.h);
  const inset = Math.min(strokeWidth / 2, Math.min(w, h) / 2);
  const innerW = Math.max(0, w - inset * 2);
  const innerH = Math.max(0, h - inset * 2);
  const resolvedRx = shapeCornerRadiusPx(element.data, innerW, innerH);
  const rx = resolvedRx > 0 ? resolvedRx : undefined;
  const dims: ShapeDims = { w, h, inset, innerW, innerH, rx };
  const paint = {
    fill,
    stroke: hasStroke ? stroke : "none",
    strokeWidth: hasStroke ? strokeWidth : 0,
    strokeLinejoin: "round" as const,
    ...strokePaintStyle(strokeDash, strokeWidth),
  };
  // Unfilled shapes behave like outlines: only the contour (plus a ~7 px screen-space buffer on each side) catches clicks.
  const hitWidth = (hasStroke ? strokeWidth : 0) + 14 / Math.max(0.1, k);

  const hasText = !hideText && typeof text === "string" && text.length > 0;
  const box = hasText ? shapeTextBox(shape, w, h, strokeWidth) : null;
  const effectiveAlign = align ?? "center";
  const effectiveVAlign: TextVerticalAlign = vAlign ?? "middle";
  const verticalClass =
    effectiveVAlign === "top"
      ? "justify-start"
      : effectiveVAlign === "bottom"
        ? "justify-end"
        : "justify-center";

  return (
    <div className="relative h-full w-full">
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        style={{ display: "block", overflow: "visible", pointerEvents: hasFill ? undefined : "none" }}
      >
        {!hasFill
          ? renderShapePrimitive(shape, dims, {
              fill: "none",
              stroke: "transparent",
              strokeWidth: hitWidth,
              strokeLinejoin: "round",
              pointerEvents: "stroke",
            })
          : null}
        {renderShapePrimitive(shape, dims, hasFill ? paint : { ...paint, pointerEvents: "visibleStroke" })}
      </svg>
      {hasText && box ? (
        <div
          className={clsx("pointer-events-none absolute inset-0 flex flex-col overflow-hidden", verticalClass)}
          style={{
            padding: `${box.padTop}px ${box.padRight}px ${box.padBottom}px ${box.padLeft}px`,
          }}
        >
          <div
            data-align={effectiveAlign}
            className="rt-content max-h-full w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
            style={{
              fontSize: fontSize ?? 16,
              lineHeight: lineHeight ?? 1.35,
              fontFamily: fontFamilyStack(fontFamily),
              color: cssColor(textColor ?? "#111827", "#111827"),
              textAlign: effectiveAlign,
            }}
          >
            <RichText text={text} marks={marks} lists={lists} color={textColor ?? "#111827"} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
