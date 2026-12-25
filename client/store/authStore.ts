import type { UserPublic } from "@shared/types";
import { create } from "zustand";
import { useThemeStore } from "./themeStore";
import { useUiStore } from "./uiStore";
import { fetchConfig, fetchMe, logout as logoutRequest } from "@/api/auth";

export interface AuthStore {
  user: UserPublic | null;
  idUrl: string;
  status: "unknown" | "authenticated" | "anonymous";
  me(): Promise<void>;
  logout(): Promise<void>;
  setUser(user: UserPublic): void;
}

export const useAuthStore = create<AuthStore>((set) => ({
  user: null,
  idUrl: "",
  status: "unknown",
  setUser: (user) => {
    useUiStore.getState().setSidebarPosition(user.sidebarPosition);
    useThemeStore.getState().setTheme(user.theme);
    set({ user });
  },
  me: async () => {
    try {
      const res = await fetchMe();
      useUiStore.getState().setSidebarPosition(res.user.sidebarPosition);
      useThemeStore.getState().setTheme(res.user.theme);
      set({ user: res.user, idUrl: res.idUrl, status: "authenticated" });
    } catch {
      const cfg = await fetchConfig().catch(() => ({ idUrl: "" }));
      set({ user: null, idUrl: cfg.idUrl, status: "anonymous" });
    }
  },
  logout: async () => {
    try {
      await logoutRequest();
    } finally {
      set({ user: null, status: "anonymous" });
    }
  },
}));
