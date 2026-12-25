import { screenToWorld, type Vec2 } from "@shared/canvas";
import { can } from "@shared/permissions";
import { useEffect } from "react";
import { errorText } from "@/api/client";
import { getClipboard } from "@/lib/clipboard";
import { clipboardImageFiles, pasteImagesIntoBoard } from "@/media/pasteImage";
import { measureImageSize, uploadMedia } from "@/media/uploadMedia";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { surfaceOrigin, useViewportStore, viewportCenter, viewportSize } from "@/store/viewportStore";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function hasOpenDialog(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null;
}

/**
 * Board paste handling: clipboard images upload and land centred under the cursor; otherwise the
 * in-memory element clipboard pastes at the same point. Text paste into fields is left native.
 */
export function useBoardPaste(): void {
  useEffect(() => {
    // Last cursor position in client coords; converted to world at paste time so a zoom or pan
    // between moving the cursor and pressing paste still lands the image under the cursor.
    let pointer: { x: number; y: number } | null = null;

    const onPointerMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
    };

    const pasteWorld = (): Vec2 => {
      const viewport = useViewportStore.getState();
      if (pointer) {
        const origin = surfaceOrigin();
        const size = viewportSize();
        const localX = pointer.x - origin.x;
        const localY = pointer.y - origin.y;
        if (localX >= 0 && localY >= 0 && localX <= size.w && localY <= size.h) {
          return screenToWorld(viewport, localX, localY);
        }
      }
      const center = viewportCenter();
      return screenToWorld(viewport, center.x, center.y);
    };

    const onPaste = (event: ClipboardEvent) => {
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement) || hasOpenDialog()) return;
      const ui = useUiStore.getState();
      if (ui.mediaDialog !== null || ui.importFormat !== null || ui.shareDialogOpen || ui.widgetPickerOpen) return;
      const board = useBoardStore.getState();
      if (board.status !== "ready" || board.boardId === null) return;

      const files = clipboardImageFiles(event.clipboardData);
      if (files.length > 0) {
        event.preventDefault();
        const allowed =
          board.connection === "online" && can(board.role, "upload:create") && can(board.role, "element:create");
        if (!allowed) {
          useUiStore
            .getState()
            .pushToast(board.connection === "online" ? errorText("forbidden") : "Reconnect to the board before pasting.", "error");
          return;
        }
        const boardId = board.boardId;
        const world = pasteWorld();
        void pasteImagesIntoBoard({
          boardId,
          files,
          world,
          measure: measureImageSize,
          upload: (id, file, filename) => uploadMedia(id, file, { kind: "image", filename }),
          create: (image) => {
            const store = useBoardStore.getState();
            if (store.boardId !== boardId || store.status !== "ready") return "";
            return store.createElementAt(
              "image",
              { x: image.x, y: image.y },
              {
                uploadId: image.uploadId,
                url: image.url,
                naturalW: image.naturalW,
                naturalH: image.naturalH,
                alt: image.alt,
              },
              { w: image.w, h: image.h },
            );
          },
          onError: (message) => useUiStore.getState().pushToast(message, "error"),
        }).then((ids) => {
          if (ids.length > 0) useBoardStore.getState().setSelection(ids);
        });
        return;
      }

      if (getClipboard().length === 0) return;
      event.preventDefault();
      board.pasteAt(pasteWorld());
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerMove, { passive: true });
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
