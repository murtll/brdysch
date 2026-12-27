import { useRef, useState } from "react";
import { clsx } from "clsx";

export interface RangeSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  onChange: (value: number, live: boolean) => void;
}

export function RangeSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  disabled,
  onChange,
}: RangeSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const span = Math.max(1e-6, max - min);
  const clamped = Math.max(min, Math.min(max, value));
  const percent = ((clamped - min) / span) * 100;

  const snap = (raw: number): number => {
    const stepped = Math.round((raw - min) / step) * step + min;
    return Math.max(min, Math.min(max, Math.round(stepped * 1000) / 1000));
  };

  const valueFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return clamped;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return snap(min + ratio * span);
  };

  return (
    <div className={clsx("flex flex-col gap-1 text-[11px] text-ink-muted", disabled && "opacity-50")}>
      <div className="flex items-center justify-between gap-2">
        <span className="select-none text-[10px] font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
        <span className="tabular-nums select-none">
          {clamped}
          {unit}
        </span>
      </div>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label} ${clamped}${unit}`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-disabled={disabled || undefined}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
          onChange(valueFromClientX(event.clientX), true);
        }}
        onPointerMove={(event) => {
          if (!dragging || disabled) return;
          onChange(valueFromClientX(event.clientX), true);
        }}
        onPointerUp={(event) => {
          if (!dragging) return;
          setDragging(false);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          onChange(valueFromClientX(event.clientX), false);
        }}
        onPointerCancel={() => setDragging(false)}
        onKeyDown={(event) => {
          if (disabled) return;
          let next: number | null = null;
          if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = clamped - step;
          else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = clamped + step;
          else if (event.key === "PageDown") next = clamped - step * 5;
          else if (event.key === "PageUp") next = clamped + step * 5;
          else if (event.key === "Home") next = min;
          else if (event.key === "End") next = max;
          if (next === null) return;
          event.preventDefault();
          onChange(snap(next), false);
        }}
        className={clsx(
          "relative flex h-5 w-full items-center select-none touch-none rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
          disabled ? "cursor-not-allowed" : "cursor-pointer",
        )}
      >
        <div className="relative h-1.5 w-full rounded-xs border border-line bg-surface-muted">
          <div className="h-full rounded-xs bg-accent" style={{ width: `${percent}%` }} />
        </div>
        <div
          className={clsx(
            "pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-xs border bg-surface shadow-xs transition-transform",
            dragging ? "scale-110 border-accent" : "border-line-strong",
          )}
          style={{ left: `${percent}%` }}
        />
      </div>
    </div>
  );
}
