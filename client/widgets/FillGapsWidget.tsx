import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { can } from "@shared/permissions";
import type { FillGapsAttempt, FillGapsCheck, FillGapsElement, Id, WidgetAction } from "@shared/types";
import {
  fillGapsCheckAttempts,
  fillGapsCheckHistory,
  fillGapsMaxAttempts,
  fillGapsParts,
  isActivePhase,
  isFillGapsBlankLocked,
  type FillGapsBlank,
} from "@shared/widgets";

import { emitWidgetControl } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore } from "@/store/viewportStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";
import { WidgetScore } from "@/widgets/widgetBase";

/** Live typing is sent at most this often; the local value shows immediately. */
const INPUT_PATCH_MS = 120;
/** How long the attempt hint stays after an incorrect check. */
const HINT_MS = 3000;
/** Gap between the hint bubble and the top edge of its field. */
const HINT_GAP_PX = 6;

type Pending = { value: string; sent: string | null; baseline: string };

function latestWrongCheck(checks: Record<Id, FillGapsCheck>): { id: Id; check: FillGapsCheck } | null {
  let found: { id: Id; check: FillGapsCheck } | null = null;
  for (const [id, check] of Object.entries(checks)) {
    if (check.correct) continue;
    if (found === null || check.at > found.check.at) found = { id, check };
  }
  return found;
}

/** A hint bubble anchored directly above one field; portalled so the widget frame cannot clip it. */
function HintBubble({
  anchor,
  attempts,
  answer,
  popKey,
}: {
  anchor: HTMLElement | null;
  attempts: FillGapsAttempt[];
  answer: string | undefined;
  popKey: string;
}) {
  // The hint lives in the document body, outside the canvas transform, so it scales with the board zoom by hand.
  const k = useViewportStore((s) => s.k);
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (anchor === null) {
      setBox(null);
      return;
    }
    const update = (): void => {
      const rect = anchor.getBoundingClientRect();
      setBox({ left: rect.left + rect.width / 2, top: rect.top - HINT_GAP_PX * k });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, popKey, k]);

  if (anchor === null || box === null) return null;
  // Once the blank is done without a hit the key joins the list as a final, green row.
  const hasCorrect = attempts.some((attempt) => attempt.correct);
  const rows = !hasCorrect && answer !== undefined ? [...attempts, { value: answer, correct: true }] : attempts;
  if (rows.length === 0) return null;
  return createPortal(
    <div
      key={popKey}
      role="status"
      className="widget-hint-pop pointer-events-none fixed z-[70] rounded-sm border border-line bg-surface px-2 py-1.5 text-xs shadow-sm"
      style={{
        left: box.left,
        top: box.top,
        transform: `translate(-50%, -100%) scale(${k})`,
        transformOrigin: "50% 100%",
      }}
    >
      <ul className="space-y-0.5 whitespace-nowrap">
        {rows.map((attempt, index) => {
          const shown = attempt.value.length > 0 ? attempt.value : "—";
          return (
            <li
              key={`${index}:${attempt.value}`}
              className={`flex items-center gap-1.5 ${attempt.correct ? "text-success" : "text-danger"}`}
            >
              <span aria-hidden="true" className="inline-block h-1 w-1 shrink-0 rounded-full bg-current" />
              <span>{shown}</span>
            </li>
          );
        })}
      </ul>
    </div>,
    document.body,
  );
}

export function FillGapsWidget({ element }: { element: FillGapsElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const online = connection === "online";

  const entries = data.entries ?? {};
  const checks = data.checks ?? {};
  const maxAttempts = fillGapsMaxAttempts(data);
  const editable = isActivePhase(data.phase) && canRespond && online;

  // Unsent local edits live in a ref so a keystroke does not wait for the server round trip.
  const pendingRef = useRef<Record<Id, Pending>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Server actions are chained so a check never overtakes the typing it follows.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const inputRefs = useRef(new Map<Id, HTMLInputElement>());
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [hoveredBlank, setHoveredBlank] = useState<Id | null>(null);
  const [hintAnchor, setHintAnchor] = useState<HTMLInputElement | null>(null);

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
      enqueue({ type: "fill-gaps.input", blankId, value: sent }, () => {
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

  const parts = fillGapsParts(data.template);
  const blanks: FillGapsBlank[] = parts.flatMap((part) => (part.kind === "blank" ? [part.blank] : []));
  const results = blanks.map((blank) => checks[blank.id]);
  const score = results.reduce((sum, result) => sum + (result?.correct ? 1 : 0), 0);
  const solvedAll = blanks.length > 0 && results.every((result) => result?.correct === true);

  const valueOf = (blankId: Id): string => {
    const pending = pendingRef.current[blankId];
    return pending !== undefined ? pending.value : (entries[blankId] ?? "");
  };

  const onType = (blankId: Id, value: string): void => {
    if (!editable || isFillGapsBlankLocked(checks[blankId], maxAttempts)) return;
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
    if (!editable || isFillGapsBlankLocked(checks[blankId], maxAttempts) || value.trim().length === 0) return;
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
    enqueue({ type: "fill-gaps.check", blankId, value }, () => {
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
  const hint =
    hoveredBlank !== null && hoveredCheck !== undefined
      ? { id: hoveredBlank, check: hoveredCheck }
      : hintFresh
        ? { id: wrong.id, check: wrong.check }
        : null;

  // The hint floats directly above its own field: re-resolve the anchor whenever the target changes.
  const hintId = hint?.id ?? null;
  useEffect(() => {
    setHintAnchor(hintId === null ? null : (inputRefs.current.get(hintId) ?? null));
  }, [hintId, hintTick, checks]);

  const hintAttempts = useMemo(
    () => (hint === null ? [] : fillGapsCheckHistory(hint.check, entries[hint.id])),
    [hint, entries],
  );
  // The answer key only reaches students once the blank is locked after its last attempt.
  const hintAnswer = hint !== null && isFillGapsBlankLocked(hint.check, maxAttempts) ? hint.check.answer : undefined;

  const fieldClass = (blankId: Id): string => {
    const result = checks[blankId];
    if (result === undefined) return "border-line-strong bg-surface text-ink";
    return result.correct
      ? "border-success bg-success-soft text-success"
      : "border-danger bg-danger-soft text-danger";
  };

  return (
    <WidgetFrame
      element={element}
      footer={
        blanks.length > 0 ? (
          <WidgetScore value={score} max={blanks.length} done={solvedAll} />
        ) : undefined
      }
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <HintBubble
          anchor={hintAnchor}
          attempts={hintAttempts}
          answer={hintAnswer}
          popKey={`${hint?.id ?? ""}:${hint?.check.at ?? 0}`}
        />
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
          {blanks.length === 0 ? (
            <p className="text-sm text-ink-muted">No blanks yet. Add ___ blanks in the inspector.</p>
          ) : (
            <>
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                Fill the gaps · Type and press Enter to check
              </p>
              <div className="whitespace-pre-wrap text-sm leading-loose text-ink">
                {parts.map((part, index) => {
                  if (part.kind === "text") return <span key={`t-${index}`}>{part.text}</span>;
                  const blankId = part.blank.id;
                  const value = valueOf(blankId);
                  const result = checks[blankId];
                  const locked = isFillGapsBlankLocked(result, maxAttempts);
                  const canType = editable && !locked;
                  const left = result === undefined ? maxAttempts : Math.max(0, maxAttempts - fillGapsCheckAttempts(result));
                  const history = result === undefined ? [] : fillGapsCheckHistory(result, entries[blankId]);
                  const recentHistory = history.slice(-maxAttempts);
                  return (
                    <span key={blankId} className="inline-flex items-center gap-0.5 align-baseline">
                      <input
                        ref={(node) => {
                          if (node) inputRefs.current.set(blankId, node);
                          else inputRefs.current.delete(blankId);
                        }}
                        type="text"
                        value={value}
                        aria-label={`Blank ${index + 1}`}
                        placeholder="…"
                        readOnly={!canType}
                        aria-disabled={!canType || undefined}
                        tabIndex={canType ? 0 : -1}
                        data-interactive
                        onChange={(event) => {
                          if (!canType) return;
                          onType(blankId, event.target.value);
                        }}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key !== "Enter" || !canType) return;
                          event.preventDefault();
                          check(blankId, event.currentTarget.value);
                        }}
                        onPointerEnter={() => {
                          if (result !== undefined) setHoveredBlank(blankId);
                        }}
                        onPointerLeave={() => setHoveredBlank((current) => (current === blankId ? null : current))}
                        className={[
                          "mx-1 inline-block w-28 rounded border px-1.5 py-0.5 text-sm align-baseline outline-none transition-colors duration-200 focus:border-accent",
                          canType ? "cursor-text" : "cursor-default",
                          fieldClass(blankId),
                        ].join(" ")}
                      />
                      {maxAttempts > 1 ? (
                        <span
                          title={`${left} of ${maxAttempts} attempts left`}
                          aria-label={`${left} of ${maxAttempts} attempts left`}
                          className="mx-1 inline-flex h-5 w-1 shrink-0 flex-col gap-px overflow-hidden rounded-full align-middle"
                        >
                          {Array.from({ length: maxAttempts }, (_, slot) => {
                            // One segment per attempt, oldest at the bottom: wrong tries stay red, the
                            // successful try turns green, and unused attempts stay neutral. Slice from
                            // the end so lowering the limit keeps the most recent tries visible.
                            const attempt = recentHistory[slot];
                            const tone =
                              attempt === undefined ? "bg-line" : attempt.correct ? "bg-success" : "bg-danger";
                            return <span key={slot} className={`block min-h-0 flex-1 rounded-full ${tone}`} />;
                          }).reverse()}
                        </span>
                      ) : null}
                    </span>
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
