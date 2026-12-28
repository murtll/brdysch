import { isElementLocked, isElementLockedForAll, isElementPinned } from "@shared/elements";
import { can } from "@shared/permissions";
import { readRichText, rebaseRichText, toggleWholeTextStyle, type TextStyle } from "@shared/richtext";
import { useEffect } from "react";
import { syncElementsToOsClipboard } from "@/lib/clipboard";
import { useTableBridge } from "@/elements/tableBridge";
import { selectSelectedElements, useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Board keyboard shortcuts (§9). Inert while an input/textarea/select has focus.
 * Zoom keys `+`/`-`/`0` and Space-pan belong to the canvas viewport controls; copy/paste OS sync lives in `useBoardPaste`.
 */
export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTypingTarget(event.target)) return;
      const board = useBoardStore.getState();
      const ui = useUiStore.getState();
      const mod = event.metaKey || event.ctrlKey;

      if (mod && event.shiftKey && (event.code === "BracketRight" || event.code === "BracketLeft")) {
        event.preventDefault();
        if (event.code === "BracketRight") board.bringToFront(board.selectedIds);
        else board.sendToBack(board.selectedIds);
        return;
      }

      if (mod && !event.altKey && event.code === "KeyZ") {
        event.preventDefault();
        if (event.shiftKey) board.redo();
        else board.undo();
        return;
      }

      if (mod && !event.altKey && !event.shiftKey && event.code === "KeyY") {
        event.preventDefault();
        board.redo();
        return;
      }

      if (mod) {
        switch (event.key.toLowerCase()) {
          case "c": {
            if (document.querySelector('[aria-modal="true"]') !== null) return;
            if (ui.mediaDialog !== null || ui.importFormat !== null || ui.shareDialogOpen || ui.widgetPickerOpen) {
              return;
            }
            if (board.status !== "ready" || board.boardId === null) return;
            const selected = selectSelectedElements(board);
            if (selected.length === 0) return;
            board.copySelected();
            void syncElementsToOsClipboard(selected);
            return;
          }
          case "d":
            event.preventDefault();
            board.duplicateSelected();
            return;
          case "a":
            event.preventDefault();
            board.setSelection(
              Object.values(board.elements).map((element) => element.id),
            );
            return;
          case "b":
          case "i":
          case "u": {
            if (board.connection !== "online" || !can(board.role, "element:update")) return;
            const style: TextStyle = event.key.toLowerCase() === "b" ? "bold" : event.key.toLowerCase() === "i" ? "italic" : "underline";
            const targets = board.selectedIds
              .map((id) => board.elements[id])
              .filter(
                (el): el is Extract<typeof el, { kind: "text" | "sticky" | "shape" }> =>
                  el !== undefined &&
                  (el.kind === "text" || el.kind === "sticky" || el.kind === "shape") &&
                  !isElementLockedForAll(el) && (!isElementLocked(el) || can(board.role, "element:lock")),
              );
            if (targets.length === 0) return;
            event.preventDefault();
            for (const target of targets) {
              const next = toggleWholeTextStyle(readRichText(target.data), style);
              board.patchElement(target.id, { data: { text: next.text, marks: next.marks } });
            }
            return;
          }
          default:
            return;
        }
      }

      if (event.altKey) return;

      if (board.editingId !== null && event.key === "Enter" && !event.shiftKey) {
        const editing = board.elements[board.editingId];
        if (editing?.kind === "image") {
          event.preventDefault();
          board.setEditing(null);
          return;
        }
      }

      if (
        board.selectedIds.length === 1 &&
        board.editingId === null &&
        board.connection === "online" &&
        can(board.role, "element:update")
      ) {
        const selected = board.elements[board.selectedIds[0] ?? ""];
        const canEditSelected =
          selected !== undefined && !isElementLockedForAll(selected) && (!isElementLocked(selected) || can(board.role, "element:lock"));
        if (canEditSelected && event.key === "Enter" && !event.shiftKey) {
          if (
            selected.kind === "shape" ||
            selected.kind === "sticky" ||
            selected.kind === "text" ||
            selected.kind === "table" ||
            (selected.kind === "image" && selected.data.url && !isElementPinned(selected))
          ) {
            event.preventDefault();
            if (selected.kind === "table") {
              const bridge = useTableBridge.getState();
              const cell =
                bridge.activeCell?.elementId === selected.id
                  ? bridge.activeCell
                  : { elementId: selected.id, row: 0, col: 0 };
              bridge.setActiveCell(cell);
              bridge.setEditingCell(cell);
            }
            board.setEditing(selected.id);
            return;
          }
        }
        if (
          canEditSelected &&
          selected.kind === "shape" &&
          event.key.length === 1 &&
          event.key !== " "
        ) {
          event.preventDefault();
          const currentText = selected.data.text ?? "";
          const next = rebaseRichText(readRichText(selected.data), currentText + event.key);
          board.patchElement(
            selected.id,
            { data: { text: next.text, marks: next.marks, ...(next.lists !== undefined ? { lists: next.lists } : {}) } },
            { live: true },
          );
          board.setEditing(selected.id);
          return;
        }
      }

      switch (event.key) {
        case "Escape":
          if (board.focusedId !== null) board.exitFocus();
          else board.clearSelection();
          board.setEditing(null);
          return;
        case "Delete":
        case "Backspace":
          event.preventDefault();
          if (can(board.role, "element:delete")) board.deleteSelected();
          return;
        case "v":
        case "V":
          ui.setTool("select");
          return;
        case "h":
        case "H":
          ui.setTool("hand");
          return;
        case "s":
        case "S":
          ui.setTool("sticky");
          return;
        case "t":
        case "T":
          ui.setTool("text");
          return;
        case "r":
        case "R":
          ui.setTool("shape");
          ui.setShapeKind("rect");
          return;
        case "o":
        case "O":
          ui.setTool("shape");
          ui.setShapeKind("ellipse");
          return;
        case "a":
        case "A":
          ui.setTool("arrow");
          return;
        case "l":
        case "L":
          ui.setTool("arrow");
          ui.setArrowKind("none");
          return;
        case "p":
        case "P":
          ui.setTool("pencil");
          return;
        default:
          return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
