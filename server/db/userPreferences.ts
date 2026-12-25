import type { SidebarPosition } from "../../shared/types";
import { db, type Db } from "./index";

export async function getSidebarPosition(userId: string, conn: Db = db): Promise<SidebarPosition> {
  const row = await conn
    .selectFrom("user_preferences")
    .select("sidebar_position")
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return row ? row.sidebar_position : "left";
}

export async function getSidebarPositions(
  userIds: readonly string[],
  conn: Db = db,
): Promise<Map<string, SidebarPosition>> {
  const map = new Map<string, SidebarPosition>();
  if (userIds.length === 0) return map;
  const rows = await conn
    .selectFrom("user_preferences")
    .select(["user_id", "sidebar_position"])
    .where("user_id", "in", [...userIds])
    .execute();
  for (const row of rows) map.set(row.user_id, row.sidebar_position);
  return map;
}

export async function setSidebarPosition(
  userId: string,
  position: SidebarPosition,
  conn: Db = db,
): Promise<SidebarPosition> {
  const now = Date.now();
  await conn
    .insertInto("user_preferences")
    .values({ user_id: userId, sidebar_position: position, updated_at: now })
    .onConflict((oc) =>
      oc.column("user_id").doUpdateSet({
        sidebar_position: (eb) => eb.ref("excluded.sidebar_position"),
        updated_at: (eb) => eb.ref("excluded.updated_at"),
      }),
    )
    .execute();
  return position;
}

export async function deleteUserPreferences(userId: string, conn: Db = db): Promise<void> {
  await conn.deleteFrom("user_preferences").where("user_id", "=", userId).execute();
}
