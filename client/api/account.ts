import type { SidebarPosition, Theme, UserPublic } from "@shared/types";
import { ApiClientError, api, toApiError } from "./client";

interface UserResponse {
  user: UserPublic;
}

export async function updateAccountName(name: string): Promise<UserPublic> {
  const res = await api.patch<UserResponse>("/account", { name });
  return res.user;
}

export async function updateAccountSidebarPosition(position: SidebarPosition): Promise<UserPublic> {
  const res = await api.patch<UserResponse>("/account/sidebar-position", { position });
  return res.user;
}

export async function updateAccountTheme(theme: Theme): Promise<UserPublic> {
  const res = await api.patch<UserResponse>("/account/theme", { theme });
  return res.user;
}

export async function requestEmailChange(email: string): Promise<string> {
  const res = await api.post<{ email: string }>("/account/email", { email });
  return res.email;
}

export async function confirmEmailChange(code: string): Promise<UserPublic> {
  const res = await api.post<UserResponse>("/account/email/confirm", { code });
  return res.user;
}

export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return api.post("/account/password", { currentPassword, newPassword });
}

export function deleteAccount(): Promise<void> {
  return api.del("/account");
}

export function uploadAvatar(file: Blob): Promise<UserPublic> {
  const form = new FormData();
  form.append("file", file, file instanceof File ? file.name : "avatar.png");
  return new Promise<UserPublic>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/account/avatar", true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.addEventListener("load", () => {
      let body: unknown = null;
      if (xhr.responseText.length > 0) {
        try {
          body = JSON.parse(xhr.responseText) as unknown;
        } catch {
          body = null;
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const user = (body as { user?: UserPublic } | null)?.user;
        if (user) resolve(user);
        else reject(new ApiClientError(xhr.status, "internal_error", "Malformed upload response"));
        return;
      }
      reject(toApiError(xhr.status, body));
    });
    xhr.addEventListener("error", () => {
      reject(new ApiClientError(0, "internal_error", "Upload failed. Check your connection."));
    });
    xhr.send(form);
  });
}

export async function removeAvatar(): Promise<UserPublic> {
  const res = await api.del<UserResponse>("/account/avatar");
  return res.user;
}
