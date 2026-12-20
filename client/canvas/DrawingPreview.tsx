import { useUiStore } from "@/store/uiStore";
import type { DrawPreview } from "./usePointerInteraction";

const STROKE_WIDTH = 2;

// Rendered inside the transformed layer, so world coordinates map straight through.
export function DrawingPreview({ preview }: { preview: DrawPreview | null }) {
  // Preview the colour the stroke will actually be created with (the toolbar's draw colour).
  const stroke = useUiStore((s) => s.drawColor);
  if (preview === null || preview.points.length < 2) return null;

  if (preview.kind === "arrow") {
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = preview.points;
    return (
      <svg
        className="pointer-events-none absolute overflow-visible"
        style={{ left: 0, top: 0, width: 1, height: 1 }}
      >
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={stroke}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray="6 4"
        />
      </svg>
    );
  }

  const pairs: string[] = [];
  for (let i = 0; i + 1 < preview.points.length; i += 2) {
    pairs.push(`${preview.points[i]},${preview.points[i + 1]}`);
  }
  return (
    <svg
      className="pointer-events-none absolute overflow-visible"
      style={{ left: 0, top: 0, width: 1, height: 1 }}
    >
      <polyline
        points={pairs.join(" ")}
        fill="none"
        stroke={stroke}
        strokeWidth={STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
