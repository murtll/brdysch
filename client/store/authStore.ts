import type { UserPublic } from "@shared/types";
import { create } from "zustand";
import { useThemeStore } from "./themeStore";
import { useUiStore } from "./uiStore";
import {
  fetchMe,
  login as loginRequest,
  logout as logoutRequest,
  register as registerRequest,
  resendVerification as resendVerificationRequest,
  verifyEmail as verifyEmailRequest,
} from "@/api/auth";

export interface AuthStore {
  user: UserPublic | null;
  status: "unknown" | "authenticated" | "anonymous";
  me(): Promise<void>;
  login(email: string, password: string): Promise<void>;
  register(email: string, name: string, password: string): Promise<void>;
  verifyEmail(email: string, code: string): Promise<void>;
  resendVerification(email: string): Promise<void>;
  logout(): Promise<void>;
  setUser(user: UserPublic): void;
}

export const useAuthStore = create<AuthStore>((set) => ({
  user: null,
  status: "unknown",
  setUser: (user) => {
    useUiStore.getState().setSidebarPosition(user.sidebarPosition);
    useThemeStore.getState().setTheme(user.theme);
    set({ user });
  },
  me: async () => {
    try {
      const user = await fetchMe();
      useUiStore.getState().setSidebarPosition(user.sidebarPosition);
      useThemeStore.getState().setTheme(user.theme);
      set({ user, status: "authenticated" });
    } catch {
      set({ user: null, status: "anonymous" });
    }
  },
  login: async (email, password) => {
    const user = await loginRequest(email, password);
    useUiStore.getState().setSidebarPosition(user.sidebarPosition);
    useThemeStore.getState().setTheme(user.theme);
    set({ user, status: "authenticated" });
  },
  register: async (email, name, password) => {
    await registerRequest(email, name, password);
  },
  verifyEmail: async (email, code) => {
    const user = await verifyEmailRequest(email, code);
    useUiStore.getState().setSidebarPosition(user.sidebarPosition);
    useThemeStore.getState().setTheme(user.theme);
    set({ user, status: "authenticated" });
  },
  resendVerification: async (email) => {
    await resendVerificationRequest(email);
  },
  logout: async () => {
    try {
      await logoutRequest();
    } finally {
      set({ user: null, status: "anonymous" });
    }
  },
}));
