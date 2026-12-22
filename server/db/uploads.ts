import type { Upload, UploadKind } from "../../shared/types";
import { pool, query, queryOne, type Queryable } from "./index";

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
  db: Queryable = pool,
): Promise<Upload> {
  await db.query(
    `INSERT INTO uploads (id, board_id, user_id, filename, original_name, mime, size, kind, duration_ms, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      input.id,
      input.boardId,
      input.userId,
      input.filename,
      input.originalName,
      input.mime,
      input.size,
      input.kind,
      input.durationMs,
      input.createdAt,
    ],
  );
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

interface UploadRow {
  id: string;
  board_id: string;
  filename: string;
  original_name: string;
  mime: string;
  size: string | number;
  kind: UploadKind;
  duration_ms: string | number | null;
  created_at: string | number;
}

function rowToUpload(row: UploadRow): Upload {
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

export async function findUploadByFilename(filename: string, db: Queryable = pool): Promise<Upload | null> {
  const row = await queryOne<UploadRow>(
    `SELECT id, board_id, filename, original_name, mime, size, kind, duration_ms, created_at
       FROM uploads WHERE filename = $1`,
    [filename],
    db,
  );
  return row ? rowToUpload(row) : null;
}


export async function listUploadsByBoard(boardId: string, db: Queryable = pool): Promise<Upload[]> {
  const rows = await query<UploadRow>(
    `SELECT id, board_id, filename, original_name, mime, size, kind, duration_ms, created_at
       FROM uploads WHERE board_id = $1 ORDER BY created_at ASC, id ASC`,
    [boardId],
    db,
  );
  return rows.map(rowToUpload);
}
