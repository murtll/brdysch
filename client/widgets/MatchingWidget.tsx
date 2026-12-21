import { useEffect, useState } from "react";
import { Check } from "lucide-react";

import { can } from "@shared/permissions";
import type { Id, MatchPair, MatchingElement } from "@shared/types";
import { isActivePhase } from "@shared/widgets";

import { emitWidgetControl } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";
import { canAttemptRight, flashesOnSide } from "@/widgets/matchingView";
import { WidgetScore } from "@/widgets/widgetBase";

/** How long a wrong pairing attempt flashes red on every client. */
const WRONG_FLASH_MS = 1000;

export function MatchingWidget({ element }: { element: MatchingElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const [selectedLeft, setSelectedLeft] = useState<Id | null>(null);
  const [pending, setPending] = useState(false);
  const [flashTick, setFlashTick] = useState(0);

  const editable = isActivePhase(data.phase) && canRespond && connection === "online";
  const resolved = new Set(data.resolved ?? []);
  const attempt = data.lastAttempt ?? null;

  // Drop a stale selection whenever the round changes (shuffle, reset, edits).
  useEffect(() => {
    setSelectedLeft(null);
  }, [data.round]);

  // Re-render once when the red flash on a wrong attempt expires.
  useEffect(() => {
    if (attempt === null || attempt.correct) return;
    const elapsed = useBoardStore.getState().serverNow() - attempt.at;
    const remaining = WRONG_FLASH_MS - elapsed;
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setFlashTick((tick) => tick + 1), remaining + 20);
    return () => window.clearTimeout(timer);
  }, [attempt, flashTick]);

  const now = useBoardStore.getState().serverNow();
  const flashing =
    attempt !== null && !attempt.correct && now - attempt.at < WRONG_FLASH_MS ? attempt : null;

  const pairs = data.pairs;
  const identity = pairs.map((_, index) => index);
  const leftOrder = data.leftOrder.length === pairs.length ? data.leftOrder : identity;
  const rightOrder = data.rightOrder.length === pairs.length ? data.rightOrder : identity;

  const attemptPair = (leftId: Id, rightId: Id): void => {
    if (!editable || pending || resolved.has(leftId) || resolved.has(rightId)) return;
    setSelectedLeft(null);
    setPending(true);
    emitWidgetControl(element.id, { type: "matching.attempt", leftId, rightId })
      .then((ack) => {
        if (ack.ok) return;
        pushToast(ack.error === "conflict" ? "This matching round has changed" : "Could not check that pair", "error");
      })
      .catch(() => pushToast("Could not check that pair", "error"))
      .finally(() => setPending(false));
  };

  const pickLeft = (leftId: Id): void => {
    if (!editable || resolved.has(leftId)) return;
    setSelectedLeft((current) => (current === leftId ? null : leftId));
  };

  const pickRight = (rightId: Id): void => {
    if (!editable || !canAttemptRight(selectedLeft, rightId, resolved)) return;
    if (selectedLeft === null) return;
    attemptPair(selectedLeft, rightId);
  };

  // The attempt timestamp is part of the key so a repeat miss restarts the CSS flash animation.
  const flashKey = (pairId: Id, side: "left" | "right"): number =>
    flashesOnSide(flashing, pairId, side) ? (flashing?.at ?? 0) : 0;

  const sideLabel = (text: string, side: "left" | "right"): string =>
    text.trim().length > 0 ? text : side === "left" ? "Left" : "Right";

  const itemClass = (pair: MatchPair, side: "left" | "right"): string => {
    if (resolved.has(pair.id)) return "border-emerald-300 bg-emerald-50 text-emerald-900";
    // Both columns share pair ids, so a wrong attempt only flashes its own left and right items.
    if (flashesOnSide(flashing, pair.id, side)) {
      return "matching-wrong-flash border-red-400 bg-red-50 text-red-900";
    }
    if (side === "left" && selectedLeft === pair.id) {
      return "border-blue-400 bg-blue-50 text-blue-900 ring-2 ring-blue-400";
    }
    return "border-neutral-200 bg-white text-neutral-800";
  };

  return (
    <WidgetFrame
      element={element}
      footer={
        pairs.length > 0 ? (
          <WidgetScore value={resolved.size} max={pairs.length} done={resolved.size >= pairs.length} />
        ) : undefined
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        {pairs.length === 0 ? (
          <p className="text-sm text-neutral-500">No pairs yet.</p>
        ) : (
          <>
            <p className="shrink-0 text-xs text-neutral-500">
              Pick an item on the left, then its partner on the right.
            </p>
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 overflow-auto">
              <ul className="flex flex-col gap-1" aria-label="Left column">
                {leftOrder.map((pairIndex, position) => {
                  const pair = pairs[pairIndex];
                  if (pair === undefined) return null;
                  const solved = resolved.has(pair.id);
                  return (
                    <li key={`left-${pair.id}-${position}-${flashKey(pair.id, "left")}`}>
                      <button
                        type="button"
                        title={`Match ${sideLabel(pair.left, "left")}`}
                        aria-label={`Match ${sideLabel(pair.left, "left")}`}
                        aria-pressed={selectedLeft === pair.id || solved}
                        disabled={!editable || solved || pending}
                        onClick={() => pickLeft(pair.id)}
                        className={[
                          "flex h-8 w-full items-center gap-1 truncate rounded border px-2 py-1 text-left text-sm transition-colors",
                          itemClass(pair, "left"),
                          editable && !solved ? "cursor-pointer hover:border-neutral-400" : "cursor-default disabled:opacity-90",
                        ].join(" ")}
                      >
                        <span className={`min-w-0 flex-1 truncate ${pair.left.trim().length > 0 ? "" : "text-neutral-400"}`}>
                          {sideLabel(pair.left, "left")}
                        </span>
                        {solved ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <ul className="flex flex-col gap-1" aria-label="Right column">
                {rightOrder.map((pairIndex, position) => {
                  const pair = pairs[pairIndex];
                  if (pair === undefined) return null;
                  const solved = resolved.has(pair.id);
                  return (
                    <li key={`right-${pair.id}-${position}-${flashKey(pair.id, "right")}`}>
                      <button
                        type="button"
                        title={`Match ${sideLabel(pair.right, "right")}`}
                        aria-label={`Match ${sideLabel(pair.right, "right")}`}
                        aria-pressed={solved}
                        disabled={!editable || solved || pending}
                        onClick={() => pickRight(pair.id)}
                        className={[
                          "flex h-8 w-full items-center gap-1 truncate rounded border px-2 py-1 text-left text-sm transition-colors",
                          itemClass(pair, "right"),
                          editable && !solved ? "cursor-pointer hover:border-neutral-400" : "cursor-default disabled:opacity-90",
                        ].join(" ")}
                      >
                        <span className={`min-w-0 flex-1 truncate ${pair.right.trim().length > 0 ? "" : "text-neutral-400"}`}>
                          {sideLabel(pair.right, "right")}
                        </span>
                        {solved ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        )}
      </div>
    </WidgetFrame>
  );
}
