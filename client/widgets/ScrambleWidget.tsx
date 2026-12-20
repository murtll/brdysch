import { useState } from "react";

import { can } from "@shared/permissions";
import type { ScrambleElement } from "@shared/types";

import { useBoardStore } from "@/store/boardStore";
import { AnswerSheet } from "@/widgets/AnswerSheet";
import { WidgetFrame } from "@/widgets/WidgetFrame";

export function ScrambleWidget({ element }: { element: ScrambleElement }) {
  const data = element.data;
  const role = useBoardStore((s) => s.role);
  const canRespond = can(role, "widget:respond");
  const [sheetOpen, setSheetOpen] = useState(false);

  const total = data.items.length;
  const item = data.items[data.index] ?? null;
  const revealed = data.phase === "revealed";

  return (
    <WidgetFrame element={element}>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
        {item === null ? (
          <p className="text-sm text-neutral-500">No items yet.</p>
        ) : data.phase === "idle" ? (
          <p className="text-sm text-neutral-500">Not started. {total} items ready.</p>
        ) : (
          <>
            <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
              Item {data.index + 1}/{total} · Unscramble
            </p>
            <p className="text-lg font-medium leading-snug text-neutral-900">{item.prompt}</p>
            {revealed ? (
              <p className="text-sm font-medium text-emerald-700">Answer: {item.answer}</p>
            ) : null}
          </>
        )}
      </div>

      {canRespond ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2">
          <span className="text-[11px] text-neutral-500">
            Answer sheet: {total === 0 ? "0/0" : `${Math.min(data.index + 1, total)}/${total}`}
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
