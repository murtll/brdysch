import type { Theme } from "../../shared/types";
import { config } from "../lib/config";
import { ApiError } from "../lib/errors";

export interface IdUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  theme: Theme;
  createdAt: number;
}

export async function resolveIdSession(
  cookieHeader: string | undefined,
): Promise<{ user: IdUser; setCookie?: string } | null> {
  if (!cookieHeader) return null;
  const res = await fetch(`${config.idServiceUrl}/internal/session`, {
    method: "GET",
    headers: { cookie: cookieHeader },
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new ApiError("internal_error", `brdysch-id session check failed (${res.status})`);
  return (await res.json()) as { user: IdUser; setCookie?: string };
}

export async function logoutIdSession(cookieHeader: string | undefined): Promise<string | null> {
  const res = await fetch(`${config.idServiceUrl}/internal/logout`, {
    method: "POST",
    headers: cookieHeader ? { cookie: cookieHeader } : {},
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { setCookie?: string };
  return body.setCookie ?? null;
}

export async function fetchIdUser(userId: string): Promise<IdUser | null> {
  const res = await fetch(`${config.idServiceUrl}/internal/users/${encodeURIComponent(userId)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError("internal_error", "Failed to load user");
  const body = (await res.json()) as { user: IdUser };
  return body.user;
}

export async function fetchIdUsersBatch(ids: readonly string[]): Promise<Map<string, IdUser>> {
  const unique = Array.from(new Set(ids));
  const map = new Map<string, IdUser>();
  if (unique.length === 0) return map;
  const res = await fetch(`${config.idServiceUrl}/internal/users/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids: unique }),
  });
  if (!res.ok) throw new ApiError("internal_error", "Failed to load users");
  const body = (await res.json()) as { users: IdUser[] };
  for (const u of body.users) map.set(u.id, u);
  return map;
}

export async function lookupIdUserByEmail(email: string): Promise<IdUser | null> {
  const res = await fetch(`${config.idServiceUrl}/internal/users/by-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError("internal_error", "Failed to look up user");
  const body = (await res.json()) as { user: IdUser };
  return body.user;
}

export async function updateIdTheme(userId: string, theme: Theme): Promise<IdUser> {
  const res = await fetch(`${config.idServiceUrl}/internal/users/${encodeURIComponent(userId)}/theme`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme }),
  });
  if (res.status === 404) throw new ApiError("not_found");
  if (!res.ok) throw new ApiError("internal_error", "Could not update theme");
  const body = (await res.json()) as { user: IdUser };
  return body.user;
}

export async function openIdAvatar(userId: string): Promise<Response | null> {
  const res = await fetch(`${config.idServiceUrl}/internal/avatars/${encodeURIComponent(userId)}`);
  if (res.status === 404) return null;
  if (!res.ok) return null;
  return res;
}
