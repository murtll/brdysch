import { createReadStream, createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { can } from "../../shared/permissions";
import type { UploadKind } from "../../shared/types";
import { requireUser, userFromRequestCookie } from "../auth/session";
import { findBoard } from "../db/boards";
import { getMemberRole } from "../db/members";
import { findUploadByFilename } from "../db/uploads";
import { config } from "../lib/config";
import { ApiError } from "../lib/errors";
import { newId } from "../lib/ids";
import { isUploadKind } from "../lib/uploadStore";
import { saveUpload } from "../services/uploads";

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post("/boards/:boardId/uploads", async (request, reply) => {
    const user = await requireUser(request);
    const { boardId } = request.params as { boardId: string };
    if (!request.isMultipart()) throw new ApiError("validation_error", "Expected multipart/form-data");
    if (!(await findBoard(boardId))) throw new ApiError("not_found");
    if (!can(await getMemberRole(boardId, user.id), "upload:create")) throw new ApiError("forbidden");

    let kind: UploadKind | null = null;
    let durationMs: number | null = null;
    let file: { filename: string; mime: string } | null = null;
    let spoolPath: string | null = null;

    try {
      for await (const part of request.parts()) {
        if (part.type === "file") {
          if (file !== null) {
            part.file.resume();
            continue;
          }
          // Fields and the file can arrive in any order, and a file part must be drained before the next part
          // is delivered, so the bytes go to a spool file that the service then reads.
          spoolPath = join(config.uploadsDir, `${newId()}.spool`);
          await pipeline(part.file, createWriteStream(spoolPath));
          file = { filename: part.filename, mime: part.mimetype };
          continue;
        }
        if (part.fieldname === "kind") kind = isUploadKind(part.value) ? part.value : null;
        if (part.fieldname === "durationMs") {
          const parsed = Number(part.value);
          if (Number.isFinite(parsed)) durationMs = parsed;
        }
      }

      if (file === null || spoolPath === null) throw new ApiError("validation_error", "file is required");
      if (kind === null) throw new ApiError("validation_error", "kind must be image, audio or video");

      const result = await saveUpload({
        userId: user.id,
        boardId,
        stream: createReadStream(spoolPath),
        filename: file.filename,
        mime: file.mime,
        kind,
        durationMs,
      });
      if (!result.ok) throw new ApiError(result.error);
      return reply.code(201).send({ upload: result.upload });
    } finally {
      if (spoolPath !== null) await rm(spoolPath, { force: true });
    }
  });
}

/**
 * Media is membership-gated: the cookie is resolved here, and a non-member gets 404 so filenames
 * cannot be probed for existence. `reply.sendFile` keeps Range/206 and the immutable cache headers.
 */
export async function uploadAssetRoutes(app: FastifyInstance): Promise<void> {
  app.get("/uploads/:filename", async (request, reply) => {
    const user = await userFromRequestCookie(request.headers.cookie);
    if (!user) throw new ApiError("unauthenticated");
    const { filename } = request.params as { filename: string };
    const upload = await findUploadByFilename(filename);
    if (!upload) throw new ApiError("not_found");
    if ((await getMemberRole(upload.boardId, user.id)) === null) throw new ApiError("not_found");
    return reply.sendFile(filename);
  });
}
