import type { Readable } from "node:stream";
import { MAX_UPLOAD_BYTES, UPLOAD_CHUNK_BYTES } from "../../shared/constants";
import { can } from "../../shared/permissions";
import type { Upload, UploadKind } from "../../shared/types";
import { findBoard } from "../db/boards";
import { getMemberRole } from "../db/members";
import {
  deleteUploadSession,
  findUploadSession,
  insertUploadSession,
  listUploadSessionParts,
  upsertUploadSessionPart,
} from "../db/uploadSessions";
import { insertUploadRow } from "../db/uploads";
import { ApiError, fail } from "../lib/errors";
import type { Fail } from "../lib/errors";
import { newId } from "../lib/ids";
import {
  abortMultipartUpload,
  completeMultipartUpload,
  createMultipartUpload,
  deleteObject,
  putObjectStream,
  uploadObjectKey,
  uploadObjectPart,
  UploadTooLargeError,
} from "../lib/objectStore";
import { prepareUpload } from "../lib/uploadStore";
import type { PreparedUpload } from "../lib/uploadStore";

export const MAX_UPLOAD_PART_BYTES = 8 * 1024 * 1024;
const MAX_S3_PART_NUMBER = 10_000;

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

export async function initMultipartUpload(input: {
  userId: string;
  boardId: string;
  filename: string;
  mime: string;
  kind: UploadKind;
  size: number;
  durationMs?: number | null;
}): Promise<{ ok: true; sessionId: string; chunkBytes: number } | Fail> {
  const prepared = await prepareBoardUpload({
    userId: input.userId,
    boardId: input.boardId,
    filename: input.filename,
    mime: input.mime,
    kind: input.kind,
  });
  if (!prepared.ok) return prepared;
  if (!Number.isInteger(input.size) || input.size <= 0) return fail("validation_error");
  if (input.size > MAX_UPLOAD_BYTES) return fail("upload_too_large");

  const durationMs = input.durationMs ?? null;
  if (durationMs !== null && (!Number.isFinite(durationMs) || durationMs < 0)) return fail("validation_error");

  const s3UploadId = await createMultipartUpload({
    key: prepared.target.key,
    mime: prepared.target.prepared.mime,
  });
  const sessionId = newId();
  try {
    await insertUploadSession({
      id: sessionId,
      boardId: input.boardId,
      userId: input.userId,
      s3UploadId,
      filename: prepared.target.prepared.filename,
      originalName: prepared.target.prepared.originalName,
      mime: prepared.target.prepared.mime,
      kind: prepared.target.prepared.kind,
      durationMs: durationMs === null ? null : Math.round(durationMs),
      declaredSize: input.size,
      createdAt: Date.now(),
    });
  } catch (error) {
    await abortMultipartUpload({ key: prepared.target.key, uploadId: s3UploadId }).catch(() => undefined);
    throw error;
  }
  return { ok: true, sessionId, chunkBytes: UPLOAD_CHUNK_BYTES };
}

export async function uploadMultipartPart(input: {
  userId: string;
  boardId: string;
  sessionId: string;
  partNumber: number;
  body: Buffer;
}): Promise<{ ok: true; partNumber: number; etag: string; size: number } | Fail> {
  if (!(await findBoard(input.boardId))) return fail("not_found");
  if (!can(await getMemberRole(input.boardId, input.userId), "upload:create")) return fail("forbidden");
  if (!Number.isInteger(input.partNumber) || input.partNumber < 1 || input.partNumber > MAX_S3_PART_NUMBER) {
    return fail("validation_error");
  }
  if (input.body.length <= 0 || input.body.length > MAX_UPLOAD_PART_BYTES) return fail("validation_error");

  const session = await findUploadSession(input.sessionId, input.boardId, input.userId);
  if (!session) return fail("not_found");

  const existing = await listUploadSessionParts(session.id);
  const otherBytes = existing
    .filter((part) => part.partNumber !== input.partNumber)
    .reduce((sum, part) => sum + part.size, 0);
  if (otherBytes + input.body.length > MAX_UPLOAD_BYTES) return fail("upload_too_large");
  if (otherBytes + input.body.length > session.declaredSize) return fail("validation_error");

  const key = uploadObjectKey(input.boardId, session.filename);
  const { etag } = await uploadObjectPart({
    key,
    uploadId: session.s3UploadId,
    partNumber: input.partNumber,
    body: input.body,
  });
  await upsertUploadSessionPart({
    sessionId: session.id,
    partNumber: input.partNumber,
    etag,
    size: input.body.length,
  });
  return { ok: true, partNumber: input.partNumber, etag, size: input.body.length };
}

export async function completeMultipartUploadSession(input: {
  userId: string;
  boardId: string;
  sessionId: string;
}): Promise<{ ok: true; upload: Upload } | Fail> {
  if (!(await findBoard(input.boardId))) return fail("not_found");
  if (!can(await getMemberRole(input.boardId, input.userId), "upload:create")) return fail("forbidden");

  const session = await findUploadSession(input.sessionId, input.boardId, input.userId);
  if (!session) return fail("not_found");

  const parts = await listUploadSessionParts(session.id);
  if (parts.length === 0) return fail("validation_error");

  let totalSize = 0;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    if (part.partNumber !== index + 1) return fail("validation_error");
    const isLast = index === parts.length - 1;
    if (!isLast && part.size < UPLOAD_CHUNK_BYTES) return fail("validation_error");
    totalSize += part.size;
  }
  if (totalSize !== session.declaredSize || totalSize > MAX_UPLOAD_BYTES) return fail("validation_error");

  const claimed = await deleteUploadSession(session.id, input.boardId, input.userId);
  if (!claimed) return fail("not_found");

  const key = uploadObjectKey(input.boardId, claimed.filename);
  try {
    await completeMultipartUpload({
      key,
      uploadId: claimed.s3UploadId,
      parts: parts.map((part) => ({ partNumber: part.partNumber, etag: part.etag })),
    });
  } catch (error) {
    await abortMultipartUpload({ key, uploadId: claimed.s3UploadId }).catch(() => undefined);
    throw error;
  }

  try {
    const upload = await insertUploadRow({
      id: newId(),
      boardId: input.boardId,
      userId: input.userId,
      filename: claimed.filename,
      originalName: claimed.originalName,
      mime: claimed.mime,
      size: totalSize,
      kind: claimed.kind,
      durationMs: claimed.durationMs,
      createdAt: Date.now(),
    });
    return { ok: true, upload };
  } catch (error) {
    await discardUploadBlob(key);
    throw error;
  }
}

export async function abortMultipartUploadSession(input: {
  userId: string;
  boardId: string;
  sessionId: string;
}): Promise<{ ok: true } | Fail> {
  if (!(await findBoard(input.boardId))) return fail("not_found");
  if (!can(await getMemberRole(input.boardId, input.userId), "upload:create")) return fail("forbidden");

  const deleted = await deleteUploadSession(input.sessionId, input.boardId, input.userId);
  if (deleted) {
    const key = uploadObjectKey(input.boardId, deleted.filename);
    await abortMultipartUpload({ key, uploadId: deleted.s3UploadId }).catch(() => undefined);
  }
  return { ok: true };
}
