import type { Board, Invite, InvitePreview, InviteRole, Role } from "@shared/types";
import { api } from "./client";

export interface CreateInviteInput {
  role: InviteRole;
  email?: string;
  expiresInHours?: number;
}

export interface CreatedInvite {
  invite: Invite;
  token: string;
  url: string;
}

export function createInvite(boardId: string, input: CreateInviteInput): Promise<CreatedInvite> {
  return api.post<CreatedInvite>(`/boards/${encodeURIComponent(boardId)}/invites`, input);
}

export async function listInvites(boardId: string): Promise<Invite[]> {
  const res = await api.get<{ invites: Invite[] }>(`/boards/${encodeURIComponent(boardId)}/invites`);
  return res.invites;
}

export function revokeInvite(boardId: string, inviteId: string): Promise<void> {
  return api.del(
    `/boards/${encodeURIComponent(boardId)}/invites/${encodeURIComponent(inviteId)}`,
  );
}

export async function previewInvite(token: string): Promise<InvitePreview> {
  const res = await api.get<{ preview: InvitePreview }>(`/invites/${encodeURIComponent(token)}`);
  return res.preview;
}

export function acceptInvite(token: string): Promise<{ board: Board; role: Role }> {
  return api.post<{ board: Board; role: Role }>(`/invites/${encodeURIComponent(token)}/accept`);
}
