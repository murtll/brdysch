import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { acceptInvite, previewInvite } from "@/api/invites";
import { describeApiError, errorCodeOf } from "@/api/client";
import { BrandCorner } from "@/components/Brand";
import { Button } from "@/components/Button";
import { FullPageSpinner, Spinner } from "@/components/Spinner";
import { formatDateTime, formatExpiry } from "@/lib/format";
import { useAuthStore } from "@/store/authStore";
import type { InvitePreview } from "@shared/types";

export function InvitePage() {
  const { token = "" } = useParams<{ token: string }>();
  const authStatus = useAuthStore((s) => s.status);
  const idUrl = useAuthStore((s) => s.idUrl);
  const navigate = useNavigate();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid">("loading");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setState("loading");
    setError(null);
    previewInvite(token)
      .then((result) => {
        if (!alive) return;
        setPreview(result);
        setState("ready");
      })
      .catch(() => {
        if (alive) setState("invalid");
      });
    return () => {
      alive = false;
    };
  }, [token]);

  if (state === "loading" || authStatus === "unknown") return <FullPageSpinner label="Checking invite" />;

  if (state === "invalid" || !preview) {
    return (
      <main className="relative flex min-h-full items-center justify-center bg-surface-sunken px-4 py-10">
        <BrandCorner />
        <div className="w-full max-w-sm rounded-md border border-line bg-surface p-6 text-center shadow-sm">
          <h1 className="text-[15px] font-semibold text-ink">This invite link is no longer valid</h1>
          <p className="mt-2 text-[13px] text-ink-muted">
            It may have expired, been revoked, or reached its use limit. Ask the teacher for a new link.
          </p>
          <Link
            to="/boards"
            className="mt-4 inline-block text-[13px] font-medium text-accent hover:underline"
          >
            Go to your boards
          </Link>
        </div>
      </main>
    );
  }

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await acceptInvite(token);
      navigate(`/b/${result.board.id}`, { replace: true });
    } catch (err) {
      if (errorCodeOf(err) === "already_member") {
        navigate(`/b/${preview.boardId}`, { replace: true });
        return;
      }
      setError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const next = encodeURIComponent(window.location.href);

  return (
    <main className="relative flex min-h-full items-center justify-center bg-surface-sunken px-4 py-10">
      <BrandCorner />
      <div className="w-full max-w-sm rounded-md border border-line bg-surface p-6 shadow-sm">
        <p className="text-[12px] font-medium uppercase tracking-wide text-ink-muted">Board invitation</p>
        <h1 className="mt-1 text-lg font-semibold text-ink">{preview.boardTitle}</h1>
        <p className="mt-2 text-[13px] text-ink-soft">
          {preview.inviterName} invited you as <span className="font-medium capitalize">{preview.role}</span>.
        </p>

        <dl className="mt-4 flex flex-col gap-1.5 text-[13px]">
          <div className="flex justify-between gap-3">
            <dt className="text-ink-muted">Role</dt>
            <dd className="font-medium capitalize text-ink">{preview.role}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-ink-muted">Expires</dt>
            <dd className="text-ink">{formatExpiry(preview.expiresAt)}</dd>
          </div>
          {preview.email ? (
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">For</dt>
              <dd className="text-ink">{preview.email}</dd>
            </div>
          ) : null}
        </dl>

        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger"
          >
            {error}
          </p>
        ) : null}

        {authStatus === "authenticated" ? (
          <Button
            variant="primary"
            className="mt-5 w-full justify-center"
            onClick={() => void accept()}
            disabled={busy}
          >
            {busy ? (
              <span className="flex items-center gap-2">
                <Spinner size={14} className="text-white" /> Joining…
              </span>
            ) : (
              "Accept invitation"
            )}
          </Button>
        ) : (
          <div className="mt-5 flex flex-col gap-2">
            <a
              href={`${idUrl}/login?next=${next}`}
              className="inline-flex h-9 items-center justify-center rounded-sm bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
            >
              Sign in to accept
            </a>
            <a href={`${idUrl}/register?next=${next}`} className="text-center text-[13px] font-medium text-accent hover:underline">
              Create an account
            </a>
          </div>
        )}

        {preview.expiresAt !== null ? (
          <p className="mt-3 text-[12px] text-ink-faint">Link valid until {formatDateTime(preview.expiresAt)}.</p>
        ) : null}
      </div>
    </main>
  );
}
