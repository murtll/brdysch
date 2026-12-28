import { screenToWorld, snap } from "@shared/canvas";
import { GRID_SIZE, STROKE_COLORS } from "@shared/constants";
import { createTableData, defaultTableSize } from "@shared/table";
import { can } from "@shared/permissions";
import type { Tool } from "@shared/types";
import { clsx } from "clsx";
import type { ImportFormat } from "@shared/import";
import { IMPORT_FORMAT_LABEL, IMPORT_FORMATS } from "@shared/import/types";
import type { BackgroundPattern } from "@shared/background";
import {
  ArrowUpRight,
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
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Pencil,
  Grid2x2,
  Grid3x3,
  Moon,
  Sun,
  Rows3,
  CircleDot,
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
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AlphaSlider } from "@/components/AlphaSlider";
import { RangeSlider } from "@/components/RangeSlider";
import { StrokeDashButtons } from "@/components/StrokeDashButtons";
import { ColorSwatch } from "@/components/ColorSwatch";
import { useNavigate } from "react-router-dom";
import { useBoardStore } from "@/store/boardStore";
import { deleteBoardAction } from "@/lib/boardActions";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DuplicateBoardDialog } from "@/components/DuplicateBoardDialog";
import { updateAccountSidebarPosition, updateAccountTheme } from "@/api/account";
import { describeApiError } from "@/api/client";
import { useAuthStore } from "@/store/authStore";
import { useColorHistory } from "@/store/colorHistory";
import { paletteFor, useBackgroundPalette } from "@/store/backgroundPalette";
import { useThemeStore } from "@/store/themeStore";
import { useViewportStore, viewportCenter } from "@/store/viewportStore";
import { TableSizePicker } from "./TableSizePicker";
import {
  useUiStore,
  type ArrowKind,
  type ShapeKind,
  type SidebarPosition,
} from "@/store/uiStore";

type MenuKey = "shape" | "table" | "audio" | "video" | "arrow" | "pencil" | "board" | null;
type BoardSettingsPanel = "root" | "import" | "position" | "background";
type MenuDir = "right" | "left" | "down" | "up";

const SIDEBAR_POSITION_OPTIONS: { position: SidebarPosition; icon: LucideIcon; label: string }[] = [
  { position: "left", icon: PanelLeft, label: "Left" },
  { position: "right", icon: PanelRight, label: "Right" },
  { position: "top", icon: PanelTop, label: "Top" },
  { position: "bottom", icon: PanelBottom, label: "Bottom" },
];

const BACKGROUND_PATTERN_OPTIONS: { pattern: BackgroundPattern; icon: LucideIcon; label: string }[] = [
  { pattern: "none", icon: Minus, label: "None" },
  { pattern: "dots", icon: CircleDot, label: "Dots" },
  { pattern: "grid", icon: Grid3x3, label: "Grid" },
  { pattern: "lines", icon: Rows3, label: "Lines" },
];

const SUBMENU_WIDTH = 232;
const SUBMENU_GAP = 6;
const SUBMENU_MARGIN = 8;

/** Places the submenu beside the root menu, flipping sides and clamping so the whole window stays on screen. */
function placeSubmenu(anchor: DOMRect, dir: MenuDir, height: number): CSSProperties {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(SUBMENU_WIDTH, vw - 2 * SUBMENU_MARGIN);
  const rightSide = anchor.right + SUBMENU_GAP;
  const leftSide = anchor.left - SUBMENU_GAP - width;
  let left: number;
  if (dir === "left" && leftSide >= SUBMENU_MARGIN) left = leftSide;
  else if (rightSide + width <= vw - SUBMENU_MARGIN) left = rightSide;
  else if (leftSide >= SUBMENU_MARGIN) left = leftSide;
  else left = Math.max(SUBMENU_MARGIN, Math.min(vw - width - SUBMENU_MARGIN, anchor.left));
  const top = Math.max(SUBMENU_MARGIN, Math.min(anchor.top, vh - height - SUBMENU_MARGIN));
  return {
    position: "fixed",
    left,
    top,
    width,
    maxHeight: vh - 2 * SUBMENU_MARGIN,
    overflowY: "auto",
  };
}

/** A board-settings submenu rendered as its own floating window (portal, fixed) beside the menu. */
function Submenu({
  anchor,
  dir,
  title,
  children,
}: {
  anchor: DOMRect;
  dir: MenuDir;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);

  // Measure after layout so the window is moved into view before the browser paints it.
  useLayoutEffect(() => {
    const measure = () => {
      if (ref.current) setHeight(ref.current.offsetHeight);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [children]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={title}
      className="z-40 rounded-md border border-line bg-surface p-2 shadow-lg"
      style={placeSubmenu(anchor, dir, height)}
    >
      <div className="px-1 pb-1.5 text-[12px] font-semibold text-ink">{title}</div>
      {children}
    </div>,
    document.body,
  );
}

function menuAnchorClass(dir: MenuDir, alignEnd: boolean): string {
  if (dir === "right") return alignEnd ? "left-11 bottom-0" : "left-11 top-0";
  if (dir === "left") return alignEnd ? "right-11 bottom-0" : "right-11 top-0";
  if (dir === "down") return alignEnd ? "top-11 right-0" : "top-11 left-0";
  return alignEnd ? "bottom-11 right-0" : "bottom-11 left-0";
}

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
        "relative z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-sm",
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
  dir,
  alignEnd = false,
  panelRef,
  passthroughOutside = false,
  className = "w-44",
}: {
  onClose: () => void;
  children: ReactNode;
  dir: MenuDir;
  alignEnd?: boolean;
  panelRef?: RefObject<HTMLDivElement | null>;
  /** When true, outside pointerdown closes the menu without swallowing the canvas gesture. */
  passthroughOutside?: boolean;
  className?: string;
}) {
  const localRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!passthroughOutside) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && localRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-toolbar-menu-owner=\"true\"]") !== null) return;
      onCloseRef.current();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [passthroughOutside]);

  return (
    <>
      {passthroughOutside
        ? null
        : createPortal(
            <button
              type="button"
              aria-label="Close menu"
              tabIndex={-1}
              className="fixed inset-0 z-0 cursor-default"
              onClick={onClose}
            />,
            document.body,
          )}
      <div
        ref={(node) => {
          localRef.current = node;
          if (panelRef) panelRef.current = node;
        }}
        className={clsx(
          "absolute z-30 rounded-sm border border-line bg-surface p-1 shadow-md",
          className,
          menuAnchorClass(dir, alignEnd),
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
  const sidebarPosition = useUiStore((s) => s.sidebarPosition);
  const setSidebarPosition = useUiStore((s) => s.setSidebarPosition);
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
  const background = useBoardStore((s) => s.board?.background);
  const saveBoardBackground = useBoardStore((s) => s.saveBoardBackground);
  const recentBackgroundColors = useBackgroundPalette((s) => s.recent);
  const settingsMenuRef = useRef<HTMLDivElement | null>(null);
  // While the board settings are open the palette is frozen: a picked colour is applied live but
  // only enters the history when the settings close, so swatches never reshuffle mid-editing.
  const [frozenBackgroundPalette, setFrozenBackgroundPalette] = useState<string[] | null>(null);
  const backgroundPalette = frozenBackgroundPalette ?? paletteFor(recentBackgroundColors, background?.color);
  const pendingBackgroundColor = useRef<string | undefined>(undefined);
  const settingsOpen = menu === "board";
  const wasSettingsOpen = useRef(false);
  const theme = useThemeStore((s) => s.theme);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const boardTitle = useBoardStore((s) => s.board?.title ?? null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const isHorizontal = sidebarPosition === "top" || sidebarPosition === "bottom";
  const menuDir: MenuDir =
    sidebarPosition === "left"
      ? "right"
      : sidebarPosition === "right"
        ? "left"
        : sidebarPosition === "top"
          ? "down"
          : "up";
  const closeMenu = () => {
    setMenu(null);
    setBoardPanel("root");
  };

  useEffect(() => {
    if ((menu === "arrow" || menu === "pencil") && tool !== menu) {
      setMenu(null);
    }
  }, [menu, tool]);

  useEffect(() => {
    if (!wasSettingsOpen.current && settingsOpen) {
      pendingBackgroundColor.current = undefined;
      setFrozenBackgroundPalette(
        paletteFor(useBackgroundPalette.getState().recent, useBoardStore.getState().board?.background?.color),
      );
    } else if (wasSettingsOpen.current && !settingsOpen) {
      const pending = pendingBackgroundColor.current;
      pendingBackgroundColor.current = undefined;
      if (pending !== undefined) useBackgroundPalette.getState().remember(pending);
      setFrozenBackgroundPalette(null);
    }
    wasSettingsOpen.current = settingsOpen;
  }, [settingsOpen]);

  const chooseSidebarPosition = async (position: SidebarPosition) => {
    const previous = useUiStore.getState().sidebarPosition;
    closeMenu();
    if (position === previous) return;
    setSidebarPosition(position);
    try {
      const user = await updateAccountSidebarPosition(position);
      useAuthStore.getState().setUser(user);
    } catch (err) {
      setSidebarPosition(previous);
      pushToast(describeApiError(err), "error");
    }
  };

  const offline = connection !== "online";
  const canStyleBoard = can(role, "board:style") && !offline;
  const currentPattern: BackgroundPattern = background?.pattern ?? "none";
  const choosePattern = (pattern: BackgroundPattern) => {
    const color = background?.color;
    void saveBoardBackground(color === undefined ? { pattern } : { color, pattern });
  };
  const chooseBackgroundColor = (color: string | undefined) => {
    pendingBackgroundColor.current = color;
    void saveBoardBackground(color === undefined ? { pattern: currentPattern } : { color, pattern: currentPattern });
  };

  const switchTheme = (next: "light" | "dark") => {
    const previous = useThemeStore.getState().theme;
    if (next === previous) return;
    useThemeStore.getState().setTheme(next);
    updateAccountTheme(next)
      .then((user) => useAuthStore.getState().setUser(user))
      .catch((err) => {
        useThemeStore.getState().setTheme(previous);
        pushToast(describeApiError(err), "error");
      });
  };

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
      <StrokeDashButtons value={drawStrokeDash} onChange={setDrawStrokeDash} />
    </div>
  );

  const widthRow = (
    <div className="px-2 pb-2">
      <RangeSlider
        label="Width"
        value={drawStrokeWidth}
        min={1}
        max={menu === "arrow" ? 8 : 12}
        unit="px"
        onChange={(width) => setDrawStrokeWidth(width)}
      />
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
    <Menu onClose={closeMenu} dir={menuDir} passthroughOutside>
      {dashRow}
      {widthRow}
      {colorSwatches}
    </Menu>
  );

  const divider = <div className={clsx("shrink-0 bg-line", isHorizontal ? "mx-1 h-6 w-px" : "my-1 h-px w-6")} />;

  const tools = (
    <>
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
          <Menu onClose={closeMenu} dir={menuDir}>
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

      <div className="relative">
        <ToolButton
          icon={Grid2x2}
          label="Table"
          active={menu === "table"}
          disabled={!canDraw}
          onClick={() => setMenu(menu === "table" ? null : "table")}
        />
        {menu === "table" ? (
          <Menu onClose={closeMenu} dir={menuDir} className="w-auto">
            <TableSizePicker
              onSelect={(rows, cols) => {
                const viewport = useViewportStore.getState();
                const center = viewportCenter();
                const worldCenter = screenToWorld(viewport, center.x, center.y);
                const size = defaultTableSize(rows, cols);
                const x = snap(worldCenter.x - size.w / 2, GRID_SIZE);
                const y = snap(worldCenter.y - size.h / 2, GRID_SIZE);
                const id = useBoardStore.getState().createElementAt(
                  "table",
                  { x, y },
                  createTableData(rows, cols),
                  size,
                );
                if (id !== "") {
                  useBoardStore.getState().setSelection([id]);
                  setTool("select");
                }
                closeMenu();
              }}
            />
          </Menu>
        ) : null}
      </div>

      {LINE_TOOLS.map((item) => (
        <div
          key={item.tool}
          className="relative"
          data-toolbar-menu-owner={menu === item.tool ? "true" : undefined}
        >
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
              <Menu onClose={closeMenu} dir={menuDir} passthroughOutside>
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

      {divider}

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
          <Menu onClose={closeMenu} dir={menuDir}>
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
          <Menu onClose={closeMenu} dir={menuDir}>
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

      {divider}

      <ToolButton
        icon={Puzzle}
        label="Activities"
        disabled={!canAddWidget}
        onClick={() => {
          setMenu(null);
          setWidgetPickerOpen(true);
        }}
      />
    </>
  );

  const settingsTool = (
    <div className={clsx("relative", isHorizontal ? undefined : "mt-auto")}>
      <ToolButton
        icon={Settings}
        label="Board settings"
        active={menu === "board"}
        onClick={() => {
          if (menu === "board") {
            closeMenu();
          } else {
            setBoardPanel("root");
            setMenu("board");
          }
        }}
      />
      {menu === "board" ? (
        <>
          <Menu onClose={closeMenu} dir={menuDir} alignEnd={!isHorizontal} panelRef={settingsMenuRef}>
            <MenuItem
              icon={ImportIcon}
              label="Import"
              trailing={<ChevronRight size={14} />}
              active={boardPanel === "import"}
              onClick={() => setBoardPanel(boardPanel === "import" ? "root" : "import")}
            />
            <MenuItem
              icon={PanelLeft}
              label="Sidebar position"
              trailing={<ChevronRight size={14} />}
              active={boardPanel === "position"}
              onClick={() => setBoardPanel(boardPanel === "position" ? "root" : "position")}
            />
            <MenuItem
              icon={Grid3x3}
              label="Background"
              trailing={<ChevronRight size={14} />}
              active={boardPanel === "background"}
              onClick={() => setBoardPanel(boardPanel === "background" ? "root" : "background")}
            />
            <MenuItem
              icon={theme === "dark" ? Moon : Sun}
              label={theme === "dark" ? "Light theme" : "Dark theme"}
              onClick={() => switchTheme(theme === "dark" ? "light" : "dark")}
            />
            <MenuItem
              icon={Copy}
              label="Duplicate board"
              disabled={!canDuplicateBoard}
              onClick={() => {
                closeMenu();
                setDuplicateOpen(true);
              }}
            />
            <MenuItem
              icon={Trash2}
              label="Delete board"
              danger
              disabled={!canDeleteBoard}
              onClick={() => {
                closeMenu();
                setDeleteError(null);
                setConfirmDeleteOpen(true);
              }}
            />
          </Menu>
          {boardPanel !== "root" && settingsMenuRef.current ? (
            <Submenu
              anchor={settingsMenuRef.current.getBoundingClientRect()}
              dir={menuDir}
              title={boardPanel === "import" ? "Import" : boardPanel === "position" ? "Sidebar position" : "Background"}
            >
              {boardPanel === "import" ? (
                <>
                  {sectionLabel("Format")}
                  {IMPORT_FORMATS.map((format) => (
                    <MenuItem
                      key={format}
                      icon={IMPORT_FORMAT_ICON[format]}
                      label={IMPORT_FORMAT_LABEL[format]}
                      onClick={() => {
                        closeMenu();
                        openImportDialog(format);
                      }}
                    />
                  ))}
                </>
              ) : boardPanel === "position" ? (
                <>
                  {sectionLabel("Dock the toolbar")}
                  {SIDEBAR_POSITION_OPTIONS.map((option) => (
                    <MenuItem
                      key={option.position}
                      icon={option.icon}
                      label={option.label}
                      active={sidebarPosition === option.position}
                      onClick={() => void chooseSidebarPosition(option.position)}
                    />
                  ))}
                </>
              ) : (
                <>
                  {sectionLabel("Pattern")}
                  <div role="group" aria-label="Background pattern" className="grid grid-cols-2 gap-1 px-1 pb-2">
                    {BACKGROUND_PATTERN_OPTIONS.map((option) => {
                      const Icon = option.icon;
                      return (
                        <button
                          key={option.pattern}
                          type="button"
                          aria-pressed={currentPattern === option.pattern}
                          disabled={!canStyleBoard}
                          onClick={() => choosePattern(option.pattern)}
                          className={clsx(
                            "flex cursor-pointer items-center gap-1.5 rounded-xs border px-2 py-1.5 text-[12px]",
                            currentPattern === option.pattern
                              ? "border-accent bg-accent-soft text-accent-ink"
                              : "border-line text-ink-soft hover:bg-surface-muted",
                            "disabled:cursor-not-allowed disabled:opacity-50",
                          )}
                        >
                          <Icon size={14} />
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                  {sectionLabel("Colour")}
                  <div role="group" aria-label="Background colour" className="grid grid-cols-4 place-items-center gap-1.5 px-1 pb-1">
                    <button
                      type="button"
                      title="Default"
                      aria-label="Default background colour"
                      aria-pressed={background?.color === undefined}
                      disabled={!canStyleBoard}
                      onClick={() => chooseBackgroundColor(undefined)}
                      className={clsx(
                        "relative h-6 w-6 cursor-pointer overflow-hidden rounded-sm border bg-canvas",
                        background?.color === undefined ? "border-ink ring-2 ring-accent" : "border-line",
                        "disabled:cursor-not-allowed disabled:opacity-50",
                      )}
                    >
                      <span className="pointer-events-none absolute left-1/2 top-1/2 h-[1.5px] w-8 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-danger" />
                    </button>
                    {backgroundPalette.map((color) => (
                      <button
                        key={color}
                        type="button"
                        title={color}
                        aria-label={`Background ${color}`}
                        aria-pressed={background?.color === color}
                        disabled={!canStyleBoard}
                        onClick={() => chooseBackgroundColor(color)}
                        className={clsx(
                          "h-6 w-6 cursor-pointer rounded-sm border",
                          background?.color === color ? "border-ink ring-2 ring-accent" : "border-line",
                          "disabled:cursor-not-allowed disabled:opacity-50",
                        )}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                    <label
                      title="Custom colour"
                      className={clsx(
                        "relative h-6 w-6 overflow-hidden rounded-sm border border-dashed border-line-strong",
                        !canStyleBoard ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                      )}
                    >
                      <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[14px] text-ink-muted">
                        +
                      </span>
                      <input
                        type="color"
                        aria-label="Custom background colour"
                        disabled={!canStyleBoard}
                        value={background?.color ?? "#eef2f6"}
                        onChange={(event) => chooseBackgroundColor(event.target.value)}
                        className="h-full w-full cursor-pointer opacity-0"
                      />
                    </label>
                  </div>
                </>
              )}
            </Submenu>
          ) : null}
        </>
      ) : null}
    </div>
  );

  return (
    <aside
      aria-label="Tools"
      className={clsx(
        "relative z-20 flex shrink-0 items-center gap-1 bg-surface",
        isHorizontal
          ? clsx(
              "h-12 flex-row justify-center border-line px-12",
              sidebarPosition === "top" ? "border-b" : "border-t",
            )
          : clsx("w-12 flex-col border-line py-2", sidebarPosition === "left" ? "border-r" : "border-l"),
      )}
    >
      {isHorizontal ? (
        <>
          <div className="absolute inset-y-0 left-2 z-20 flex items-center">{settingsTool}</div>
          <div className="flex min-w-0 items-center justify-center gap-1">{tools}</div>
        </>
      ) : (
        <>
          {tools}
          {divider}
          {settingsTool}
        </>
      )}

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
