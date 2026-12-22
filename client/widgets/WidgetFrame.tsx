import type { ReactNode } from "react";

import { can } from "@shared/permissions";
import type { WidgetElement } from "@shared/types";

import { useBoardStore } from "@/store/boardStore";
import { WIDGET_KIND_META, controlSpecs, useWidgetControl } from "@/widgets/widgetBase";

export { WIDGET_CONTROL_ERROR_TEXT, controlSpecs } from "@/widgets/widgetBase";

export interface WidgetFrameProps {
  element: WidgetElement;
  children: ReactNode;
  /** Replaces the default aggregate footer; rendered for every role, not just teachers. */
  footer?: ReactNode;
}

export function WidgetFrame({ element, children, footer }: WidgetFrameProps) {
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const { pending, run } = useWidgetControl(element.id);

  const showControls = can(role, "widget:control");
  const online = connection === "online";
  const meta = WIDGET_KIND_META[element.kind];
  const KindIcon = meta.icon;
  const title = element.data.title.trim().length > 0 ? element.data.title : meta.label;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-sm">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <KindIcon className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
        <h3 className="truncate text-sm font-semibold text-ink">{title}</h3>
        <span className="ml-auto shrink-0 text-[10px] font-medium uppercase tracking-wider text-ink-faint">
          {meta.label}
        </span>
      </header>

      {showControls ? (
        <div
          className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line bg-surface-sunken px-2 py-1"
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
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-ink-soft transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>

      {footer !== undefined ? (
        <footer className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-line bg-surface-sunken px-3 py-1.5 text-[11px] text-ink-muted">
          {footer}
        </footer>
      ) : null}
    </div>
  );
}
