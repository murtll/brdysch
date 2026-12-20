import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, X } from "lucide-react";

import type {
  ClozeElement,
  Id,
  MatchPair,
  MatchingElement,
  QuizElement,
  ScrambleElement,
  WidgetAggregate,
  WidgetResponse,
  WidgetResponsePayload,
  WidgetVerdict,
} from "@shared/types";
import { clozeParts, scrambleTiles, type ClozeBlank } from "@shared/widgets";

import { getWidgetResponses } from "@/api/widgets";
import { emitWidgetRespond } from "@/realtime/socket";
import { useAuthStore } from "@/store/authStore";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";

export type AnswerSheetElement = QuizElement | MatchingElement | ScrambleElement | ClozeElement;

export interface AnswerSheetProps {
  element: AnswerSheetElement;
  onClose: () => void;
}

type SubmitResponse = (payload: WidgetResponsePayload) => Promise<WidgetVerdict | null>;

interface PanelProps<E extends AnswerSheetElement> {
  element: E;
  own: WidgetResponse | null;
  submitting: boolean;
  submit: SubmitResponse;
  verdict?: WidgetVerdict | null;
}

function sheetTitle(element: AnswerSheetElement): string {
  const title = element.data.title.trim();
  return title.length > 0 ? title : "Widget";
}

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

export function AnswerSheet({ element, onClose }: AnswerSheetProps) {
  const boardId = useBoardStore((s) => s.boardId);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const pushToast = useUiStore((s) => s.pushToast);
  const [data, setData] = useState<{ responses: WidgetResponse[]; aggregate: WidgetAggregate } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verdict, setVerdict] = useState<WidgetVerdict | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    if (!boardId) return;
    try {
      const result = await getWidgetResponses(boardId, element.id);
      setData(result);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [boardId, element.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The modal owns the keyboard: canvas shortcuts must not fire underneath it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const submit = useCallback<SubmitResponse>(
    async (payload) => {
      setSubmitting(true);
      try {
        const ack = await emitWidgetRespond(element.id, payload);
        if (ack.ok) {
          setStale(false);
          setVerdict(ack.verdict ?? null);
          await refresh();
          return ack.verdict ?? null;
        }
        if (ack.error === "conflict") {
          setStale(true);
          await refresh();
          return null;
        }
        pushToast(ack.error === "forbidden" ? "You cannot answer this widget" : "Could not save your answer", "error");
        return null;
      } catch {
        pushToast("Could not save your answer", "error");
        return null;
      } finally {
        setSubmitting(false);
      }
    },
    [element.id, pushToast, refresh],
  );

  const own = data === null || userId === null ? null : (data.responses.find((row) => row.userId === userId) ?? null);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${sheetTitle(element)} answer sheet`}
        className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-lg bg-white shadow-xl"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-neutral-200 px-4 py-3">
          <h2 className="truncate text-sm font-semibold text-neutral-900">{sheetTitle(element)}</h2>
          <span className="text-[10px] font-medium uppercase tracking-wider text-neutral-400">Answer sheet</span>
          <button
            type="button"
            title="Close answer sheet"
            aria-label="Close answer sheet"
            onClick={onClose}
            className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        {stale ? (
          <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
            This round has changed.
          </p>
        ) : null}

        {loading ? (
          <p className="px-4 py-6 text-sm text-neutral-500">Loading your answers…</p>
        ) : loadFailed ? (
          <div className="flex items-center gap-3 px-4 py-6">
            <p className="text-sm text-neutral-600">Could not load your answers.</p>
            <button
              type="button"
              title="Retry loading answers"
              aria-label="Retry loading answers"
              onClick={() => void refresh()}
              className="rounded border border-neutral-300 px-2 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
            >
              Retry
            </button>
          </div>
        ) : element.kind === "quiz" ? (
          <QuizPanel element={element} own={own} submitting={submitting} submit={submit} verdict={verdict} />
        ) : element.kind === "matching" ? (
          <MatchingPanel element={element} own={own} submitting={submitting} submit={submit} />
        ) : element.kind === "cloze" ? (
          <ClozePanel element={element} own={own} submitting={submitting} submit={submit} verdict={verdict} />
        ) : (
          <ScramblePanel element={element} own={own} submitting={submitting} submit={submit} verdict={verdict} />
        )}
      </div>
    </div>,
    document.body,
  );
}

function PanelShell({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3">{children}</div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-neutral-200 px-4 py-3">{action}</div>
    </>
  );
}

function Waiting({ children }: { children?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center">
      <p className="text-sm font-medium text-neutral-700">Waiting for the teacher to start</p>
      {children}
    </div>
  );
}

function Score({ own }: { own: WidgetResponse | null }) {
  if (own === null) return null;
  return (
    <p className="text-sm font-medium text-neutral-800">
      Your score: {own.score}/{own.maxScore}
    </p>
  );
}

function quizAnswersFrom(own: WidgetResponse | null): Record<Id, number> {
  const answers: Record<Id, number> = {};
  if (own === null || own.payload.kind !== "quiz") return answers;
  for (const answer of own.payload.answers) answers[answer.questionId] = answer.choiceIndex;
  return answers;
}

function QuizPanel({ element, own, submitting, submit, verdict }: PanelProps<QuizElement>) {
  const { questions, phase } = element.data;
  const [answers, setAnswers] = useState<Record<Id, number>>(() => quizAnswersFrom(own));
  const editable = phase === "running";
  const revealed = phase === "revealed" || phase === "finished";
  const answered = Object.keys(answers).length;
  const verdictOf = (questionId: Id): boolean | null => {
    if (!verdict) return null;
    const detail = verdict.details.find((entry) => entry.id === questionId);
    return detail ? detail.correct : null;
  };

  const action = (
    <>
      <span className="text-[11px] text-neutral-500">
        {answered} of {questions.length} answered
      </span>
      <button
        type="button"
        title="Submit answers"
        aria-label="Submit answers"
        disabled={!editable || submitting || answered === 0}
        onClick={() =>
          void submit({
            kind: "quiz",
            answers: questions
              .filter((question) => answers[question.id] !== undefined)
              .map((question) => ({ questionId: question.id, choiceIndex: answers[question.id] ?? 0 })),
          })
        }
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Submit answers
      </button>
    </>
  );

  return (
    <PanelShell action={action}>
      {questions.length === 0 ? (
        <p className="text-sm text-neutral-500">This quiz has no questions yet.</p>
      ) : phase === "idle" ? (
        <Waiting>
          <p className="text-xs text-neutral-500">{questions.length} questions will appear here.</p>
        </Waiting>
      ) : (
        <>
          {questions.map((question, index) => (
            <fieldset key={question.id} className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium text-neutral-900">
                {index + 1}. {question.prompt}
              </legend>
              {question.choices.map((choice, choiceIndex) => {
                const correct = revealed && choiceIndex === question.correctIndex;
                const chosen = answers[question.id] === choiceIndex;
                const checked = verdictOf(question.id) !== null && chosen;
                const wrongPick = checked && verdictOf(question.id) === false;
                return (
                  <label
                    key={choiceIndex}
                    className={[
                      "flex cursor-pointer items-center gap-2 rounded border px-2 py-1 text-sm",
                      correct || (checked && verdictOf(question.id) === true)
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                        : wrongPick
                          ? "border-red-300 bg-red-50 text-red-900"
                          : "border-neutral-200 text-neutral-800",
                      !editable ? "cursor-default" : "",
                    ].join(" ")}
                  >
                    <input
                      type="radio"
                      name={question.id}
                      value={choiceIndex}
                      checked={answers[question.id] === choiceIndex}
                      disabled={!editable}
                      onChange={() => setAnswers((prev) => ({ ...prev, [question.id]: choiceIndex }))}
                      aria-label={`${question.prompt} — choice ${choice}`}
                    />
                    <span className="min-w-0 flex-1">{choice}</span>
                    {correct || (checked && verdictOf(question.id) === true) ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                    ) : wrongPick ? (
                      <X className="h-3.5 w-3.5 text-red-500" aria-hidden />
                    ) : null}
                  </label>
                );
              })}
            </fieldset>
          ))}
          {verdict ? <Score own={own} /> : null}
          {phase === "finished" ? <Score own={own} /> : null}
          {phase === "revealed" ? <p className="text-xs text-neutral-500">Correct answers are shown on the board.</p> : null}
        </>
      )}
    </PanelShell>
  );
}

function matchingFrom(own: WidgetResponse | null): Record<Id, Id> {
  const matches: Record<Id, Id> = {};
  if (own === null || own.payload.kind !== "matching") return matches;
  for (const match of own.payload.matches) matches[match.leftId] = match.rightId;
  return matches;
}

function MatchingPanel({ element, own, submitting, submit, verdict }: PanelProps<MatchingElement>) {
  const { pairs, phase } = element.data;
  const editable = phase === "running";
  const [matches, setMatches] = useState<Record<Id, Id>>(() => matchingFrom(own));
  const [selectedLeft, setSelectedLeft] = useState<Id | null>(null);

  const identity = pairs.map((_, index) => index);
  const leftPairs = (element.data.leftOrder.length === pairs.length ? element.data.leftOrder : identity)
    .map((index) => pairs[index])
    .filter((pair): pair is MatchPair => pair !== undefined);
  const rightPairs = (element.data.rightOrder.length === pairs.length ? element.data.rightOrder : identity)
    .map((index) => pairs[index])
    .filter((pair): pair is MatchPair => pair !== undefined);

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
  const complete = leftPairs.length > 0 && leftPairs.every((pair) => matches[pair.id] !== undefined);

  const action = (
    <>
      <span className="text-[11px] text-neutral-500">
        {pairedCount} of {leftPairs.length} paired
      </span>
      <button
        type="button"
        title="Submit matches"
        aria-label="Submit matches"
        disabled={!editable || submitting || !complete}
        onClick={() =>
          void submit({
            kind: "matching",
            matches: Object.entries(matches).map(([leftId, rightId]) => ({ leftId, rightId })),
          })
        }
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Submit matches
      </button>
    </>
  );

  return (
    <PanelShell action={action}>
      {pairs.length === 0 ? (
        <p className="text-sm text-neutral-500">This widget has no pairs yet.</p>
      ) : phase === "idle" ? (
        <Waiting>
          <p className="text-xs text-neutral-500">{pairs.length} pairs will appear here.</p>
        </Waiting>
      ) : (
        <>
          <p className="text-xs text-neutral-500">Pick an item on the left, then its partner on the right.</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              {leftPairs.map((pair) => {
                const paired = matches[pair.id] !== undefined;
                return (
                  <button
                    key={pair.id}
                    type="button"
                    title={`Match ${pair.left}`}
                    aria-label={`Match ${pair.left}`}
                    aria-pressed={selectedLeft === pair.id || paired}
                    disabled={!editable}
                    onClick={() => pickLeft(pair.id)}
                    className={[
                      "truncate rounded border px-2 py-1 text-left text-sm",
                      paired ? "border-blue-300 bg-blue-50 text-blue-900" : "border-neutral-200 bg-white text-neutral-800",
                      selectedLeft === pair.id ? "ring-2 ring-blue-400" : "",
                      !editable ? "cursor-default opacity-90" : "",
                    ].join(" ")}
                  >
                    {pair.left}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-col gap-1">
              {rightPairs.map((pair) => {
                const paired = leftOf(pair.id) !== null;
                return (
                  <button
                    key={pair.id}
                    type="button"
                    title={`Match ${pair.right}`}
                    aria-label={`Match ${pair.right}`}
                    aria-pressed={paired}
                    disabled={!editable}
                    onClick={() => pickRight(pair.id)}
                    className={[
                      "flex items-center gap-1 truncate rounded border px-2 py-1 text-left text-sm",
                      paired ? "border-blue-300 bg-blue-50 text-blue-900" : "border-neutral-200 bg-white text-neutral-800",
                      !editable ? "cursor-default opacity-90" : "",
                    ].join(" ")}
                  >
                    {paired ? <ArrowRight className="h-3 w-3 shrink-0" aria-hidden /> : null}
                    <span className="truncate">{pair.right}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {phase === "finished" || verdict ? <Score own={own} /> : null}
          {verdict ? (
            <p className="text-xs text-neutral-500">
              {verdict.score}/{verdict.maxScore} pairs matched correctly.
            </p>
          ) : null}
        </>
      )}
    </PanelShell>
  );
}

function scrambleFrom(own: WidgetResponse | null): Record<Id, string> {
  const saved: Record<Id, string> = {};
  if (own === null || own.payload.kind !== "scramble") return saved;
  for (const entry of own.payload.items) saved[entry.itemId] = entry.response;
  return saved;
}

function ScramblePanel({ element, own, submitting, submit, verdict }: PanelProps<ScrambleElement>) {
  const { items, index, phase } = element.data;
  const item = items[index] ?? null;
  const editable = phase === "running";
  const [saved, setSaved] = useState<Record<Id, string>>(() => scrambleFrom(own));
  const [typed, setTyped] = useState("");
  const [localIndex, setLocalIndex] = useState(index);

  const itemId = item?.id ?? "";
  const itemPrompt = item?.prompt ?? "";
  const tiles = useMemo(() => (itemPrompt.length === 0 ? [] : scrambleTiles(itemPrompt, Math.random)), [itemId, itemPrompt]);

  const isLast = localIndex >= items.length - 1 || phase === "revealed";
  const verdictOfItem = (id: Id): boolean | null => {
    if (!verdict) return null;
    const detail = verdict.details.find((entry) => entry.id === id);
    return detail ? detail.correct : null;
  };

  useEffect(() => {
    setTyped("");
    setLocalIndex(index);
  }, [index]);

  // Once all items are saved the student sees their results without waiting for the teacher.
  const answeredCount = items.filter((entry) => (saved[entry.id] ?? "").trim().length > 0).length;
  const allDone = items.length > 0 && answeredCount >= items.length;

  const tapTile = (tile: string): void => {
    if (!editable) return;
    setTyped((prev) => (prev.length === 0 ? tile : `${prev} ${tile}`));
  };

  const save = (): void => {
    if (item === null || typed.trim().length === 0) return;
    const next = { ...saved, [item.id]: typed.trim() };
    setSaved(next);
    void submit({
      kind: "scramble",
      items: Object.entries(next)
        .filter(([, response]) => response.trim().length > 0)
        .map(([entryId, response]) => ({ itemId: entryId, response })),
    }).then((result) => {
      if (result === null) return;
      const correct = result.details.find((entry) => entry.id === item.id)?.correct;
      if (correct && !isLast && Object.keys(next).length >= localIndex + 1) {
        setLocalIndex((current) => Math.min(current + 1, items.length - 1));
      }
    });
  };

  const action = (
    <>
      <span className="text-[11px] text-neutral-500">
        Answer {items.length === 0 ? 0 : Math.min(localIndex + 1, items.length)} of {items.length}
      </span>
      <button
        type="button"
        title="Check answer"
        aria-label="Check answer"
        disabled={!editable || submitting || typed.trim().length === 0}
        onClick={save}
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Check answer
      </button>
    </>
  );

  return (
    <PanelShell action={action}>
      {item === null ? (
        <Waiting>
          <p className="text-xs text-neutral-500">No items yet.</p>
        </Waiting>
      ) : phase === "idle" ? (
        <Waiting>
          <p className="text-xs text-neutral-500">Item 1 of {items.length} will appear here.</p>
        </Waiting>
      ) : allDone && phase === "running" ? (
        <>
          <p className="text-sm font-medium text-neutral-900">All items answered — nice work.</p>
          <Score own={own} />
          <p className="text-xs text-neutral-500">
            {items.map((entry) => {
              const correct = verdictOfItem(entry.id);
              return (
                <span key={entry.id} className="mr-2 inline-flex items-center gap-1">
                  {correct === true ? <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden /> : null}
                  {correct === false ? <X className="h-3.5 w-3.5 text-red-500" aria-hidden /> : null}
                  {saved[entry.id] ?? "—"}
                </span>
              );
            })}
          </p>
        </>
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
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={typed}
              disabled={!editable}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  save();
                }
              }}
              placeholder="Type the correct sentence, or tap words above"
              title="Your answer"
              aria-label="Your answer"
              className="w-full rounded border border-neutral-300 px-2 py-1 text-sm text-neutral-900 disabled:bg-neutral-50"
            />
          </div>
          {verdictOfItem(item.id) !== null ? (
            <p
              className={`text-xs font-medium ${verdictOfItem(item.id) ? "text-emerald-700" : "text-red-600"}`}
            >
              {verdictOfItem(item.id) ? "Correct" : `Not quite — try again`}
            </p>
          ) : null}
          {phase === "revealed" ? <p className="text-sm font-medium text-emerald-700">Answer: {item.answer}</p> : null}
        </>
      )}
      {phase === "revealed" ? <Score own={own} /> : null}
    </PanelShell>
  );
}

function clozeFrom(own: WidgetResponse | null): Record<Id, string> {
  const saved: Record<Id, string> = {};
  if (own === null || own.payload.kind !== "cloze") return saved;
  for (const entry of own.payload.answers) saved[entry.blankId] = entry.response;
  return saved;
}

function ClozePanel({ element, own, submitting, submit, verdict }: PanelProps<ClozeElement>) {
  const { template, phase } = element.data;
  const parts = clozeParts(template);
  const blanks: ClozeBlank[] = parts.flatMap((part) => (part.kind === "blank" ? [part.blank] : []));
  const editable = phase === "running";
  const revealed = phase === "revealed" || phase === "finished";
  const [answers, setAnswers] = useState<Record<Id, string>>(() => clozeFrom(own));

  const answered = blanks.filter((blank) => (answers[blank.id] ?? "").trim().length > 0).length;
  const verdictOf = (blankId: Id): boolean | null => {
    if (!verdict) return null;
    const detail = verdict.details.find((entry) => entry.id === blankId);
    return detail ? detail.correct : null;
  };
  const allAnswered = blanks.length > 0 && answered >= blanks.length;

  const action = (
    <>
      <span className="text-[11px] text-neutral-500">
        {answered} of {blanks.length} blanks filled
      </span>
      <button
        type="button"
        title="Submit answers"
        aria-label="Submit answers"
        disabled={!editable || submitting || answered === 0}
        onClick={() =>
          void submit({
            kind: "cloze",
            answers: blanks
              .map((blank) => ({ blankId: blank.id, response: answers[blank.id] ?? "" }))
              .filter((entry) => entry.response.trim().length > 0),
          })
        }
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Submit answers
      </button>
    </>
  );

  return (
    <PanelShell action={action}>
      {blanks.length === 0 ? (
        <p className="text-sm text-neutral-500">This cloze has no blanks yet.</p>
      ) : phase === "idle" ? (
        <Waiting>
          <p className="text-xs text-neutral-500">{blanks.length} blanks will appear here.</p>
        </Waiting>
      ) : (
        <>
          <p className="whitespace-pre-wrap text-sm leading-loose text-neutral-900">
            {parts.map((part, index) => {
              if (part.kind === "text") return <span key={`t-${index}`}>{part.text}</span>;
              const value = answers[part.blank.id] ?? "";
              if (!editable) {
                const shown = revealed && part.blank.answer.length > 0 ? part.blank.answer : value || "…";
                return (
                  <span
                    key={part.blank.id}
                    className="mx-1 inline-block min-w-20 border-b-2 border-neutral-400 px-1 text-center text-sm"
                  >
                    {shown}
                  </span>
                );
              }
              return (
                <input
                  key={part.blank.id}
                  type="text"
                  value={value}
                  aria-label={`Blank ${index + 1}`}
                  onChange={(event) => setAnswers((prev) => ({ ...prev, [part.blank.id]: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    if (!submitting && answered > 0) {
                      void submit({
                        kind: "cloze",
                        answers: blanks
                          .map((blank) => ({ blankId: blank.id, response: answers[blank.id] ?? "" }))
                          .filter((entry) => entry.response.trim().length > 0),
                      });
                    }
                  }}
                  className={[
                    "mx-1 inline-block w-28 rounded border px-1.5 py-0.5 text-sm text-neutral-900",
                    verdictOf(part.blank.id) === true
                      ? "border-emerald-400 bg-emerald-50"
                      : verdictOf(part.blank.id) === false
                        ? "border-red-300 bg-red-50"
                        : "border-neutral-300",
                  ].join(" ")}
                />
              );
            })}
          </p>
          {(phase === "finished" || (allAnswered && verdict !== null && verdict !== undefined)) ? <Score own={own} /> : null}
          {revealed ? <p className="text-xs text-neutral-500">Correct answers are shown.</p> : null}
        </>
      )}
    </PanelShell>
  );
}
