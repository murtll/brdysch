import type { UploadKind } from "../../shared/types";
import { db, type Db } from "./index";

export interface UploadSessionRow {
  id: string;
  boardId: string;
  userId: string;
  s3UploadId: string;
  filename: string;
  originalName: string;
  mime: string;
  kind: UploadKind;
  durationMs: number | null;
  declaredSize: number;
  createdAt: number;
}

export interface UploadSessionPartRow {
  sessionId: string;
  partNumber: number;
  etag: string;
  size: number;
}

function rowToSession(row: {
  id: string;
  board_id: string;
  user_id: string;
  s3_upload_id: string;
  filename: string;
  original_name: string;
  mime: string;
  kind: UploadKind;
  duration_ms: number | string | null;
  declared_size: number | string;
  created_at: number | string;
}): UploadSessionRow {
  return {
    id: row.id,
    boardId: row.board_id,
    userId: row.user_id,
    s3UploadId: row.s3_upload_id,
    filename: row.filename,
    originalName: row.original_name,
    mime: row.mime,
    kind: row.kind,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    declaredSize: Number(row.declared_size),
    createdAt: Number(row.created_at),
  };
}

export async function insertUploadSession(input: UploadSessionRow, conn: Db = db): Promise<UploadSessionRow> {
  await conn
    .insertInto("upload_sessions")
    .values({
      id: input.id,
      board_id: input.boardId,
      user_id: input.userId,
      s3_upload_id: input.s3UploadId,
      filename: input.filename,
      original_name: input.originalName,
      mime: input.mime,
      kind: input.kind,
      duration_ms: input.durationMs,
      declared_size: input.declaredSize,
      created_at: input.createdAt,
    })
    .execute();
  return input;
}

export async function findUploadSession(
  id: string,
  boardId: string,
  userId: string,
  conn: Db = db,
): Promise<UploadSessionRow | null> {
  const row = await conn
    .selectFrom("upload_sessions")
    .selectAll()
    .where("id", "=", id)
    .where("board_id", "=", boardId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return row ? rowToSession(row) : null;
}

export async function deleteUploadSession(
  id: string,
  boardId: string,
  userId: string,
  conn: Db = db,
): Promise<UploadSessionRow | null> {
  const row = await conn
    .deleteFrom("upload_sessions")
    .where("id", "=", id)
    .where("board_id", "=", boardId)
    .where("user_id", "=", userId)
    .returningAll()
    .executeTakeFirst();
  return row ? rowToSession(row) : null;
}

export async function upsertUploadSessionPart(
  input: UploadSessionPartRow,
  conn: Db = db,
): Promise<void> {
  await conn
    .insertInto("upload_session_parts")
    .values({
      session_id: input.sessionId,
      part_number: input.partNumber,
      etag: input.etag,
      size: input.size,
    })
    .onConflict((oc) =>
      oc.columns(["session_id", "part_number"]).doUpdateSet({
        etag: input.etag,
        size: input.size,
      }),
    )
    .execute();
}

export async function listUploadSessionParts(
  sessionId: string,
  conn: Db = db,
): Promise<UploadSessionPartRow[]> {
  const rows = await conn
    .selectFrom("upload_session_parts")
    .selectAll()
    .where("session_id", "=", sessionId)
    .orderBy("part_number", "asc")
    .execute();
  return rows.map((row) => ({
    sessionId: row.session_id,
    partNumber: Number(row.part_number),
    etag: row.etag,
    size: Number(row.size),
  }));
}
