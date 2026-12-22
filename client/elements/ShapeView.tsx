import { strokePaintStyle } from "@shared/stroke";
import type { ShapeElement } from "@shared/types";

export function ShapeView({ element }: { element: ShapeElement }) {
  const { shape, strokeWidth, strokeDash, radius } = element.data;
  // Absent flags mean enabled, so elements stored before the toggles keep their look.
  const fill = element.data.fillEnabled === false ? "none" : element.data.fill;
  const hasStroke = element.data.strokeEnabled !== false && strokeWidth > 0;
  const stroke = element.data.stroke;
  const w = Math.max(1, element.w);
  const h = Math.max(1, element.h);
  const inset = Math.min(strokeWidth / 2, Math.min(w, h) / 2);
  const innerW = Math.max(0, w - inset * 2);
  const innerH = Math.max(0, h - inset * 2);
  const paint = {
    fill,
    stroke: hasStroke ? stroke : "none",
    strokeWidth: hasStroke ? strokeWidth : 0,
    strokeLinejoin: "round" as const,
    ...strokePaintStyle(strokeDash, strokeWidth),
  };

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      style={{ display: "block", overflow: "visible" }}
    >
      {shape === "rect" ? (
        <rect
          x={inset}
          y={inset}
          width={innerW}
          height={innerH}
          rx={radius && radius > 0 ? Math.min(radius, innerW / 2, innerH / 2) : undefined}
          {...paint}
        />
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
