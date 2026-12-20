import { strokeDashArray } from "@shared/stroke";
import { useViewportStore } from "@/store/viewportStore";
import type { ArrowElement } from "@shared/types";

export function ArrowView({ element }: { element: ArrowElement }) {
  const { points, stroke, strokeWidth, arrowhead, strokeDash } = element.data;
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = points;
  const markerId = `arrowhead-${element.id}`;
  const endMarker = arrowhead === "end" || arrowhead === "both" ? `url(#${markerId})` : undefined;
  const startMarker = arrowhead === "both" ? `url(#${markerId})` : undefined;
  // The element box must not catch clicks; only the stroke and a ~14 px screen-space band around it do.
  const k = useViewportStore((s) => s.k);
  const hitWidth = strokeWidth + 14 / Math.max(0.1, k);

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${Math.max(1, element.w)} ${Math.max(1, element.h)}`}
      style={{ display: "block", overflow: "visible", pointerEvents: "none" }}
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
          markerUnits="strokeWidth"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill={stroke} />
        </marker>
      </defs>
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="transparent"
        strokeWidth={hitWidth}
        strokeLinecap="round"
        pointerEvents="stroke"
      />
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap={strokeDash === "dotted" ? "round" : "butt"}
        strokeDasharray={strokeDashArray(strokeDash, strokeWidth)}
        markerEnd={endMarker}
        markerStart={startMarker}
        pointerEvents="visibleStroke"
      />
    </svg>
  );
}
