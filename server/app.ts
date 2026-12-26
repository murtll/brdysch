import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { TypeBoxValidatorCompiler, type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { MAX_UPLOAD_BYTES } from "../shared/constants";
import type { ApiErrorCode } from "../shared/types";
import { applyMigrations } from "./db/index";
import { CLIENT_DIST_DIR, config, isProduction } from "./lib/config";
import { ApiError } from "./lib/errors";
import { ensureBucket } from "./lib/objectStore";
import { accountRoutes, avatarAssetRoutes, internalAccountRoutes } from "./routes/account";
import { authRoutes } from "./routes/auth";
import { boardRoutes } from "./routes/boards";
import { inviteRoutes } from "./routes/invites";
import { memberRoutes } from "./routes/members";
import { uploadAssetRoutes, uploadRoutes } from "./routes/uploads";
import { widgetRoutes } from "./routes/widgets";
import { internalBoardRoutes, vocabRoutes } from "./routes/vocab";

const JSON_BODY_LIMIT = 16 * 1024 * 1024;

/** D15: SameSite=Lax cookie plus an Origin/Host check and JSON-only bodies — no CSRF tokens. */
function csrfGuard(request: FastifyRequest): void {
  if (request.url.startsWith("/internal/")) return;
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return;

  const origin = request.headers.origin;
  if (origin !== undefined) {
    const host = request.headers.host;
    const allowed = host === undefined ? [] : [`http://${host}`, `https://${host}`];
    if (!allowed.includes(origin)) throw new ApiError("forbidden", "Cross-origin request rejected");
  }

  const contentLength = Number(request.headers["content-length"] ?? 0);
  const hasBody = contentLength > 0 || request.headers["transfer-encoding"] !== undefined;
  if (!hasBody) return;

  const contentType = (request.headers["content-type"] ?? "").toLowerCase();
  const isMultipartPart =
    request.method === "PUT" &&
    /^\/api\/boards\/[^/]+\/uploads\/multipart\/[^/]+\/parts\/\d+(?:\?.*)?$/.test(request.url);
  if (
    !contentType.startsWith("application/json") &&
    !contentType.startsWith("multipart/form-data") &&
    !(isMultipartPart && contentType.startsWith("application/octet-stream"))
  ) {
    throw new ApiError("unsupported_media_type", "Expected a JSON body");
  }
}

export async function buildApp(): Promise<FastifyInstance> {
  await applyMigrations();
  await ensureBucket();

  const app = Fastify({
    logger: config.nodeEnv === "test" ? false : { level: "info" },
    bodyLimit: JSON_BODY_LIMIT,
    requestTimeout: 30 * 60 * 1000,
  })
    .withTypeProvider<TypeBoxTypeProvider>()
    .setValidatorCompiler(TypeBoxValidatorCompiler);
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    }
    const candidate = error as { statusCode?: unknown; code?: unknown; message?: string; validation?: unknown };
    const status = typeof candidate.statusCode === "number" ? candidate.statusCode : 500;
    const message = error instanceof Error ? error.message : "Request failed";
    if (status < 500) {
      // Route schema validation (TypeBox) and body parsing errors are client mistakes; only
      // @fastify/multipart's file-too-large error means an oversized upload.
      const isValidation = candidate.code === "FST_ERR_VALIDATION" || Array.isArray(candidate.validation);
      const code: ApiErrorCode =
        status === 413 && candidate.code === "FST_REQ_FILE_TOO_LARGE"
          ? "upload_too_large"
          : status === 415
            ? "unsupported_media_type"
            : "validation_error";
      void isValidation;
      return reply.code(status).send({ error: { code, message } });
    }
    request.log.error(error);
    return reply.code(500).send({ error: { code: "internal_error", message: "Something went wrong" } });
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 20, parts: 24 },
  });
  const clientDist =
    isProduction && existsSync(join(CLIENT_DIST_DIR, "index.html")) ? CLIENT_DIST_DIR : null;
  if (clientDist !== null) {
    await app.register(fastifyStatic, { root: clientDist, prefix: "/", decorateReply: false, wildcard: false });
  }
  const indexHtml = clientDist === null ? null : readFileSync(join(clientDist, "index.html"), "utf8");

  app.addHook("onRequest", async (request) => csrfGuard(request));


  app.setNotFoundHandler((request, reply) => {
    const wantsDocument = request.method === "GET" || request.method === "HEAD";
    const reserved =
      request.url.startsWith("/api") ||
      request.url.startsWith("/uploads") ||
      request.url.startsWith("/avatars") ||
      request.url.startsWith("/socket.io") ||
      request.url.startsWith("/internal");
    if (wantsDocument && !reserved && indexHtml !== null) {
      return reply.type("text/html; charset=utf-8").send(indexHtml);
    }
    return reply.code(404).send({ error: { code: "not_found", message: "Not found" } });
  });

  app.get("/api/health", async () => ({ ok: true }));

  await app.register(
    async (api) => {
      await api.register(authRoutes);
      await api.register(accountRoutes);
      await api.register(boardRoutes);
      await api.register(memberRoutes);
      await api.register(inviteRoutes);
      await api.register(uploadRoutes);
      await api.register(widgetRoutes);
      await api.register(vocabRoutes);
    },
    { prefix: "/api" },
  );

  await app.register(uploadAssetRoutes);
  await app.register(avatarAssetRoutes);
  await app.register(internalAccountRoutes);
  await app.register(internalBoardRoutes);

  return app;
}
