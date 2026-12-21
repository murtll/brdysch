import { useEffect, useMemo, useState } from "react";
import { Check, X } from "lucide-react";

import { can } from "@shared/permissions";
import type { Id, QuizElement, QuizQuestion } from "@shared/types";
import { isActivePhase } from "@shared/widgets";

import { emitWidgetRespond } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";
import { useOwnResponse } from "@/widgets/useOwnResponse";

/** Completion mark in the control-icon style: a custom green tick, never an emoji. */
function QuizDoneMark() {
  return (
    <span
      role="img"
      aria-label="Quiz complete"
      title="Quiz complete"
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-emerald-300 bg-emerald-50 text-emerald-600"
    >
      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" aria-hidden="true">
        <path
          d="M3.2 8.4 L6.4 11.4 L12.8 4.6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function QuizWidget({ element }: { element: QuizElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const [picks, setPicks] = useState<Record<Id, number>>({});
  const [verdicts, setVerdicts] = useState<Record<Id, boolean>>({});
  const [refreshTick, setRefreshTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [localIndex, setLocalIndex] = useState(data.currentIndex);
  const round = data.round ?? 0;
  const own = useOwnResponse(element.id, `${round}:${refreshTick}`);

  // A reset or question edit starts a new round: clear local picks/verdicts and go back to its first question.
  useEffect(() => {
    setPicks({});
    setVerdicts({});
    setLocalIndex(data.currentIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  useEffect(() => {
    setLocalIndex(data.currentIndex);
  }, [data.currentIndex, data.phase]);

  const total = data.questions.length;
  const shownIndex = Math.min(Math.max(localIndex, 0), Math.max(total - 1, 0));
  const question = data.questions[shownIndex] ?? null;
  const isLastQuestion = shownIndex >= total - 1;
  const revealed = data.phase === "revealed";
  const acceptAnswers = isActivePhase(data.phase) || revealed;

  const ownAnswers = useMemo((): Record<Id, number> => {
    const answers: Record<Id, number> = {};
    if (own === null || own.payload.kind !== "quiz") return answers;
    for (const answer of own.payload.answers) answers[answer.questionId] = answer.choiceIndex;
    return answers;
  }, [own]);

  // The server verdict is authoritative; fall back to the stored key for answers restored on reload.
  const ownChoice = (questionId: Id): number | null => {
    const picked = picks[questionId];
    if (picked !== undefined) return picked;
    const saved = ownAnswers[questionId];
    return saved === undefined ? null : saved;
  };

  const isCorrect = (q: QuizQuestion): boolean | null => {
    const choice = ownChoice(q.id);
    if (choice === null) return null;
    if (verdicts[q.id] !== undefined) return verdicts[q.id] ?? false;
    return choice === q.correctIndex;
  };

  const verdictOf = (q: QuizQuestion): boolean | null => isCorrect(q);
  const answeredAll = total > 0 && data.questions.every((q) => ownChoice(q.id) !== null);
  const finished = answeredAll;
  const questionAnswered = question !== null && verdictOf(question) !== null;
  const showScore = own !== null && (answeredAll || (questionAnswered && isLastQuestion));

  // A click answers the question currently shown; the server stores and scores it. The card stays
  // on this question so the participant sees whether they were right and can advance deliberately.
  const answer = (questionId: Id, choiceIndex: number): void => {
    if (!canRespond || !acceptAnswers || saving || connection !== "online") return;
    const next = { ...ownAnswers, ...picks, [questionId]: choiceIndex };
    setPicks(next);
    setSaving(true);
    emitWidgetRespond(element.id, {
      kind: "quiz",
      answers: Object.entries(next).map(([id, index]) => ({ questionId: id, choiceIndex: index })),
    })
      .then((ack) => {
        if (ack.ok) {
          const nextVerdicts: Record<Id, boolean> = { ...verdicts };
          for (const detail of ack.verdict?.details ?? []) nextVerdicts[detail.id] = detail.correct;
          setVerdicts(nextVerdicts);
          setRefreshTick((tick) => tick + 1);
          return;
        }
        pushToast(ack.error === "conflict" ? "This quiz round has changed" : "Could not save your answer", "error");
      })
      .catch(() => pushToast("Could not save your answer", "error"))
      .finally(() => setSaving(false));
  };

  return (
    <WidgetFrame
      element={element}
      footer={
        showScore && own !== null ? (
          <>
            <span className="font-medium text-neutral-700">
              Your score: {own.score}/{own.maxScore}
            </span>
            {finished ? <QuizDoneMark /> : null}
          </>
        ) : undefined
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
        {total === 0 ? (
          <p className="text-sm text-neutral-500">No questions yet.</p>
        ) : question === null ? (
          <p className="text-sm text-neutral-500">No questions yet.</p>
        ) : (
          <>
            <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
              Question {shownIndex + 1}/{total}
            </p>
            <p className="text-sm font-medium text-neutral-900">{question.prompt}</p>
            <ul className="flex flex-col gap-1">
              {question.choices.map((choice, index) => {
                const picked = ownChoice(question.id) === index;
                const answered = ownChoice(question.id) !== null;
                const correctPick = picked && verdictOf(question) === true;
                const wrongPick = picked && verdictOf(question) === false;
                const showCorrect = revealed && index === question.correctIndex;
                const clickable = canRespond && acceptAnswers && !saving && connection === "online" && !answered;
                return (
                  <li key={index}>
                    <button
                      type="button"
                      disabled={!clickable}
                      aria-pressed={picked}
                      aria-label={`${String.fromCharCode(65 + index)}. ${choice}`}
                      onClick={() => answer(question.id, index)}
                      className={[
                        "flex w-full items-center gap-2 rounded border px-2 py-1 text-left text-sm transition-colors",
                        correctPick || showCorrect
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                          : wrongPick
                            ? "border-red-300 bg-red-50 text-red-900"
                            : picked
                              ? "border-blue-400 bg-blue-50 text-blue-900"
                              : "border-neutral-200 bg-white text-neutral-800",
                        clickable
                          ? "cursor-pointer hover:border-neutral-400 hover:bg-neutral-50"
                          : "cursor-default disabled:opacity-90",
                      ].join(" ")}
                    >
                      <span className="font-mono text-[11px] text-neutral-400">{String.fromCharCode(65 + index)}</span>
                      <span className="min-w-0 flex-1 truncate">{choice}</span>
                      {correctPick || showCorrect ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden /> : null}
                      {wrongPick ? <X className="h-3.5 w-3.5 shrink-0 text-red-500" aria-hidden /> : null}
                      {picked ? (
                        <span className="shrink-0 text-[10px] uppercase tracking-wide text-neutral-500">Your pick</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            {verdictOf(question) !== null && !revealed ? (
              <p
                className={`text-xs font-medium ${verdictOf(question) ? "text-emerald-700" : "text-red-600"}`}
              >
                {verdictOf(question) ? "Correct" : "Not quite"}
              </p>
            ) : null}
            {data.phase === "revealed" ? (
              <p className="text-[11px] text-emerald-700">
                Correct answer: {question.choices[question.correctIndex] ?? "—"}
              </p>
            ) : null}
            {verdictOf(question) !== null && !isLastQuestion && acceptAnswers ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  title="Next question"
                  aria-label="Next question"
                  disabled={saving}
                  onClick={() => setLocalIndex((current) => Math.min(current + 1, total - 1))}
                  className="rounded border border-neutral-900 bg-neutral-900 px-2 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next question
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </WidgetFrame>
  );
}
