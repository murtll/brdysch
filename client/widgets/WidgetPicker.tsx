import { useEffect } from "react";
import {
  CircleDot,
  FileText,
  Grid2x2,
  Layers,
  ListChecks,
  Shuffle,
  Timer,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { screenToWorld } from "@shared/canvas";
import type { WidgetKind } from "@shared/types";

import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore, viewportCenter } from "@/store/viewportStore";

interface WidgetOption {
  kind: WidgetKind;
  label: string;
  description: string;
  icon: LucideIcon;
}

const OPTIONS: WidgetOption[] = [
  { kind: "quiz", label: "Quiz", description: "Multiple-choice questions with live scores.", icon: ListChecks },
  { kind: "flashcards", label: "Flashcards", description: "A shared deck you flip for the class.", icon: Layers },
  { kind: "wheel", label: "Wheel", description: "Spin to pick a random student or option.", icon: CircleDot },
  { kind: "matching", label: "Matching pairs", description: "Match items across two columns.", icon: Grid2x2 },
  { kind: "scramble", label: "Word scramble", description: "Unscramble words or fill the gaps.", icon: Shuffle },
  { kind: "fill-gaps", label: "Fill the gaps", description: "A text with blanks and answer keys.", icon: FileText },
  { kind: "timer", label: "Timer", description: "Countdown for a classroom activity.", icon: Timer },
];

export function WidgetPicker() {
  const open = useUiStore((s) => s.widgetPickerOpen);
  const setOpen = useUiStore((s) => s.setWidgetPickerOpen);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, setOpen]);

  if (!open) return null;

  const addWidget = (kind: WidgetKind): void => {
    const viewport = useViewportStore.getState();
    const center = viewportCenter();
    useBoardStore.getState().createElementAt(kind, screenToWorld(viewport, center.x, center.y));
    setOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add a widget"
        className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-lg bg-white shadow-xl"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-neutral-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-neutral-900">Add a widget</h2>
          <span className="text-[10px] font-medium uppercase tracking-wider text-neutral-400">Activity</span>
          <button
            type="button"
            title="Close widget picker"
            aria-label="Close widget picker"
            onClick={() => setOpen(false)}
            className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto p-2">
          {OPTIONS.map((option) => {
            const Icon = option.icon;
            return (
              <li key={option.kind}>
                <button
                  type="button"
                  title={`Add ${option.label}`}
                  aria-label={`Add ${option.label}`}
                  onClick={() => addWidget(option.kind)}
                  className="flex w-full items-center gap-3 rounded border border-transparent px-2 py-2 text-left hover:border-neutral-200 hover:bg-neutral-50"
                >
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-neutral-100 text-neutral-700">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-neutral-900">{option.label}</span>
                    <span className="block truncate text-xs text-neutral-500">{option.description}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <footer className="shrink-0 border-t border-neutral-200 px-4 py-2 text-[11px] text-neutral-500">
          The widget is placed at the centre of your current view.
        </footer>
      </div>
    </div>
  );
}
