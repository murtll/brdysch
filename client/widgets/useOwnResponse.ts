import { useEffect, useState } from "react";

import type { Id, WidgetResponse } from "@shared/types";

import { getWidgetResponses } from "@/api/widgets";
import { useAuthStore } from "@/store/authStore";
import { useBoardStore } from "@/store/boardStore";

/** The signed-in user's own stored response for a widget, refreshed when `refreshKey` changes. */
export function useOwnResponse(elementId: Id, refreshKey: string | number): WidgetResponse | null {
  const boardId = useBoardStore((s) => s.boardId);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [response, setResponse] = useState<WidgetResponse | null>(null);

  useEffect(() => {
    if (!boardId || !userId) return;
    let active = true;
    getWidgetResponses(boardId, elementId)
      .then((result) => {
        if (active) setResponse(result.responses.find((row) => row.userId === userId) ?? null);
      })
      .catch(() => {
        // Own-score display is advisory; the widget still renders without it.
      });
    return () => {
      active = false;
    };
  }, [boardId, elementId, userId, refreshKey]);

  return response;
}
