import { useState } from "react";

import { can } from "@shared/permissions";
import type { MatchingElement, WidgetResponse } from "@shared/types";

import { useBoardStore } from "@/store/boardStore";
import { AnswerSheet, useOwnResponse } from "@/widgets/AnswerSheet";
import { WidgetFrame } from "@/widgets/WidgetFrame";

const PAIR_COLORS = ["#fde68a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#fed7aa", "#ddd6fe", "#a7f3d0", "#c7d2fe"];

function ownPairCount(own: WidgetResponse | null): number {
  if (own === null || own.payload.kind !== "matching") return 0;
  return own.payload.matches.length;
}

export function MatchingWidget({ element }: { element: MatchingElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const canRespond = can(role, "widget:respond");
  const [sheetOpen, setSheetOpen] = useState(false);

  const pairs = data.pairs;
  const identity = pairs.map((_, index) => index);
  const leftOrder = data.leftOrder.length === pairs.length ? data.leftOrder : identity;
  const rightOrder = data.rightOrder.length === pairs.length ? data.rightOrder : identity;
  const finished = data.phase === "finished";
  const own = useOwnResponse(element.id, data.phase);
  const submittedPairs = ownPairCount(own);

  const renderColumn = (order: number[], side: "left" | "right") =>
    order.map((pairIndex, position) => {
      const pair = pairs[pairIndex];
      if (pair === undefined) return null;
      const color = PAIR_COLORS[pairIndex % PAIR_COLORS.length];
      return (
        <li
          key={`${side}-${pair.id}-${position}`}
          className="truncate rounded border px-2 py-1 text-sm text-neutral-800"
          style={
            finished
              ? { backgroundColor: color, borderColor: color }
              : { backgroundColor: "#ffffff", borderColor: "#e5e5e5" }
          }
        >
          {finished ? (
            <span className="mr-1 text-[10px] font-semibold text-neutral-600">{pairIndex + 1}</span>
          ) : null}
          {side === "left" ? pair.left : pair.right}
        </li>
      );
    });

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        {pairs.length === 0 ? (
          <p className="text-sm text-neutral-500">No pairs yet.</p>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 overflow-auto">
            <ul className="flex flex-col gap-1" aria-label="Left column">
              {renderColumn(leftOrder, "left")}
            </ul>
            <ul className="flex flex-col gap-1" aria-label="Right column">
              {renderColumn(rightOrder, "right")}
            </ul>
          </div>
        )}
        <p className="shrink-0 text-[11px] text-neutral-400">
          {finished ? "Pairs revealed." : data.phase === "running" ? "Round running." : "Not started."}
        </p>
      </div>

      {canRespond ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2">
          <span className="text-[11px] text-neutral-500">
            {finished
              ? own === null
                ? "Round finished. No answer submitted."
                : `Round finished. Your score: ${own.score}/${own.maxScore}`
              : data.phase === "idle"
                ? "Waiting for the round to start."
                : submittedPairs === 0
                  ? "No answer yet."
                  : `${submittedPairs} of ${pairs.length} pairs submitted.`}
          </span>
          <button
            type="button"
            title="Open answer sheet"
            aria-label="Open answer sheet"
            onClick={() => setSheetOpen(true)}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-800 hover:border-neutral-400 hover:bg-neutral-50"
          >
            Open answer sheet
          </button>
        </div>
      ) : null}

      {sheetOpen ? <AnswerSheet element={element} onClose={() => setSheetOpen(false)} /> : null}
    </WidgetFrame>
  );
}
