import { useRef, useState } from "react";
import { colorAlpha, normalizeColor, withAlpha } from "@shared/color";
import { clsx } from "clsx";

export interface AlphaSliderProps {
  label?: string;
  color: string;
  disabled?: boolean;
  /** Live change while the thumb moves (patches the element). */
  onChange: (color: string) => void;
  /** Final value once the user lets go; used to record the colour in history. */
  onCommit?: (color: string) => void;
}

/** Opacity slider for a hex colour; alpha is written into the colour string itself (#rrggbbaa). */
export function AlphaSlider({ label = "Opacity", color, disabled, onChange, onCommit }: AlphaSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const base = normalizeColor(color);
  if (base === "") return null;
  const alpha = Math.round(colorAlpha(base) * 100);
  const apply = (percent: number) => withAlpha(base, Math.max(0, Math.min(100, Math.round(percent))) / 100);

  const percentFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return alpha;
    const ratio = (clientX - rect.left) / rect.width;
    return Math.max(0, Math.min(100, Math.round(ratio * 100)));
  };

  return (
    <div
      className={clsx("flex flex-col gap-1 text-[11px] text-ink-muted", disabled && "opacity-50")}
      title="Colour opacity"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="select-none text-[10px] font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
        <span className="tabular-nums select-none">{alpha}%</span>
      </div>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label} ${alpha}%`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={alpha}
        aria-disabled={disabled || undefined}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
          onChange(apply(percentFromClientX(event.clientX)));
        }}
        onPointerMove={(event) => {
          if (!dragging || disabled) return;
          onChange(apply(percentFromClientX(event.clientX)));
        }}
        onPointerUp={(event) => {
          if (!dragging) return;
          setDragging(false);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          onCommit?.(apply(percentFromClientX(event.clientX)));
        }}
        onPointerCancel={() => setDragging(false)}
        onKeyDown={(event) => {
          if (disabled) return;
          let next: number | null = null;
          if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = alpha - 1;
          else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = alpha + 1;
          else if (event.key === "PageDown") next = alpha - 10;
          else if (event.key === "PageUp") next = alpha + 10;
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = 100;
          if (next === null) return;
          event.preventDefault();
          const clamped = Math.max(0, Math.min(100, next));
          const nextColor = apply(clamped);
          onChange(nextColor);
          onCommit?.(nextColor);
        }}
        className={clsx(
          "relative flex h-5 w-full items-center select-none touch-none rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
          disabled ? "cursor-not-allowed" : "cursor-pointer",
        )}
      >
        <div className="relative h-1.5 w-full rounded-xs border border-line bg-surface-muted">
          <div className="h-full rounded-xs bg-accent" style={{ width: `${alpha}%` }} />
        </div>
        <div
          className={clsx(
            "pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-xs border bg-surface shadow-xs transition-transform",
            dragging ? "scale-110 border-accent" : "border-line-strong",
          )}
          style={{ left: `${alpha}%` }}
        />
      </div>
    </div>
  );
}
