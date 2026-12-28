import { can } from "@shared/permissions";
import { BookOpen, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { renameBoard } from "@/api/boards";
import { describeApiError } from "@/api/client";
import { AccountMenu } from "@/components/AccountMenu";
import { Brand } from "@/components/Brand";
import { Button } from "@/components/Button";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { PresenceAvatars } from "@/chrome/PresenceLayer";

const CONNECTION_PILL = {
  online: { label: "Online", className: "bg-success-soft text-success" },
  connecting: { label: "Connecting…", className: "bg-warn-soft text-warn" },
  offline: { label: "Connection lost", className: "bg-danger-soft text-danger" },
} as const;

export function TopBar() {
  const board = useBoardStore((s) => s.board);
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const pushToast = useUiStore((s) => s.pushToast);
  const setShareDialogOpen = useUiStore((s) => s.setShareDialogOpen);
  const vocabNotebookOpen = useUiStore((s) => s.vocabNotebookOpen);
  const toggleVocabNotebook = useUiStore((s) => s.toggleVocabNotebook);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const title = board?.title ?? "";

  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  if (!board) return null;

  const pill = CONNECTION_PILL[connection];

  const commit = async () => {
    const value = draft.trim();
    if (value.length === 0 || value === board.title) {
      setEditing(false);
      setDraft(board.title);
      return;
    }
    setSaving(true);
    try {
      const updated = await renameBoard(board.id, value);
      useBoardStore.setState((state) => ({
        board: state.board ? { ...state.board, title: updated.title, rev: updated.rev } : updated,
      }));
      setEditing(false);
    } catch (err) {
      pushToast(describeApiError(err), "error");
      setDraft(board.title);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
      <Brand />
      <span className="h-5 w-px bg-line" aria-hidden="true" />

      {can(role, "board:rename") && editing ? (
        <input
          ref={inputRef}
          value={draft}
          maxLength={120}
          disabled={saving}
          aria-label="Board title"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft(board.title);
              setEditing(false);
            }
          }}
          className="h-8 min-w-0 max-w-md flex-1 rounded-sm border border-line px-2 text-[14px] font-medium text-ink"
        />
      ) : (
        <button
          type="button"
          disabled={!can(role, "board:rename")}
          onClick={() => setEditing(true)}
          title={can(role, "board:rename") ? "Rename board" : board.title}
          className="min-w-0 truncate rounded-sm px-1.5 py-1 text-[14px] font-medium text-ink enabled:cursor-text enabled:hover:bg-surface-muted"
        >
          {board.title}
        </button>
      )}

      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={toggleVocabNotebook}
          title="Vocabulary notebook"
          aria-label="Vocabulary notebook"
          aria-pressed={vocabNotebookOpen}
          className={
            vocabNotebookOpen
              ? "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-accent/40 bg-accent-soft text-accent-ink shadow-xs"
              : "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-line bg-surface text-ink-soft shadow-xs hover:bg-surface-muted hover:text-ink"
          }
        >
          <BookOpen size={15} aria-hidden="true" />
        </button>
        <PresenceAvatars max={3} />
        <span
          role="status"
          className={`rounded-pill px-2 py-0.5 text-[11px] font-medium ${pill.className}`}
        >
          {pill.label}
        </span>
        {can(role, "board:share") ? (
          <Button size="sm" icon={<Share2 size={14} />} onClick={() => setShareDialogOpen(true)}>
            Share
          </Button>
        ) : null}
        <AccountMenu variant="icon" openAppsInNewTab />
      </div>
    </header>
  );
}
