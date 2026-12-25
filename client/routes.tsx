import { useEffect, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { FullPageSpinner } from "@/components/Spinner";
import { BoardPage } from "@/pages/BoardPage";
import { BoardsPage } from "@/pages/BoardsPage";
import { InvitePage } from "@/pages/InvitePage";
import { useAuthStore } from "@/store/authStore";

function RequireAuth({ children }: { children: ReactNode }) {
  const status = useAuthStore((s) => s.status);
  const idUrl = useAuthStore((s) => s.idUrl);

  useEffect(() => {
    if (status === "anonymous" && idUrl) {
      window.location.assign(`${idUrl}/login?next=${encodeURIComponent(window.location.href)}`);
    }
  }, [status, idUrl]);

  if (status === "unknown") return <FullPageSpinner label="Checking your session" />;
  if (status === "anonymous") {
    return <FullPageSpinner label="Redirecting to Brdysch ID" />;
  }
  return <>{children}</>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/" element={<Navigate to="/boards" replace />} />
      <Route
        path="/boards"
        element={
          <RequireAuth>
            <BoardsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/b/:boardId"
        element={
          <RequireAuth>
            <BoardPage />
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/boards" replace />} />
    </Routes>
  );
}
