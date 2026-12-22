import { useEffect, useState } from "react";
import { getSuggestedCopyTitle } from "@/api/boards";
import { describeApiError } from "@/api/client";
import { Button } from "@/components/Button";
import { Field, Input } from "@/components/Field";
import { Modal } from "@/components/Modal";
import { Spinner } from "@/components/Spinner";
import { duplicateBoardWithToast, type PushToast } from "@/lib/boardActions";

export interface DuplicateBoardDialogProps {
  /** Board to copy, or null when the dialog is closed. */
  board: { id: string; title: string } | null;
  onClose: () => void;
  pushToast: PushToast;
  onDuplicated?: () => void;
}

/** Asks for the copy's name (prefilled with "<Board name> Copy <n>") before duplicating. */
export function DuplicateBoardDialog({ board, onClose, pushToast, onDuplicated }: DuplicateBoardDialogProps) {
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (board === null) return;
    setTitle(`${board.title} Copy 1`);
    setError(null);
    setBusy(false);
    setLoading(true);
    let cancelled = false;
    void getSuggestedCopyTitle(board.id)
      .then((suggested) => {
        if (!cancelled) setTitle(suggested);
      })
      .catch(() => {
        // Keep the local fallback when the suggestion cannot be loaded.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [board]);

  if (board === null) return null;
  const trimmed = title.trim();
  const canSubmit = trimmed.length > 0 && trimmed.length <= 120 && !busy && !loading;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await duplicateBoardWithToast(board.id, pushToast, trimmed);
      onClose();
      onDuplicated?.();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title="Duplicate board"
      description="The copy keeps the elements and uploaded media; members are not copied."
      width="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={!canSubmit}>
            {busy ? (
              <span className="flex items-center gap-2">
                <Spinner size={14} className="text-white" /> Duplicating…
              </span>
            ) : (
              "Duplicate"
            )}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label="Copy title" htmlFor="copy-title" error={error} hint="Up to 120 characters.">
          <Input
            id="copy-title"
            value={title}
            maxLength={120}
            autoFocus
            disabled={busy || loading}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
      </form>
    </Modal>
  );
}
