import { Redo2, Undo2 } from "lucide-react";
import { can } from "@shared/permissions";
import { useBoardStore } from "@/store/boardStore";

export function UndoRedoControls() {
  const canUndo = useBoardStore((s) => s.canUndo);
  const canRedo = useBoardStore((s) => s.canRedo);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const connection = useBoardStore((s) => s.connection);
  const role = useBoardStore((s) => s.role);

  const editable =
    connection === "online" &&
    (can(role, "element:create") || can(role, "element:update") || can(role, "element:delete"));

  const buttonClass =
    "flex h-7 w-7 cursor-pointer items-center justify-center rounded-xs text-ink-soft hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div className="flex items-center gap-0.5 rounded-sm border border-line bg-surface px-1 py-0.5 shadow-sm">
      <button
        type="button"
        aria-label="Undo"
        title="Undo (Ctrl+Z)"
        disabled={!editable || !canUndo}
        className={buttonClass}
        onClick={undo}
      >
        <Undo2 size={14} />
      </button>
      <button
        type="button"
        aria-label="Redo"
        title="Redo (Ctrl+Shift+Z)"
        disabled={!editable || !canRedo}
        className={buttonClass}
        onClick={redo}
      >
        <Redo2 size={14} />
      </button>
    </div>
  );
}
