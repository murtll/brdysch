import type { WheelElement } from "@shared/types";

import { useServerClock } from "@/hooks/useServerClock";
import { WidgetFrame } from "@/widgets/WidgetFrame";

const SEGMENT_COLORS = ["#fde68a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#fed7aa", "#ddd6fe", "#a7f3d0", "#c7d2fe"];
const CENTER = 50;
const RADIUS = 46;

function polar(angleDeg: number, radius: number): { x: number; y: number } {
  const radians = (angleDeg * Math.PI) / 180;
  return { x: CENTER + radius * Math.sin(radians), y: CENTER - radius * Math.cos(radians) };
}

export function WheelWidget({ element }: { element: WheelElement }) {
  const data = element.data;
  const now = useServerClock(200);
  const segments = data.segments;
  const count = segments.length;
  const segmentAngle = count > 0 ? 360 / count : 360;
  const spinning = data.spinAt > 0 && now < data.spinAt + data.durationMs;
  const result = !spinning && data.resultIndex !== null ? segments[data.resultIndex] ?? null : null;

  if (count < 2) {
    return (
      <WidgetFrame element={element}>
        <div className="flex min-h-0 flex-1 items-center justify-center p-3">
          <p className="text-sm text-neutral-500">Add at least two segments.</p>
        </div>
      </WidgetFrame>
    );
  }

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col items-center gap-1 px-2 pb-6 pt-1">
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          <div className="aspect-square h-full max-h-full max-w-full">
          <svg viewBox="0 0 100 100" className="h-full w-full" role="img" aria-label="Wheel of names">
            <g
              style={{
                transform: `rotate(${data.rotationDeg}deg)`,
                transformBox: "view-box",
                transformOrigin: `${CENTER}px ${CENTER}px`,
                transition: `transform ${data.durationMs}ms cubic-bezier(.15,.6,.25,1)`,
              }}
            >
              {segments.map((segment, index) => {
                const start = polar(index * segmentAngle, RADIUS);
                const end = polar((index + 1) * segmentAngle, RADIUS);
                const midAngle = index * segmentAngle + segmentAngle / 2;
                // Every label runs radially outwards with the same rule, so the ring reads evenly.
                const anchor = polar(midAngle, RADIUS * 0.62);
                const rotation = midAngle - 90;
                const fontSize = segmentAngle > 60 ? 5 : segmentAngle > 36 ? 4.2 : segmentAngle > 20 ? 3.4 : 2.8;
                const maxChars = segmentAngle > 60 ? 14 : segmentAngle > 36 ? 18 : 22;
                const label = segment.length > maxChars ? `${segment.slice(0, maxChars - 1)}…` : segment;
                return (
                  <g key={`${segment}-${index}`}>
                    <path
                      d={`M ${CENTER} ${CENTER} L ${start.x} ${start.y} A ${RADIUS} ${RADIUS} 0 ${segmentAngle > 180 ? 1 : 0} 1 ${end.x} ${end.y} Z`}
                      fill={SEGMENT_COLORS[index % SEGMENT_COLORS.length]}
                      stroke="#ffffff"
                      strokeWidth={0.4}
                    />
                    <text
                      x={anchor.x}
                      y={anchor.y}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={fontSize}
                      fill="#111827"
                      transform={`rotate(${rotation} ${anchor.x} ${anchor.y})`}
                    >
                      {label}
                    </text>
                  </g>
                );
              })}
            </g>
            <circle cx={CENTER} cy={CENTER} r={RADIUS} fill="none" stroke="#111827" strokeWidth={0.7} />
            <circle cx={CENTER} cy={CENTER} r={3.5} fill="#111827" />
            <path d={`M ${CENTER} 0 L ${CENTER - 4} 7 L ${CENTER + 4} 7 Z`} fill="#111827" />
          </svg>
          </div>
        </div>
        {/* Fixed-height footer: the wheel must not resize when the status text changes. */}
        <div className="flex h-12 w-full shrink-0 items-center justify-center">
          {spinning ? (
            <p
              className="max-w-full truncate animate-pulse rounded-md bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-500"
              aria-live="polite"
            >
              Spinning…
            </p>
          ) : result !== null ? (
            <p
              className="max-w-full truncate rounded-md bg-neutral-800 px-4 py-1.5 text-[28px] font-semibold leading-tight text-neutral-100"
              aria-live="polite"
            >
              {result}
            </p>
          ) : (
            <p className="text-xs text-neutral-400" aria-live="polite">
              Press Spin
            </p>
          )}
        </div>
      </div>
    </WidgetFrame>
  );
}
