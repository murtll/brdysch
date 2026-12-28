import { clsx } from "clsx";
import { BookOpen, Check, Pencil, Plus, SlidersHorizontal, SquareArrowOutUpRight, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  addNotebookCard,
  createNotebookDeck,
  deleteNotebookCard,
  deleteNotebookDeck,
  getBoardNotebook,
  getNotebookDeck,
  updateNotebookCard,
  updateNotebookDeckSettings,
  type NotebookCard,
  type NotebookDeck,
  type NotebookDeckDetail,
  type NotebookRecipient,
} from "@/api/vocab";
import { Checkbox, Radio, Select } from "@/components/Field";
import { Modal } from "@/components/Modal";
import { useAuthStore } from "@/store/authStore";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";

interface RectState {
  x: number;
  y: number;
  w: number;
  h: number;
}

const RECT_STORAGE_KEY = "brdysch.notebook.rect";
const MIN_W = 280;
const MIN_H = 280;
const MAX_W = 680;
const MAX_H = 720;

const LANGUAGES = [
  { code: "en-US", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "de-DE", label: "German" },
  { code: "fr-FR", label: "French" },
  { code: "es-ES", label: "Spanish" },
  { code: "it-IT", label: "Italian" },
  { code: "pt-PT", label: "Portuguese" },
  { code: "ru-RU", label: "Russian" },
  { code: "uk-UA", label: "Ukrainian" },
  { code: "pl-PL", label: "Polish" },
  { code: "ja-JP", label: "Japanese" },
  { code: "ko-KR", label: "Korean" },
  { code: "zh-CN", label: "Chinese" },
] as const;

function clampRect(r: RectState): RectState {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const w = Math.max(MIN_W, Math.min(Math.min(MAX_W, vw - 16), r.w));
  const h = Math.max(MIN_H, Math.min(Math.min(MAX_H, vh - 64), r.h));
  const x = Math.max(8, Math.min(Math.max(8, vw - w - 8), r.x));
  const y = Math.max(52, Math.min(Math.max(52, vh - h - 8), r.y));
  return { x, y, w, h };
}

function loadInitialRect(): RectState {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const fallback: RectState = { x: Math.max(16, vw - 376), y: 56, w: 360, h: 370 };
  try {
    const raw = localStorage.getItem(RECT_STORAGE_KEY);
    if (!raw) return clampRect(fallback);
    const parsed = JSON.parse(raw) as Partial<RectState>;
    if (
      typeof parsed.x === "number" &&
      typeof parsed.y === "number" &&
      typeof parsed.w === "number" &&
      typeof parsed.h === "number"
    ) {
      return clampRect({ x: parsed.x, y: parsed.y, w: parsed.w, h: parsed.h });
    }
  } catch {}
  return clampRect(fallback);
}

function DeckSettingsModal({
  open,
  onClose,
  detail,
  currentUserId,
  saving,
  canDelete,
  onSave,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  detail: NotebookDeckDetail;
  currentUserId: string | null;
  saving: boolean;
  canDelete: boolean;
  onSave: (patch: {
    title: string;
    language: string;
    recipientMode?: "all_students" | "custom";
    selectedUserIds?: string[];
  }) => void;
  onDelete: () => void;
}) {
  const isBoardDeck = detail.deck.kind === "board";
  const [title, setTitle] = useState(detail.deck.title);
  const [language, setLanguage] = useState(detail.deck.language || "en-US");
  const [mode, setMode] = useState<"all_students" | "custom">(detail.deck.recipientMode);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    setTitle(detail.deck.title);
    setLanguage(detail.deck.language || "en-US");
    setMode(detail.deck.recipientMode);
    setSelected(new Set(detail.recipients.filter((r) => r.included).map((r) => r.userId)));
  }, [open, detail]);

  const toggleUser = (r: NotebookRecipient) => {
    if (mode === "all_students" && r.boardRole === "student") return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(r.userId)) next.delete(r.userId);
      else next.add(r.userId);
      return next;
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Deck settings"
      description={
        isBoardDeck
          ? "Configure deck name, word language, and which board members receive it."
          : "Configure your personal deck name and pronunciation language."
      }
      width="sm"
      footer={
        <>
          {canDelete ? (
            <button
              type="button"
              disabled={saving}
              onClick={onDelete}
              className="mr-auto h-8 rounded border border-danger/40 px-3 text-xs font-medium text-danger hover:bg-danger-soft disabled:opacity-50"
            >
              Delete deck
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded border border-line bg-surface px-3 text-xs font-medium text-ink-soft hover:bg-surface-sunken"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || title.trim() === ""}
            onClick={() =>
              onSave({
                title: title.trim(),
                language,
                ...(isBoardDeck ? { recipientMode: mode, selectedUserIds: Array.from(selected) } : {}),
              })
            }
            className="h-8 rounded bg-accent px-3 text-xs font-medium text-white hover:opacity-95 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div>
          <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-faint">
            Deck title
          </label>
          <input
            type="text"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            className="h-8 w-full rounded border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-faint">
            Word language (TTS)
          </label>
          <Select
            size="sm"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="h-8"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </Select>
        </div>

        {isBoardDeck ? (
          <>
            <div className="border-t border-line pt-2.5">
              <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-ink-faint">
                Send words to
              </label>
              <div className="flex flex-col gap-2">
                <label className="flex cursor-pointer items-start gap-2 rounded border border-line p-2 hover:bg-surface-sunken">
                  <Radio
                    name="nbRecipientMode"
                    checked={mode === "all_students"}
                    onChange={() => setMode("all_students")}
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-ink">All students on this board</span>
                    <span className="block text-[11px] text-ink-muted">
                      New students automatically receive existing and future words.
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 rounded border border-line p-2 hover:bg-surface-sunken">
                  <Radio
                    name="nbRecipientMode"
                    checked={mode === "custom"}
                    onChange={() => setMode("custom")}
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-ink">Selected members only</span>
                    <span className="block text-[11px] text-ink-muted">
                      Pick exact board members, including yourself.
                    </span>
                  </span>
                </label>
              </div>
            </div>

            <ul className="flex max-h-44 flex-col gap-1 overflow-auto border-t border-line pt-2">
              {detail.recipients.map((r) => {
                const autoStudent = mode === "all_students" && r.boardRole === "student";
                const checked = autoStudent || selected.has(r.userId);
                const isSelf = r.userId === currentUserId;
                return (
                  <li key={r.userId}>
                    <label
                      className={clsx(
                        "flex items-center gap-2 rounded px-2 py-1 text-xs",
                        autoStudent ? "cursor-default bg-surface-sunken text-ink-muted" : "cursor-pointer hover:bg-surface-sunken",
                      )}
                    >
                      <Checkbox checked={checked} disabled={autoStudent} onChange={() => toggleUser(r)} />
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">
                        {r.name}
                        {isSelf ? " (You)" : ""}
                      </span>
                      <span className="shrink-0 text-[10px] uppercase tracking-wider text-ink-faint">
                        {r.boardRole}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export function VocabNotebook() {
  const open = useUiStore((s) => s.vocabNotebookOpen);
  const setOpen = useUiStore((s) => s.setVocabNotebookOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const board = useBoardStore((s) => s.board);
  const role = useBoardStore((s) => s.role);
  const currentUser = useAuthStore((s) => s.user);
  const cardsUrl = useAuthStore((s) => s.cardsUrl);

  const panelRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<RectState>(loadInitialRect);
  const [focused, setFocused] = useState(true);

  const [decks, setDecks] = useState<NotebookDeck[]>([]);
  const [active, setActive] = useState<NotebookDeckDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [creatingDeck, setCreatingDeck] = useState(false);
  const [newDeckTitle, setNewDeckTitle] = useState("");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editFront, setEditFront] = useState("");
  const [editBack, setEditBack] = useState("");

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const boardId = board?.id ?? "";
  const isTeacher = role === "teacher";

  const persistRect = (next: RectState) => {
    try {
      localStorage.setItem(RECT_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  // Focus tracking: opaque when clicking inside the notebook (or its modal), semi-transparent when working on board.
  useEffect(() => {
    if (!open) return;
    setFocused(true);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) {
        setFocused(true);
        return;
      }
      if (target instanceof Element && target.closest('[role="dialog"]')) {
        setFocused(true);
        return;
      }
      setFocused(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  // Keep inside viewport on window resize.
  useEffect(() => {
    const onResize = () => setRect((prev) => clampRect(prev));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const loadNotebook = useCallback(async () => {
    if (!boardId || !open) return;
    setLoading(true);
    try {
      const data = await getBoardNotebook(boardId);
      setDecks(data.decks);
      const savedDeckId = localStorage.getItem(`brdysch.notebook.deck.${boardId}.${currentUser?.id ?? ""}`);
      if (savedDeckId && savedDeckId !== data.activeDeck?.deck.id && data.decks.some((d) => d.id === savedDeckId)) {
        const specific = await getNotebookDeck(boardId, savedDeckId);
        setActive(specific);
      } else {
        setActive(data.activeDeck);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load notebook");
    } finally {
      setLoading(false);
    }
  }, [boardId, open, currentUser?.id]);

  useEffect(() => {
    void loadNotebook();
  }, [loadNotebook]);

  const selectDeck = async (deckId: string) => {
    if (!boardId) return;
    try {
      localStorage.setItem(`brdysch.notebook.deck.${boardId}.${currentUser?.id ?? ""}`, deckId);
    } catch {}
    try {
      const detail = await getNotebookDeck(boardId, deckId);
      setActive(detail);
      setEditingId(null);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not load deck", "error");
    }
  };

  const handleCreateDeck = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!boardId) return;
    const title = newDeckTitle.trim();
    if (!title) return;
    try {
      const created = await createNotebookDeck(boardId, { title });
      setDecks((prev) => [...prev, created.deck]);
      setActive(created);
      setNewDeckTitle("");
      setCreatingDeck(false);
      try {
        localStorage.setItem(`brdysch.notebook.deck.${boardId}.${currentUser?.id ?? ""}`, created.deck.id);
      } catch {}
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not create deck", "error");
    }
  };

  const handleAddCard = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!boardId || !active || submitting) return;
    const f = front.trim();
    const b = back.trim();
    if (!f || !b) return;
    setSubmitting(true);
    try {
      const card = await addNotebookCard(boardId, active.deck.id, { front: f, back: b });
      setFront("");
      setBack("");
      setActive((prev) => (prev ? { ...prev, cards: [...prev.cards, card] } : prev));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not add word", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const saveEdit = async (cardId: string) => {
    if (!boardId || !active) return;
    const f = editFront.trim();
    const b = editBack.trim();
    if (!f || !b) return;
    try {
      const updated = await updateNotebookCard(boardId, active.deck.id, cardId, { front: f, back: b });
      setActive((prev) =>
        prev ? { ...prev, cards: prev.cards.map((c) => (c.id === cardId ? updated : c)) } : prev,
      );
      setEditingId(null);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not update word", "error");
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    if (!boardId || !active) return;
    try {
      await deleteNotebookCard(boardId, active.deck.id, cardId);
      setActive((prev) => (prev ? { ...prev, cards: prev.cards.filter((c) => c.id !== cardId) } : prev));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not delete word", "error");
    }
  };

  const handleSaveSettings = async (patch: {
    title: string;
    language: string;
    recipientMode?: "all_students" | "custom";
    selectedUserIds?: string[];
  }) => {
    if (!boardId || !active) return;
    setSavingSettings(true);
    try {
      const updated = await updateNotebookDeckSettings(boardId, active.deck.id, patch);
      setActive(updated);
      setDecks((prev) => prev.map((d) => (d.id === updated.deck.id ? updated.deck : d)));
      setSettingsOpen(false);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not save settings", "error");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDeleteDeck = async () => {
    if (!boardId || !active) return;
    setSavingSettings(true);
    try {
      await deleteNotebookDeck(boardId, active.deck.id);
      setSettingsOpen(false);
      await loadNotebook();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not delete deck", "error");
    } finally {
      setSavingSettings(false);
    }
  };

  const startDrag = (event: React.PointerEvent) => {
    if ((event.target as HTMLElement).closest("button,a,input,select")) return;
    event.preventDefault();
    setFocused(true);
    const startX = event.clientX;
    const startY = event.clientY;
    const orig = rect;
    const onMove = (ev: PointerEvent) => {
      const next = clampRect({ ...orig, x: orig.x + (ev.clientX - startX), y: orig.y + (ev.clientY - startY) });
      setRect(next);
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      persistRect(clampRect({ ...orig, x: orig.x + (ev.clientX - startX), y: orig.y + (ev.clientY - startY) }));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResize = (event: React.PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setFocused(true);
    const startX = event.clientX;
    const startY = event.clientY;
    const orig = rect;
    const onMove = (ev: PointerEvent) => {
      const next = clampRect({ ...orig, w: orig.w + (ev.clientX - startX), h: orig.h + (ev.clientY - startY) });
      setRect(next);
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      persistRect(clampRect({ ...orig, w: orig.w + (ev.clientX - startX), h: orig.h + (ev.clientY - startY) }));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (!open || !board) return null;

  const cards = active?.cards ?? [];

  return createPortal(
    <div
      ref={panelRef}
      role="region"
      aria-label="Vocabulary notebook"
      onPointerDown={() => setFocused(true)}
      onFocus={() => setFocused(true)}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
      }}
      className={clsx(
        "fixed z-40 flex flex-col overflow-hidden rounded-md border border-line-strong bg-surface shadow-lg transition-opacity duration-150",
        focused ? "opacity-100" : "opacity-45 hover:opacity-80",
      )}
    >
      {/* Draggable Header */}
      <header
        onPointerDown={startDrag}
        className="flex shrink-0 cursor-grab items-start justify-between gap-2 border-b border-line bg-surface-sunken px-3 py-2 select-none active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-start gap-2">
          <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-ink-soft" aria-hidden />
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold leading-tight text-ink">Notebook</span>
              <span
                className={clsx(
                  "rounded px-1.5 py-0.5 text-[10px] font-medium",
                  isTeacher ? "bg-accent-soft text-accent-ink" : "bg-surface-muted text-ink-muted",
                )}
              >
                {isTeacher ? "Shared deck" : "Personal"}
              </span>
            </div>
            <a
              href={cardsUrl || "https://cards.brdysch.online"}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-0.5 inline-flex w-fit items-center gap-1 text-[11px] leading-tight text-ink-muted hover:text-ink hover:underline"
            >
              <SquareArrowOutUpRight className="h-3 w-3 shrink-0" aria-hidden />
              <span>
                Open in <strong className="font-bold text-ink">Cards</strong>
              </span>
            </a>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {active ? (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="Deck settings"
              aria-label="Deck settings"
              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-ink-muted hover:bg-surface-muted hover:text-ink"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setOpen(false)}
            title="Close notebook"
            aria-label="Close notebook"
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </header>

      {/* Deck Dropdown + Create New Deck */}
      <div className="shrink-0 border-b border-line bg-surface px-2.5 py-2">
        {creatingDeck || (!loading && decks.length === 0) ? (
          <form onSubmit={handleCreateDeck} className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={newDeckTitle}
              maxLength={120}
              onChange={(e) => setNewDeckTitle(e.target.value)}
              placeholder="New deck name..."
              className="h-7 min-w-0 flex-1 rounded border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={newDeckTitle.trim() === ""}
              className="h-7 rounded bg-accent px-2.5 text-xs font-medium text-white disabled:opacity-40"
            >
              Create
            </button>
            {decks.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setCreatingDeck(false);
                  setNewDeckTitle("");
                }}
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-line text-ink-muted hover:bg-surface-muted"
                aria-label="Cancel new deck"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </form>
        ) : (
          <div className="flex items-center gap-1.5">
            <Select
              size="sm"
              aria-label="Select deck"
              value={active?.deck.id ?? ""}
              disabled={loading || decks.length === 0}
              onChange={(e) => void selectDeck(e.target.value)}
              className="min-w-0 flex-1 font-medium"
            >
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </Select>
            <button
              type="button"
              onClick={() => setCreatingDeck(true)}
              title="New deck"
              aria-label="New deck"
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2 text-xs font-medium text-ink-soft hover:border-line-strong hover:text-ink"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              <span>Deck</span>
            </button>
          </div>
        )}
      </div>

      {/* Add Word Form */}
      <form onSubmit={handleAddCard} className="flex shrink-0 items-center gap-1.5 border-b border-line p-2">
        <input
          type="text"
          value={front}
          onChange={(e) => setFront(e.target.value)}
          placeholder="Word"
          disabled={!active || submitting}
          className="h-7 min-w-0 flex-1 rounded border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
        />
        <input
          type="text"
          value={back}
          onChange={(e) => setBack(e.target.value)}
          placeholder="Translation"
          disabled={!active || submitting}
          className="h-7 min-w-0 flex-1 rounded border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={!active || submitting || front.trim() === "" || back.trim() === ""}
          title="Add word"
          aria-label="Add word"
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
        </button>
      </form>

      {/* Word List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && !active ? (
          <p className="py-6 text-center text-xs text-ink-muted">Loading notebook...</p>
        ) : error ? (
          <p className="py-6 text-center text-xs text-danger">{error}</p>
        ) : !active ? (
          <p className="py-8 text-center text-xs text-ink-muted">
            {isTeacher
              ? "Create your first deck above to start sending words to students."
              : "Create your first deck above to save words to your Cards app."}
          </p>
        ) : cards.length === 0 ? (
          <p className="py-8 text-center text-xs text-ink-muted">
            {isTeacher
              ? "Add a word above — students receive it in their Cards app."
              : "Add a word above — it saves directly to your personal deck."}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {cards.map((card: NotebookCard) => (
              <li
                key={card.id}
                className="group flex items-center gap-2 rounded border border-transparent px-2 py-1.5 text-xs hover:border-line hover:bg-surface-sunken"
              >
                {editingId === card.id ? (
                  <>
                    <input
                      type="text"
                      value={editFront}
                      onChange={(e) => setEditFront(e.target.value)}
                      className="h-6 min-w-0 flex-1 rounded border border-line bg-surface px-1.5 text-xs text-ink"
                    />
                    <input
                      type="text"
                      value={editBack}
                      onChange={(e) => setEditBack(e.target.value)}
                      className="h-6 min-w-0 flex-1 rounded border border-line bg-surface px-1.5 text-xs text-ink"
                    />
                    <button
                      type="button"
                      onClick={() => void saveEdit(card.id)}
                      aria-label="Save"
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-success"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="Cancel"
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-ink-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate font-medium text-ink">{card.front}</span>
                    <span className="min-w-0 flex-1 truncate text-ink-muted">{card.back}</span>
                    <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(card.id);
                          setEditFront(card.front);
                          setEditBack(card.back);
                        }}
                        aria-label="Edit word"
                        className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-ink-muted hover:bg-surface hover:text-ink"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCard(card.id)}
                        aria-label="Delete word"
                        className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-ink-muted hover:bg-surface hover:text-danger"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Footer + Resize Grip */}
      <footer className="relative flex shrink-0 items-center justify-between border-t border-line bg-surface-sunken px-3 py-1.5 text-[11px] text-ink-muted">
        <span>
          {cards.length} {cards.length === 1 ? "word" : "words"}
        </span>
        <span className="mr-3 text-[10px] text-ink-faint">
          {isTeacher
            ? active?.deck.recipientMode === "all_students"
              ? "Auto-sent to students"
              : "Custom recipients"
            : "Personal · Editable"}
        </span>
        <div
          onPointerDown={startResize}
          title="Drag to resize"
          aria-hidden="true"
          className="absolute right-0 bottom-0 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-1 text-ink-faint hover:text-ink"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
          </svg>
        </div>
      </footer>

      {active ? (
        <DeckSettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          detail={active}
          currentUserId={currentUser?.id ?? null}
          saving={savingSettings}
          canDelete={decks.length > 0}
          onSave={(patch) => void handleSaveSettings(patch)}
          onDelete={() => void handleDeleteDeck()}
        />
      ) : null}
    </div>,
    document.body,
  );
}
