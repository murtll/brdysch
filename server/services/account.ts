import { sql } from "kysely";
import type { SidebarPosition, Theme, UserPublic } from "../../shared/types";
import { updateIdTheme } from "../auth/idClient";
import { toPublicUser } from "../auth/session";
import { withTransaction } from "../db/index";
import { deleteUserPreferences, getSidebarPosition, setSidebarPosition } from "../db/userPreferences";
import { deleteObjectsByPrefix } from "../lib/objectStore";

export async function updateSidebarPosition(
  userId: string,
  position: SidebarPosition,
): Promise<SidebarPosition> {
  return setSidebarPosition(userId, position);
}

export async function updateTheme(userId: string, theme: Theme): Promise<UserPublic> {
  const idUser = await updateIdTheme(userId, theme);
  const sidebarPosition = await getSidebarPosition(userId);
  return toPublicUser(idUser, sidebarPosition);
}

export interface DeletedBoard {
  boardId: string;
  memberIds: string[];
}

/**
 * Deletes owned boards (+ their S3 objects) and reassigns content on shared boards
 * when brdysch-id notifies that a user deleted their account.
 */
export async function deleteAccountData(userId: string): Promise<{ deletedBoards: DeletedBoard[] }> {
  const owned = await withTransaction(async (trx) => {
    const rows = await trx
      .selectFrom("boards as b")
      .leftJoin("board_members as m", "m.board_id", "b.id")
      .select([
        "b.id",
        (eb) =>
          eb.fn
            .coalesce(
              eb.fn.agg<string[]>("array_agg", ["m.user_id"]).filterWhere("m.user_id", "is not", null),
              sql<string[]>`'{}'::text[]`,
            )
            .as("member_ids"),
      ])
      .where("b.owner_id", "=", userId)
      .groupBy("b.id")
      .execute();
    const boards: DeletedBoard[] = rows.map((row) => ({
      boardId: row.id,
      memberIds: (row.member_ids ?? []).filter((id) => id !== userId),
    }));
    if (boards.length > 0) {
      await trx.deleteFrom("boards").where("owner_id", "=", userId).execute();
    }
    await trx
      .updateTable("uploads")
      .from("boards")
      .set({ user_id: (eb) => eb.ref("boards.owner_id") })
      .whereRef("uploads.board_id", "=", "boards.id")
      .where("uploads.user_id", "=", userId)
      .execute();
    await trx
      .updateTable("invites")
      .from("boards")
      .set({ created_by: (eb) => eb.ref("boards.owner_id") })
      .whereRef("invites.board_id", "=", "boards.id")
      .where("invites.created_by", "=", userId)
      .execute();
    await trx.deleteFrom("board_members").where("user_id", "=", userId).execute();
    await deleteUserPreferences(userId, trx);
    return boards;
  });
  for (const board of owned) {
    await deleteObjectsByPrefix(`boards/${board.boardId}/`).catch(() => undefined);
  }
  return { deletedBoards: owned };
}
