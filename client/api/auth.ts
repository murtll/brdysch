import type { UserPublic } from "@shared/types";
import { api } from "./client";

export interface AuthConfig {
  idUrl: string;
  officeUrl: string;
  cardsUrl: string;
}

export async function fetchConfig(): Promise<AuthConfig> {
  return api.get<AuthConfig>("/config");
}

export async function fetchMe(): Promise<AuthConfig & { user: UserPublic }> {
  return api.get<AuthConfig & { user: UserPublic }>("/auth/me");
}

export function logout(): Promise<void> {
  return api.post("/auth/logout");
}
