import { formatDuration, timerModeOf } from "@shared/widgets";
import type { TimerElement } from "@shared/types";

import { useServerClock } from "@/hooks/useServerClock";
import { WidgetFrame } from "@/widgets/WidgetFrame";

export function TimerWidget({ element }: { element: TimerElement }) {
  const data = element.data;
  const now = useServerClock(200);
  const mode = timerModeOf(data);

  if (mode === "stopwatch") {
    const elapsed = data.running && data.endsAt !== null ? Math.max(0, now - data.endsAt) : data.remainingMs;
    return (
      <WidgetFrame element={element}>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-3">
          <p className="font-mono text-4xl font-semibold tabular-nums text-neutral-900" aria-live="polite">
            {formatDuration(elapsed)}
          </p>
          <div className="h-1 w-full max-w-56 overflow-hidden rounded bg-neutral-200">
            <div className="h-full w-full rounded bg-amber-400" style={{ opacity: data.running ? 1 : 0.35 }} />
          </div>
          <p className="text-[11px] uppercase tracking-wider text-neutral-400">
            {data.running ? "Counting" : elapsed > 0 ? "Paused" : "Stopwatch"}
          </p>
        </div>
      </WidgetFrame>
    );
  }

  const remaining = data.running && data.endsAt !== null ? Math.max(0, data.endsAt - now) : data.remainingMs;
  const total = Math.max(1, data.durationSec * 1000);
  const progress = Math.min(1, Math.max(0, remaining / total));
  const urgent = remaining > 0 && remaining < 10_000;

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-3">
        <p
          className="font-mono text-4xl font-semibold tabular-nums"
          style={{ color: remaining <= 0 || urgent ? "#dc2626" : "#111827" }}
          aria-live="polite"
        >
          {remaining <= 0 ? "Time's up" : formatDuration(remaining)}
        </p>
        <div className="h-1 w-full max-w-56 overflow-hidden rounded bg-neutral-200">
          <div
            className="h-full rounded"
            style={{
              width: `${progress * 100}%`,
              backgroundColor: remaining <= 0 || urgent ? "#dc2626" : "#2563eb",
            }}
          />
        </div>
        <p className="text-[11px] uppercase tracking-wider text-neutral-400">
          {remaining <= 0 ? "Finished" : data.running ? "Running" : "Paused"}
        </p>
      </div>
    </WidgetFrame>
  );
}
