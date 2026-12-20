import { can } from "../../shared/permissions";
import type { Board, BoardSummary, Element, MemberSummary, Role } from "../../shared/types";
import { deleteBoardRecord, findBoard, insertBoard, listBoardSummaries, renameBoardRecord } from "../db/boards";
import { listLiveElements } from "../db/elements";
import { listElementsSince, withTransaction } from "../db/index";
import { getMemberRole, insertMember, listMembers } from "../db/members";
import { redactElementsForRole } from "./elementView";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { config } from "../lib/config";
import { listUploadFilenames } from "../db/uploads";
import { newId } from "../lib/ids";
import { ApiError, fail } from "../lib/errors";
import type { Fail } from "../lib/errors";

export type BoardSnapshotResult =
  | { ok: true; board: Board; role: Role; rev: number; elements: Element[]; members: MemberSummary[] }
  | Fail;

export function cleanBoardTitle(title: string): string {
  const clean = title.trim();
  if (clean.length < 1 || clean.length > 120) {
    throw new ApiError("validation_error", "Title must be 1 to 120 characters");
  }
  return clean;
}

export async function getBoardSnapshot(input: {
  userId: string;
  boardId: string;
  sinceRev?: number;
}): Promise<BoardSnapshotResult> {
  const board = await findBoard(input.boardId);
  if (!board) return fail("not_found");
  const role = await getMemberRole(input.boardId, input.userId);
  if (role === null) return fail("forbidden");
  if (!can(role, "board:read")) return fail("forbidden");
  const { sinceRev } = input;
  const elements =
    sinceRev === undefined || sinceRev > board.rev
      ? await listLiveElements(board.id)
      : await listElementsSince(board.id, sinceRev);
  return {
    ok: true,
    board,
    role,
    rev: board.rev,
    elements: redactElementsForRole(elements, role),
    members: await listMembers(board.id),
  };
}

export async function listBoards(userId: string): Promise<BoardSummary[]> {
  return listBoardSummaries(userId);
}

export async function createBoard(userId: string, title: string): Promise<Board> {
  const clean = cleanBoardTitle(title);
  const board = { id: newId(), title: clean, ownerId: userId, createdAt: Date.now() };
  return withTransaction(async (client) => {
    const created = await insertBoard(board, client);
    await insertMember(created.id, userId, "teacher", created.createdAt, client);
    return created;
  });
}

export async function renameBoard(
  userId: string,
  boardId: string,
  title: string,
): Promise<{ ok: true; board: Board } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  if (!can(await getMemberRole(boardId, userId), "board:rename")) return fail("forbidden");
  const clean = cleanBoardTitle(title);
  const renamed = await renameBoardRecord(boardId, clean, Date.now());
  if (!renamed) return fail("not_found");
  return { ok: true, board: renamed };
}

export async function deleteBoard(userId: string, boardId: string): Promise<{ ok: true } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  if (!can(await getMemberRole(boardId, userId), "board:delete")) return fail("forbidden");
  const files = await listUploadFilenames(boardId);
  await deleteBoardRecord(boardId);
  // Rows are gone with the board; the blobs are not, so unlink them best-effort.
  for (const filename of files) {
    try {
      rmSync(join(config.uploadsDir, filename), { force: true });
    } catch {
      // A missing/locked file must not fail the delete.
    }
  }
  return { ok: true };
}

export async function getRole(boardId: string, userId: string): Promise<Role | null> {
  return getMemberRole(boardId, userId);
}
