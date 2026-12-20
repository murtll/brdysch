import { useEffect, useState } from "react";

import { can } from "@shared/permissions";
import type { ClozeElement, Id, WidgetVerdict } from "@shared/types";
import { clozeParts, type ClozeBlank } from "@shared/widgets";

import { emitWidgetRespond } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { AnswerSheet, useOwnResponse } from "@/widgets/AnswerSheet";
import { WidgetFrame } from "@/widgets/WidgetFrame";

function savedMap(own: ReturnType<typeof useOwnResponse>): Record<Id, string> {
  const saved: Record<Id, string> = {};
  if (own === null || own.payload.kind !== "cloze") return saved;
  for (const answer of own.payload.answers) saved[answer.blankId] = answer.response;
  return saved;
}

export function ClozeWidget({ element }: { element: ClozeElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const canRespond = can(role, "widget:respond");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<Id, string>>({});
  const [refreshKey, setRefreshKey] = useState<string>(data.phase);
  const [saving, setSaving] = useState(false);
  const [verdict, setVerdict] = useState<WidgetVerdict | null>(null);
  const own = useOwnResponse(element.id, refreshKey);

  useEffect(() => {
    if (data.phase === "idle") {
      setDrafts({});
      setVerdict(null);
    }
  }, [data.phase]);

  const parts = clozeParts(data.template);
  const blanks: ClozeBlank[] = parts.flatMap((part) => (part.kind === "blank" ? [part.blank] : []));
  const blankCount = blanks.length;
  const editable = data.phase === "running";
  const revealed = data.phase === "revealed" || data.phase === "finished";

  const saved = savedMap(own);
  const valueOf = (blankId: Id): string => drafts[blankId] ?? saved[blankId] ?? "";

  const submit = (): void => {
    if (!canRespond || !editable || saving || connection !== "online") return;
    const answers = blanks
      .map((blank) => ({ blankId: blank.id, response: valueOf(blank.id) }))
      .filter((entry) => entry.response.trim().length > 0);
    if (answers.length === 0) return;
    setSaving(true);
    emitWidgetRespond(element.id, { kind: "cloze", answers })
      .then((ack) => {
        if (ack.ok) {
          setVerdict(ack.verdict ?? null);
          setRefreshKey((key) => `${key}:${Date.now()}`);
          return;
        }
        pushToast(ack.error === "conflict" ? "This cloze round has changed" : "Could not save your answer", "error");
      })
      .catch(() => pushToast("Could not save your answer", "error"))
      .finally(() => setSaving(false));
  };

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
        {blankCount === 0 ? (
          <p className="text-sm text-neutral-500">No blanks yet. Add ___ blanks in the inspector.</p>
        ) : data.phase === "idle" ? (
          <p className="text-sm text-neutral-500">Not started. {blankCount} blanks ready.</p>
        ) : (
          <>
            <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
              Fill the gaps · {data.phase === "running" ? "In progress" : revealed ? "Revealed" : "Finished"}
            </p>
            <div className="whitespace-pre-wrap text-sm leading-loose text-neutral-900">
              {parts.map((part, index) => {
                if (part.kind === "text") return <span key={`t-${index}`}>{part.text}</span>;
                const value = valueOf(part.blank.id);
                if (editable && canRespond) {
                  return (
                    <input
                      key={part.blank.id}
                      type="text"
                      value={value}
                      aria-label={`Blank ${index + 1}`}
                      placeholder="…"
                      data-interactive
                      onChange={(event) =>
                        setDrafts((prev) => ({ ...prev, [part.blank.id]: event.target.value }))
                      }
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Enter") {
                          event.preventDefault();
                          submit();
                        }
                      }}
                      className="mx-1 inline-block w-24 rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-sm text-neutral-900 align-baseline outline-none focus:border-blue-400"
                    />
                  );
                }
                const correct = revealed && part.blank.answer.length > 0;
                return (
                  <span
                    key={part.blank.id}
                    className={[
                      "mx-1 inline-block min-w-20 border-b-2 px-1 text-center",
                      revealed && part.blank.answer.length > 0
                        ? "border-emerald-400 font-medium text-emerald-700"
                        : "border-neutral-400",
                    ].join(" ")}
                  >
                    {revealed ? (part.blank.answer.length > 0 ? part.blank.answer : "—") : value || "…"}
                    {correct ? null : null}
                  </span>
                );
              })}
            </div>
            {verdict ? (
              <p className="text-xs font-medium text-neutral-700">
                {verdict.score}/{verdict.maxScore} correct
              </p>
            ) : null}
            {data.phase === "finished" ? (
              <p className="text-xs font-medium text-neutral-700">
                {own === null ? "This cloze is finished." : `Your score: ${own.score}/${own.maxScore}`}
              </p>
            ) : null}
            {data.phase === "revealed" ? (
              <p className="text-[11px] text-emerald-700">Correct answers are shown above.</p>
            ) : null}
          </>
        )}
      </div>

      {canRespond ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2">
          <span className="text-[11px] text-neutral-500">
            {editable ? `${blankCount} blanks` : revealed ? "Answers revealed" : "Waiting for the teacher to start"}
          </span>
          <span className="flex items-center gap-1.5">
            <button
              type="button"
              title="Save answers"
              aria-label="Save answers"
              disabled={!editable || saving || connection !== "online"}
              onClick={() => submit()}
              className="rounded border border-neutral-900 bg-neutral-900 px-2 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save answers"}
            </button>
            <button
              type="button"
              title="Open answer sheet"
              aria-label="Open answer sheet"
              onClick={() => setSheetOpen(true)}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-800 hover:border-neutral-400 hover:bg-neutral-50"
            >
              Open answer sheet
            </button>
          </span>
        </div>
      ) : null}

      {sheetOpen ? <AnswerSheet element={element} onClose={() => setSheetOpen(false)} /> : null}
    </WidgetFrame>
  );
}
