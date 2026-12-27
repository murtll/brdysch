import type { StrokeDash } from "@shared/stroke";
import { clsx } from "clsx";

const STROKE_DASH_OPTIONS: readonly { value: StrokeDash; label: string; dasharray?: string }[] = [
  { value: "solid", label: "Solid line" },
  { value: "dashed", label: "Dashed line", dasharray: "6 4" },
  { value: "dotted", label: "Dotted line", dasharray: "1.5 4" },
];

export function StrokeDashButtons({
  value,
  disabled = false,
  onChange,
}: {
  value: StrokeDash;
  disabled?: boolean;
  onChange: (dash: StrokeDash) => void;
}) {
  return (
    <div role="group" aria-label="Stroke style" className="grid grid-cols-3 gap-1">
      {STROKE_DASH_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            title={option.label}
            aria-label={option.label}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={clsx(
              "flex h-7 cursor-pointer items-center justify-center rounded-xs border px-2 transition-colors",
              active
                ? "border-accent bg-accent-soft text-accent-ink"
                : "border-line bg-surface text-ink-soft hover:bg-surface-muted hover:text-ink",
              disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <svg viewBox="0 0 36 8" className="h-2 w-9" aria-hidden>
              <line
                x1="2"
                y1="4"
                x2="34"
                y2="4"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap={option.value === "dotted" ? "round" : "butt"}
                strokeDasharray={option.dasharray}
              />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
