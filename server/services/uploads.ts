import type { Readable } from "node:stream";
import { MAX_UPLOAD_BYTES } from "../../shared/constants";
import { can } from "../../shared/permissions";
import type { Upload, UploadKind } from "../../shared/types";
import { findBoard } from "../db/boards";
import { getMemberRole } from "../db/members";
import { insertUploadRow } from "../db/uploads";
import { ApiError, fail } from "../lib/errors";
import type { Fail } from "../lib/errors";
import { newId } from "../lib/ids";
import { deleteObject, putObjectStream, UploadTooLargeError, uploadObjectKey } from "../lib/objectStore";
import { prepareUpload } from "../lib/uploadStore";
import type { PreparedUpload } from "../lib/uploadStore";

export interface PreparedBoardUpload {
  prepared: PreparedUpload;
  key: string;
}

/** Authorizes the uploader against the board and derives the stored name from the mime allowlist. */
export async function prepareBoardUpload(input: {
  userId: string;
  boardId: string;
  filename: string;
  mime: string;
  kind?: UploadKind;
}): Promise<{ ok: true; target: PreparedBoardUpload } | Fail> {
  if (!(await findBoard(input.boardId))) return fail("not_found");
  if (!can(await getMemberRole(input.boardId, input.userId), "upload:create")) return fail("forbidden");
  try {
    const prepared = prepareUpload({
      mime: input.mime,
      filename: input.filename,
      ...(input.kind === undefined ? {} : { kind: input.kind }),
    });
    return { ok: true, target: { prepared, key: uploadObjectKey(input.boardId, prepared.filename) } };
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code);
    throw error;
  }
}

export async function storeUploadBlob(target: PreparedBoardUpload, stream: Readable): Promise<{ ok: true; size: number } | Fail> {
  try {
    const { size } = await putObjectStream({
      key: target.key,
      body: stream,
      mime: target.prepared.mime,
      maxBytes: MAX_UPLOAD_BYTES,
    });
    return { ok: true, size };
  } catch (error) {
    if (error instanceof UploadTooLargeError) return fail("upload_too_large");
    throw error;
  }
}

export async function discardUploadBlob(key: string): Promise<void> {
  try {
    await deleteObject(key);
  } catch {
    // Cleanup is best-effort; the upload row is the source of truth for what is reachable.
  }
}

/** Validates the client-declared kind/duration and records the upload; callers drop the blob on any failure. */
export async function recordUpload(input: {
  userId: string;
  boardId: string;
  target: PreparedBoardUpload;
  size: number;
  kind: UploadKind;
  durationMs?: number | null;
}): Promise<{ ok: true; upload: Upload } | Fail> {
  if (input.kind !== input.target.prepared.kind) return fail("validation_error");
  const durationMs = input.durationMs ?? null;
  if (durationMs !== null && (!Number.isFinite(durationMs) || durationMs < 0)) return fail("validation_error");
  const upload = await insertUploadRow({
    id: newId(),
    boardId: input.boardId,
    userId: input.userId,
    filename: input.target.prepared.filename,
    originalName: input.target.prepared.originalName,
    mime: input.target.prepared.mime,
    size: input.size,
    kind: input.target.prepared.kind,
    durationMs: durationMs === null ? null : Math.round(durationMs),
    createdAt: Date.now(),
  });
  return { ok: true, upload };
}
