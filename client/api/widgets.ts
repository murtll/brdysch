import type { Id, WidgetAggregate, WidgetResponse } from "@shared/types";
import { api } from "./client";

export interface WidgetResponses {
  responses: WidgetResponse[];
  aggregate: WidgetAggregate;
}

export function getWidgetResponses(boardId: Id, elementId: Id): Promise<WidgetResponses> {
  return api.get<WidgetResponses>(
    `/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(elementId)}/responses`,
  );
}

// Push channel for the socket's `widget.aggregate` event, so widget views stay live
// without opening their own connection to the socket singleton.
const aggregateCache = new Map<Id, WidgetAggregate>();
const aggregateListeners = new Set<(aggregate: WidgetAggregate) => void>();

export function cacheWidgetAggregate(aggregate: WidgetAggregate): void {
  aggregateCache.set(aggregate.elementId, aggregate);
  for (const listener of aggregateListeners) listener(aggregate);
}

export function getCachedWidgetAggregate(elementId: Id): WidgetAggregate | null {
  return aggregateCache.get(elementId) ?? null;
}

export function subscribeWidgetAggregates(listener: (aggregate: WidgetAggregate) => void): () => void {
  aggregateListeners.add(listener);
  return () => {
    aggregateListeners.delete(listener);
  };
}
