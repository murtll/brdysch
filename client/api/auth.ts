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

/** Creates the account and emails a confirmation code; no session until the code is verified. */
export async function register(email: string, name: string, password: string): Promise<void> {
  await api.post("/auth/register", { email, name, password });
}

export async function verifyEmail(email: string, code: string): Promise<UserPublic> {
  const res = await api.post<UserResponse>("/auth/verify-email", { email, code });
  return res.user;
}

export function resendVerification(email: string): Promise<void> {
  return api.post("/auth/resend-verification", { email });
}

export function logout(): Promise<void> {
  return api.post("/auth/logout");
}
