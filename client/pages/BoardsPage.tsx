import { clsx } from "clsx";
import { Copy, FileCode2, FileJson, LogOut, MoreVertical, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { listBoards, createBoard } from "@/api/boards";
import { describeApiError } from "@/api/client";
import { Avatar } from "@/components/Avatar";
import { Brand } from "@/components/Brand";
import { Button } from "@/components/Button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DuplicateBoardDialog } from "@/components/DuplicateBoardDialog";
import { Field, Input } from "@/components/Field";
import { Modal } from "@/components/Modal";
import { Spinner } from "@/components/Spinner";
import { deleteBoardAction } from "@/lib/boardActions";
import { formatRelativeTime } from "@/lib/format";
import { useAuthStore } from "@/store/authStore";
import { useUiStore } from "@/store/uiStore";
import type { ImportFormat } from "@shared/import/types";
import type { BoardSummary } from "@shared/types";

const IMPORT_OPTIONS: { format: ImportFormat; label: string; icon: typeof FileJson }[] = [
  { format: "miro", label: "Miro", icon: Copy },
  { format: "unidraw", label: "UniDraw", icon: FileJson },
  { format: "bpmn", label: "BPMN 2.0", icon: FileCode2 },
];

const ROLE_BADGE: Record<BoardSummary["role"], string> = {
  teacher: "bg-accent-soft text-accent-ink",
  student: "bg-surface-muted text-ink-muted",
};

export function BoardsPage() {
  const user = useAuthStore((s) => s.user);
  const idUrl = useAuthStore((s) => s.idUrl);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const pushToast = useUiStore((s) => s.pushToast);
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [menuBoardId, setMenuBoardId] = useState<string | null>(null);
  const [duplicateTarget, setDuplicateTarget] = useState<BoardSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BoardSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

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

  const createAndImport = async (format: ImportFormat) => {
    const trimmed = title.trim();
    if (trimmed.length === 0) return;
    setCreating(true);
    setCreateError(null);
    setImportMenuOpen(false);
    try {
      const board = await createBoard(trimmed);
      navigate(`/b/${board.id}?import=${format}`);
    } catch (err) {
      setCreateError(describeApiError(err));
    } finally {
      setCreating(false);
    }
  };

  const confirmDelete = async () => {
    if (deleteTarget === null || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteBoardAction(deleteTarget.id);
      setDeleteTarget(null);
      void refresh();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the board.");
    } finally {
      setDeleting(false);
    }
  };

  const signOut = async () => {
    await logout();
    if (idUrl) {
      window.location.assign(`${idUrl}/login?next=${encodeURIComponent(window.location.origin + "/boards")}`);
    } else {
      window.location.reload();
    }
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
              <a
                href={idUrl ? `${idUrl}/account?back=${encodeURIComponent(window.location.href)}` : "#"}
                className="flex items-center gap-2 rounded-sm px-1.5 py-1 text-[13px] text-ink-soft hover:bg-surface-muted"
                title="Brdysch ID account settings"
              >
                <Avatar name={user.name} src={user.avatarUrl} colorKey={user.id} size="sm" />
                {user.name}
              </a>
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
            {boards.map((board) => {
              const canManage = board.role === "teacher";
              const menuOpen = menuBoardId === board.id;
              return (
                <li key={board.id} className="relative">
                  <Link
                    to={`/b/${board.id}`}
                    className="flex h-[116px] flex-col justify-between rounded-md border border-line bg-surface p-4 pr-10 shadow-xs transition-shadow hover:border-line-strong hover:shadow-sm"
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
                  {canManage ? (
                    <div className="absolute right-2 top-2">
                      <button
                        type="button"
                        aria-label={`Board actions for ${board.title}`}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        onClick={() => setMenuBoardId(menuOpen ? null : board.id)}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded border border-transparent text-ink-muted hover:border-line hover:bg-surface-muted hover:text-ink"
                      >
                        <MoreVertical size={15} />
                      </button>
                      {menuOpen ? (
                        <>
                          <button
                            type="button"
                            aria-label="Close menu"
                            tabIndex={-1}
                            className="fixed inset-0 z-20 cursor-default"
                            onClick={() => setMenuBoardId(null)}
                          />
                          <div
                            role="menu"
                            className="absolute right-0 top-8 z-30 w-40 rounded-sm border border-line bg-surface p-1 shadow-md"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenuBoardId(null);
                                setDuplicateTarget(board);
                              }}
                              className="flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 text-left text-[13px] text-ink-soft hover:bg-surface-muted"
                            >
                              <Copy size={14} />
                              Duplicate
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenuBoardId(null);
                                setDeleteError(null);
                                setDeleteTarget(board);
                              }}
                              className="flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 text-left text-[13px] text-danger hover:bg-danger-soft"
                            >
                              <Trash2 size={14} />
                              Delete
                            </button>
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      <Modal
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setImportMenuOpen(false);
        }}
        title="New board"
        description="You will be the teacher and can invite students afterwards."
        width="sm"
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
            <div className="relative">
              <Button
                icon={<Plus size={14} />}
                onClick={() => setImportMenuOpen((open) => !open)}
                disabled={creating || title.trim().length === 0}
              >
                Import
              </Button>
              {importMenuOpen ? (
                <>
                  <button
                    type="button"
                    aria-label="Close import menu"
                    tabIndex={-1}
                    className="fixed inset-0 z-40 cursor-default"
                    onClick={() => setImportMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute bottom-full right-0 z-50 mb-1 w-44 rounded-sm border border-line bg-surface p-1 shadow-md"
                  >
                    {IMPORT_OPTIONS.map((option) => (
                      <button
                        key={option.format}
                        type="button"
                        role="menuitem"
                        onClick={() => void createAndImport(option.format)}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 text-left text-[13px] text-ink-soft hover:bg-surface-muted"
                      >
                        <option.icon size={14} />
                        {option.label}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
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

      <DuplicateBoardDialog
        board={duplicateTarget === null ? null : { id: duplicateTarget.id, title: duplicateTarget.title }}
        onClose={() => setDuplicateTarget(null)}
        pushToast={pushToast}
        onDuplicated={() => void refresh()}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete board?"
        description={
          deleteTarget === null
            ? ""
            : `"${deleteTarget.title}" will be removed from your boards list and everyone loses access.`
        }
        confirmLabel="Delete board"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          if (!deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDelete()}
      />
    </main>
  );
}
