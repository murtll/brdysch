import { screenToWorld, type Vec2 } from "@shared/canvas";
import { can } from "@shared/permissions";
import { parseClipboardHtml } from "@shared/richtext";
import { useEffect } from "react";
import { errorText } from "@/api/client";
import {
  BRDYSCH_CLIPBOARD_MIME,
  classifyBoardPaste,
  getClipboard,
  recordPastedImageFiles,
  writeElementsToClipboardData,
} from "@/lib/clipboard";
import { preparePastedTextElement } from "@/lib/pasteText";
import { clipboardImageFiles, pasteImagesIntoBoard } from "@/media/pasteImage";
import { measureImageSize, uploadMedia } from "@/media/uploadMedia";
import { selectSelectedElements, useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { useUploadPlaceholderStore } from "@/store/uploadPlaceholderStore";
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

function canHandleBoardClipboard(target: EventTarget | null): boolean {
  if (isTypingTarget(target) || isTypingTarget(document.activeElement) || hasOpenDialog()) return false;
  const ui = useUiStore.getState();
  return ui.mediaDialog === null && ui.importFormat === null && !ui.shareDialogOpen && !ui.widgetPickerOpen;
}

/**
 * Board copy/paste handling: copying board elements clears any OS clipboard image so subsequent
 * paste lands the copied elements; clipboard images show an immediate sized placeholder with upload
 * progress centred under the cursor, then resolve into the image element; clipboard text creates
 * a new text element capped to 30% of the viewport width.
 */
export function useBoardPaste(): void {
  useEffect(() => {
    // Last cursor position in client coords; converted to world at paste time so a zoom or pan
    // between moving the cursor and pressing paste still lands the pasted item under the cursor.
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

    const onBeforeCopy = (event: Event) => {
      if (!canHandleBoardClipboard(event.target)) return;
      const board = useBoardStore.getState();
      if (board.status !== "ready" || board.boardId === null) return;
      if (selectSelectedElements(board).length > 0) event.preventDefault();
    };

    const onCopy = (event: ClipboardEvent) => {
      if (!canHandleBoardClipboard(event.target)) return;
      const board = useBoardStore.getState();
      if (board.status !== "ready" || board.boardId === null) return;
      const selected = selectSelectedElements(board);
      if (selected.length === 0) return;

      board.copySelected();
      if (event.clipboardData) {
        event.preventDefault();
        writeElementsToClipboardData(event.clipboardData, selected);
      }
    };

    const onPaste = (event: ClipboardEvent) => {
      if (!canHandleBoardClipboard(event.target)) return;
      const board = useBoardStore.getState();
      if (board.status !== "ready" || board.boardId === null) return;

      const data = event.clipboardData;
      const files = clipboardImageFiles(data);
      const plainText = data?.getData("text/plain") ?? "";
      const html = data?.getData("text/html") ?? "";
      const normalizedText = (
        plainText.trim().length > 0 || html.trim().length === 0
          ? plainText
          : parseClipboardHtml(html).text
      ).replace(/\r\n?/g, "\n");

      const pasteKind = classifyBoardPaste({
        hasClipboardData: data !== null && data !== undefined,
        hasBoardMime: data?.getData(BRDYSCH_CLIPBOARD_MIME) === "1",
        files,
        text: normalizedText,
      });

      if (pasteKind === "images") {
        event.preventDefault();
        const allowed =
          board.connection === "online" && can(board.role, "upload:create") && can(board.role, "element:create");
        if (!allowed) {
          useUiStore
            .getState()
            .pushToast(board.connection === "online" ? errorText("forbidden") : "Reconnect to the board before pasting.", "error");
          return;
        }
        recordPastedImageFiles(files);
        const boardId = board.boardId;
        const world = pasteWorld();
        const previewUrls = new Map<string, string>();
        const placeholders = useUploadPlaceholderStore.getState();
        void pasteImagesIntoBoard({
          boardId,
          files,
          world,
          measure: measureImageSize,
          upload: (id, file, filename, onProgress) =>
            uploadMedia(id, file, { kind: "image", filename, onProgress }),
          onPlaceholderStart: (info) => {
            const previewUrl = typeof URL.createObjectURL === "function" ? URL.createObjectURL(info.file) : undefined;
            if (previewUrl) previewUrls.set(info.id, previewUrl);
            placeholders.add({
              id: info.id,
              x: info.x,
              y: info.y,
              w: info.w,
              h: info.h,
              progress: 0,
              label: info.label,
              previewUrl,
            });
          },
          onPlaceholderProgress: (id, fraction) => {
            useUploadPlaceholderStore.getState().setProgress(id, fraction);
          },
          onPlaceholderEnd: (id) => {
            useUploadPlaceholderStore.getState().remove(id);
            const url = previewUrls.get(id);
            if (url) {
              URL.revokeObjectURL(url);
              previewUrls.delete(id);
            }
          },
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

      if (pasteKind === "text") {
        event.preventDefault();
        const allowed = board.connection === "online" && can(board.role, "element:create");
        if (!allowed) {
          useUiStore
            .getState()
            .pushToast(board.connection === "online" ? errorText("forbidden") : "Reconnect to the board before pasting.", "error");
          return;
        }
        const prepared = preparePastedTextElement({
          html,
          plainText,
          world: pasteWorld(),
          viewportWidthPx: viewportSize().w,
          zoom: useViewportStore.getState().k,
        });
        if (!prepared) return;
        const id = board.createElementAt("text", prepared.origin, prepared.data, prepared.size);
        if (id !== "") board.setSelection([id]);
        return;
      }

      if (pasteKind === "elements" && getClipboard().length > 0) {
        event.preventDefault();
        board.pasteAt(pasteWorld());
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerMove, { passive: true });
    window.addEventListener("beforecopy", onBeforeCopy);
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      window.removeEventListener("beforecopy", onBeforeCopy);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
