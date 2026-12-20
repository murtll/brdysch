import { arrowGeometry } from "./arrowGeometry";
import { pointsAttr } from "./strokeSampling";
import { useDrawingStore } from "@/store/drawingStore";
import { useUiStore } from "@/store/uiStore";

// Matches the element defaults in shared/elements.ts so the preview looks like what gets created.
const STROKE_WIDTH = 2;
const MARKER_ID = "draw-preview-arrowhead";

// Rendered inside the transformed layer, so world coordinates map straight through.
export function DrawingPreview() {
  // Preview the colour the stroke will actually be created with (the toolbar's draw colour).
  const stroke = useUiStore((s) => s.drawColor);
  const preview = useDrawingStore((s) => s.preview);
  if (preview === null || preview.points.length < 2) return null;

  if (preview.kind === "arrow") {
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = preview.points;
    const geometry = arrowGeometry({ x: x1, y: y1 }, { x: x2, y: y2 });
    const [lx1 = 0, ly1 = 0, lx2 = 0, ly2 = 0] = geometry.points;
    // Position a zero-size svg at the bounding-box origin so the line and its marker land on the
    // exact world coordinates the committed arrow element will use.
    const active = geometry.w > 0 || geometry.h > 0;
    return (
      <svg
        className="pointer-events-none absolute overflow-visible"
        style={{ left: geometry.x, top: geometry.y, width: 1, height: 1 }}
      >
        <defs>
          <marker
            id={MARKER_ID}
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
        {active ? (
          <line
            x1={lx1}
            y1={ly1}
            x2={lx2}
            y2={ly2}
            stroke={stroke}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            markerEnd={`url(#${MARKER_ID})`}
          />
        ) : null}
      </svg>
    );
  }

  return (
    <svg
      className="pointer-events-none absolute overflow-visible"
      style={{ left: 0, top: 0, width: 1, height: 1 }}
    >
      <polyline
        points={pointsAttr(preview.points)}
        fill="none"
        stroke={stroke}
        strokeWidth={STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
