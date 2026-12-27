// Smart-guide lines, equal-spacing markers, and arrow/line snap indicators, painted in screen space
// (sibling of the transformed world layer) so stroke widths stay constant regardless of zoom.

import { useViewportStore } from "@/store/viewportStore";
import type { PointSnapFeedback } from "./arrowSnap";
import type { GuideLine, SpacingSegment } from "./guides";

const GUIDE_COLOR = "#ec4899";
const PAD = 6;
const SPACING_TICK = 4;

function screen(value: number, offset: number, zoom: number): number {
  return offset + value * zoom;
}

export function GuidesOverlay({
  lines,
  spacings,
  pointSnap = null,
}: {
  lines: readonly GuideLine[];
  spacings: readonly SpacingSegment[];
  pointSnap?: PointSnapFeedback | null;
}) {
  const tx = useViewportStore((s) => s.tx);
  const ty = useViewportStore((s) => s.ty);
  const k = useViewportStore((s) => s.k);
  if (lines.length === 0 && spacings.length === 0 && pointSnap === null) return null;

  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
      {lines.map((line, index) => {
        const start = line.from - PAD;
        const end = line.to + PAD;
        if (line.axis === "x") {
          const x = screen(line.position, tx, k);
          return (
            <line
              key={`line-${index}`}
              x1={x}
              y1={screen(start, ty, k)}
              x2={x}
              y2={screen(end, ty, k)}
              stroke={GUIDE_COLOR}
              strokeWidth={1}
            />
          );
        }
        const y = screen(line.position, ty, k);
        return (
          <line
            key={`line-${index}`}
            x1={screen(start, tx, k)}
            y1={y}
            x2={screen(end, tx, k)}
            y2={y}
            stroke={GUIDE_COLOR}
            strokeWidth={1}
          />
        );
      })}
      {spacings.map((segment, index) => {
        if (segment.axis === "x") {
          const y = screen(segment.at, ty, k);
          const x1 = screen(segment.from, tx, k);
          const x2 = screen(segment.to, tx, k);
          return (
            <g key={`space-${index}`} stroke={GUIDE_COLOR} strokeWidth={1}>
              <line x1={x1} y1={y} x2={x2} y2={y} />
              <line x1={x1} y1={y - SPACING_TICK} x2={x1} y2={y + SPACING_TICK} />
              <line x1={x2} y1={y - SPACING_TICK} x2={x2} y2={y + SPACING_TICK} />
            </g>
          );
        }
        const x = screen(segment.at, tx, k);
        const y1 = screen(segment.from, ty, k);
        const y2 = screen(segment.to, ty, k);
        return (
          <g key={`space-${index}`} stroke={GUIDE_COLOR} strokeWidth={1}>
            <line x1={x} y1={y1} x2={x} y2={y2} />
            <line x1={x - SPACING_TICK} y1={y1} x2={x + SPACING_TICK} y2={y1} />
            <line x1={x - SPACING_TICK} y1={y2} x2={x + SPACING_TICK} y2={y2} />
          </g>
        );
      })}
      {pointSnap ? (
        <g>
          {pointSnap.anchors.map((anchor, index) => (
            <circle
              key={`anchor-${index}`}
              cx={screen(anchor.x, tx, k)}
              cy={screen(anchor.y, ty, k)}
              r={2.5}
              fill="#ffffff"
              stroke={GUIDE_COLOR}
              strokeWidth={1}
              opacity={0.75}
            />
          ))}
          <circle
            cx={screen(pointSnap.point.x, tx, k)}
            cy={screen(pointSnap.point.y, ty, k)}
            r={pointSnap.kind === "edge" ? 3.5 : 4.5}
            fill="#ffffff"
            stroke={GUIDE_COLOR}
            strokeWidth={2}
          />
        </g>
      ) : null}
    </svg>
  );
}
