import { useEffect, useState } from "react";
import { ArrowRight, Check, X } from "lucide-react";

import { can } from "@shared/permissions";
import type { Id, MatchingElement, MatchPair, WidgetVerdict } from "@shared/types";
import { isActivePhase } from "@shared/widgets";

import { emitWidgetRespond } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";
import { useOwnResponse } from "@/widgets/useOwnResponse";

const PAIR_COLORS = ["#fde68a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#fed7aa", "#ddd6fe", "#a7f3d0", "#c7d2fe"];

function matchingFrom(own: ReturnType<typeof useOwnResponse>): Record<Id, Id> {
  const matches: Record<Id, Id> = {};
  if (own === null || own.payload.kind !== "matching") return matches;
  for (const match of own.payload.matches) matches[match.leftId] = match.rightId;
  return matches;
}

export function MatchingWidget({ element }: { element: MatchingElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const [matches, setMatches] = useState<Record<Id, Id>>({});
  const [selectedLeft, setSelectedLeft] = useState<Id | null>(null);
  const [saving, setSaving] = useState(false);
  const [verdict, setVerdict] = useState<WidgetVerdict | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const own = useOwnResponse(element.id, `${data.round}:${refreshTick}`);

  // A refreshed own response replaces the pairing but must not wipe the submit verdict shown with it.
  useEffect(() => {
    setMatches(matchingFrom(own));
  }, [own?.updatedAt]);

  // Shuffling, resetting or editing pairs starts a new round: drop the previous round's pairing.
  useEffect(() => {
    setMatches({});
    setSelectedLeft(null);
    setVerdict(null);
  }, [data.round]);

  const pairs = data.pairs;
  const identity = pairs.map((_, index) => index);
  const leftOrder = data.leftOrder.length === pairs.length ? data.leftOrder : identity;
  const rightOrder = data.rightOrder.length === pairs.length ? data.rightOrder : identity;
  const finished = data.phase === "finished";
  const editable = isActivePhase(data.phase) && canRespond && connection === "online" && !finished;

  const leftOf = (rightId: Id): Id | null => {
    const entry = Object.entries(matches).find(([, value]) => value === rightId);
    return entry === undefined ? null : entry[0];
  };

  const pickLeft = (leftId: Id): void => {
    if (!editable) return;
    if (matches[leftId] !== undefined) {
      setMatches((prev) => {
        const next = { ...prev };
        delete next[leftId];
        return next;
      });
      setSelectedLeft(null);
      return;
    }
    setSelectedLeft((prev) => (prev === leftId ? null : leftId));
  };

  const pickRight = (rightId: Id): void => {
    if (!editable) return;
    const pairedLeft = leftOf(rightId);
    if (pairedLeft !== null) {
      setMatches((prev) => {
        const next = { ...prev };
        delete next[pairedLeft];
        return next;
      });
      return;
    }
    if (selectedLeft === null) return;
    setMatches((prev) => ({ ...prev, [selectedLeft]: rightId }));
    setSelectedLeft(null);
  };

  const pairedCount = Object.keys(matches).length;
  const complete = pairs.length > 0 && pairs.every((pair) => matches[pair.id] !== undefined);

  const submit = (): void => {
    if (!editable || saving || !complete) return;
    setSaving(true);
    emitWidgetRespond(element.id, {
      kind: "matching",
      matches: Object.entries(matches).map(([leftId, rightId]) => ({ leftId, rightId })),
    })
      .then((ack) => {
        if (ack.ok) {
          setVerdict(ack.verdict ?? null);
          setRefreshTick((tick) => tick + 1);
          return;
        }
        pushToast(ack.error === "conflict" ? "This round has changed" : "Could not save your answer", "error");
      })
      .catch(() => pushToast("Could not save your answer", "error"))
      .finally(() => setSaving(false));
  };

  const verdictOf = (pairId: Id): boolean | null => {
    if (!verdict) return null;
    const detail = verdict.details.find((entry) => entry.id === pairId);
    return detail ? detail.correct : null;
  };

  const pairStyle = (pair: MatchPair): string => {
    if (finished) return "border-transparent text-neutral-800";
    const checked = verdictOf(pair.id);
    if (checked === true) return "border-emerald-300 bg-emerald-50 text-emerald-900";
    if (checked === false) return "border-red-300 bg-red-50 text-red-900";
    const paired = matches[pair.id] !== undefined || leftOf(pair.id) !== null;
    return paired ? "border-blue-300 bg-blue-50 text-blue-900" : "border-neutral-200 bg-white text-neutral-800";
  };

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        {pairs.length === 0 ? (
          <p className="text-sm text-neutral-500">No pairs yet.</p>
        ) : (
          <>
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 overflow-auto">
              <ul className="flex flex-col gap-1" aria-label="Left column">
                {leftOrder.map((pairIndex, position) => {
                  const pair = pairs[pairIndex];
                  if (pair === undefined) return null;
                  const isSelected = selectedLeft === pair.id;
                  return (
                    <li key={`left-${pair.id}-${position}`}>
                      <button
                        type="button"
                        title={`Match ${pair.left}`}
                        aria-label={`Match ${pair.left}`}
                        aria-pressed={isSelected || matches[pair.id] !== undefined}
                        disabled={!editable}
                        onClick={() => pickLeft(pair.id)}
                        className={[
                          "flex w-full items-center gap-1 truncate rounded border px-2 py-1 text-left text-sm transition-colors",
                          pairStyle(pair),
                          isSelected ? "ring-2 ring-blue-400" : "",
                          editable ? "cursor-pointer hover:border-neutral-400" : "cursor-default disabled:opacity-90",
                        ].join(" ")}
                        style={finished ? { backgroundColor: PAIR_COLORS[pairIndex % PAIR_COLORS.length] } : undefined}
                      >
                        {finished ? (
                          <span className="mr-1 text-[10px] font-semibold text-neutral-600">{pairIndex + 1}</span>
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">{pair.left}</span>
                        {verdictOf(pair.id) === true ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden /> : null}
                        {verdictOf(pair.id) === false ? <X className="h-3.5 w-3.5 shrink-0 text-red-500" aria-hidden /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <ul className="flex flex-col gap-1" aria-label="Right column">
                {rightOrder.map((pairIndex, position) => {
                  const pair = pairs[pairIndex];
                  if (pair === undefined) return null;
                  const paired = leftOf(pair.id) !== null;
                  return (
                    <li key={`right-${pair.id}-${position}`}>
                      <button
                        type="button"
                        title={`Match ${pair.right}`}
                        aria-label={`Match ${pair.right}`}
                        aria-pressed={paired}
                        disabled={!editable}
                        onClick={() => pickRight(pair.id)}
                        className={[
                          "flex w-full items-center gap-1 truncate rounded border px-2 py-1 text-left text-sm transition-colors",
                          pairStyle(pair),
                          editable ? "cursor-pointer hover:border-neutral-400" : "cursor-default disabled:opacity-90",
                        ].join(" ")}
                        style={finished ? { backgroundColor: PAIR_COLORS[pairIndex % PAIR_COLORS.length] } : undefined}
                      >
                        {paired ? <ArrowRight className="h-3 w-3 shrink-0" aria-hidden /> : null}
                        {finished ? (
                          <span className="text-[10px] font-semibold text-neutral-600">{pairIndex + 1}</span>
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">{pair.right}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
            {verdict ? (
              <p className="shrink-0 text-xs font-medium text-neutral-700">
                {verdict.score}/{verdict.maxScore} pairs matched correctly.
              </p>
            ) : null}
            {finished ? (
              <p className="shrink-0 text-xs font-medium text-neutral-700">
                {own === null ? "Round finished. No answer submitted." : `Round finished. Your score: ${own.score}/${own.maxScore}`}
              </p>
            ) : null}
          </>
        )}
      </div>

      {canRespond && !finished ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2">
          <span className="text-[11px] text-neutral-500">
            {pairedCount} of {pairs.length} paired
          </span>
          <button
            type="button"
            title="Submit matches"
            aria-label="Submit matches"
            disabled={!editable || saving || !complete}
            onClick={() => submit()}
            className="rounded border border-neutral-900 bg-neutral-900 px-2 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? "Saving…" : "Submit matches"}
          </button>
        </div>
      ) : null}
    </WidgetFrame>
  );
}
