import { strokePaintStyle } from "@shared/stroke";
import { arrowGeometry } from "./arrowGeometry";
import { pointsAttr } from "./strokeSampling";
import { useDrawingStore, type PeerPreview } from "@/store/drawingStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore } from "@/store/viewportStore";

const MARKER_ID = "draw-preview-arrowhead";
const SHAPE_STROKE_WIDTH = 2;

/** Another peer's stroke, drawn with the colour/width they are actually drawing with. */
function PeerStroke({ connectionId, preview }: { connectionId: string; preview: PeerPreview }) {
  if (preview.points.length < 4) return null;
  if (preview.kind === "arrow") {
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = preview.points;
    const geometry = arrowGeometry({ x: x1, y: y1 }, { x: x2, y: y2 });
    const [lx1 = 0, ly1 = 0, lx2 = 0, ly2 = 0] = geometry.points;
    const markerId = `peer-draw-arrow-${connectionId}`;
    const arrowhead = preview.arrowhead ?? "end";
    const endMarker = arrowhead === "end" || arrowhead === "both" ? `url(#${markerId})` : undefined;
    const startMarker = arrowhead === "both" ? `url(#${markerId})` : undefined;
    return (
      <svg
        className="pointer-events-none absolute overflow-visible"
        style={{ left: geometry.x, top: geometry.y, width: 1, height: 1 }}
      >
        {arrowhead === "none" ? null : (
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
              <path d="M 0 0 L 10 5 L 0 10 z" fill={preview.stroke} />
            </marker>
          </defs>
        )}
        <line
          x1={lx1}
          y1={ly1}
          x2={lx2}
          y2={ly2}
          stroke={preview.stroke}
          strokeWidth={preview.strokeWidth}
          {...strokePaintStyle(preview.strokeDash, preview.strokeWidth)}
          markerEnd={endMarker}
          markerStart={startMarker}
        />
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
        stroke={preview.stroke}
        strokeWidth={preview.strokeWidth}
        {...strokePaintStyle(preview.strokeDash, preview.strokeWidth)}
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Rendered inside the transformed layer, so world coordinates map straight through.
export function DrawingPreview() {
  const peerPreviews = useDrawingStore((s) => s.peerPreviews);
  const peerOverlays = Object.entries(peerPreviews).map(([connectionId, peer]) => (
    <PeerStroke key={connectionId} connectionId={connectionId} preview={peer} />
  ));
  return (
    <>
      {peerOverlays}
      <LocalPreview />
      <ShapeCreatePreview />
    </>
  );
}

function ShapeCreatePreview() {
  const preview = useDrawingStore((s) => s.shapePreview);
  const zoom = useViewportStore((s) => s.k);
  if (preview === null) return null;
  const w = Math.max(1, preview.w);
  const h = Math.max(1, preview.h);
  const inset = Math.min(SHAPE_STROKE_WIDTH / 2, Math.min(w, h) / 2);
  const innerW = Math.max(0, w - inset * 2);
  const innerH = Math.max(0, h - inset * 2);
  const outline = 1.5 / Math.max(0.01, zoom);
  const paint = {
    fill: "#ffffff",
    stroke: "#111827",
    strokeWidth: SHAPE_STROKE_WIDTH,
    strokeLinejoin: "round" as const,
  };

  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: preview.x, top: preview.y, width: w, height: h }}
    >
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        style={{ display: "block", overflow: "visible" }}
      >
        {preview.shape === "rect" ? (
          <rect x={inset} y={inset} width={innerW} height={innerH} {...paint} />
        ) : null}
        {preview.shape === "ellipse" ? (
          <ellipse cx={w / 2} cy={h / 2} rx={innerW / 2} ry={innerH / 2} {...paint} />
        ) : null}
        {preview.shape === "triangle" ? (
          <polygon points={`${w / 2},${inset} ${w - inset},${h - inset} ${inset},${h - inset}`} {...paint} />
        ) : null}
        {preview.shape === "diamond" ? (
          <polygon
            points={`${w / 2},${inset} ${w - inset},${h / 2} ${w / 2},${h - inset} ${inset},${h / 2}`}
            {...paint}
          />
        ) : null}
      </svg>
      <div
        className="pointer-events-none absolute border-blue-500"
        style={{ inset: 0, borderWidth: outline }}
      />
    </div>
  );
}

function LocalPreview() {
  // Preview the colour, width and style the stroke will actually be created with (toolbar settings).
  const stroke = useUiStore((s) => s.drawColor);
  const strokeWidth = useUiStore((s) => s.drawStrokeWidth);
  const strokeDash = useUiStore((s) => s.drawStrokeDash);
  const arrowKind = useUiStore((s) => s.arrowKind);
  const preview = useDrawingStore((s) => s.preview);
  if (preview === null || preview.points.length < 2) return null;

  if (preview.kind === "arrow") {
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = preview.points;
    const geometry = arrowGeometry({ x: x1, y: y1 }, { x: x2, y: y2 });
    const [lx1 = 0, ly1 = 0, lx2 = 0, ly2 = 0] = geometry.points;
    // Position a zero-size svg at the bounding-box origin so the line and its marker land on the
    // exact world coordinates the committed arrow element will use.
    const active = geometry.w > 0 || geometry.h > 0;
    const endMarker = arrowKind === "end" || arrowKind === "both" ? `url(#${MARKER_ID})` : undefined;
    const startMarker = arrowKind === "both" ? `url(#${MARKER_ID})` : undefined;
    return (
      <svg
        className="pointer-events-none absolute overflow-visible"
        style={{ left: geometry.x, top: geometry.y, width: 1, height: 1 }}
      >
        {arrowKind === "none" ? null : (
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
        )}
        {active ? (
          <line
            x1={lx1}
            y1={ly1}
            x2={lx2}
            y2={ly2}
            stroke={stroke}
            strokeWidth={strokeWidth}
            {...strokePaintStyle(strokeDash, strokeWidth)}
            markerEnd={endMarker}
            markerStart={startMarker}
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
        strokeWidth={strokeWidth}
        {...strokePaintStyle(strokeDash, strokeWidth)}
        strokeLinejoin="round"
      />
    </svg>
  );
}
