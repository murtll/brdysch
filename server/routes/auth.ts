import type { FastifyInstance } from "fastify";
import { logoutIdSession } from "../auth/idClient";
import { requireUser } from "../auth/session";
import { config } from "../lib/config";

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get("/config", async () => ({
    idUrl: config.idPublicUrl,
    officeUrl: config.officePublicUrl,
    cardsUrl: config.cardsPublicUrl,
  }));

  app.get("/auth/me", async (request, reply) => ({
    user: await requireUser(request, reply),
    idUrl: config.idPublicUrl,
    officeUrl: config.officePublicUrl,
    cardsUrl: config.cardsPublicUrl,
  }));

  app.post("/auth/logout", async (request, reply) => {
    const clearCookie = await logoutIdSession(request.headers.cookie).catch(() => null);
    if (clearCookie) reply.header("set-cookie", clearCookie);
    return reply.code(204).send();
  });
}
