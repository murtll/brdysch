import type { Upload, UploadKind } from "../../shared/types";
import { db, type Db } from "./index";

export async function insertUploadRow(
  input: {
    id: string;
    boardId: string;
    userId: string;
    filename: string;
    originalName: string;
    mime: string;
    size: number;
    kind: UploadKind;
    durationMs: number | null;
    createdAt: number;
  },
  conn: Db = db,
): Promise<Upload> {
  await conn
    .insertInto("uploads")
    .values({
      id: input.id,
      board_id: input.boardId,
      user_id: input.userId,
      filename: input.filename,
      original_name: input.originalName,
      mime: input.mime,
      size: input.size,
      kind: input.kind,
      duration_ms: input.durationMs,
      created_at: input.createdAt,
    })
    .execute();
  return {
    id: input.id,
    boardId: input.boardId,
    url: `/uploads/${input.filename}`,
    filename: input.filename,
    originalName: input.originalName,
    mime: input.mime,
    size: input.size,
    kind: input.kind,
    durationMs: input.durationMs,
    createdAt: input.createdAt,
  };
}

function rowToUpload(row: {
  id: string;
  board_id: string;
  filename: string;
  original_name: string;
  mime: string;
  size: number | string;
  kind: UploadKind;
  duration_ms: number | string | null;
  created_at: number | string;
}): Upload {
  return {
    id: row.id,
    boardId: row.board_id,
    url: `/uploads/${row.filename}`,
    filename: row.filename,
    originalName: row.original_name,
    mime: row.mime,
    size: Number(row.size),
    kind: row.kind,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    createdAt: Number(row.created_at),
  };
}

export async function findUploadByFilename(filename: string, conn: Db = db): Promise<Upload | null> {
  const row = await conn.selectFrom("uploads").selectAll().where("filename", "=", filename).executeTakeFirst();
  return row ? rowToUpload(row) : null;
}

export async function listUploadsByBoard(boardId: string, conn: Db = db): Promise<Upload[]> {
  const rows = await conn
    .selectFrom("uploads")
    .selectAll()
    .where("board_id", "=", boardId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
  return rows.map(rowToUpload);
}
