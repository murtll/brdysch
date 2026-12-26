import { Check, Pencil, Plus, Trash2, Users, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { can } from "@shared/permissions";
import type { VocabElement } from "@shared/types";

import {
  addVocabCard,
  deleteVocabCard,
  getVocabDeck,
  updateVocabCard,
  updateVocabSettings,
  type VocabCard,
  type VocabDeckState,
  type VocabRecipient,
} from "@/api/vocab";
import { Modal } from "@/components/Modal";
import { useAuthStore } from "@/store/authStore";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { WidgetFrame } from "@/widgets/WidgetFrame";

function RecipientsModal({
  open,
  onClose,
  recipients,
  mode,
  language,
  currentUserId,
  saving,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  recipients: VocabRecipient[];
  mode: "all_students" | "custom";
  language: string;
  currentUserId: string | null;
  saving: boolean;
  onSave: (nextMode: "all_students" | "custom", selectedIds: string[], nextLanguage: string) => void;
}) {
  const [draftMode, setDraftMode] = useState<"all_students" | "custom">(mode);
  const [draftLang, setDraftLang] = useState<string>(language || "en-US");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    setDraftMode(mode);
    setDraftLang(language || "en-US");
    setSelected(new Set(recipients.filter((r) => r.included).map((r) => r.userId)));
  }, [open, mode, language, recipients]);

  const toggleUser = (r: VocabRecipient) => {
    if (draftMode === "all_students" && r.boardRole === "student") return;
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
      title="Card recipients"
      description="Choose who receives words from this widget in the Brdysch Cards app."
      width="sm"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded border border-line bg-surface px-3 text-xs font-medium text-ink-soft hover:bg-surface-sunken"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onSave(draftMode, Array.from(selected), draftLang)}
            className="h-8 rounded bg-accent px-3 text-xs font-medium text-white hover:opacity-95 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex cursor-pointer items-start gap-2.5 rounded border border-line p-2.5 hover:bg-surface-sunken">
          <input
            type="radio"
            name="recipientMode"
            checked={draftMode === "all_students"}
            onChange={() => setDraftMode("all_students")}
            className="mt-0.5"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-medium text-ink">All students on this board</span>
            <span className="block text-[11px] text-ink-muted">
              New students who join the board receive all words automatically.
            </span>
          </span>
        </label>

        <label className="flex cursor-pointer items-start gap-2.5 rounded border border-line p-2.5 hover:bg-surface-sunken">
          <input
            type="radio"
            name="recipientMode"
            checked={draftMode === "custom"}
            onChange={() => setDraftMode("custom")}
            className="mt-0.5"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-medium text-ink">Custom recipients</span>
            <span className="block text-[11px] text-ink-muted">
              Pick exact board members, including yourself.
            </span>
          </span>
        </label>

        <div className="border-t border-line pt-2">
          <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-faint">Word language (TTS)</label>
          <select
            value={draftLang}
            onChange={(e) => setDraftLang(e.target.value)}
            className="h-8 w-full rounded border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
          >
            <option value="en-US">English (US)</option>
            <option value="en-GB">English (UK)</option>
            <option value="de-DE">German</option>
            <option value="fr-FR">French</option>
            <option value="es-ES">Spanish</option>
            <option value="it-IT">Italian</option>
            <option value="pt-PT">Portuguese</option>
            <option value="ru-RU">Russian</option>
            <option value="uk-UA">Ukrainian</option>
            <option value="pl-PL">Polish</option>
            <option value="ja-JP">Japanese</option>
            <option value="ko-KR">Korean</option>
            <option value="zh-CN">Chinese</option>
          </select>
        </div>
        <div className="border-t border-line pt-2">
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-faint">Board members</p>
          <ul className="flex max-h-52 flex-col gap-1 overflow-auto">
            {recipients.map((r) => {
              const autoStudent = draftMode === "all_students" && r.boardRole === "student";
              const checked = autoStudent || selected.has(r.userId);
              const isSelf = r.userId === currentUserId;
              return (
                <li key={r.userId}>
                  <label
                    className={[
                      "flex items-center gap-2 rounded px-2 py-1.5 text-xs",
                      autoStudent ? "cursor-default bg-surface-sunken text-ink-muted" : "cursor-pointer hover:bg-surface-sunken",
                    ].join(" ")}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={autoStudent}
                      onChange={() => toggleUser(r)}
                    />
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
        </div>
        <p className="text-[11px] text-ink-muted">
          If someone is removed later, they keep a personal copy of words already sent.
        </p>
      </div>
    </Modal>
  );
}

export function VocabWidget({ element }: { element: VocabElement }) {
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const currentUser = useAuthStore((s) => s.user);
  const pushToast = useUiStore((s) => s.pushToast);

  const canManage = can(role, "widget:control");
  const online = connection === "online";

  const [state, setState] = useState<VocabDeckState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editFront, setEditFront] = useState("");
  const [editBack, setEditBack] = useState("");

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await getVocabDeck(element.boardId, element.id);
      setState(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load vocabulary");
    } finally {
      setLoading(false);
    }
  }, [element.boardId, element.id]);

  useEffect(() => {
    void load();
  }, [load, element.data.syncRev]);

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || !online || submitting) return;
    const f = front.trim();
    const b = back.trim();
    if (!f || !b) return;
    setSubmitting(true);
    try {
      const card = await addVocabCard(element.boardId, element.id, { front: f, back: b });
      setFront("");
      setBack("");
      setState((prev) => (prev ? { ...prev, cards: [...prev.cards, card] } : prev));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not add word", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (card: VocabCard) => {
    setEditingId(card.id);
    setEditFront(card.front);
    setEditBack(card.back);
  };

  const saveEdit = async (cardId: string) => {
    const f = editFront.trim();
    const b = editBack.trim();
    if (!f || !b) return;
    try {
      const updated = await updateVocabCard(element.boardId, element.id, cardId, { front: f, back: b });
      setState((prev) =>
        prev ? { ...prev, cards: prev.cards.map((c) => (c.id === cardId ? updated : c)) } : prev,
      );
      setEditingId(null);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not update word", "error");
    }
  };

  const handleDelete = async (cardId: string) => {
    try {
      await deleteVocabCard(element.boardId, element.id, cardId);
      setState((prev) => (prev ? { ...prev, cards: prev.cards.filter((c) => c.id !== cardId) } : prev));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not delete word", "error");
    }
  };

  const handleSaveSettings = async (nextMode: "all_students" | "custom", selectedIds: string[], nextLang: string) => {
    setSavingSettings(true);
    try {
      const next = await updateVocabSettings(element.boardId, element.id, {
        recipientMode: nextMode,
        selectedUserIds: selectedIds,
        language: nextLang,
      });
      setState(next);
      setSettingsOpen(false);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not save recipients", "error");
    } finally {
      setSavingSettings(false);
    }
  };

  const cards = state?.cards ?? [];
  const recipients = state?.recipients ?? [];
  const includedCount = recipients.filter((r) => r.included).length;
  const selfIncluded = currentUser ? recipients.some((r) => r.userId === currentUser.id && r.included) : false;

  const footer = (
    <div className="flex w-full items-center justify-between gap-2">
      <span>
        {cards.length} {cards.length === 1 ? "word" : "words"}
      </span>
      {canManage ? (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setSettingsOpen(true)}
          disabled={!state || !online}
          className="inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-soft hover:border-line-strong hover:text-ink disabled:opacity-50"
        >
          <Users className="h-3 w-3" aria-hidden />
          <span>
            {state?.deck.recipientMode === "all_students"
              ? `All students (${includedCount})`
              : `${includedCount} selected`}
          </span>
        </button>
      ) : (
        <span className="text-[11px] text-ink-faint">
          {selfIncluded ? "Synced to your Cards app" : "Not sent to your app"}
        </span>
      )}
    </div>
  );

  return (
    <WidgetFrame element={element} footer={footer}>
      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {canManage ? (
          <form onSubmit={handleAdd} className="flex shrink-0 items-center gap-1.5 border-b border-line p-2">
            <input
              type="text"
              value={front}
              onChange={(e) => setFront(e.target.value)}
              placeholder="Word"
              disabled={!online || submitting}
              className="h-7 min-w-0 flex-1 rounded border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
            />
            <input
              type="text"
              value={back}
              onChange={(e) => setBack(e.target.value)}
              placeholder="Translation"
              disabled={!online || submitting}
              className="h-7 min-w-0 flex-1 rounded border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={!online || submitting || front.trim() === "" || back.trim() === ""}
              title="Add word"
              aria-label="Add word"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
            </button>
          </form>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {loading ? (
            <p className="py-4 text-center text-xs text-ink-muted">Loading words...</p>
          ) : error ? (
            <p className="py-4 text-center text-xs text-danger">{error}</p>
          ) : cards.length === 0 ? (
            <p className="py-6 text-center text-xs text-ink-muted">
              {canManage ? "Add a word above to send it to students." : "No words added yet."}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {cards.map((card) => (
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
                      {canManage ? (
                        <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => startEdit(card)}
                            aria-label="Edit word"
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:bg-surface hover:text-ink"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(card.id)}
                            aria-label="Delete word"
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:bg-surface hover:text-danger"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </span>
                      ) : null}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {state ? (
        <RecipientsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          recipients={recipients}
          mode={state.deck.recipientMode}
          language={state.deck.language ?? "en-US"}
          currentUserId={currentUser?.id ?? null}
          saving={savingSettings}
          onSave={(nextMode, ids, nextLang) => void handleSaveSettings(nextMode, ids, nextLang)}
        />
      ) : null}
    </WidgetFrame>
  );
}
