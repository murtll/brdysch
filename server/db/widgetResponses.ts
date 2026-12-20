import type { Id, WidgetResponse, WidgetResponsePayload } from "../../shared/types";
import { pool, query, type Queryable } from "./index";

interface WidgetResponseRow {
  element_id: string;
  board_id: string;
  user_id: string;
  round: number;
  payload: WidgetResponsePayload | string;
  score: string | number;
  max_score: string | number;
  updated_at: string | number;
  user_name: string;
}

function rowToWidgetResponse(row: WidgetResponseRow): WidgetResponse {
  return {
    boardId: row.board_id,
    elementId: row.element_id,
    userId: row.user_id,
    userName: row.user_name,
    round: Number(row.round),
    score: Number(row.score),
    maxScore: Number(row.max_score),
    payload: typeof row.payload === "string" ? (JSON.parse(row.payload) as WidgetResponsePayload) : row.payload,
    updatedAt: Number(row.updated_at),
  };
}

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
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `INSERT INTO widget_responses (element_id, board_id, user_id, round, payload, score, max_score, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
     ON CONFLICT (element_id, user_id, round) DO UPDATE SET
       payload = EXCLUDED.payload, score = EXCLUDED.score, max_score = EXCLUDED.max_score, updated_at = EXCLUDED.updated_at`,
    [
      input.elementId,
      input.boardId,
      input.userId,
      input.round,
      JSON.stringify(input.payload),
      input.score,
      input.maxScore,
      input.updatedAt,
    ],
  );
}

export async function listWidgetResponses(elementId: Id, round: number, db: Queryable = pool): Promise<WidgetResponse[]> {
  const rows = await query<WidgetResponseRow>(
    `SELECT r.element_id, r.board_id, r.user_id, r.round, r.payload, r.score, r.max_score, r.updated_at,
            u.name AS user_name
       FROM widget_responses r JOIN users u ON u.id = r.user_id
      WHERE r.element_id = $1 AND r.round = $2
      ORDER BY r.updated_at ASC`,
    [elementId, round],
    db,
  );
  return rows.map(rowToWidgetResponse);
}

export async function deleteWidgetResponses(elementId: Id, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM widget_responses WHERE element_id = $1", [elementId]);
}
