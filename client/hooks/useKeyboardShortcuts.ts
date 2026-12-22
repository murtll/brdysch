import { screenToWorld, type Vec2 } from "@shared/canvas";
import { isElementLocked } from "@shared/elements";
import { can } from "@shared/permissions";
import { readRichText, toggleWholeTextStyle, type TextStyle } from "@shared/richtext";
import { useEffect } from "react";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { surfaceOrigin, useViewportStore, viewportCenter } from "@/store/viewportStore";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Client coords → world coords, discounting the chrome offset of the canvas surface. */
function worldAtPointer(clientX: number, clientY: number): Vec2 {
  const origin = surfaceOrigin();
  return screenToWorld(useViewportStore.getState(), clientX - origin.x, clientY - origin.y);
}

/**
 * Board keyboard shortcuts (§9). Inert while an input/textarea/select has focus.
 * Zoom keys `+`/`-`/`0` and Space-pan belong to the canvas viewport controls.
 */
export function useKeyboardShortcuts(): void {
  useEffect(() => {
    let pointer: Vec2 | null = null;

    const onPointerMove = (event: PointerEvent) => {
      pointer = worldAtPointer(event.clientX, event.clientY);
    };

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

      if (mod) {
        switch (event.key.toLowerCase()) {
          case "c":
            board.copySelected();
            return;
          case "v": {
            event.preventDefault();
            if (pointer) {
              board.pasteAt(pointer);
            } else {
              const center = viewportCenter();
              board.pasteAt(screenToWorld(useViewportStore.getState(), center.x, center.y));
            }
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
                (el): el is Extract<typeof el, { kind: "text" | "sticky" }> =>
                  el !== undefined &&
                  (el.kind === "text" || el.kind === "sticky") &&
                  (!isElementLocked(el) || can(board.role, "element:lock")),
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

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
