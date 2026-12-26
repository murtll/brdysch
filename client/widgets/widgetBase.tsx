// Shared base for every widget: kind metadata, the common control set (Reset and friends), the
// control runner and the score footer. Widgets supply only their own kind-specific extras so the
// shared chrome never drifts between widgets.

import {
  ArrowLeftRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  FileText,
  Grid2x2,
  Layers,
  ListChecks,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  SkipForward,
  Timer,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

import type { ApiErrorCode, Id, WidgetAction, WidgetElement, WidgetKind } from "@shared/types";

import { emitWidgetControl } from "@/realtime/socket";
import { useUiStore } from "@/store/uiStore";

export const WIDGET_KIND_META: { [K in WidgetKind]: { label: string; icon: LucideIcon } } = {
  quiz: { label: "Quiz", icon: ListChecks },
  flashcards: { label: "Flashcards", icon: Layers },
  wheel: { label: "Wheel", icon: CircleDot },
  matching: { label: "Matching", icon: Grid2x2 },
  scramble: { label: "Scramble", icon: ArrowLeftRight },
  "fill-gaps": { label: "Fill the gaps", icon: FileText },
  timer: { label: "Timer", icon: Timer },
  vocab: { label: "Vocabulary", icon: BookOpen },
};

/** User-facing text for a rejected widget control ack; callers supply their own generic fallback. */
export const WIDGET_CONTROL_ERROR_TEXT: Partial<Record<ApiErrorCode, string>> = {
  forbidden: "Only teachers can control this widget",
  conflict: "That control is not available right now",
  not_found: "This widget no longer exists",
  validation_error: "That control was rejected",
  board_full: "This board is full",
};

export interface ControlSpec {
  action: WidgetAction;
  label: string;
  icon: LucideIcon;
  disabled: boolean;
}

/** Runs one widget control from the toolbar or the inspector, with shared pending/error handling. */
export function useWidgetControl(elementId: Id): {
  pending: string | null;
  run: (action: WidgetAction) => void;
} {
  const pushToast = useUiStore((s) => s.pushToast);
  const [pending, setPending] = useState<string | null>(null);

  const run = (action: WidgetAction): void => {
    if (pending !== null) return;
    setPending(action.type);
    emitWidgetControl(elementId, action)
      .then((ack) => {
        if (!ack.ok) pushToast(WIDGET_CONTROL_ERROR_TEXT[ack.error] ?? "Could not update the widget", "error");
      })
      .catch(() => pushToast("Could not update the widget", "error"))
      .finally(() => setPending(null));
  };

  return { pending, run };
}

/** Every widget kind has a reset action; the map keeps the shared Reset control type-safe. */
const RESET_ACTIONS: Record<WidgetKind, WidgetAction> = {
  quiz: { type: "quiz.reset" },
  flashcards: { type: "flashcards.reset" },
  wheel: { type: "wheel.reset" },
  matching: { type: "matching.reset" },
  scramble: { type: "scramble.reset" },
  "fill-gaps": { type: "fill-gaps.reset" },
  timer: { type: "timer.reset" },
  vocab: { type: "vocab.reset" },
};

/** The one Reset control every widget has; kinds never spell it out themselves. */
export function resetControl(element: WidgetElement): ControlSpec {
  return { action: RESET_ACTIONS[element.kind], label: "Reset", icon: RotateCcw, disabled: false };
}

/** Kind-specific controls only; `controlSpecs` appends the shared base controls. */
function kindControls(element: WidgetElement): ControlSpec[] {
  switch (element.kind) {
    case "quiz": {
      const { phase } = element.data;
      const running = phase === "running" || phase === "idle";
      const total = element.data.questions.length;
      const atFirst = element.data.currentIndex <= 0;
      const atLast = element.data.currentIndex >= Math.max(0, total - 1);
      return [
        { action: { type: "quiz.prev" }, label: "Previous question", icon: ChevronLeft, disabled: !running || atFirst },
        { action: { type: "quiz.next" }, label: "Next question", icon: ChevronRight, disabled: !running || atLast },
      ];
    }
    case "flashcards": {
      const { cards } = element.data;
      const empty = cards.length === 0;
      return [
        { action: { type: "flashcards.prev" }, label: "Previous card", icon: ChevronLeft, disabled: empty },
        { action: { type: "flashcards.next" }, label: "Next card", icon: ChevronRight, disabled: empty },
        { action: { type: "flashcards.shuffle" }, label: "Shuffle deck", icon: Shuffle, disabled: cards.length < 2 },
      ];
    }
    case "wheel": {
      const { segments } = element.data;
      return [{ action: { type: "wheel.spin" }, label: "Spin wheel", icon: Play, disabled: segments.length < 2 }];
    }
    case "matching": {
      const { phase } = element.data;
      const running = phase === "running" || phase === "idle";
      return [{ action: { type: "matching.shuffle" }, label: "Shuffle pairs", icon: Shuffle, disabled: !running }];
    }
    case "scramble": {
      const { phase } = element.data;
      const running = phase === "running" || phase === "idle";
      return [{ action: { type: "scramble.next" }, label: "Next item", icon: SkipForward, disabled: !running }];
    }
    case "fill-gaps":
    case "vocab":
      return [];
    case "timer": {
      const { running } = element.data;
      const stopwatch = element.data.mode === "stopwatch";
      const noun = stopwatch ? "stopwatch" : "timer";
      return [
        { action: { type: "timer.start" }, label: `Start ${noun}`, icon: Play, disabled: running },
        { action: { type: "timer.pause" }, label: `Pause ${noun}`, icon: Pause, disabled: !running },
      ];
    }
  }
}

/** Every control for a widget: kind extras plus the shared Reset, flagged with phase rules. */
export function controlSpecs(element: WidgetElement): ControlSpec[] {
  return [...kindControls(element), resetControl(element)];
}

/** Completion mark in the control-icon style: a custom green tick, never an emoji. */
export function WidgetDoneMark() {
  return (
    <span
      role="img"
      aria-label="Complete"
      title="Complete"
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-success bg-success-soft text-success"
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

/** The one score footer used by every scored widget: "Score: s/m" (+ completion tick). */
export function WidgetScore({ value, max, done = false }: { value: number; max: number; done?: boolean }) {
  return (
    <>
      <span className="font-medium text-ink-soft">
        Score: {value}/{max}
      </span>
      {done ? <WidgetDoneMark /> : null}
    </>
  );
}
