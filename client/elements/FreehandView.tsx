import { strokeDashArray } from "@shared/stroke";
import { useViewportStore } from "@/store/viewportStore";
import type { FreehandElement } from "@shared/types";

export function FreehandView({ element }: { element: FreehandElement }) {
  const { points, stroke, strokeWidth, strokeDash } = element.data;
  const pairs: string[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = Math.round((points[i] ?? 0) * 100) / 100;
    const y = Math.round((points[i + 1] ?? 0) * 100) / 100;
    pairs.push(`${x},${y}`);
  }
  // Only the drawn line (plus a ~14 px screen-space band) is clickable, not the bounding box.
  const k = useViewportStore((s) => s.k);
  const hitWidth = strokeWidth + 14 / Math.max(0.1, k);
  const joined = pairs.join(" ");

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${Math.max(1, element.w)} ${Math.max(1, element.h)}`}
      style={{ display: "block", overflow: "visible", pointerEvents: "none" }}
    >
      <polyline
        points={joined}
        fill="none"
        stroke="transparent"
        strokeWidth={hitWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        pointerEvents="stroke"
      />
      <polyline
        points={joined}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap={strokeDash === "dotted" ? "round" : "butt"}
        strokeLinejoin="round"
        strokeDasharray={strokeDashArray(strokeDash, strokeWidth)}
        pointerEvents="visibleStroke"
      />
    </svg>
  );
}
