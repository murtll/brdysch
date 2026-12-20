import type { InviteRole, MemberSummary, Membership } from "@shared/types";
import { api } from "./client";

export async function listMembers(boardId: string): Promise<MemberSummary[]> {
  const res = await api.get<{ members: MemberSummary[] }>(`/boards/${encodeURIComponent(boardId)}/members`);
  return res.members;
}

export async function addMember(boardId: string, email: string, role: InviteRole): Promise<Membership> {
  const res = await api.post<{ member: Membership }>(`/boards/${encodeURIComponent(boardId)}/members`, {
    email,
    role,
  });
  return res.member;
}

export async function changeMemberRole(
  boardId: string,
  userId: string,
  role: InviteRole,
): Promise<Membership> {
  const res = await api.patch<{ member: Membership }>(
    `/boards/${encodeURIComponent(boardId)}/members/${encodeURIComponent(userId)}`,
    { role },
  );
  return res.member;
}

export function removeMember(boardId: string, userId: string): Promise<void> {
  return api.del(`/boards/${encodeURIComponent(boardId)}/members/${encodeURIComponent(userId)}`);
}
