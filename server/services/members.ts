import { can, isInvitableRole } from "../../shared/permissions";
import type { InviteRole, Membership } from "../../shared/types";
import { findBoard } from "../db/boards";
import { deleteMemberRow, findMembership, getMemberRole, insertMember, updateMemberRoleRow } from "../db/members";
import { findUserByEmail } from "../db/users";
import { fail } from "../lib/errors";
import type { Fail } from "../lib/errors";

export async function addMemberByEmail(
  actorId: string,
  boardId: string,
  email: string,
  role: InviteRole,
): Promise<{ ok: true; member: Membership } | Fail> {
  if (!(await findBoard(boardId))) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "member:manage")) return fail("forbidden");
  if (!isInvitableRole(role)) return fail("validation_error");
  const user = await findUserByEmail(email);
  if (!user) return fail("not_found");
  if ((await getMemberRole(boardId, user.id)) !== null) return fail("already_member");
  const createdAt = Date.now();
  await insertMember(boardId, user.id, role, createdAt);
  return { ok: true, member: { boardId, userId: user.id, role, createdAt, user } };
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
  const membership = await findMembership(boardId, userId);
  if (!membership) return fail("not_found");
  if (board.ownerId === userId) return fail("conflict");
  await updateMemberRoleRow(boardId, userId, role);
  return { ok: true, member: { ...membership, role } };
}

export async function removeMember(actorId: string, boardId: string, userId: string): Promise<{ ok: true } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "member:manage")) return fail("forbidden");
  const role = await getMemberRole(boardId, userId);
  if (role === null) return fail("not_found");
  if (board.ownerId === userId) return fail("conflict");
  await deleteMemberRow(boardId, userId);
  return { ok: true };
}
