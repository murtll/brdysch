import { STROKE_COLORS } from "@shared/constants";
import { STROKE_DASHES, type StrokeDash } from "@shared/stroke";
import { can } from "@shared/permissions";
import type { Tool } from "@shared/types";
import { clsx } from "clsx";
import type { ImportFormat } from "@shared/import";
import { IMPORT_FORMAT_LABEL, IMPORT_FORMATS } from "@shared/import/types";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardPaste,
  Diamond,
  Minus,
  Hand,
  Image as ImageIcon,
  Mic,
  MousePointer2,
  Copy,
  FileCode2,
  FileJson,
  Import as ImportIcon,
  Music,
  Pencil,
  Puzzle,
  Settings,
  Square,
  Trash2,
  StickyNote,
  Triangle,
  Type,
  Upload,
  Video,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { AlphaSlider } from "@/components/AlphaSlider";
import { ColorSwatch } from "@/components/ColorSwatch";
import { useNavigate } from "react-router-dom";
import { useBoardStore } from "@/store/boardStore";
import { deleteBoardAction } from "@/lib/boardActions";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DuplicateBoardDialog } from "@/components/DuplicateBoardDialog";
import { useColorHistory } from "@/store/colorHistory";
import { useUiStore, type ArrowKind, type ShapeKind } from "@/store/uiStore";

type MenuKey = "shape" | "audio" | "video" | "arrow" | "pencil" | "board" | null;
type BoardSettingsPanel = "root" | "import";

const IMPORT_FORMAT_ICON: Record<ImportFormat, LucideIcon> = {
  miro: ClipboardPaste,
  unidraw: FileJson,
  bpmn: FileCode2,
};

const DRAW_TOOLS: { tool: Tool; icon: LucideIcon; label: string; shortcut: string }[] = [
  { tool: "select", icon: MousePointer2, label: "Select", shortcut: "V" },
  { tool: "hand", icon: Hand, label: "Pan", shortcut: "H" },
  { tool: "sticky", icon: StickyNote, label: "Sticky note", shortcut: "S" },
  { tool: "text", icon: Type, label: "Text", shortcut: "T" },
];

const LINE_TOOLS: { tool: "arrow" | "pencil"; icon: LucideIcon; label: string; shortcut: string }[] = [
  { tool: "arrow", icon: ArrowUpRight, label: "Arrow", shortcut: "A" },
  { tool: "pencil", icon: Pencil, label: "Freehand", shortcut: "P" },
];

const ARROW_KINDS: { kind: ArrowKind; icon: LucideIcon; label: string }[] = [
  { kind: "end", icon: ArrowUpRight, label: "Arrow" },
  { kind: "both", icon: ArrowUpRight, label: "Double arrow" },
  { kind: "none", icon: Minus, label: "Line" },
];

const DASH_LABELS: Record<StrokeDash, string> = { solid: "Solid", dashed: "Dashed", dotted: "Dotted" };
const WIDTH_OPTIONS = [1, 2, 3, 4, 6, 8] as const;

const SHAPES: { kind: ShapeKind; icon: LucideIcon; label: string }[] = [
  { kind: "rect", icon: Square, label: "Square" },
  { kind: "ellipse", icon: Circle, label: "Circle" },
  { kind: "triangle", icon: Triangle, label: "Triangle" },
  { kind: "diamond", icon: Diamond, label: "Diamond" },
];

interface ToolButtonProps {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

function ToolButton({ icon: Icon, label, active = false, disabled = false, onClick }: ToolButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        "flex h-9 w-9 cursor-pointer items-center justify-center rounded-sm",
        active ? "bg-accent-soft text-accent-ink" : "text-ink-soft hover:bg-surface-muted",
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      <Icon size={17} />
    </button>
  );
}

function Menu({
  onClose,
  children,
  placement = "top",
}: {
  onClose: () => void;
  children: ReactNode;
  placement?: "top" | "bottom";
}) {
  return (
    <>
      <button
        type="button"
        aria-label="Close menu"
        tabIndex={-1}
        className="fixed inset-y-0 left-12 right-0 z-20 cursor-default"
        onClick={onClose}
      />
      <div
        className={clsx(
          "absolute left-11 z-30 w-44 rounded-sm border border-line bg-surface p-1 shadow-md",
          placement === "top" ? "top-0" : "bottom-0",
        )}
      >
        {children}
      </div>
    </>
  );
}

function MenuItem({
  icon: Icon,
  label,
  active = false,
  disabled = false,
  danger = false,
  trailing,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  trailing?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        "flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 text-left text-[13px]",
        active
          ? "bg-accent-soft text-accent-ink"
          : danger
            ? "text-danger hover:bg-danger-soft"
            : "text-ink-soft hover:bg-surface-muted",
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      <Icon size={15} />
      <span className="flex-1">{label}</span>
      {trailing}
    </button>
  );
}

export function Toolbar() {
  const tool = useUiStore((s) => s.tool);
  const setTool = useUiStore((s) => s.setTool);
  const shapeKind = useUiStore((s) => s.shapeKind);
  const setShapeKind = useUiStore((s) => s.setShapeKind);
  const arrowKind = useUiStore((s) => s.arrowKind);
  const setArrowKind = useUiStore((s) => s.setArrowKind);
  const openMediaDialog = useUiStore((s) => s.openMediaDialog);
  const drawColor = useUiStore((s) => s.drawColor);
  const setDrawColor = useUiStore((s) => s.setDrawColor);
  const drawStrokeDash = useUiStore((s) => s.drawStrokeDash);
  const setDrawStrokeDash = useUiStore((s) => s.setDrawStrokeDash);
  const drawStrokeWidth = useUiStore((s) => s.drawStrokeWidth);
  const setDrawStrokeWidth = useUiStore((s) => s.setDrawStrokeWidth);
  const recentColors = useColorHistory((s) => s.recent);
  const rememberColor = useColorHistory((s) => s.remember);
  const setWidgetPickerOpen = useUiStore((s) => s.setWidgetPickerOpen);
  const openImportDialog = useUiStore((s) => s.openImportDialog);
  const pushToast = useUiStore((s) => s.pushToast);
  const navigate = useNavigate();
  const role = useBoardStore((s) => s.role);
  const connection = useBoardStore((s) => s.connection);
  const boardId = useBoardStore((s) => s.boardId);
  const [menu, setMenu] = useState<MenuKey>(null);
  const [boardPanel, setBoardPanel] = useState<BoardSettingsPanel>("root");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const boardTitle = useBoardStore((s) => s.board?.title ?? null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const offline = connection !== "online";
  const canDraw = can(role, "element:create") && !offline;
  const canDuplicateBoard = can(role, "board:duplicate") && !offline && boardId !== null;
  const canDeleteBoard = can(role, "board:delete") && boardId !== null;

  const confirmDelete = async () => {
    if (boardId === null || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteBoardAction(boardId);
      setConfirmDeleteOpen(false);
      navigate("/boards", { replace: true });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the board.");
    } finally {
      setDeleting(false);
    }
  };
  const canUpload = can(role, "upload:create") && !offline;
  const canAddWidget = can(role, "widget:control") && !offline;
  const ShapeIcon = SHAPES.find((shape) => shape.kind === shapeKind)?.icon ?? Square;
  const ArrowIcon = ARROW_KINDS.find((kind) => kind.kind === arrowKind)?.icon ?? ArrowUpRight;

  const renderTool = ({ tool: itemTool, icon, label, shortcut }: (typeof DRAW_TOOLS)[number]) => {
    // Select and pan are read-only actions: reconnecting users still need them.
    const readOnly = itemTool === "select" || itemTool === "hand";
    return (
      <ToolButton
        key={itemTool}
        icon={icon}
        label={`${label} (${shortcut})`}
        active={tool === itemTool}
        disabled={!readOnly && !canDraw}
        onClick={() => {
          setTool(itemTool);
          setMenu(null);
        }}
      />
    );
  };

  // The tool menu stays open so type, width and colour can all be set before drawing.
  const pickDrawColor = (color: string) => {
    setDrawColor(color);
    rememberColor(color);
  };
  const setDrawAlpha = (color: string) => setDrawColor(color);
  const commitDrawAlpha = (color: string) => rememberColor(color);

  const sectionLabel = (text: string) => (
    <div className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">{text}</div>
  );

  const dashRow = (
    <div className="px-2 pb-2">
      {sectionLabel("Style")}
      <div role="group" aria-label="Stroke style" className="flex gap-1">
        {STROKE_DASHES.map((dash) => (
          <button
            key={dash}
            type="button"
            aria-pressed={drawStrokeDash === dash}
            onClick={() => setDrawStrokeDash(dash)}
            className={clsx(
              "flex-1 cursor-pointer rounded-xs border px-1.5 py-1 text-[11px]",
              drawStrokeDash === dash
                ? "border-accent bg-accent-soft text-accent-ink"
                : "border-line text-ink-soft hover:bg-surface-muted",
            )}
          >
            {DASH_LABELS[dash]}
          </button>
        ))}
      </div>
    </div>
  );

  const widthRow = (
    <div className="px-2 pb-2">
      {sectionLabel("Width")}
      <div role="group" aria-label="Stroke width" className="flex gap-1">
        {WIDTH_OPTIONS.map((width) => (
          <button
            key={width}
            type="button"
            aria-label={`Stroke width ${width}`}
            aria-pressed={drawStrokeWidth === width}
            onClick={() => setDrawStrokeWidth(width)}
            className={clsx(
              "flex h-6 w-6 cursor-pointer items-center justify-center rounded-xs border",
              drawStrokeWidth === width
                ? "border-accent bg-accent-soft text-accent-ink"
                : "border-line text-ink-soft hover:bg-surface-muted",
            )}
          >
            <span className="block rounded-full bg-current" style={{ width: 14, height: Math.min(6, width) }} />
          </button>
        ))}
      </div>
    </div>
  );

  const colorSwatches = (
    <>
      <div className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">Line colour</div>
      <div className="flex flex-wrap gap-1 px-2 pb-2">
        {STROKE_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            title={color}
            aria-label={`Line colour ${color}`}
            aria-pressed={drawColor === color}
            onClick={() => pickDrawColor(color)}
            className={clsx(
              "h-5 w-5 cursor-pointer rounded-xs border",
              drawColor === color ? "border-ink ring-2 ring-accent" : "border-line",
            )}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      <div className="px-2 pb-2">
        <AlphaSlider color={drawColor} onChange={setDrawAlpha} onCommit={commitDrawAlpha} />
      </div>
      {recentColors.length > 0 ? (
        <>
          <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">Recent</div>
          <div className="flex flex-wrap gap-1 px-2 pb-2">
            {recentColors.map((color) => (
              <button
                key={color}
                type="button"
                title={color}
                aria-label={`Recent line colour ${color}`}
                aria-pressed={drawColor === color}
                onClick={() => pickDrawColor(color)}
                className={clsx(
                  "h-5 w-5 cursor-pointer overflow-hidden rounded-xs border",
                  drawColor === color ? "border-ink ring-2 ring-accent" : "border-line",
                )}
              >
                <ColorSwatch color={color} className="h-full w-full" />
              </button>
            ))}
          </div>
        </>
      ) : null}
    </>
  );

  const drawMenu = (
    <Menu onClose={() => setMenu(null)}>
      {dashRow}
      {widthRow}
      {colorSwatches}
    </Menu>
  );

  return (
    <aside className="relative z-20 flex w-12 shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-2">
      {DRAW_TOOLS.map(renderTool)}

      <div className="relative">
        <ToolButton
          icon={ShapeIcon}
          label="Shape (R)"
          active={tool === "shape"}
          disabled={!canDraw}
          onClick={() => {
            setTool("shape");
            setMenu(menu === "shape" ? null : "shape");
          }}
        />
        {menu === "shape" ? (
          <Menu onClose={() => setMenu(null)}>
            {SHAPES.map((shape) => (
              <MenuItem
                key={shape.kind}
                icon={shape.icon}
                label={shape.label}
                onClick={() => {
                  setShapeKind(shape.kind);
                  setTool("shape");
                  setMenu(null);
                }}
              />
            ))}
          </Menu>
        ) : null}
      </div>

      {LINE_TOOLS.map((item) => (
        <div key={item.tool} className="relative">
          <ToolButton
            icon={item.tool === "arrow" ? ArrowIcon : item.icon}
            label={
              item.tool === "arrow"
                ? `${ARROW_KINDS.find((kind) => kind.kind === arrowKind)?.label ?? item.label} (${item.shortcut})`
                : `${item.label} (${item.shortcut})`
            }
            active={tool === item.tool}
            disabled={!canDraw}
            onClick={() => {
              setTool(item.tool);
              setMenu(tool === item.tool && menu === item.tool ? null : item.tool);
            }}
          />
          {menu === item.tool ? (
            item.tool === "arrow" ? (
              <Menu onClose={() => setMenu(null)}>
                {sectionLabel("Arrow type")}
                {ARROW_KINDS.map((kind) => (
                  <MenuItem
                    key={kind.kind}
                    icon={kind.icon}
                    label={kind.label}
                    active={kind.kind === arrowKind}
                    onClick={() => {
                      setArrowKind(kind.kind);
                      setTool("arrow");
                    }}
                  />
                ))}
                {dashRow}
                {widthRow}
                {colorSwatches}
              </Menu>
            ) : (
              drawMenu
            )
          ) : null}
        </div>
      ))}

      <div className="my-1 h-px w-6 bg-line" />

      <ToolButton
        icon={ImageIcon}
        label="Image"
        disabled={!canUpload}
        onClick={() => {
          setMenu(null);
          openMediaDialog("image", "upload");
        }}
      />

      <div className="relative">
        <ToolButton
          icon={Music}
          label="Audio"
          disabled={!canUpload}
          onClick={() => setMenu(menu === "audio" ? null : "audio")}
        />
        {menu === "audio" ? (
          <Menu onClose={() => setMenu(null)}>
            <MenuItem
              icon={Upload}
              label="Upload file"
              onClick={() => {
                openMediaDialog("audio", "upload");
                setMenu(null);
              }}
            />
            <MenuItem
              icon={Mic}
              label="Record audio"
              onClick={() => {
                openMediaDialog("audio", "record");
                setMenu(null);
              }}
            />
          </Menu>
        ) : null}
      </div>

      <div className="relative">
        <ToolButton
          icon={Video}
          label="Video"
          disabled={!canUpload}
          onClick={() => setMenu(menu === "video" ? null : "video")}
        />
        {menu === "video" ? (
          <Menu onClose={() => setMenu(null)}>
            <MenuItem
              icon={Upload}
              label="Upload file"
              onClick={() => {
                openMediaDialog("video", "upload");
                setMenu(null);
              }}
            />
            <MenuItem
              icon={Video}
              label="Record webcam"
              onClick={() => {
                openMediaDialog("video", "record");
                setMenu(null);
              }}
            />
          </Menu>
        ) : null}
      </div>

      <div className="my-1 h-px w-6 bg-line" />

      <ToolButton
        icon={Puzzle}
        label="Activities"
        disabled={!canAddWidget}
        onClick={() => {
          setMenu(null);
          setWidgetPickerOpen(true);
        }}
      />

      <div className="relative mt-auto">
        <ToolButton
          icon={Settings}
          label="Board settings"
          active={menu === "board"}
          onClick={() => {
            if (menu === "board") {
              setMenu(null);
              setBoardPanel("root");
            } else {
              setBoardPanel("root");
              setMenu("board");
            }
          }}
        />
        {menu === "board" ? (
          <Menu onClose={() => setMenu(null)} placement="bottom">
            {boardPanel === "root" ? (
              <>
                <MenuItem
                  icon={ImportIcon}
                  label="Import"
                  trailing={<ChevronRight size={14} />}
                  onClick={() => setBoardPanel("import")}
                />
                <MenuItem
                  icon={Copy}
                  label="Duplicate board"
                  disabled={!canDuplicateBoard}
                  onClick={() => {
                    setMenu(null);
                    setBoardPanel("root");
                    setDuplicateOpen(true);
                  }}
                />
                <MenuItem
                  icon={Trash2}
                  label="Delete board"
                  danger
                  disabled={!canDeleteBoard}
                  onClick={() => {
                    setMenu(null);
                    setBoardPanel("root");
                    setDeleteError(null);
                    setConfirmDeleteOpen(true);
                  }}
                />
              </>
            ) : (
              <>
                <MenuItem
                  icon={ChevronLeft}
                  label="Import"
                  onClick={() => setBoardPanel("root")}
                />
                <div className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                  Format
                </div>
                {IMPORT_FORMATS.map((format) => (
                  <MenuItem
                    key={format}
                    icon={IMPORT_FORMAT_ICON[format]}
                    label={IMPORT_FORMAT_LABEL[format]}
                    onClick={() => {
                      setMenu(null);
                      setBoardPanel("root");
                      openImportDialog(format);
                    }}
                  />
                ))}
              </>
            )}
          </Menu>
        ) : null}
      </div>

      <DuplicateBoardDialog
        board={duplicateOpen && boardId !== null ? { id: boardId, title: boardTitle ?? "" } : null}
        onClose={() => setDuplicateOpen(false)}
        pushToast={pushToast}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete board?"
        description="The board will be removed from everyone's boards list and all access ends."
        confirmLabel="Delete board"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          if (!deleting) {
            setConfirmDeleteOpen(false);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDelete()}
      />
    </aside>
  );
}
