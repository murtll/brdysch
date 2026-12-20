import { useEffect } from "react";
import { ToastHost } from "@/components/Toast";
import { AppRoutes } from "@/routes";
import { useAuthStore } from "@/store/authStore";

export function App() {
  const me = useAuthStore((s) => s.me);

  useEffect(() => {
    void me();
  }, [me]);

  return (
    <>
      <AppRoutes />
      <ToastHost />
    </>
  );
}
