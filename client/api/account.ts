import type { SidebarPosition, Theme, UserPublic } from "@shared/types";
import { api } from "./client";

interface UserResponse {
  user: UserPublic;
}

export async function updateAccountSidebarPosition(position: SidebarPosition): Promise<UserPublic> {
  const res = await api.patch<UserResponse>("/account/sidebar-position", { position });
  return res.user;
}

export async function updateAccountTheme(theme: Theme): Promise<UserPublic> {
  const res = await api.patch<UserResponse>("/account/theme", { theme });
  return res.user;
}
