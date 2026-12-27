import { createHash, randomBytes } from "node:crypto";
import { inviteMaxUses, isInviteUsable, isValidInviteToken } from "../../shared/invite";
import { can, isInvitableRole } from "../../shared/permissions";
import type { Board, Invite, InvitePreview, InviteRole, Role } from "../../shared/types";
import { fetchIdUser, lookupIdUserByEmail } from "../auth/idClient";
import { findBoard } from "../db/boards";
import { withTransaction } from "../db/index";
import {
  consumeInviteUse,
  findInviteById,
  findInviteByTokenHash,
  insertInvite,
  listInvites as listInvitesForBoard,
  revokeInviteRow,
} from "../db/invites";
import { getMemberRole, insertMember } from "../db/members";
import { syncBoardMembersToCards } from "../lib/cardsClient";
import { fail, type Fail } from "../lib/errors";
import { newId } from "../lib/ids";

function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function loadUsableInvite(token: string): Promise<{ ok: true; invite: Invite; board: Board } | Fail> {
  if (!isValidInviteToken(token)) return fail("invite_invalid");
  const invite = await findInviteByTokenHash(hashInviteToken(token));
  if (!invite) return fail("invite_invalid");
  const usability = isInviteUsable(invite, Date.now());
  if (usability === "revoked") return fail("invite_revoked");
  if (usability === "expired") return fail("invite_expired");
  if (usability === "exhausted") return fail("invite_exhausted");
  const board = await findBoard(invite.boardId);
  if (!board) return fail("invite_invalid");
  return { ok: true, invite, board };
}

export async function createInvite(
  actorId: string,
  boardId: string,
  input: { role: InviteRole; email?: string | null; expiresInHours?: number | null },
): Promise<{ ok: true; invite: Invite; token: string; url: string } | Fail> {
  if (!(await findBoard(boardId))) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "invite:manage")) return fail("forbidden");
  if (!isInvitableRole(input.role)) return fail("validation_error");

  const email = input.email === undefined || input.email === null ? null : input.email.trim().toLowerCase();
  if (email !== null) {
    if (email === "") return fail("validation_error");
    if (!(await lookupIdUserByEmail(email))) return fail("not_found");
  }

  const hours = input.expiresInHours ?? null;
  if (hours !== null && (!Number.isFinite(hours) || hours <= 0)) return fail("validation_error");

  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const invite: Invite = {
    id: newId(),
    boardId,
    role: input.role,
    email,
    expiresAt: hours === null ? null : now + hours * 60 * 60 * 1000,
    maxUses: inviteMaxUses(email),
    uses: 0,
    revoked: false,
    createdBy: actorId,
    createdAt: now,
  };
  const url = `/invite/${token}`;
  await insertInvite(invite, hashInviteToken(token), undefined, token);
  return { ok: true, invite: { ...invite, url }, token, url };
}

export async function listInvites(actorId: string, boardId: string): Promise<{ ok: true; invites: Invite[] } | Fail> {
  if (!(await findBoard(boardId))) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "invite:manage")) return fail("forbidden");
  return { ok: true, invites: await listInvitesForBoard(boardId) };
}

export async function revokeInvite(actorId: string, boardId: string, inviteId: string): Promise<{ ok: true } | Fail> {
  if (!(await findBoard(boardId))) return fail("not_found");
  if (!can(await getMemberRole(boardId, actorId), "invite:manage")) return fail("forbidden");
  const invite = await findInviteById(inviteId);
  if (!invite || invite.boardId !== boardId) return fail("not_found");
  await revokeInviteRow(inviteId);
  return { ok: true };
}

export async function previewInvite(token: string): Promise<{ ok: true; preview: InvitePreview } | Fail> {
  const loaded = await loadUsableInvite(token);
  if (!loaded.ok) return loaded;
  const { invite, board } = loaded;
  const owner = await fetchIdUser(board.ownerId).catch(() => null);
  return {
    ok: true,
    preview: {
      boardId: board.id,
      boardTitle: board.title,
      inviterName: owner?.name ?? "Board teacher",
      role: invite.role,
      email: invite.email,
      expiresAt: invite.expiresAt,
    },
  };
}

export async function acceptInvite(userId: string, token: string): Promise<{ ok: true; board: Board; role: Role } | Fail> {
  const loaded = await loadUsableInvite(token);
  if (!loaded.ok) return loaded;
  const { invite, board } = loaded;

  if (invite.email !== null) {
    const user = await lookupIdUserByEmail(invite.email);
    if (!user || user.id !== userId) return fail("email_mismatch");
  }
  if ((await getMemberRole(board.id, userId)) !== null) return fail("already_member");

  const now = Date.now();
  await withTransaction(async (client) => {
    await insertMember(board.id, userId, invite.role, now, client);
    await consumeInviteUse(invite.id, client);
  });
  void syncBoardMembersToCards(board.id);
  return { ok: true, board, role: invite.role };
}
