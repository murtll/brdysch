import { useEffect, useState } from "react";
import { Check } from "lucide-react";

import { can } from "@shared/permissions";
import type { Id, QuizElement, WidgetVerdict } from "@shared/types";

import { emitWidgetRespond } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { AnswerSheet, useOwnResponse } from "@/widgets/AnswerSheet";
import { WidgetFrame } from "@/widgets/WidgetFrame";

export function QuizWidget({ element }: { element: QuizElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [picks, setPicks] = useState<Record<Id, number>>({});
  const [refreshKey, setRefreshKey] = useState<string>(data.phase);
  const [saving, setSaving] = useState(false);
  const [verdict, setVerdict] = useState<WidgetVerdict | null>(null);
  const [localIndex, setLocalIndex] = useState(data.currentIndex);
  const own = useOwnResponse(element.id, refreshKey);

  useEffect(() => {
    if (data.phase === "idle") {
      setPicks({});
      setVerdict(null);
    }
  }, [data.phase]);

  useEffect(() => {
    setLocalIndex(data.currentIndex);
  }, [data.currentIndex, data.phase]);

  const total = data.questions.length;
  const shownIndex = Math.min(Math.max(localIndex, 0), Math.max(total - 1, 0));
  const question = data.questions[shownIndex] ?? null;
  const isLastQuestion = shownIndex >= total - 1;
  const revealed = data.phase === "revealed" || data.phase === "finished";
  const acceptAnswers = data.phase === "running" || data.phase === "revealed";

  const ownAnswers = (): Record<Id, number> => {
    const answers: Record<Id, number> = {};
    if (own === null || own.payload.kind !== "quiz") return answers;
    for (const answer of own.payload.answers) answers[answer.questionId] = answer.choiceIndex;
    return answers;
  };

  const answeredAll = total > 0 && Object.keys({ ...ownAnswers(), ...picks }).length >= total;

  const ownChoice = (questionId: Id): number | null => {
    const picked = picks[questionId];
    if (picked !== undefined) return picked;
    const saved = ownAnswers()[questionId];
    return saved === undefined ? null : saved;
  };

  // A click on the card answers the question currently shown; the server stores and scores it.
  const answer = (questionId: Id, choiceIndex: number): void => {
    if (!canRespond || !acceptAnswers || saving || connection !== "online") return;
    const next = { ...ownAnswers(), ...picks, [questionId]: choiceIndex };
    setPicks(next);
    setSaving(true);
    emitWidgetRespond(element.id, {
      kind: "quiz",
      answers: Object.entries(next).map(([id, index]) => ({ questionId: id, choiceIndex: index })),
    })
      .then((ack) => {
        if (ack.ok) {
          setVerdict(ack.verdict ?? null);
          setRefreshKey((key) => `${key}:${Date.now()}`);
          // Move to the next question on the student's own screen without waiting for the teacher.
          if (!isLastQuestion) setLocalIndex((current) => Math.min(current + 1, total - 1));
          return;
        }
        pushToast(ack.error === "conflict" ? "This quiz round has changed" : "Could not save your answer", "error");
      })
      .catch(() => pushToast("Could not save your answer", "error"))
      .finally(() => setSaving(false));
  };

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
        {total === 0 ? (
          <p className="text-sm text-neutral-500">No questions yet.</p>
        ) : data.phase === "idle" ? (
          <p className="text-sm text-neutral-500">Not started. {total} questions ready.</p>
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
                const correct = revealed && index === question.correctIndex;
                const picked = ownChoice(question.id) === index;
                const checked = picked && verdict !== null;
                const correctPick = checked && verdict.details.find((d) => d.id === question.id)?.correct === true;
                const wrongPick = checked && verdict.details.find((d) => d.id === question.id)?.correct === false;
                const clickable = canRespond && acceptAnswers && !saving;
                return (
                  <li key={index}>
                    <button
                      type="button"
                      disabled={!clickable}
                      aria-pressed={picked}
                      aria-label={`${String.fromCharCode(65 + index)}. ${choice}`}
                      onClick={() => answer(question.id, index)}
                      className={[
                        "flex w-full items-center gap-2 rounded border px-2 py-1 text-left text-sm",
                        correct || correctPick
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
                      {correct || correctPick ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden /> : null}
                      {wrongPick ? <span className="shrink-0 text-[10px] font-medium uppercase text-red-500">Wrong</span> : null}
                      {picked ? (
                        <span className="shrink-0 text-[10px] uppercase tracking-wide text-neutral-500">Your pick</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            {data.phase === "revealed" ? (
              <p className="text-[11px] text-emerald-700">
                Correct answer: {question.choices[question.correctIndex] ?? "—"}
              </p>
            ) : null}
            {data.phase === "finished" || answeredAll ? (
              <p className="text-xs font-medium text-neutral-700">
                {own === null
                  ? "All questions answered."
                  : `Your score: ${own.score}/${own.maxScore}`}
              </p>
            ) : null}
            {verdict !== null && !answeredAll && !isLastQuestion ? (
              <p className="text-[11px] text-neutral-500">
                {verdict.details.find((d) => d.id === question?.id)?.correct ? "Correct — next question." : "Not quite — next question."}
              </p>
            ) : null}
          </>
        )}
      </div>

      {canRespond ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2">
          <span className="text-[11px] text-neutral-500">
            Answer sheet: {total === 0 ? "0/0" : `${Math.min(data.currentIndex + 1, total)}/${total}`}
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
