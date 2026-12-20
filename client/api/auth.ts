import type { UserPublic } from "@shared/types";
import { api } from "./client";

interface UserResponse {
  user: UserPublic;
}

export async function fetchMe(): Promise<UserPublic> {
  const res = await api.get<UserResponse>("/auth/me");
  return res.user;
}

export async function login(email: string, password: string): Promise<UserPublic> {
  const res = await api.post<UserResponse>("/auth/login", { email, password });
  return res.user;
}

export async function register(email: string, name: string, password: string): Promise<UserPublic> {
  const res = await api.post<UserResponse>("/auth/register", { email, name, password });
  return res.user;
}

export function logout(): Promise<void> {
  return api.del("/auth/logout");
}
