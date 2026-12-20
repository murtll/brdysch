import { useEffect, useState } from "react";
import { useBoardStore } from "@/store/boardStore";

/**
 * Re-renders on an interval with the board's server-adjusted clock, so timers and the
 * wheel keep their own schedules without per-widget socket work.
 */
export function useServerClock(intervalMs = 250): number {
  const [now, setNow] = useState(() => useBoardStore.getState().serverNow());

  useEffect(() => {
    setNow(useBoardStore.getState().serverNow());
    const timer = window.setInterval(() => {
      setNow(useBoardStore.getState().serverNow());
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);

  return now;
}
