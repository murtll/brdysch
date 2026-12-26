import { notifyCardsBoardDeleted, syncBoardTitleToCards } from "../lib/cardsClient";
import { normalizeBoardBackground } from "../../shared/background";
import { can } from "../../shared/permissions";
import type { Board, BoardBackground, BoardSummary, Element, MemberSummary, Role, Upload } from "../../shared/types";
import { createWidgetData, isWidgetKind } from "../../shared/widgets";
import {
  findBoard,
  findBoardAccess,
  insertBoard,
  listActiveBoardTitles,
  listBoardSummaries,
  renameBoardRecord,
  softDeleteBoardRecord,
  updateBoardBackground,
} from "../db/boards";
import { listLiveElements } from "../db/elements";
import { bumpRev, listElementsSince, query, withTransaction } from "../db/index";
import { getMemberRole, insertMember, listMemberRows } from "../db/members";
import { fetchIdUsersBatch } from "../auth/idClient";
import { listUploadsByBoard } from "../db/uploads";
import { redactElementsForRole } from "./elementView";
import { newId } from "../lib/ids";
import { ApiError, fail } from "../lib/errors";
import type { Fail } from "../lib/errors";
import { copyObject, deleteObject, uploadObjectKey } from "../lib/objectStore";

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
  const access = await findBoardAccess(input.boardId, input.userId);
  if (!access) return fail("not_found");
  const { board, role } = access;
  if (role === null || !can(role, "board:read")) return fail("forbidden");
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
    members: await (async () => {
      const rows = await listMemberRows(board.id);
      const users = await fetchIdUsersBatch(rows.map((r) => r.userId));
      return rows.map((row) => {
        const u = users.get(row.userId);
        return {
          userId: row.userId,
          role: row.role,
          name: u?.name ?? "Unknown user",
          email: u?.email ?? "",
          avatarUrl: u?.avatarUrl ?? null,
        };
      });
    })(),
  };
}

export async function listBoards(userId: string): Promise<BoardSummary[]> {
  const raw = await listBoardSummaries(userId);
  const owners = await fetchIdUsersBatch(raw.map((b) => b.ownerId));
  return raw.map(({ ownerId, ...rest }) => ({
    ...rest,
    ownerName: owners.get(ownerId)?.name ?? "Unknown",
  }));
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
  void syncBoardTitleToCards(boardId, clean);
  return { ok: true, board: renamed };
}

/** Canvas colour + pattern; teacher-only (`board:style`), bumped like any other board mutation. */
export async function setBoardBackground(
  userId: string,
  boardId: string,
  input: unknown,
): Promise<{ ok: true; board: Board } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  if (!can(await getMemberRole(boardId, userId), "board:style")) return fail("forbidden");
  const background = normalizeBoardBackground(input);
  const stored: BoardBackground | null =
    background.pattern === "none" && background.color === undefined ? null : background;
  const updated = await withTransaction(async (client) => {
    const rev = await bumpRev(boardId, client);
    return updateBoardBackground(boardId, stored, rev, Date.now(), client);
  });
  if (!updated) return fail("not_found");
  return { ok: true, board: updated };
}

/** Soft delete: the board is hidden everywhere, its rows and blobs stay for recovery. */
export async function deleteBoard(userId: string, boardId: string): Promise<{ ok: true } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  if (!can(await getMemberRole(boardId, userId), "board:delete")) return fail("forbidden");
  const deleted = await softDeleteBoardRecord(boardId, Date.now());
  if (!deleted) return fail("not_found");
  void notifyCardsBoardDeleted(boardId);
  return { ok: true };
}

const COPY_SUFFIX_RE = /^(.*) Copy(?: (\d+))?$/;

/** "<Board name> Copy <n>": the first free number among the user's active boards, starting at 2. */
export function nextCopyTitle(sourceTitle: string, existingTitles: readonly string[]): string {
  const base = sourceTitle.replace(/ Copy \d+$/, "");
  const taken = new Set(existingTitles.map((title) => title.trim().toLowerCase()));
  if (!taken.has(`${base} Copy 1`.toLowerCase())) return `${base} Copy 1`;
  let highest = 1;
  for (const title of existingTitles) {
    const match = COPY_SUFFIX_RE.exec(title.trim());
    if (match && match[1]?.trim().toLowerCase() === base.trim().toLowerCase()) {
      highest = Math.max(highest, Number(match[2] ?? 1));
    }
  }
  return `${base} Copy ${highest + 1}`;
}

/** Clears live widget state on a copied element: no responses, no running timer, no last check. */
function resetWidgetForCopy(element: Element): Record<string, unknown> {
  const data = { ...(element.data as Record<string, unknown>) };
  if (!isWidgetKind(element.kind)) return data;
  const defaults = createWidgetData(element.kind) as unknown as Record<string, unknown>;
  switch (element.kind) {
    case "quiz":
      return { ...data, phase: defaults["phase"], currentIndex: 0, round: 0 };
    case "flashcards":
      return { ...data, index: 0, flipped: false };
    case "vocab":
      return { ...data, syncRev: 0 };
    case "wheel":
      return { ...data, spinId: "", spinAt: 0, rotationDeg: 0, resultIndex: null };
    case "matching":
      return { ...data, phase: defaults["phase"], round: 0, resolved: [], lastAttempt: null };
    case "scramble":
      return { ...data, index: 0, phase: defaults["phase"], round: 0 };
    case "fill-gaps":
      return { ...data, phase: defaults["phase"], entries: {}, checks: {}, round: 0 };
    case "timer":
      return {
        ...data,
        running: false,
        endsAt: null,
        remainingMs: data["mode"] === "stopwatch" ? 0 : (data["durationSec"] as number) * 1000,
      };
    default:
      return data;
  }
}

interface UploadRemap {
  /** Old upload id → the copy on the new board. */
  byId: ReadonlyMap<string, Upload>;
  /** Old stored filename → the copy's URL on the new board. */
  byOldFilename: ReadonlyMap<string, string>;
}

/** Replaces old upload references inside element data with the copied upload's URL/id. */
function remapUploads(value: unknown, remap: UploadRemap): unknown {
  if (Array.isArray(value)) return value.map((entry) => remapUploads(entry, remap));
  if (typeof value !== "object" || value === null) return value;
  const source = value as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (key === "uploadId" && typeof entry === "string" && remap.byId.has(entry)) {
      next[key] = remap.byId.get(entry)?.id ?? entry;
      continue;
    }
    if (key === "url" && typeof entry === "string" && entry.startsWith("/uploads/")) {
      const filename = entry.slice("/uploads/".length);
      next[key] = remap.byOldFilename.get(filename) ?? entry;
      continue;
    }
    next[key] = remapUploads(entry, remap);
  }
  return next;
}

/**
 * Duplicates a board the user can control: the copy gets the elements, the teacher-only membership
 * and copies of its uploads (elements rewritten to point at them). Members arrive by invite.
 */
/** Default title for a copy: "<Board name> Copy <n>" with the first free number. */
export async function suggestCopyTitle(
  userId: string,
  boardId: string,
): Promise<{ ok: true; title: string } | Fail> {
  const access = await findBoardAccess(boardId, userId);
  if (!access) return fail("not_found");
  if (!can(access.role, "board:duplicate")) return fail("forbidden");
  return { ok: true, title: nextCopyTitle(access.board.title, await listActiveBoardTitles(userId)) };
}

export async function duplicateBoard(
  userId: string,
  boardId: string,
  requestedTitle?: string,
): Promise<{ ok: true; board: Board } | Fail> {
  const access = await findBoardAccess(boardId, userId);
  if (!access) return fail("not_found");
  const source = access.board;
  if (!can(access.role, "board:duplicate")) return fail("forbidden");

  const now = Date.now();
  const newBoardId = newId();
  const title =
    requestedTitle === undefined
      ? nextCopyTitle(source.title, await listActiveBoardTitles(userId))
      : cleanBoardTitle(requestedTitle);
  const sourceElements = await listLiveElements(boardId);
  const sourceUploads = await listUploadsByBoard(boardId);

  // Copy blobs first: if storage fails the whole duplicate fails before any rows are written.
  const uploads = new Map<string, Upload>();
  const byOldFilename = new Map<string, string>();
  const copiedBlobs: string[] = [];
  try {
    for (const upload of sourceUploads) {
      const newFilename = `${newId()}.${upload.filename.split(".").pop() ?? "bin"}`;
      await copyObject(uploadObjectKey(boardId, upload.filename), uploadObjectKey(newBoardId, newFilename));
      copiedBlobs.push(uploadObjectKey(newBoardId, newFilename));
      const copied: Upload = {
        ...upload,
        id: newId(),
        boardId: newBoardId,
        filename: newFilename,
        url: `/uploads/${newFilename}`,
      };
      uploads.set(upload.id, copied);
      byOldFilename.set(upload.filename, copied.url);
    }
  } catch {
    await Promise.all(copiedBlobs.map((key) => deleteObject(key).catch(() => undefined)));
    return fail("internal_error");
  }

  try {
    const created = await withTransaction(async (client) => {
      const board = await insertBoard(
        {
          id: newBoardId,
          title,
          ownerId: userId,
          createdAt: now,
          ...(source.background === undefined ? {} : { background: source.background }),
        },
        client,
      );
      await insertMember(newBoardId, userId, "teacher", now, client);
      for (const upload of uploads.values()) {
        await client
          .insertInto("uploads")
          .values({
            id: upload.id,
            board_id: newBoardId,
            user_id: userId,
            filename: upload.filename,
            original_name: upload.originalName,
            mime: upload.mime,
            size: upload.size,
            kind: upload.kind,
            duration_ms: upload.durationMs,
            created_at: now,
          })
          .execute();
      }
      if (sourceElements.length > 0) {
        // Group ids are per-board identifiers: the copy gets fresh ones so its groups stay independent.
        const groupIds = new Map<string, string>();
        const remapGroup = (groupId: string): string => {
          const existing = groupIds.get(groupId);
          if (existing !== undefined) return existing;
          const fresh = newId();
          groupIds.set(groupId, fresh);
          return fresh;
        };
        const payload = sourceElements.map((element) => {
          const elementId = newId();
          const data = remapUploads(resetWidgetForCopy(element), {
            byId: uploads,
            byOldFilename,
          }) as Record<string, unknown>;
          return {
            id: elementId,
            kind: element.kind,
            x: element.x,
            y: element.y,
            w: element.w,
            h: element.h,
            z: element.z,
            data,
            group_id: element.groupId === undefined ? null : remapGroup(element.groupId),
          };
        });
        await query(
          `INSERT INTO elements (id, board_id, kind, x, y, w, h, z, data, group_id, created_by, version, rev, deleted, created_at, updated_at)
           SELECT t.id, $1, t.kind, t.x, t.y, t.w, t.h, t.z, t.data, t.group_id, $2, 1, 1, FALSE, $3, $3
             FROM jsonb_to_recordset($4::jsonb) AS t(id text, kind text, x double precision, y double precision,
                                                     w double precision, h double precision, z integer, data jsonb,
                                                     group_id text)`,
          [newBoardId, userId, now, JSON.stringify(payload)],
          client,
        );
        await client.updateTable("boards").set({ rev: 1, updated_at: now }).where("id", "=", newBoardId).execute();
      }
      return { ...board, rev: sourceElements.length > 0 ? 1 : 0 };
    });
    return { ok: true, board: created };
  } catch (error) {
    await Promise.all(copiedBlobs.map((key) => deleteObject(key).catch(() => undefined)));
    throw error;
  }
}

export async function getRole(boardId: string, userId: string): Promise<Role | null> {
  return getMemberRole(boardId, userId);
}
