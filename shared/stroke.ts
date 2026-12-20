// Stroke dash patterns shared by shapes, arrows and freehand strokes. Pure, no DOM.

export type StrokeDash = "solid" | "dashed" | "dotted";
export const STROKE_DASHES: readonly StrokeDash[] = ["solid", "dashed", "dotted"];

export function isStrokeDash(value: unknown): value is StrokeDash {
  return value === "solid" || value === "dashed" || value === "dotted";
}

/**
 * SVG `stroke-dasharray` for a dash type, scaled by stroke width so patterns look the same at any
 * thickness. An absent/unknown type is solid (`undefined` leaves the attribute off).
 */
export function strokeDashArray(dash: StrokeDash | undefined, strokeWidth: number): string | undefined {
  const width = Math.max(0.5, Number.isFinite(strokeWidth) ? strokeWidth : 1);
  if (dash === "dashed") return `${width * 3} ${width * 2}`;
  // A near-zero dash with a round cap and a gap wider than the stroke renders as round dots.
  if (dash === "dotted") return `0 ${width * 2}`;
  return undefined;
}

/** Dotted strokes need round caps to render as dots; every other pattern keeps the given cap. */
export function strokeLineCap(dash: StrokeDash | undefined): "round" | "butt" {
  return dash === "dotted" ? "round" : "butt";
}

/** Dotted strokes follow the round-cap rule for every painted segment, whatever the element shape. */
export function strokePaintStyle(dash: StrokeDash | undefined, strokeWidth: number): { strokeDasharray?: string; strokeLinecap: "round" | "butt" } {
  const cap = strokeLineCap(dash);
  const dasharray = strokeDashArray(dash, strokeWidth);
  return {
    strokeLinecap: cap,
    ...(dasharray === undefined ? {} : { strokeDasharray: dasharray }),
  };
}
