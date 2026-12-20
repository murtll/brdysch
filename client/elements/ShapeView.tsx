import { strokeDashArray } from "@shared/stroke";
import type { ShapeElement } from "@shared/types";

export function ShapeView({ element }: { element: ShapeElement }) {
  const { shape, fill, stroke, strokeWidth, strokeDash } = element.data;
  const w = Math.max(1, element.w);
  const h = Math.max(1, element.h);
  const inset = Math.min(strokeWidth / 2, Math.min(w, h) / 2);
  const innerW = Math.max(0, w - inset * 2);
  const innerH = Math.max(0, h - inset * 2);
  const paint = {
    fill,
    stroke: strokeWidth > 0 ? stroke : "none",
    strokeWidth,
    strokeLinejoin: "round" as const,
    strokeDasharray: strokeDashArray(strokeDash, strokeWidth),
  };

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${w} ${h}`}
      style={{ display: "block", overflow: "visible" }}
    >
      {shape === "rect" ? (
        <rect x={inset} y={inset} width={innerW} height={innerH} {...paint} />
      ) : null}
      {shape === "ellipse" ? (
        <ellipse cx={w / 2} cy={h / 2} rx={innerW / 2} ry={innerH / 2} {...paint} />
      ) : null}
      {shape === "triangle" ? (
        <polygon points={`${w / 2},${inset} ${w - inset},${h - inset} ${inset},${h - inset}`} {...paint} />
      ) : null}
      {shape === "diamond" ? (
        <polygon
          points={`${w / 2},${inset} ${w - inset},${h / 2} ${w / 2},${h - inset} ${inset},${h / 2}`}
          {...paint}
        />
      ) : null}
    </svg>
  );
}
