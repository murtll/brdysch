import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { openIdAvatar, resolveIdSession } from "../auth/idClient";
import { requireUser, toPublicUser } from "../auth/session";
import { sharesBoard } from "../db/members";
import { ApiError } from "../lib/errors";
import { notifyAccessRevoked } from "../realtime/io";
import { deleteAccountData, updateSidebarPosition, updateTheme } from "../services/account";
import { SidebarPositionBody, ThemeBody, UserIdParams } from "./schemas";

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  app.patch("/account/sidebar-position", { schema: { body: SidebarPositionBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const pos = await updateSidebarPosition(
      user.id,
      (request.body as { position: "left" | "right" | "top" | "bottom" }).position,
    );
    const resolved = await resolveIdSession(request.headers.cookie);
    if (!resolved) throw new ApiError("unauthenticated");
    return { user: toPublicUser(resolved.user, pos) };
  });

  app.patch("/account/theme", { schema: { body: ThemeBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    return { user: await updateTheme(user.id, (request.body as { theme: "light" | "dark" }).theme) };
  });
}

/** Avatars are stored in brdysch-id and streamed here only to users who share a board. */
export async function avatarAssetRoutes(app: FastifyInstance): Promise<void> {
  app.get("/avatars/:userId", { schema: { params: UserIdParams } }, async (request, reply) => {
    const viewer = await requireUser(request, reply);
    const { userId } = request.params as { userId: string };
    if (viewer.id !== userId && !(await sharesBoard(viewer.id, userId))) {
      throw new ApiError("not_found");
    }
    const upstream = await openIdAvatar(userId);
    if (!upstream || !upstream.body) throw new ApiError("not_found");
    const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
    const cacheControl = upstream.headers.get("cache-control") ?? "private, max-age=31536000, immutable";
    const contentLength = upstream.headers.get("content-length");
    const etag = upstream.headers.get("etag");
    reply
      .code(200)
      .header("content-type", contentType)
      .header("cache-control", cacheControl)
      .header("x-content-type-options", "nosniff");
    if (contentLength !== null) reply.header("content-length", contentLength);
    if (etag !== null) reply.header("etag", etag);
    return reply.send(Readable.fromWeb(upstream.body as unknown as import("node:stream/web").ReadableStream));
  });
}

export async function internalAccountRoutes(app: FastifyInstance): Promise<void> {
  app.delete("/internal/users/:userId", { schema: { params: UserIdParams } }, async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const { deletedBoards } = await deleteAccountData(userId);
    for (const board of deletedBoards) {
      for (const memberId of board.memberIds) void notifyAccessRevoked(board.boardId, memberId);
    }
    return reply.code(204).send();
  });
}
