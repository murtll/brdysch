import type { FastifyInstance } from "fastify";
import type { WidgetResponsePayload } from "../../shared/types";
import { requireUser } from "../auth/session";
import { ApiError } from "../lib/errors";
import { getWidgetResponses, submitWidgetResponse } from "../services/widgets";
import { BoardWidgetParams, WidgetResponseBody } from "./schemas";

const RESPONSE_KINDS: Record<string, true> = { quiz: true, matching: true, scramble: true, "fill-gaps": true };

export async function widgetRoutes(app: FastifyInstance): Promise<void> {
  app.get("/boards/:boardId/widgets/:elementId/responses", { schema: { params: BoardWidgetParams } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId, elementId } = request.params as { boardId: string; elementId: string };
    const result = await getWidgetResponses(user.id, boardId, elementId);
    if (!result.ok) throw new ApiError(result.error);
    return { responses: result.responses, aggregate: result.aggregate };
  });

  app.post("/boards/:boardId/widgets/:elementId/responses", { schema: { params: BoardWidgetParams, body: WidgetResponseBody } }, async (request, reply) => {
    const user = await requireUser(request, reply);
    const { boardId, elementId } = request.params as { boardId: string; elementId: string };
    const response = request.body as { kind?: unknown } | null;
    if (typeof response?.kind !== "string" || !RESPONSE_KINDS[response.kind]) {
      throw new ApiError("validation_error", "response must be a quiz, matching, scramble or fill-gaps payload");
    }
    const result = await submitWidgetResponse({
      userId: user.id,
      boardId,
      elementId,
      response: response as WidgetResponsePayload,
    });
    if (!result.ok) throw new ApiError(result.error);
    return { aggregate: result.aggregate, verdict: result.verdict };
  });
}
