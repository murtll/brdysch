// Shared board menu actions (duplicate with a link toast, delete after confirmation).

import { deleteBoard, duplicateBoard } from "@/api/boards";
import { describeApiError } from "@/api/client";
import type { Toast } from "@/store/uiStore";

export type PushToast = (message: string, tone?: "info" | "error", action?: Toast["action"]) => void;

/** Copies the board and toasts a link straight to the new copy. Throws on API failure. */
export async function duplicateBoardWithToast(
  boardId: string,
  pushToast: PushToast,
  title?: string,
): Promise<{ id: string; title: string }> {
  const copy = title === undefined ? await duplicateBoard(boardId) : await duplicateBoard(boardId, title);
  pushToast(`Board copied as "${copy.title}".`, "info", { label: "Open copy", to: `/b/${copy.id}` });
  return { id: copy.id, title: copy.title };
}

/** Soft-deletes the board; throws on API failure. */
export async function deleteBoardAction(boardId: string): Promise<void> {
  try {
    await deleteBoard(boardId);
  } catch (error) {
    throw new Error(describeApiError(error));
  }
}
