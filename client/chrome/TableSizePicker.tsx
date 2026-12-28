import { useState } from "react";
import { clsx } from "clsx";
import { TABLE_PICKER_SIZE } from "@shared/table";

const CELL_PX = 16;
const GAP_PX = 4;
const PAD_PX = 8;

export function TableSizePicker({ onSelect }: { onSelect: (rows: number, cols: number) => void }) {
  const [hover, setHover] = useState<{ rows: number; cols: number } | null>(null);

  const step = CELL_PX + GAP_PX;
  const gridW = TABLE_PICKER_SIZE * CELL_PX + (TABLE_PICKER_SIZE - 1) * GAP_PX;

  // Center the badge above the hovered cell, clamped so it never overflows the picker horizontally.
  const badgeLeft = hover
    ? Math.max(24, Math.min(gridW - 24, (hover.cols - 0.5) * step - GAP_PX / 2))
    : 0;
  const badgeTop = hover ? (hover.rows - 1) * step - 6 : 0;

  return (
    <div
      className="relative select-none"
      style={{ padding: PAD_PX }}
      onMouseLeave={() => setHover(null)}
    >
      <div
        role="grid"
        aria-label="Table size"
        className="relative grid grid-cols-10"
        style={{ gap: GAP_PX, width: gridW }}
      >
        {Array.from({ length: TABLE_PICKER_SIZE }, (_, rIdx) =>
          Array.from({ length: TABLE_PICKER_SIZE }, (__, cIdx) => {
            const r = rIdx + 1;
            const c = cIdx + 1;
            const active = hover !== null && r <= hover.rows && c <= hover.cols;
            return (
              <button
                key={`${r}-${c}`}
                type="button"
                aria-label={`${r} by ${c} table`}
                onMouseEnter={() => setHover({ rows: r, cols: c })}
                onFocus={() => setHover({ rows: r, cols: c })}
                onClick={() => onSelect(r, c)}
                style={{ width: CELL_PX, height: CELL_PX }}
                className={clsx(
                  "cursor-pointer rounded-[2px] transition-colors",
                  active ? "bg-accent" : "bg-line hover:bg-line-strong",
                )}
              />
            );
          }),
        )}

        {hover ? (
          <div
            aria-hidden
            style={{ left: badgeLeft, top: badgeTop }}
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full"
          >
            <div className="whitespace-nowrap rounded-sm bg-ink px-2.5 py-1 text-[12px] font-semibold tabular-nums text-surface shadow-md">
              {hover.rows} x {hover.cols}
            </div>
            <div className="mx-auto h-0 w-0 border-x-[5px] border-t-[5px] border-x-transparent border-t-ink" />
          </div>
        ) : null}
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px] text-ink-muted">
        <span>{hover ? `${hover.rows} rows × ${hover.cols} columns` : "Select table size"}</span>
      </div>
    </div>
  );
}
