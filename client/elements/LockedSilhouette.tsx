import { SILHOUETTE_STROKE } from "@shared/groups";
import type { Element } from "@shared/types";

// Grey stand-in for one element of a locked group: students see the group's shape, never its content.
export function LockedSilhouette({ element }: { element: Element }) {
  const data = element.data as Record<string, unknown>;
  const w = Math.max(1, element.w);
  const h = Math.max(1, element.h);

  if (element.kind === "shape") {
    const shape = typeof data["shape"] === "string" ? data["shape"] : "rect";
    const radius = typeof data["radius"] === "number" && data["radius"] > 0 ? Math.min(data["radius"], w / 2, h / 2) : undefined;
    return (
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        className="block overflow-visible text-ink-faint"
        aria-hidden
      >
        {shape === "ellipse" ? (
          <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill="currentColor" />
        ) : shape === "triangle" ? (
          <polygon points={`${w / 2},0 ${w},${h} 0,${h}`} fill="currentColor" />
        ) : shape === "diamond" ? (
          <polygon points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`} fill="currentColor" />
        ) : (
          <rect x={0} y={0} width={w} height={h} rx={radius} fill="currentColor" />
        )}
      </svg>
    );
  }

  if (element.kind === "arrow" || element.kind === "freehand") {
    const raw = data["points"];
    const points: string[] = [];
    if (Array.isArray(raw)) {
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const x = raw[i];
        const y = raw[i + 1];
        if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) {
          points.push(`${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`);
        }
      }
    }
    return (
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${w} ${h}`}
        className="block overflow-visible text-ink-faint"
        aria-hidden
      >
        <polyline
          points={points.join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth={SILHOUETTE_STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return <div className="h-full w-full rounded-[4px] bg-ink-faint" aria-hidden />;
}
