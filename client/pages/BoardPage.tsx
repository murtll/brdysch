import { useEffect, useRef } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { BoardCanvas } from "@/canvas/BoardCanvas";
import { FullPageSpinner } from "@/components/Spinner";
import { BrandCorner } from "@/components/Brand";
import { Button } from "@/components/Button";
import { Inspector } from "@/chrome/Inspector";
import { ParticipantsPanel } from "@/chrome/ParticipantsPanel";
import { PresenceAvatars, PresenceLayer } from "@/chrome/PresenceLayer";
import { ShareDialog } from "@/chrome/ShareDialog";
import { Toolbar } from "@/chrome/Toolbar";
import { TopBar } from "@/chrome/TopBar";
import { UndoRedoControls } from "@/chrome/UndoRedoControls";
import { ZoomControls } from "@/chrome/ZoomControls";
import { useBoardPaste } from "@/hooks/useBoardPaste";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { ImportDialog } from "@/import/ImportDialog";
import { MediaDialog } from "@/media/MediaDialog";
import { useBoardSocket } from "@/realtime/useBoardSocket";
import { useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { IMPORT_FORMATS } from "@shared/import/types";
import type { ImportFormat } from "@shared/import/types";
import { useViewportStore, viewportSize } from "@/store/viewportStore";
import { WidgetPicker } from "@/widgets/WidgetPicker";
import { clsx } from "clsx";

export function BoardPage() {
  const { boardId = "" } = useParams<{ boardId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const status = useBoardStore((s) => s.status);
  const error = useBoardStore((s) => s.error);
  const connection = useBoardStore((s) => s.connection);
  const load = useBoardStore((s) => s.load);
  const fitAll = useViewportStore((s) => s.fitAll);
  const sidebarPosition = useUiStore((s) => s.sidebarPosition);
  const horizontalSidebar = sidebarPosition === "top" || sidebarPosition === "bottom";
  const fitted = useRef(false);

  useBoardSocket(boardId.length > 0 ? boardId : null);
  useKeyboardShortcuts();
  useBoardPaste();

  useEffect(() => {
    fitted.current = false;
    if (boardId) void load(boardId);
  }, [boardId, load]);

  // `/b/<id>?import=bpmn` (created from the boards page's Import button) opens the import dialog once ready.
  useEffect(() => {
    if (status !== "ready") return;
    const requested = searchParams.get("import");
    if (requested === null) return;
    if ((IMPORT_FORMATS as readonly string[]).includes(requested)) {
      useUiStore.getState().openImportDialog(requested as ImportFormat);
    }
    setSearchParams(
      (params) => {
        params.delete("import");
        return params;
      },
      { replace: true },
    );
  }, [status, searchParams, setSearchParams]);

  useEffect(() => {
    if (fitted.current || status !== "ready") return;
    fitted.current = true;
    fitAll(Object.values(useBoardStore.getState().elements), viewportSize());
  }, [status, fitAll]);

  if (status === "error") {
    const lost = error === "not_found" || error === "forbidden";
    return (
      <main className="relative flex h-full items-center justify-center bg-surface-sunken px-4">
        <BrandCorner />
        <div className="w-full max-w-sm rounded-md border border-line bg-surface p-6 text-center shadow-sm">
          <h1 className="text-[15px] font-semibold text-ink">
            {lost ? "Board not found or you lost access" : "Could not open this board"}
          </h1>
          <p className="mt-2 text-[13px] text-ink-muted">
            {lost
              ? "Ask the teacher to invite you again, or open one of your own boards."
              : "Check your connection and try again."}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Link
              to="/boards"
              className="inline-flex h-9 items-center rounded-sm border border-line px-4 text-sm font-medium text-ink-soft hover:bg-surface-muted"
            >
              Back to boards
            </Link>
            {lost ? null : (
              <Button variant="primary" onClick={() => void load(boardId)}>
                Retry
              </Button>
            )}
          </div>
        </div>
      </main>
    );
  }

  if (status !== "ready") return <FullPageSpinner label="Loading board" />;

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-canvas">
      <TopBar />

      {connection === "online" ? null : (
        <div
          role="status"
          className="flex items-center justify-center gap-3 bg-warn-soft px-3 py-1 text-[12px] font-medium text-warn"
        >
          {connection === "connecting" ? "Reconnecting…" : "Connection lost"}
          {connection === "offline" ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="cursor-pointer underline underline-offset-2"
            >
              Reload
            </button>
          ) : null}
        </div>
      )}

      <div className={clsx("relative flex min-h-0 flex-1", horizontalSidebar ? "flex-col" : "flex-row")}>
        {sidebarPosition === "top" || sidebarPosition === "left" ? <Toolbar /> : null}
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div className="relative min-w-0 flex-1">
            <BoardCanvas />
            <PresenceLayer />
            <div className="pointer-events-none absolute inset-x-0 bottom-4 flex items-end justify-between px-4">
              <div className="pointer-events-auto flex items-center gap-2">
                <UndoRedoControls />
                <ZoomControls />
              </div>
              <div className="pointer-events-auto">
                <PresenceAvatars max={5} />
              </div>
            </div>
            <ParticipantsPanel />
          </div>
          <Inspector />
        </div>
        {sidebarPosition === "bottom" || sidebarPosition === "right" ? <Toolbar /> : null}
      </div>

      <WidgetPicker />
      <ImportDialog />
      <MediaDialog />
      <ShareDialog />
    </div>
  );
}
