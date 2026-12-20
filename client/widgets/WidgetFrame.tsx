import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Eye,
  Grid2x2,
  FileText,
  Layers,
  ListChecks,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  SkipForward,
  Square,
  Timer,
  ArrowLeftRight,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { can } from "@shared/permissions";
import type { ApiErrorCode, Id, WidgetAction, WidgetAggregate, WidgetElement, WidgetKind } from "@shared/types";
import { timerModeOf } from "@shared/widgets";

import { getCachedWidgetAggregate, getWidgetResponses, subscribeWidgetAggregates } from "@/api/widgets";
import { emitWidgetControl } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";

const KIND_META: { [K in WidgetKind]: { label: string; icon: LucideIcon } } = {
  quiz: { label: "Quiz", icon: ListChecks },
  flashcards: { label: "Flashcards", icon: Layers },
  wheel: { label: "Wheel", icon: CircleDot },
  matching: { label: "Matching", icon: Grid2x2 },
  scramble: { label: "Scramble", icon: ArrowLeftRight },
  cloze: { label: "Cloze", icon: FileText },
  timer: { label: "Timer", icon: Timer },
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

/** Every control for a widget, each flagged with the phase rules that invalidate it. */
export function controlSpecs(element: WidgetElement): ControlSpec[] {
  switch (element.kind) {
    case "quiz": {
      const { phase } = element.data;
      return [
        { action: { type: "quiz.start" }, label: "Start quiz", icon: Play, disabled: phase !== "idle" },
        { action: { type: "quiz.next" }, label: "Next question", icon: SkipForward, disabled: phase !== "running" },
        { action: { type: "quiz.reveal" }, label: "Reveal answer", icon: Eye, disabled: phase !== "running" },
        { action: { type: "quiz.finish" }, label: "Finish quiz", icon: Square, disabled: phase === "finished" },
        { action: { type: "quiz.reset" }, label: "Reset quiz", icon: RotateCcw, disabled: phase === "idle" },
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
      const { segments, spinAt, resultIndex } = element.data;
      return [
        { action: { type: "wheel.spin" }, label: "Spin wheel", icon: Play, disabled: segments.length < 2 },
        {
          action: { type: "wheel.reset" },
          label: "Clear result",
          icon: RotateCcw,
          disabled: spinAt === 0 && resultIndex === null,
        },
      ];
    }
    case "matching": {
      const { phase, pairs } = element.data;
      return [
        { action: { type: "matching.start" }, label: "Start round", icon: Play, disabled: pairs.length < 2 },
        { action: { type: "matching.shuffle" }, label: "Shuffle pairs", icon: Shuffle, disabled: phase !== "running" },
        { action: { type: "matching.finish" }, label: "Finish round", icon: Square, disabled: phase !== "running" },
        { action: { type: "matching.reset" }, label: "Reset round", icon: RotateCcw, disabled: phase === "idle" },
      ];
    }
    case "scramble": {
      const { phase, items } = element.data;
      return [
        {
          action: { type: "scramble.start" },
          label: "Start scramble",
          icon: Play,
          disabled: items.length === 0 || phase === "running",
        },
        { action: { type: "scramble.next" }, label: "Next item", icon: SkipForward, disabled: phase !== "running" },
        {
          action: { type: "scramble.reveal" },
          label: "Reveal answers",
          icon: Eye,
          disabled: items.length === 0 || phase === "revealed",
        },
        { action: { type: "scramble.reset" }, label: "Reset scramble", icon: RotateCcw, disabled: phase === "idle" },
      ];
    }
    case "cloze": {
      const { phase } = element.data;
      return [
        { action: { type: "cloze.start" }, label: "Start cloze", icon: Play, disabled: phase !== "idle" },
        { action: { type: "cloze.reveal" }, label: "Reveal answers", icon: Eye, disabled: phase !== "running" },
        { action: { type: "cloze.finish" }, label: "Finish cloze", icon: Square, disabled: phase === "finished" },
        { action: { type: "cloze.reset" }, label: "Reset cloze", icon: RotateCcw, disabled: phase === "idle" },
      ];
    }
    case "timer": {
      const { running } = element.data;
      const stopwatch = timerModeOf(element.data) === "stopwatch";
      const noun = stopwatch ? "stopwatch" : "timer";
      return [
        { action: { type: "timer.start" }, label: `Start ${noun}`, icon: Play, disabled: running },
        { action: { type: "timer.pause" }, label: `Pause ${noun}`, icon: Pause, disabled: !running },
        { action: { type: "timer.reset" }, label: `Reset ${noun}`, icon: RotateCcw, disabled: false },
      ];
    }
  }
}

function showsAggregate(kind: WidgetKind): boolean {
  return kind === "quiz" || kind === "matching" || kind === "scramble" || kind === "cloze";
}

/** Live aggregate for one widget: cached value first, then REST, then socket pushes. */
export function useWidgetAggregate(elementId: Id, enabled: boolean): WidgetAggregate | null {
  const boardId = useBoardStore((s) => s.boardId);
  const [aggregate, setAggregate] = useState<WidgetAggregate | null>(null);

  useEffect(() => {
    if (!enabled) return;
    setAggregate(getCachedWidgetAggregate(elementId));
    let active = true;
    if (boardId) {
      getWidgetResponses(boardId, elementId)
        .then((result) => {
          if (active) setAggregate(result.aggregate);
        })
        .catch(() => {
          // Aggregates are advisory: the widget keeps working without them.
        });
    }
    const unsubscribe = subscribeWidgetAggregates((next) => {
      if (next.elementId === elementId) setAggregate(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [boardId, elementId, enabled]);

  return aggregate;
}

export interface WidgetFrameProps {
  element: WidgetElement;
  children: ReactNode;
}

export function WidgetFrame({ element, children }: WidgetFrameProps) {
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const [pending, setPending] = useState<string | null>(null);

  const showControls = can(role, "widget:control");
  const online = connection === "online";
  // The aggregate is class-level progress: the teacher's overview, not something a student sees.
  const aggregate = useWidgetAggregate(element.id, showControls && showsAggregate(element.kind));
  const meta = KIND_META[element.kind];
  const KindIcon = meta.icon;
  const title = element.data.title.trim().length > 0 ? element.data.title : meta.label;

  const run = (action: WidgetAction): void => {
    if (pending !== null) return;
    setPending(action.type);
    emitWidgetControl(element.id, action)
      .then((ack) => {
        if (!ack.ok) pushToast(WIDGET_CONTROL_ERROR_TEXT[ack.error] ?? "Could not update the widget", "error");
      })
      .catch(() => pushToast("Could not update the widget", "error"))
      .finally(() => setPending(null));
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm">
      <header className="flex shrink-0 items-center gap-2 border-b border-neutral-200 px-3 py-2">
        <KindIcon className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
        <h3 className="truncate text-sm font-semibold text-neutral-900">{title}</h3>
        <span className="ml-auto shrink-0 text-[10px] font-medium uppercase tracking-wider text-neutral-400">
          {meta.label}
        </span>
      </header>

      {showControls ? (
        <div
          className="flex shrink-0 flex-wrap items-center gap-1 border-b border-neutral-100 bg-neutral-50 px-2 py-1"
          role="toolbar"
          aria-label={`${title} controls`}
        >
          {controlSpecs(element).map((control) => {
            const Icon = control.icon;
            const disabled = control.disabled || !online || pending !== null;
            return (
              <button
                key={control.action.type}
                type="button"
                title={control.label}
                aria-label={control.label}
                disabled={disabled}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => run(control.action)}
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-neutral-200 bg-white text-neutral-700 transition-colors hover:border-neutral-300 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>

      {showControls && aggregate !== null ? (
        <footer className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-neutral-200 bg-neutral-50 px-3 py-1.5 text-[11px] text-neutral-600">
          <span>
            {aggregate.responded}/{aggregate.expected} answered
          </span>
          <span>
            avg {aggregate.avgScore}/{aggregate.maxScore}
          </span>
          <span>{aggregate.correctCount} perfect</span>
        </footer>
      ) : null}
    </div>
  );
}
