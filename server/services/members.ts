import { can, isInvitableRole } from "../../shared/permissions";
import type { InviteRole, MemberSummary, Membership } from "../../shared/types";
import { fetchIdUser, fetchIdUsersBatch, lookupIdUserByEmail } from "../auth/idClient";
import { toPublicUser } from "../auth/session";
import { findBoard } from "../db/boards";
import {
  deleteMemberRow,
  findMembershipRow,
  getMemberRole,
  insertMember,
  listMemberRows,
  updateMemberRoleRow,
} from "../db/members";
import { getSidebarPosition } from "../db/userPreferences";
import { syncBoardMembersToCards } from "../lib/cardsClient";
import { fail, type Fail } from "../lib/errors";

export async function addMemberByEmail(
  actorId: string,
  boardId: string,
  email: string,
  role: InviteRole,
): Promise<{ ok: true; member: Membership } | Fail> {
  if (!(await findBoard(boardId))) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "member:manage")) return fail("forbidden");
  if (!isInvitableRole(role)) return fail("validation_error");
  const idUser = await lookupIdUserByEmail(email.trim().toLowerCase());
  if (!idUser) return fail("not_found");
  if ((await getMemberRole(boardId, idUser.id)) !== null) return fail("already_member");
  const createdAt = Date.now();
  await insertMember(boardId, idUser.id, role, createdAt);
  void syncBoardMembersToCards(boardId);
  const sidebarPosition = await getSidebarPosition(idUser.id);
  return {
    ok: true,
    member: { boardId, userId: idUser.id, role, createdAt, user: toPublicUser(idUser, sidebarPosition) },
  };
}

export async function changeMemberRole(
  actorId: string,
  boardId: string,
  userId: string,
  role: InviteRole,
): Promise<{ ok: true; member: Membership } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "member:manage")) return fail("forbidden");
  if (!isInvitableRole(role)) return fail("validation_error");
  const row = await findMembershipRow(boardId, userId);
  if (!row) return fail("not_found");
  if (board.ownerId === userId) return fail("conflict");
  const idUser = await fetchIdUser(userId);
  if (!idUser) return fail("not_found");
  await updateMemberRoleRow(boardId, userId, role);
  void syncBoardMembersToCards(boardId);
  const sidebarPosition = await getSidebarPosition(userId);
  return {
    ok: true,
    member: { ...row, role, user: toPublicUser(idUser, sidebarPosition) },
  };
}

export async function removeMember(actorId: string, boardId: string, userId: string): Promise<{ ok: true } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "member:manage")) return fail("forbidden");
  const role = await getMemberRole(boardId, userId);
  if (role === null) return fail("not_found");
  if (board.ownerId === userId) return fail("conflict");
  await deleteMemberRow(boardId, userId);
  void syncBoardMembersToCards(boardId);
  return { ok: true };
}

export async function listMembers(boardId: string): Promise<MemberSummary[]> {
  const rows = await listMemberRows(boardId);
  const users = await fetchIdUsersBatch(rows.map((r) => r.userId));
  return rows.map((row) => {
    const u = users.get(row.userId);
    return {
      userId: row.userId,
      role: row.role,
      name: u?.name ?? "Unknown user",
      email: u?.email ?? "",
      avatarUrl: u?.avatarUrl ?? null,
    };
  });
}
