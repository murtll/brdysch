import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import type { Readable, TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { MAX_UPLOAD_BYTES } from "../../shared/constants";
import { can } from "../../shared/permissions";
import type { Upload, UploadKind } from "../../shared/types";
import { findBoard } from "../db/boards";
import { getMemberRole } from "../db/members";
import { insertUploadRow } from "../db/uploads";
import { config } from "../lib/config";
import { ApiError, fail } from "../lib/errors";
import type { Fail } from "../lib/errors";
import { newId } from "../lib/ids";
import { prepareUpload } from "../lib/uploadStore";
import type { PreparedUpload } from "../lib/uploadStore";

function isFileTooLarge(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; statusCode?: unknown };
  return candidate.code === "FST_REQ_FILE_TOO_LARGE" || candidate.statusCode === 413;
}

export async function saveUpload(input: {
  userId: string;
  boardId: string;
  stream: Readable;
  filename: string;
  mime: string;
  kind: UploadKind;
  durationMs?: number | null;
}): Promise<{ ok: true; upload: Upload } | Fail> {
  if (!(await findBoard(input.boardId))) return fail("not_found");
  if (!can(await getMemberRole(input.boardId, input.userId), "upload:create")) return fail("forbidden");

  let prepared: PreparedUpload;
  try {
    prepared = prepareUpload({ mime: input.mime, filename: input.filename, kind: input.kind });
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code);
    throw error;
  }

  const durationMs = input.durationMs ?? null;
  if (durationMs !== null && (!Number.isFinite(durationMs) || durationMs < 0)) return fail("validation_error");

  const path = join(config.uploadsDir, prepared.filename);
  let size = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) {
        callback(new ApiError("upload_too_large"));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(input.stream, counter, createWriteStream(path));
  } catch (error) {
    await rm(path, { force: true });
    if (error instanceof ApiError) return fail(error.code);
    if (isFileTooLarge(error)) return fail("upload_too_large");
    throw error;
  }

  const upload = await insertUploadRow({
    id: newId(),
    boardId: input.boardId,
    userId: input.userId,
    filename: prepared.filename,
    originalName: prepared.originalName,
    mime: prepared.mime,
    size,
    kind: prepared.kind,
    durationMs: durationMs === null ? null : Math.round(durationMs),
    createdAt: Date.now(),
  });
  return { ok: true, upload };
}
