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
  const base = normalizeColor(color);
  if (base === "") return null;
  const alpha = Math.round(colorAlpha(base) * 100);
  const apply = (percent: number) => withAlpha(base, percent / 100);
  return (
    <label
      className={clsx("flex items-center gap-2 text-[11px] text-ink-muted", disabled && "opacity-50")}
      title="Colour opacity"
    >
      <span className="w-12 shrink-0">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={alpha}
        disabled={disabled}
        aria-label={`${label} ${alpha}%`}
        onChange={(event) => onChange(apply(Number(event.target.value)))}
        onPointerUp={(event) => onCommit?.(apply(Number((event.target as HTMLInputElement).value)))}
        onKeyUp={(event) => onCommit?.(apply(Number((event.target as HTMLInputElement).value)))}
        onBlur={(event) => onCommit?.(apply(Number(event.target.value)))}
        // min-w-0 lets the range shrink inside the narrow tool menu (its intrinsic width is ~129px).
        className="h-1.5 min-w-0 flex-1 cursor-pointer accent-accent disabled:cursor-not-allowed"
      />
      <span className="w-9 shrink-0 text-right tabular-nums">{alpha}%</span>
    </label>
  );
}
