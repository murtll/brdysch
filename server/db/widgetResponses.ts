import { sql } from "kysely";
import type { Id, WidgetResponse, WidgetResponsePayload } from "../../shared/types";
import { fetchIdUsersBatch } from "../auth/idClient";
import { db, type Db } from "./index";

export async function upsertWidgetResponse(
  input: {
    elementId: Id;
    boardId: Id;
    userId: Id;
    round: number;
    payload: WidgetResponsePayload;
    score: number;
    maxScore: number;
    updatedAt: number;
  },
  conn: Db = db,
): Promise<void> {
  await conn
    .insertInto("widget_responses")
    .values({
      element_id: input.elementId,
      board_id: input.boardId,
      user_id: input.userId,
      round: input.round,
      payload: input.payload,
      score: input.score,
      max_score: input.maxScore,
      updated_at: input.updatedAt,
    })
    .onConflict((oc) =>
      oc.columns(["element_id", "user_id", "round"]).doUpdateSet({
        payload: sql`excluded.payload`,
        score: sql`excluded.score`,
        max_score: sql`excluded.max_score`,
        updated_at: sql`excluded.updated_at`,
      }),
    )
    .execute();
}

interface WidgetResponseRow {
  element_id: string;
  board_id: string;
  user_id: string;
  round: number;
  payload: WidgetResponsePayload | string;
  score: string | number;
  max_score: string | number;
  updated_at: string | number;
}

export async function listWidgetResponses(elementId: Id, round: number, conn: Db = db): Promise<WidgetResponse[]> {
  const rows = await conn
    .selectFrom("widget_responses as r")
    .select([
      "r.element_id",
      "r.board_id",
      "r.user_id",
      "r.round",
      "r.payload",
      "r.score",
      "r.max_score",
      "r.updated_at",
    ])
    .where("r.element_id", "=", elementId)
    .where("r.round", "=", round)
    .orderBy("r.updated_at", "asc")
    .execute();
  const typed = rows as unknown as WidgetResponseRow[];
  const users = await fetchIdUsersBatch(typed.map((r) => r.user_id)).catch(() => new Map());
  return typed.map((row) => ({
    boardId: row.board_id,
    elementId: row.element_id,
    userId: row.user_id,
    userName: users.get(row.user_id)?.name ?? "Participant",
    round: Number(row.round),
    score: Number(row.score),
    maxScore: Number(row.max_score),
    payload: typeof row.payload === "string" ? (JSON.parse(row.payload) as WidgetResponsePayload) : row.payload,
    updatedAt: Number(row.updated_at),
  }));
}

export async function deleteWidgetResponses(elementId: Id, conn: Db = db): Promise<void> {
  await conn.deleteFrom("widget_responses").where("element_id", "=", elementId).execute();
}
