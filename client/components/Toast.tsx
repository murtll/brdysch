import { clsx } from "clsx";
import { X } from "lucide-react";
import { Link } from "react-router-dom";
import { useUiStore } from "@/store/uiStore";

export function ToastHost() {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4"
      role="status"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={clsx(
            "pointer-events-auto flex max-w-lg items-center gap-3 rounded-sm border px-3 py-2 text-[13px] shadow-md",
            toast.tone === "error"
              ? "border-danger/30 bg-danger-soft text-danger"
              : "border-line bg-surface text-ink",
          )}
        >
          <span>{toast.message}</span>
          {toast.action ? (
            <Link
              to={toast.action.to}
              onClick={() => dismissToast(toast.id)}
              className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80"
            >
              {toast.action.label}
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label="Dismiss notification"
            className="cursor-pointer rounded-xs p-0.5 opacity-70 hover:opacity-100"
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
