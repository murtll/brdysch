import { useEffect, useMemo, useState } from "react";

import { can } from "@shared/permissions";
import type { Id, ScrambleElement, WidgetVerdict } from "@shared/types";
import { isActivePhase, scrambleTiles } from "@shared/widgets";

import { emitWidgetRespond } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";
import { WidgetScore } from "@/widgets/widgetBase";
import { useOwnResponse } from "@/widgets/useOwnResponse";

function scrambleFrom(own: ReturnType<typeof useOwnResponse>): Record<Id, string> {
  const saved: Record<Id, string> = {};
  if (own === null || own.payload.kind !== "scramble") return saved;
  for (const entry of own.payload.items) saved[entry.itemId] = entry.response;
  return saved;
}

export function ScrambleWidget({ element }: { element: ScrambleElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const [saved, setSaved] = useState<Record<Id, string>>({});
  const [typed, setTyped] = useState("");
  const [localIndex, setLocalIndex] = useState(data.index);
  const [saving, setSaving] = useState(false);
  const [verdict, setVerdict] = useState<WidgetVerdict | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const round = data.round ?? 0;
  const own = useOwnResponse(element.id, `${round}:${refreshTick}`);

  const items = data.items;
  const reveal = data.phase === "revealed";
  const item = items[localIndex] ?? null;
  const itemId = item?.id ?? "";
  const itemPrompt = item?.prompt ?? "";
  const tiles = useMemo(
    () => (itemPrompt.length === 0 ? [] : scrambleTiles(itemPrompt, Math.random)),
    [itemId, itemPrompt],
  );
  const editable = isActivePhase(data.phase) && canRespond && connection === "online" && !reveal;

  useEffect(() => {
    setSaved(scrambleFrom(own));
  }, [own?.updatedAt]);

  useEffect(() => {
    setLocalIndex(data.index);
    setTyped("");
  }, [data.index]);

  // A reset or item edit starts a new round; drop the previous round's local verdict.
  useEffect(() => {
    setTyped("");
    setVerdict(null);
  }, [round]);

  const verdictOf = (id: Id): boolean | null => {
    if (!verdict) return null;
    const detail = verdict.details.find((entry) => entry.id === id);
    return detail ? detail.correct : null;
  };

  // A fresh verdict covers every submitted item; after a reload the stored response carries the score.
  const score = verdict
    ? items.reduce((sum, entry) => {
        const detail = verdict.details.find((d) => d.id === entry.id);
        return sum + (detail?.correct ? 1 : 0);
      }, 0)
    : (own?.score ?? 0);
  const solvedAll = items.length > 0 && score >= items.length;

  const tapTile = (tile: string): void => {
    if (!editable) return;
    setTyped((prev) => (prev.length === 0 ? tile : `${prev} ${tile}`));
  };

  const save = (): void => {
    if (!editable || item === null || typed.trim().length === 0 || saving) return;
    const next = { ...saved, [item.id]: typed.trim() };
    setSaved(next);
    setSaving(true);
    emitWidgetRespond(element.id, {
      kind: "scramble",
      items: Object.entries(next)
        .filter(([, response]) => response.trim().length > 0)
        .map(([entryId, response]) => ({ itemId: entryId, response })),
    })
      .then((ack) => {
        if (!ack.ok) {
          pushToast(ack.error === "conflict" ? "This round has changed" : "Could not save your answer", "error");
          return;
        }
        const nextVerdict = ack.verdict ?? null;
        setVerdict(nextVerdict);
        setRefreshTick((tick) => tick + 1);
        const correct = nextVerdict?.details.find((entry) => entry.id === item.id)?.correct === true;
        // A correct answer moves to the next item on this participant's screen.
        if (correct && localIndex < items.length - 1) {
          setLocalIndex(localIndex + 1);
          setTyped("");
        }
      })
      .catch(() => pushToast("Could not save your answer", "error"))
      .finally(() => setSaving(false));
  };

  // Typing starts a fresh check; the previous red/green mark no longer applies.
  const onType = (value: string): void => {
    setTyped(value);
    if (verdict !== null) setVerdict(null);
  };

  return (
    <WidgetFrame
      element={element}
      footer={
        items.length > 0 ? (
          <WidgetScore value={score} max={items.length} done={solvedAll} />
        ) : undefined
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
        {item === null ? (
          <p className="text-sm text-neutral-500">No items yet.</p>
        ) : (
          <>
            <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
              Item {localIndex + 1}/{items.length} · Unscramble
            </p>
            <p className="text-lg font-medium leading-snug text-neutral-900">{item.prompt}</p>
            <div className="flex flex-wrap gap-1">
              {tiles.map((tile, tileIndex) => (
                <button
                  key={`${tile}-${tileIndex}`}
                  type="button"
                  title={`Word ${tile}`}
                  aria-label={`Word ${tile}`}
                  disabled={!editable}
                  onClick={() => tapTile(tile)}
                  className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-900 hover:bg-neutral-50 disabled:cursor-default disabled:opacity-60"
                >
                  {tile}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={typed}
              disabled={!editable}
              onChange={(event) => onType(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key !== "Enter") return;
                event.preventDefault();
                save();
              }}
              placeholder="Type the correct sentence, or tap words above"
              title="Your answer"
              aria-label="Your answer"
              className={[
                "w-full rounded border px-2 py-1 text-sm text-neutral-900 disabled:bg-neutral-50",
                verdictOf(item.id) === true
                  ? "border-emerald-400 bg-emerald-50"
                  : verdictOf(item.id) === false
                    ? "border-red-300 bg-red-50"
                    : "border-neutral-300",
              ].join(" ")}
            />
            {verdictOf(item.id) === true ? (
              <p className="text-xs font-medium text-emerald-700">Correct</p>
            ) : null}
            {verdictOf(item.id) === false ? (
              <p className="text-xs font-medium text-red-600">Not quite — try again</p>
            ) : null}
            {reveal ? <p className="text-sm font-medium text-emerald-700">Answer: {item.answer}</p> : null}
          </>
        )}
      </div>

      {canRespond ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2">
          <span className="text-[11px] text-neutral-500">
            {items.length === 0 ? "" : `Item ${Math.min(localIndex + 1, items.length)} of ${items.length}`}
          </span>
          <button
            type="button"
            title="Check answer"
            aria-label="Check answer"
            disabled={!editable || saving || typed.trim().length === 0}
            onClick={() => save()}
            className="rounded border border-neutral-900 bg-neutral-900 px-2 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? "Checking…" : "Check answer"}
          </button>
        </div>
      ) : null}
    </WidgetFrame>
  );
}
