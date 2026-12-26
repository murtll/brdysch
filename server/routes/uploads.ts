import type { FastifyInstance, FastifyRequest } from "fastify";
import { can } from "../../shared/permissions";
import type { Upload, UploadKind } from "../../shared/types";
import { requireUser, userFromRequestCookie } from "../auth/session";
import { findBoard } from "../db/boards";
import { getMemberRole } from "../db/members";
import { findUploadByFilename } from "../db/uploads";
import { ApiError } from "../lib/errors";
import { headObject, openObjectStream, uploadObjectKey } from "../lib/objectStore";
import { isUploadKind } from "../lib/uploadStore";
import {
  abortMultipartUploadSession,
  completeMultipartUploadSession,
  discardUploadBlob,
  initMultipartUpload,
  MAX_UPLOAD_PART_BYTES,
  prepareBoardUpload,
  recordUpload,
  storeUploadBlob,
  uploadMultipartPart,
} from "../services/uploads";
import { BoardParams, MultipartUploadInitBody, MultipartUploadParams, MultipartUploadPartParams } from "./schemas";
import type { PreparedBoardUpload } from "../services/uploads";

const IMMUTABLE_CACHE_CONTROL = "private, max-age=31536000, immutable";

function isFileTooLarge(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; statusCode?: unknown };
  return candidate.code === "FST_REQ_FILE_TOO_LARGE" || candidate.statusCode === 413;
}

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: MAX_UPLOAD_PART_BYTES },
    (_request, body, done) => done(null, body),
  );

  app.post(
    "/boards/:boardId/uploads/multipart",
    { schema: { params: BoardParams, body: MultipartUploadInitBody } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId } = request.params as { boardId: string };
      const body = request.body as {
        filename: string;
        mime: string;
        kind: UploadKind;
        size: number;
        durationMs?: number | null;
      };
      const result = await initMultipartUpload({
        userId: user.id,
        boardId,
        filename: body.filename,
        mime: body.mime,
        kind: body.kind,
        size: body.size,
        durationMs: body.durationMs ?? null,
      });
      if (!result.ok) throw new ApiError(result.error);
      return reply.code(201).send({ sessionId: result.sessionId, chunkBytes: result.chunkBytes });
    },
  );

  app.put(
    "/boards/:boardId/uploads/multipart/:sessionId/parts/:partNumber",
    { schema: { params: MultipartUploadPartParams } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, sessionId, partNumber } = request.params as {
        boardId: string;
        sessionId: string;
        partNumber: number;
      };
      if (!Buffer.isBuffer(request.body)) {
        throw new ApiError("unsupported_media_type", "Expected application/octet-stream body");
      }
      const result = await uploadMultipartPart({
        userId: user.id,
        boardId,
        sessionId,
        partNumber,
        body: request.body,
      });
      if (!result.ok) throw new ApiError(result.error);
      return { partNumber: result.partNumber, etag: result.etag, size: result.size };
    },
  );

  app.post(
    "/boards/:boardId/uploads/multipart/:sessionId/complete",
    { schema: { params: MultipartUploadParams } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, sessionId } = request.params as { boardId: string; sessionId: string };
      const result = await completeMultipartUploadSession({ userId: user.id, boardId, sessionId });
      if (!result.ok) throw new ApiError(result.error);
      return reply.code(201).send({ upload: result.upload });
    },
  );

  app.delete(
    "/boards/:boardId/uploads/multipart/:sessionId",
    { schema: { params: MultipartUploadParams } },
    async (request, reply) => {
      const user = await requireUser(request, reply);
      const { boardId, sessionId } = request.params as { boardId: string; sessionId: string };
      const result = await abortMultipartUploadSession({ userId: user.id, boardId, sessionId });
      if (!result.ok) throw new ApiError(result.error);
      return reply.code(204).send();
    },
  );
  app.post("/boards/:boardId/uploads", async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId } = request.params as { boardId: string };
    if (!request.isMultipart()) throw new ApiError("validation_error", "Expected multipart/form-data");
    if (!(await findBoard(boardId))) throw new ApiError("not_found");
    if (!can(await getMemberRole(boardId, user.id), "upload:create")) throw new ApiError("forbidden");

    let kind: UploadKind | null = null;
    let durationMs: number | null = null;
    let uploaded: { target: PreparedBoardUpload; size: number } | null = null;

    try {
      for await (const part of request.parts()) {
        if (part.type === "file") {
          if (uploaded !== null) {
            part.file.resume();
            continue;
          }
          // Fields can follow the file part, so the first file streams straight to object storage and the
          // declared kind/duration are validated once every part has been read.
          const prepared = await prepareBoardUpload({
            userId: user.id,
            boardId,
            filename: part.filename,
            mime: part.mimetype,
            ...(kind === null ? {} : { kind }),
          });
          if (!prepared.ok) {
            part.file.resume();
            throw new ApiError(prepared.error);
          }
          const stored = await storeUploadBlob(prepared.target, part.file);
          if (!stored.ok) throw new ApiError(stored.error);
          uploaded = { target: prepared.target, size: stored.size };
          continue;
        }
        if (part.fieldname === "kind") kind = isUploadKind(part.value) ? part.value : null;
        if (part.fieldname === "durationMs") {
          const parsed = Number(part.value);
          if (Number.isFinite(parsed)) durationMs = parsed;
        }
      }

      if (uploaded === null) throw new ApiError("validation_error", "file is required");
      if (kind === null) throw new ApiError("validation_error", "kind must be image, audio or video");

      const result = await recordUpload({
        userId: user.id,
        boardId,
        target: uploaded.target,
        size: uploaded.size,
        kind,
        durationMs,
      });
      if (!result.ok) throw new ApiError(result.error);
      return reply.code(201).send({ upload: result.upload });
    } catch (error) {
      if (uploaded !== null) await discardUploadBlob(uploaded.target.key);
      if (isFileTooLarge(error)) throw new ApiError("upload_too_large");
      throw error;
    }
  });
}

async function authorizeAsset(request: FastifyRequest): Promise<Upload> {
  const user = await userFromRequestCookie(request.headers.cookie);
  if (!user) throw new ApiError("unauthenticated");
  const { filename } = request.params as { filename: string };
  const upload = await findUploadByFilename(filename);
  if (!upload) throw new ApiError("not_found");
  // Non-members get 404 so filenames cannot be probed for existence.
  if ((await getMemberRole(upload.boardId, user.id)) === null) throw new ApiError("not_found");
  return upload;
}

/**
 * Media is membership-gated in the server and streamed from object storage; the cookie is resolved first,
 * and Range headers are forwarded so video seeking and 206 responses keep working.
 */
export async function uploadAssetRoutes(app: FastifyInstance): Promise<void> {
  app.get("/uploads/:filename", { exposeHeadRoute: false }, async (request, reply) => {
    const upload = await authorizeAsset(request);
    const key = uploadObjectKey(upload.boardId, upload.filename);
    const range = typeof request.headers.range === "string" ? request.headers.range : undefined;
    const ifRange = typeof request.headers["if-range"] === "string" ? request.headers["if-range"] : undefined;
    const opened = await openObjectStream(key, {
      ...(range === undefined ? {} : { range }),
      ...(ifRange === undefined ? {} : { ifRange }),
    });
    if (!opened.ok) {
      if (opened.reason === "invalid_range") {
        const meta = await headObject(key);
        reply.header("accept-ranges", "bytes");
        if (meta?.contentLength != null) reply.header("content-range", `bytes */${meta.contentLength}`);
        return reply.code(416).send();
      }
      throw new ApiError("not_found");
    }
    const { body, meta } = opened.object;
    reply
      .code(meta.contentRange === null ? 200 : 206)
      .header("content-type", upload.mime)
      .header("accept-ranges", "bytes")
      .header("cache-control", IMMUTABLE_CACHE_CONTROL);
    if (meta.contentLength !== null) reply.header("content-length", String(meta.contentLength));
    if (meta.contentRange !== null) reply.header("content-range", meta.contentRange);
    if (meta.etag !== null) reply.header("etag", meta.etag);
    if (meta.lastModified !== null) reply.header("last-modified", meta.lastModified.toUTCString());
    return reply.send(body);
  });

  app.head("/uploads/:filename", async (request, reply) => {
    const upload = await authorizeAsset(request);
    const meta = await headObject(uploadObjectKey(upload.boardId, upload.filename));
    if (!meta) throw new ApiError("not_found");
    reply
      .code(200)
      .header("content-type", upload.mime)
      .header("accept-ranges", "bytes")
      .header("cache-control", IMMUTABLE_CACHE_CONTROL);
    if (meta.contentLength !== null) reply.header("content-length", String(meta.contentLength));
    if (meta.etag !== null) reply.header("etag", meta.etag);
    if (meta.lastModified !== null) reply.header("last-modified", meta.lastModified.toUTCString());
    return reply.send();
  });
}
