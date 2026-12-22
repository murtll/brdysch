import type { FastifyInstance } from "fastify";
import { requireUser, clearSessionCookie, hashToken, sessionToken } from "../auth/session";
import { ApiError, requireString } from "../lib/errors";
import { openObjectStream } from "../lib/objectStore";
import {
  avatarKeyFor,
  changePassword,
  confirmEmailChange,
  deleteAccount,
  removeAvatar,
  requestEmailChange,
  setAvatar,
  updateName,
  updateSidebarPosition,
  updateTheme,
} from "../services/account";
import { AVATAR_MAX_AGE_SECONDS } from "../services/avatarServe";
import { sharesBoard } from "../db/members";
import { notifyAccessRevoked } from "../realtime/io";
import {
  ChangePasswordBody,
  ConfirmEmailBody,
  SidebarPositionBody,
  ThemeBody,
  UpdateEmailBody,
  UpdateNameBody,
} from "./schemas";

function isFileTooLarge(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; statusCode?: unknown };
  return candidate.code === "FST_REQ_FILE_TOO_LARGE" || candidate.statusCode === 413;
}

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  app.patch("/account", { schema: { body: UpdateNameBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const updated = await updateName(user.id, requireString(request.body, "name"));
    if (!updated) throw new ApiError("not_found");
    return { user: updated };
  });

  app.patch("/account/sidebar-position", { schema: { body: SidebarPositionBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const updated = await updateSidebarPosition(
      user.id,
      (request.body as { position: "left" | "right" | "top" | "bottom" }).position,
    );
    if (!updated) throw new ApiError("not_found");
    return { user: updated };
  });

  app.patch("/account/theme", { schema: { body: ThemeBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const updated = await updateTheme(user.id, (request.body as { theme: "light" | "dark" }).theme);
    if (!updated) throw new ApiError("not_found");
    return { user: updated };
  });

  app.post("/account/avatar", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!request.isMultipart()) throw new ApiError("validation_error", "Expected multipart/form-data");
    let result: Awaited<ReturnType<typeof setAvatar>> | null = null;
    try {
      for await (const part of request.parts()) {
        if (part.type !== "file") continue;
        if (result !== null) {
          part.file.resume();
          continue;
        }
        result = await setAvatar(user.id, {
          filename: part.filename,
          mime: part.mimetype,
          stream: part.file,
        });
        // A rejected file (wrong mime, too large) must still be drained or the request hangs.
        if (!result.ok) part.file.resume();
      }
    } catch (error) {
      if (isFileTooLarge(error)) throw new ApiError("upload_too_large");
      throw error;
    }
    if (result === null) throw new ApiError("validation_error", "file is required");
    if (!result.ok) throw new ApiError(result.error);
    return { user: result.user };
  });

  app.delete("/account/avatar", async (request, reply) => {
    const user = await requireUser(request, reply);
    const updated = await removeAvatar(user.id);
    if (!updated) throw new ApiError("not_found");
    return { user: updated };
  });

  app.post("/account/email", { schema: { body: UpdateEmailBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const result = await requestEmailChange(user.id, requireString(request.body, "email"), { requireCooldown: true });
    if (!result.ok) throw new ApiError(result.error);
    return reply.code(202).send({ email: result.email });
  });

  app.post("/account/email/confirm", { schema: { body: ConfirmEmailBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const result = await confirmEmailChange({ userId: user.id, code: requireString(request.body, "code") });
    if (!result.ok) throw new ApiError(result.error);
    return { user: result.user };
  });

  app.post("/account/password", { schema: { body: ChangePasswordBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const token = sessionToken(request);
    if (token === null) throw new ApiError("unauthenticated");
    const result = await changePassword({
      userId: user.id,
      currentPassword: requireString(request.body, "currentPassword"),
      newPassword: requireString(request.body, "newPassword"),
      keepTokenHash: hashToken(token),
    });
    if (!result.ok) throw new ApiError(result.error);
    return reply.code(204).send();
  });

  app.delete("/account", async (request, reply) => {
    const user = await requireUser(request, reply);
    const result = await deleteAccount(user.id);
    if (!result.ok) throw new ApiError(result.error);
    // Sockets on the deleted boards are dropped; the membership rows are already gone with the board.
    for (const board of result.deletedBoards) {
      for (const memberId of board.memberIds) void notifyAccessRevoked(board.boardId, memberId);
    }
    clearSessionCookie(reply);
    return reply.code(204).send();
  });
}

/** Avatars are visible to the owner and to anyone who shares at least one board with them. */
export async function avatarAssetRoutes(app: FastifyInstance): Promise<void> {
  app.get("/avatars/:userId", async (request, reply) => {
    const viewer = await requireUser(request, reply);
    const { userId } = request.params as { userId: string };
    if (viewer.id !== userId && !(await sharesBoard(viewer.id, userId))) {
      // Same answer as a missing avatar so ids cannot be probed.
      throw new ApiError("not_found");
    }
    const key = await avatarKeyFor(userId);
    if (key === null) throw new ApiError("not_found");
    const opened = await openObjectStream(key);
    if (!opened.ok) throw new ApiError("not_found");
    const { body, meta } = opened.object;
    reply
      .code(200)
      .header("content-type", meta.contentType ?? "application/octet-stream")
      .header("cache-control", `private, max-age=${AVATAR_MAX_AGE_SECONDS}, immutable`)
      .header("x-content-type-options", "nosniff");
    if (meta.contentLength !== null) reply.header("content-length", String(meta.contentLength));
    if (meta.etag !== null) reply.header("etag", meta.etag);
    return reply.send(body);
  });
}
