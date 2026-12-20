import { clsx } from "clsx";
import { LogOut, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { listBoards, createBoard } from "@/api/boards";
import { describeApiError } from "@/api/client";
import { Avatar } from "@/components/Avatar";
import { Brand } from "@/components/Brand";
import { Button } from "@/components/Button";
import { Field, Input } from "@/components/Field";
import { Modal } from "@/components/Modal";
import { Spinner } from "@/components/Spinner";
import { formatRelativeTime } from "@/lib/format";
import { useAuthStore } from "@/store/authStore";
import type { BoardSummary } from "@shared/types";

const ROLE_BADGE: Record<BoardSummary["role"], string> = {
  teacher: "bg-accent-soft text-accent-ink",
  student: "bg-surface-muted text-ink-muted",
};

export function BoardsPage() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    setBoards(null);
    try {
      setBoards(await listBoards());
    } catch (err) {
      setError(describeApiError(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = async () => {
    const trimmed = title.trim();
    if (trimmed.length === 0) return;
    setCreating(true);
    setCreateError(null);
    try {
      const board = await createBoard(trimmed);
      navigate(`/b/${board.id}`);
    } catch (err) {
      setCreateError(describeApiError(err));
    } finally {
      setCreating(false);
    }
  };

  const signOut = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <main className="min-h-full bg-surface-sunken">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4 px-5">
          <div className="flex items-center gap-3">
            <Brand />
            <span className="h-5 w-px bg-line" aria-hidden="true" />
            <h1 className="text-[15px] font-semibold text-ink">Your boards</h1>
          </div>
          <div className="flex items-center gap-3">
            {user ? (
              <Link
                to="/account"
                className="flex items-center gap-2 rounded-sm px-1.5 py-1 text-[13px] text-ink-soft hover:bg-surface-muted"
                title="Account settings"
              >
                <Avatar name={user.name} src={user.avatarUrl} colorKey={user.id} size="sm" />
                {user.name}
              </Link>
            ) : null}
            <Button variant="ghost" size="sm" icon={<LogOut size={14} />} onClick={signOut}>
              Sign out
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<Plus size={15} />}
              onClick={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
            >
              New board
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl px-5 py-6">
        {error ? (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger"
          >
            <span>{error}</span>
            <Button size="sm" onClick={() => void refresh()}>
              Retry
            </Button>
          </div>
        ) : null}

        {boards === null && !error ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <div key={index} className="h-[116px] animate-pulse rounded-md border border-line bg-surface" />
            ))}
          </div>
        ) : null}

        {boards !== null && boards.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-line-strong bg-surface px-6 py-16 text-center">
            <p className="text-[15px] font-medium text-ink">No boards yet — create your first board.</p>
            <p className="max-w-sm text-[13px] text-ink-muted">
              Boards hold your stickies, media and interactive activities. Invite students once a board exists.
            </p>
            <Button variant="primary" icon={<Plus size={15} />} onClick={() => setCreateOpen(true)}>
              New board
            </Button>
          </div>
        ) : null}

        {boards !== null && boards.length > 0 ? (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {boards.map((board) => (
              <li key={board.id}>
                <Link
                  to={`/b/${board.id}`}
                  className="flex h-[116px] flex-col justify-between rounded-md border border-line bg-surface p-4 shadow-xs transition-shadow hover:border-line-strong hover:shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-sm font-medium text-ink">{board.title}</span>
                    <span
                      className={clsx(
                        "rounded-pill px-2 py-0.5 text-[11px] font-medium capitalize",
                        ROLE_BADGE[board.role],
                      )}
                    >
                      {board.role}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[12px] text-ink-muted">
                    <span>
                      {board.memberCount} {board.memberCount === 1 ? "member" : "members"}
                    </span>
                    <span>Updated {formatRelativeTime(board.updatedAt)}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New board"
        description="You will be the teacher and can invite students afterwards."
        width="sm"
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => void create()} disabled={creating || title.trim().length === 0}>
              {creating ? (
                <span className="flex items-center gap-2">
                  <Spinner size={14} className="text-white" /> Creating…
                </span>
              ) : (
                "Create board"
              )}
            </Button>
          </>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <Field
            label="Board title"
            htmlFor="board-title"
            error={createError}
            hint="Up to 120 characters."
          >
            <Input
              id="board-title"
              value={title}
              maxLength={120}
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Present Simple — Unit 4"
            />
          </Field>
        </form>
      </Modal>
    </main>
  );
}
