import { useEffect, useMemo, useReducer, useRef, useState } from "react";

import { can } from "@shared/permissions";
import type { ClozeCheck, ClozeElement, Id, WidgetAction } from "@shared/types";
import { clozeParts, isActivePhase, type ClozeBlank } from "@shared/widgets";

import { emitWidgetControl } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";

/** Live typing is sent at most this often; the local value shows immediately. */
const INPUT_PATCH_MS = 120;
/** How long the correct-answer hint stays after an incorrect check. */
const HINT_MS = 3000;

type Pending = { value: string; sent: string | null; baseline: string };

function latestWrongCheck(checks: Record<Id, ClozeCheck>): { id: Id; check: ClozeCheck } | null {
  let found: { id: Id; check: ClozeCheck } | null = null;
  for (const [id, check] of Object.entries(checks)) {
    if (check.correct) continue;
    if (found === null || check.at > found.check.at) found = { id, check };
  }
  return found;
}

export function ClozeWidget({ element }: { element: ClozeElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const online = connection === "online";

  const entries = data.entries ?? {};
  const checks = data.checks ?? {};
  const editable = isActivePhase(data.phase) && canRespond && online;
  const revealed = data.phase === "revealed" || data.phase === "finished";

  // Unsent local edits live in a ref so a keystroke does not wait for the server round trip.
  const pendingRef = useRef<Record<Id, Pending>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Server actions are chained so a check never overtakes the typing it follows.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [hoveredBlank, setHoveredBlank] = useState<Id | null>(null);

  const enqueue = (action: WidgetAction, onFail?: () => void): void => {
    queueRef.current = queueRef.current
      .then(() =>
        emitWidgetControl(element.id, action).then((ack) => {
          if (!ack.ok) onFail?.();
        }),
      )
      .catch(() => onFail?.());
  };

  const flush = (): void => {
    timerRef.current = null;
    for (const [blankId, pending] of Object.entries(pendingRef.current)) {
      if (pending.sent === pending.value) continue;
      pending.sent = pending.value;
      const sent = pending.value;
      enqueue({ type: "cloze.input", blankId, value: sent }, () => {
        // A rejected edit falls back to the last server value instead of leaving a phantom.
        if (pendingRef.current[blankId]?.sent === sent) {
          delete pendingRef.current[blankId];
          rerender();
        }
      });
    }
  };

  const scheduleFlush = (): void => {
    if (timerRef.current !== null) return;
    timerRef.current = setTimeout(flush, INPUT_PATCH_MS);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  // Reconcile local drafts with the server echo: a confirmed edit drops out, a newer local edit is
  // queued for the next flush, and a remote write that superseded ours wins over the stale draft.
  useEffect(() => {
    let changed = false;
    for (const [blankId, pending] of Object.entries(pendingRef.current)) {
      if (pending.sent === null) continue;
      const stored = entries[blankId] ?? "";
      if (stored === pending.sent) {
        if (pending.value === pending.sent) {
          delete pendingRef.current[blankId];
          changed = true;
        } else {
          pending.sent = null;
        }
      } else if (stored !== pending.baseline) {
        delete pendingRef.current[blankId];
        changed = true;
      }
    }
    if (changed) rerender();
  }, [entries]);

  // A reset or template edit starts a new round: drop local drafts and hover state.
  const round = data.round ?? 0;
  useEffect(() => {
    pendingRef.current = {};
    setHoveredBlank(null);
    rerender();
  }, [round]);

  const parts = clozeParts(data.template);
  const blanks: ClozeBlank[] = parts.flatMap((part) => (part.kind === "blank" ? [part.blank] : []));

  const valueOf = (blankId: Id): string => {
    const pending = pendingRef.current[blankId];
    return pending !== undefined ? pending.value : (entries[blankId] ?? "");
  };

  const onType = (blankId: Id, value: string): void => {
    if (!editable) return;
    const existing = pendingRef.current[blankId];
    pendingRef.current[blankId] = {
      value,
      sent: existing?.sent ?? null,
      baseline: existing?.baseline ?? (entries[blankId] ?? ""),
    };
    rerender();
    scheduleFlush();
  };

  const check = (blankId: Id, value: string): void => {
    if (!editable || value.trim().length === 0) return;
    flush();
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current[blankId] = {
      value,
      sent: value,
      baseline: pendingRef.current[blankId]?.baseline ?? (entries[blankId] ?? ""),
    };
    rerender();
    enqueue({ type: "cloze.check", blankId, value }, () => {
      if (pendingRef.current[blankId]?.sent === value) {
        delete pendingRef.current[blankId];
        rerender();
      }
      pushToast("Could not check your answer", "error");
    });
  };

  const wrong = useMemo(() => latestWrongCheck(checks), [checks]);
  const [hintTick, setHintTick] = useState(0);

  // Re-render once when the 3-second window after the latest wrong check closes.
  useEffect(() => {
    if (wrong === null) return;
    const elapsed = useBoardStore.getState().serverNow() - wrong.check.at;
    const remaining = HINT_MS - elapsed;
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setHintTick((tick) => tick + 1), remaining + 20);
    return () => window.clearTimeout(timer);
  }, [wrong, hintTick]);

  const now = useBoardStore.getState().serverNow();
  const hintFresh = wrong !== null && now - wrong.check.at < HINT_MS;
  const hoveredCheck = hoveredBlank !== null ? checks[hoveredBlank] : undefined;
  const hoveredWrong = hoveredBlank !== null && hoveredCheck?.correct === false;
  const hint = hoveredWrong
    ? { id: hoveredBlank, check: hoveredCheck }
    : hintFresh
      ? { id: wrong.id, check: wrong.check }
      : null;

  const fieldClass = (blankId: Id): string => {
    const result = checks[blankId];
    if (result === undefined) return "border-neutral-300 bg-white text-neutral-900";
    return result.correct
      ? "border-emerald-400 bg-emerald-50 text-emerald-900"
      : "border-red-400 bg-red-50 text-red-900";
  };

  return (
    <WidgetFrame element={element}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {hint !== null ? (
          <div className="pointer-events-none absolute left-1/2 top-2 z-20 -translate-x-1/2">
            <p
              key={`${hint.id}:${hint.check.at}`}
              role="status"
              className="widget-hint-pop whitespace-nowrap rounded-pill border border-red-200 bg-white px-3 py-1 text-xs font-medium text-red-700 shadow-md"
            >
              Correct answer: {hint.check.answer.length > 0 ? hint.check.answer : "—"}
            </p>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
          {blanks.length === 0 ? (
            <p className="text-sm text-neutral-500">No blanks yet. Add ___ blanks in the inspector.</p>
          ) : (
            <>
              <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
                Fill the gaps · {revealed ? "Answers revealed" : "Type and press Enter to check"}
              </p>
              <div className="whitespace-pre-wrap text-sm leading-loose text-neutral-900">
                {parts.map((part, index) => {
                  if (part.kind === "text") return <span key={`t-${index}`}>{part.text}</span>;
                  const blankId = part.blank.id;
                  if (revealed) {
                    const result = checks[blankId];
                    return (
                      <span
                        key={blankId}
                        className={[
                          "mx-1 inline-block min-w-20 rounded px-1 text-center font-medium",
                          result === undefined
                            ? "text-emerald-700"
                            : result.correct
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-red-50 text-red-700 line-through",
                        ].join(" ")}
                      >
                        {part.blank.answer.length > 0 ? part.blank.answer : (entries[blankId] ?? "—")}
                      </span>
                    );
                  }
                  const value = valueOf(blankId);
                  return (
                    <input
                      key={blankId}
                      type="text"
                      value={value}
                      aria-label={`Blank ${index + 1}`}
                      placeholder="…"
                      disabled={!editable}
                      data-interactive
                      onChange={(event) => onType(blankId, event.target.value)}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        check(blankId, event.currentTarget.value);
                      }}
                      onPointerEnter={() => {
                        if (checks[blankId]?.correct === false) setHoveredBlank(blankId);
                      }}
                      onPointerLeave={() => setHoveredBlank((current) => (current === blankId ? null : current))}
                      className={[
                        "mx-1 inline-block w-28 rounded border px-1.5 py-0.5 text-sm align-baseline outline-none transition-colors duration-200 focus:border-blue-400 disabled:opacity-90",
                        fieldClass(blankId),
                      ].join(" ")}
                    />
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </WidgetFrame>
  );
}
